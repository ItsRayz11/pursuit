import { expect, test } from "@playwright/test";
import { createHmac } from "node:crypto";
import { q } from "./db";
import { OWNER } from "./helpers";

// Meta's webhook, signed the way Meta signs it, against the running app.
test.use({ storageState: "e2e/.owner.json" });
test.describe.configure({ mode: "serial" });

const SECRET = "e2e-wa-secret";
const PID = "1077000001";
const post = (request: import("@playwright/test").APIRequestContext, body: object, secret = SECRET) => {
  const raw = JSON.stringify(body);
  return request.post("/api/whatsapp/webhook", { data: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` } });
};
const msg = (from: string, id: string, body: string) => ({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: {
  metadata: { display_phone_number: "923000000000", phone_number_id: PID }, messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }],
} }] }] });

test("Meta's verify check only passes with the right token", async ({ request }) => {
  const ok = await request.get("/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=e2e-wa-verify&hub.challenge=12345");
  expect(ok.status()).toBe(200);
  expect(await ok.text()).toBe("12345");
  expect((await request.get("/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")).status()).toBe(403);
  expect((await post(request, msg("923001", "x", "hi"), "not-the-secret")).status()).toBe(401);
});

test("an admin connects a number and a lead's WhatsApp reply shows on the lead", async ({ page, request }) => {
  const [{ ws, me }] = await q<{ ws: string; me: string }>(`select m.workspace_id ws, m.id me from workspace_member m join "user" u on u.id = m.user_id where u.email = $1`, [OWNER.email]);
  const [{ id: lead }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,source,acquired_at)
    values($1,$2,'Wasim Reply','0300 2220001','923002220001','ig',now()) returning id`, [ws, me]);
  await page.goto("/settings#whatsapp");
  const s = page.locator("#tile-settings-whatsapp");
  await s.getByLabel("Phone number ID").fill(PID);
  await s.getByLabel("Business account ID").fill("123456");
  // Meta must confirm the number: a wrong token is refused.
  await s.getByLabel("Access token").fill("stolen-or-wrong");
  await s.getByRole("button", { name: "Connect" }).click();
  await expect(s.getByText("Meta did not confirm this number")).toBeVisible();
  await s.getByLabel("Access token").fill("e2e-wa-token");
  await s.getByRole("button", { name: "Connect" }).click();
  await expect(s.getByText("+92 300 0000000")).toBeVisible();
  await expect(s.getByText("Connected", { exact: true })).toBeVisible();

  const res = await post(request, msg("923002220001", `wamid.e2e.${Date.now()}`, "Card ka link bhej dein"));
  expect(res.status()).toBe(200);
  await page.goto(`/leads/${lead}#whatsapp`);
  await expect(page.locator("#whatsapp").getByText("Card ka link bhej dein")).toBeVisible();
  await page.goto("/notifications");
  await expect(page.getByText("Wasim Reply wrote on WhatsApp")).toBeVisible();
});

test("Send now goes from Pursuit inside the 24 hours, a template outside them", async ({ page, request }) => {
  const [{ ws, me }] = await q<{ ws: string; me: string }>(`select m.workspace_id ws, m.id me from workspace_member m join "user" u on u.id = m.user_id where u.email = $1`, [OWNER.email]);
  await page.goto("/settings#whatsapp");
  // Off by default: free sending by hand only.
  await expect(page.locator("#tile-settings-whatsapp").getByText("Send from Pursuit: Off")).toBeVisible();
  await expect(page.locator("#tile-settings-whatsapp").getByRole("button", { name: "Get templates" })).toHaveCount(0);
  await page.locator("#tile-settings-whatsapp").getByRole("button", { name: "Turn on" }).click();
  await expect(page.locator("#tile-settings-whatsapp").getByText("Send from Pursuit: On")).toBeVisible();
  await page.locator("#tile-settings-whatsapp").getByRole("button", { name: "Get templates" }).click();
  await expect(page.getByText("1 approved template.")).toBeVisible();

  const [{ id: fresh }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,source,acquired_at)
    values($1,$2,'Faisal Fresh','0300 2220002','923002220002','ig',now()) returning id`, [ws, me]);
  expect((await post(request, msg("923002220002", `wamid.e2e.f.${Date.now()}`, "Fee kitni hai?"))).status()).toBe(200);
  await page.goto(`/leads/${fresh}#next`);
  const n = page.locator("#next");
  await n.getByRole("button", { name: "Write it myself" }).click();
  await expect(async () => {
    await n.getByRole("textbox").fill("Faisal bhai, fee 5 dollar hai, wapas mil jati hai.");
    await expect(n.getByRole("button", { name: "Send now" })).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await n.getByRole("button", { name: "Send now" }).click();
  await expect(page.getByText("Sent from your WhatsApp number.")).toBeVisible();
  await openActivity(page); // WhatsApp messages sit in the Activity box
  await expect(page.locator("#whatsapp").getByText("Faisal bhai, fee 5 dollar hai, wapas mil jati hai.")).toBeVisible();

  const [{ id: old }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,source,acquired_at)
    values($1,$2,'Owais Old','0300 2220003','923002220003','ig',now()) returning id`, [ws, me]);
  await q(`insert into wa_message(workspace_id,lead_id,number_id,wa_id,direction,type,text,at)
    select $1,$2,id,'wamid.e2e.old.'||extract(epoch from now()),'in','text','purana message',now() - interval '30 hours' from wa_number where phone_number_id = $3`, [ws, old, PID]);
  await page.goto(`/leads/${old}#next`);
  const t = page.locator("#next");
  await expect(t.getByLabel("Blank 1")).toHaveValue("Owais");
  await expect(t.getByText("Salam Owais, card ke baare mein koi sawal ho to batayen.")).toBeVisible();
  await t.getByRole("button", { name: "Send template" }).click();
  await expect(page.getByText("Sent from your WhatsApp number.")).toBeVisible();
  await openActivity(page); // WhatsApp messages sit in the Activity box
  await expect(page.locator("#whatsapp").getByText("Salam Owais, card ke baare mein koi sawal ho to batayen.")).toBeVisible();
});

test("Settings lets this computer choose WhatsApp Web or the desktop app", async ({ page }) => {
  await page.goto("/settings#whatsapp");
  const s = page.locator("#tile-settings-whatsapp");
  const group = s.getByRole("radiogroup", { name: "Open WhatsApp in" });
  await expect(group.getByLabel("WhatsApp Web")).toBeChecked();
  await group.getByRole("radio", { name: "WhatsApp Desktop app" }).check();
  expect(await page.evaluate(() => localStorage.getItem("wa-target"))).toBe("desktop");
  await group.getByRole("radio", { name: "WhatsApp Web" }).check();
  expect(await page.evaluate(() => localStorage.getItem("wa-target"))).toBe("web");
});

/** Opens the lead's Activity box unless it is already open (the page remembers the last open box). */
async function openActivity(page: import("@playwright/test").Page) {
  const b = page.getByRole("button", { name: /^Activity/ });
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
}
