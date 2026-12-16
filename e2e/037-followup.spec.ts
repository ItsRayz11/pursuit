import { expect, test } from "@playwright/test";
import { q } from "./db";
import { OWNER } from "./helpers";

// No AI key exists in this run, so drafts are put in the database and reading a chat falls back to the form.
test.describe.configure({ mode: "serial" });
test.use({ storageState: "e2e/.owner.json" });

const SHOTS = process.env.JOURNEY_SHOTS;
let ws = "", me = "", lead = "";

test.beforeAll(async () => {
  [{ ws, me }] = await q<{ ws: string; me: string }>(`select m.workspace_id ws, m.id me from workspace_member m join "user" u on u.id = m.user_id where u.email = $1`, [OWNER.email]);
  await q(`update workspace set timezone = 'Asia/Karachi', settings = coalesce(settings,'{}'::jsonb) || '{"milestones":true}'::jsonb where id = $1`, [ws]);
  [{ id: lead }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,company,phone_raw,phone_norm,source,acquired_at)
    values($1,$2,'Imran Example','Example Media','0300 7654321','923007654321','ig',now() - interval '3 days') returning id`, [ws, me]);
});

const row = async () => (await q<{ stage: string; now_state: string; next_follow_up_at: Date | null; chat_profile: Record<string, unknown> }>(`select stage, now_state, next_follow_up_at, chat_profile from lead where id = $1`, [lead]))[0];
const draft = (text: string) => q(`insert into lead_message(workspace_id,lead_id,angle,text,voice) values($1,$2,'setup_help',$3,'Salam Imran, setup mein kahin ruk gaye hon to batayen')`, [ws, lead, text]);

test("a pasted chat waits for a check, then plans the next step", async ({ page }) => {
  await page.goto(`/leads/${lead}#conversations`);
  const s = page.locator("#conversations");
  await s.getByLabel("Add a conversation").fill("Me: Salam Imran\nImran Example: mujhe card chahiye, 2 din baad baat karte hain");
  await s.getByRole("button", { name: "Add", exact: true }).click();
  await expect(s.getByRole("heading", { name: "Check what this means" })).toBeVisible();
  await expect(s.getByText(/No AI key is set up yet/)).toBeVisible();
  expect((await row()).stage).toBe("new"); // nothing changed yet
  await expect(s.getByLabel("What is happening now")).toHaveValue("your_turn"); // they wrote last
  await s.getByLabel("Summary").fill("Wants the card, asked to talk in two days");
  await s.getByLabel("How far they got").selectOption("interested");
  await s.getByLabel("What is happening now").selectOption("busy");
  await s.getByLabel("Or wait this many days").fill("2");
  await s.getByLabel("Why wait").fill("Asked for two days");
  await s.getByLabel("Account type").selectOption("ad_spender");
  await s.getByLabel("Card or bank they use now").fill("Old Bank card");
  await s.getByRole("button", { name: "Save to lead" }).click();
  await expect(s.getByText("Wants the card, asked to talk in two days").first()).toBeVisible();
  expect(await row()).toMatchObject({ stage: "interested", now_state: "busy" });
  await page.getByRole("button", { name: "Log result" }).first().click(); // the next message sits under the discussion
  await expect(page.locator("#next").getByText("Asked for two days")).toBeVisible();
});

test("opening WhatsApp records nothing until the person says it was sent", async ({ page, context }) => {
  await draft("Imran, setup kis step par hai?");
  await context.route("https://wa.me/**", (r) => r.fulfill({ body: "ok" }));
  await context.route("https://api.whatsapp.com/**", (r) => r.fulfill({ body: "ok" }));
  await context.route("https://web.whatsapp.com/**", (r) => r.fulfill({ body: "ok" }));
  await page.goto(`/leads/${lead}#next`);
  const n = page.locator("#next");
  const link = n.getByRole("link", { name: "Open in WhatsApp" });
  // Typing before the page has hydrated can be lost or merged with the draft, so retry until the link follows the text.
  await expect(async () => {
    await n.getByLabel("Message: Help with setup").fill("Imran, setup kis step par hai abhi?");
    // A computer opens WhatsApp Web straight on the chat, without the wa.me landing page.
    expect(await link.getAttribute("href")).toBe(`https://web.whatsapp.com/send?phone=923007654321&text=${encodeURIComponent("Imran, setup kis step par hai abhi?")}`);
  }).toPass({ timeout: 15_000 });
  const popup = context.waitForEvent("page");
  await link.click();
  await (await popup).close();
  expect(await q(`select 1 from lead_message where lead_id = $1 and status = 'sent'`, [lead])).toHaveLength(0);
  await page.reload(); // a phone may drop the page while WhatsApp is open
  await expect(n.getByLabel(/Did you send this/)).toHaveValue("Imran, setup kis step par hai abhi?");
  await n.getByRole("button", { name: "Not sent" }).click();
  await expect(n.getByRole("textbox")).toHaveValue("Imran, setup kis step par hai abhi?");
  const again = context.waitForEvent("page");
  await n.getByRole("link", { name: "Open in WhatsApp" }).click();
  await (await again).close();
  await n.getByRole("button", { name: "Yes, sent" }).click();
  await expect(n.getByText("No answer to the last message yet")).toBeVisible();
  expect(await q(`select text, edited from lead_message where lead_id = $1 and status = 'sent'`, [lead])).toEqual([{ text: "Imran, setup kis step par hai abhi?", edited: true }]);
  expect((await row()).now_state).toBe("waiting");
});

/** A lead of its own, so the messages these tests send do not count against Imran's two-message limit. */
const spare = async (name: string, phone: string, text: string) => {
  const [{ id }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,source,acquired_at)
    values($1,$2,$3,$4,$5,'ig',now() - interval '1 day') returning id`, [ws, me, name, phone, phone.replace(/\D/g, "").replace(/^0/, "92")]);
  await q(`insert into lead_message(workspace_id,lead_id,angle,text) values($1,$2,'setup_help',$3)`, [ws, id, text]);
  return id;
};

test("the copy icon sits on every message and asks whether it was sent", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await spare("Copy Example", "0300 7650001", "Salam, card aa gaya?");
  await page.goto(`/leads/${id}#next`);
  const n = page.locator("#next");
  const copy = n.getByRole("button", { name: "Copy message" });
  await expect(copy).toBeVisible();
  await expect(n.getByRole("link", { name: "Open in WhatsApp" })).toBeVisible(); // the lead has a phone, and copy still shows
  await expect(async () => { await copy.click(); await expect(n.getByLabel(/Did you send this/)).toHaveValue("Salam, card aa gaya?", { timeout: 2000 }); }).toPass({ timeout: 15_000 });
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Salam, card aa gaya?");
  await expect(n.getByText("Copied. Paste it in WhatsApp and send it.")).toBeVisible();
  await n.getByRole("button", { name: "Yes, sent" }).click();
  await expect(n.getByText(/No answer to the last message yet/)).toBeVisible();
  expect(await q(`select 1 from lead_message where lead_id = $1 and status = 'sent' and text = 'Salam, card aa gaya?'`, [id])).toHaveLength(1);
  await q(`delete from lead where id = $1`, [id]);
});

test("a computer set to WhatsApp Desktop opens the desktop app link", async ({ page }) => {
  const id = await spare("Desktop Example", "0300 7650002", "Salam, koi sawal?");
  await page.goto(`/leads/${id}#next`);
  const link = page.locator("#next").getByRole("link", { name: "Open in WhatsApp" });
  await expect(link).toHaveAttribute("href", /^https:\/\/web\.whatsapp\.com\/send/);
  await page.evaluate(() => { localStorage.setItem("wa-target", "desktop"); window.dispatchEvent(new Event("wa-target")); });
  await expect(link).toHaveAttribute("href", `whatsapp://send?phone=923007650002&text=${encodeURIComponent("Salam, koi sawal?")}`);
  await page.evaluate(() => localStorage.removeItem("wa-target"));
  await q(`delete from lead where id = $1`, [id]);
});

test("a draft with terms shows only while the fact is valid", async ({ page }) => {
  await page.goto("/settings/offer");
  const add = page.locator("section", { has: page.getByRole("heading", { name: "Add several at once" }) });
  await add.getByRole("textbox").fill("ad spender | 7% cashback on ads | Example deck | 2099-12-31\nnormal | Card fee | |");
  await add.getByRole("button", { name: "Add all" }).click();
  await expect(add.getByText("2 added. 1 still to confirm.")).toBeVisible();
  await expect(page.getByText("In use", { exact: true })).toBeVisible();
  await expect(page.getByText("To confirm", { exact: true })).toBeVisible();
  await draft("Aap ke ads par 7% cashback hai, try karen?");
  await page.goto(`/leads/${lead}#next`);
  await expect(page.locator("#next").getByRole("textbox")).toHaveValue(/7% cashback/);
  await q(`update offer_fact set ends_on = '2020-01-01' where workspace_id = $1 and account = 'ad_spender'`, [ws]);
  await page.reload();
  await expect(page.locator("#next").getByRole("button", { name: "Write a message" })).toBeVisible();
  await expect(page.locator("#next").getByRole("textbox")).toHaveCount(0);
  await page.goto("/settings/offer");
  await expect(page.getByText("Ended, confirm again")).toBeVisible();
});

test("the form message fills the new lead fields", async ({ page }) => {
  await page.goto("/leads/new");
  await page.getByLabel(/Paste the form message/).fill("Email: hina@mail.example\nPhone number: +923331112223\nMonthly ad spend: $2,000\nFull name: Hina Sample");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Hina Sample");
  await expect(page.getByLabel("Phone or WhatsApp")).toHaveValue("+923331112223");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("hina@mail.example");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Hina Sample" })).toBeVisible();
  await page.getByRole("button", { name: /^Activity/ }).click(); // notes sit in Activity, shared with the sheet's Notes
  await expect(page.locator("#tile-lead-lead-activity textarea[name=notes]")).toHaveValue(/Monthly ad spend: \$2,000/);
});

test("the follow-up list says why, and said no removes the lead from it", async ({ page }) => {
  await page.goto("/followups?view=team");
  const r = page.getByRole("row", { name: /Imran Example/ });
  await expect(r.getByText("No answer to the last message yet")).toBeVisible();
  await page.goto(`/leads/${lead}#conversations`);
  const s = page.locator("#conversations");
  await s.getByLabel("Add a conversation").fill("He called and said no");
  await s.getByRole("button", { name: "Add", exact: true }).click();
  // A talk that does not mention it again keeps what was known.
  await expect(s.getByLabel("Card or bank they use now")).toHaveValue("Old Bank card");
  await expect(s.getByLabel("Summary")).toHaveValue("Wants the card, asked to talk in two days");
  await s.getByLabel("What is happening now").selectOption("said_no");
  await s.getByRole("button", { name: "Save to lead" }).click();
  await expect(page.getByText("Closed: Not interested").first()).toBeVisible();
  await expect(page.locator("#next")).toHaveCount(0);
  await page.goto("/followups?view=team");
  await expect(page.getByRole("row", { name: /Imran Example/ })).toHaveCount(0);
});

test("protects the WhatsApp number: daily count, the same text, and two messages without an answer", async ({ page }) => {
  const [{ id }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,acquired_at) values($1,$2,'Bilal Sample','0300 7654322','923007654322',now()) returning id`, [ws, me]);
  await page.goto("/settings#escalation");
  await page.getByLabel(/^Daily new-contact warning/).fill("1");
  await page.locator("#tile-settings-schedule").getByRole("button", { name: "Save schedule" }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
  const n = page.locator("#next");
  const write = async (text: string) => {
    await n.getByRole("button", { name: "Write it myself" }).click();
    await n.getByRole("textbox").fill(text);
  };
  await page.goto(`/leads/${id}#next`);
  // Under the limit the count sits behind the (i) next to "Next message"; at the limit it is a warning.
  await expect(n.locator(".next-head")).toBeVisible();
  if (!(await n.getByText(/Daily limit reached \(\d+ of 1\)/).isVisible())) {
    await n.locator(".next-head").getByRole("button", { name: "More info" }).click();
    await expect(n.getByRole("tooltip")).toContainText("New people messaged today: 0 of 1");
  }
  await write("Bilal, setup kis step par hai abhi?");
  await expect(n.getByText(/Almost the same as your message to Imran Example/)).toBeVisible();
  await n.getByRole("textbox").fill("Salam, aap ne card ka form bhara tha, koi sawal ho to batayen");
  await expect(n.getByText(/Almost the same as your message/)).toHaveCount(0);
  const user = (await q<{ user_id: string }>(`select user_id from workspace_member where id = $1`, [me]))[0].user_id;
  await q(`insert into lead_message(workspace_id,lead_id,status,text,created_by,sent_at) values($1,$2,'sent','Salam',$3,now()),($1,$2,'sent','Koi sawal?',$3,now())`, [ws, id, user]);
  await page.reload();
  await expect(n.getByText(/No reply after \d+ messages\. Call instead\./)).toBeVisible();
  await expect(n.getByRole("link", { name: "Open in WhatsApp" })).toHaveCount(0);
  await expect(n.getByRole("button", { name: "Write it myself" })).toHaveCount(0);
  await page.goto("/followups");
  await expect(page.getByText(/Daily limit reached \(\d+ of 1\)\. Continue tomorrow\./)).toBeVisible();
  if (SHOTS) { await page.setViewportSize({ width: 375, height: 900 }); await page.goto(`/leads/${id}#next`); await expect(n.getByText(/No reply after/)).toBeVisible(); await page.screenshot({ path: `${SHOTS}/stop-phone.png`, fullPage: true }); }
  await q(`update workspace set settings = settings || '{"dailyNewLimit":15}'::jsonb where id = $1`, [ws]);
});

for (const [name, width] of [["phone", 375], ["tablet", 768], ["desktop", 1440]] as const)
  test(`follow-up screens fit on a ${name}`, async ({ page }) => {
    await q(`update lead set closed_at = null, outcome = null, now_state = 'waiting', name = 'Imran Example' where id = $1`, [lead]);
    await q(`delete from lead_message where lead_id = $1 and status = 'draft'`, [lead]);
    await draft("Imran, setup mein kis step par ruk gaye hain? Main abhi madad kar deta hoon.");
    await q(`insert into lead_conversation(workspace_id,lead_id,text,text_hash,reading) values($1,$2,$3,$4,$5) on conflict do nothing`,
      [ws, lead, "Imran Example: kal baat karte hain " + "lambi-line-".repeat(30), "shot", JSON.stringify({ summary: "Wants to compare the rupee charge with the current card before moving ads.", stage: "interested", now: "busy", promised: "2099-01-02T18:00" })]);
    await page.setViewportSize({ width, height: 900 });
    for (const [k, url] of [["followup-lead", `/leads/${lead}`], ["offer", "/settings/offer"], ["new-lead", "/leads/new"], ["followups", "/followups?view=team"]] as const) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (k === "offer") await page.getByText("Change or confirm").first().click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${k} at ${width}`).toBeLessThanOrEqual(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${k}-${name}.png`, fullPage: true });
    }
  });

test("Seen and replied makes it your turn and keeps what they said for the next draft", async ({ page }) => {
  const [{ id }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,acquired_at,now_state,stage)
    values($1,$2,'Rafiq Sample','0300 7654323','923007654323',now(),'waiting','talking') returning id`, [ws, me]);
  await page.goto(`/leads/${id}`);
  await page.getByRole("button", { name: "Log result" }).first().click();
  const form = page.getByRole("region", { name: /Log result for Rafiq Sample/ });
  await form.getByRole("radio", { name: "WhatsApp", exact: true }).check();
  await form.getByLabel("What they said (optional)").fill("Card ki fee kitni hai?");
  await form.getByLabel("Result").selectOption({ label: "Seen and replied" });
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.locator(".ok-msg")).toContainText("your turn");
  const [l] = await q<{ now_state: string }>(`select now_state from lead where id = $1`, [id]);
  expect(l.now_state).toBe("your_turn");
  const conv = await q<{ text: string }>(`select text from lead_conversation where lead_id = $1`, [id]);
  expect(conv.map((c) => c.text)).toEqual(["Lead: Card ki fee kitni hai?"]);
});
