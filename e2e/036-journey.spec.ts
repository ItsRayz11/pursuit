import { expect, test } from "@playwright/test";
import { q } from "./db";
import { OWNER } from "./helpers";

test.describe.configure({ mode: "serial" });
test.use({ storageState: "e2e/.owner.json" });

const SHOTS = process.env.JOURNEY_SHOTS; // folder for screenshots, only when someone wants to look
let ws = "", me = "", quiet = "", plain = "";

test.beforeAll(async () => {
  [{ ws, me }] = await q<{ ws: string; me: string }>(`select m.workspace_id ws, m.id me from workspace_member m join "user" u on u.id = m.user_id where u.email = $1`, [OWNER.email]);
  await q(`update workspace set settings = coalesce(settings,'{}'::jsonb) || '{"milestones":true}'::jsonb where id = $1`, [ws]);
  const add = async (name: string, stage: string, now: string, status: string, review: string | null = null) =>
    (await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,company,phone_raw,phone_norm,source,status,stage,now_state,review_note,acquired_at)
      values($1,$2,$3,'Example Media','+9203001234567','923001234567','ig',$4,$5,$6,$7,now() - interval '27 days') returning id`, [ws, me, name, status, stage, now, review]))[0].id;
  quiet = await add("Journey Quiet", "interested", "gone_quiet", "no_response");
  plain = await add("Journey Callfirst With A Rather Long Name For A Phone", "new", "call_first", "new");
  await add("Journey Check", "card_active", "said_no", "interested", "The sheet says “Said no”, but also that they reached “Card active”.");
  for (const [field, from, to, ago] of [["stage", "new", "interested", 26], ["now", "your_turn", "waiting", null], ["now", "waiting", "gone_quiet", 19]] as const)
    await q(`insert into lead_journey(lead_id,workspace_id,field,from_value,to_value,at,source) values($1,$2,$3,$4,$5, now() - ($6::int * interval '1 day'),'sheet')`, [quiet, ws, field, from, to, ago]);
});

test("the list shows how far each lead got and what is happening now", async ({ page }) => {
  await page.goto("/leads?seg=quiet_interested");
  const row = page.getByRole("row", { name: /Journey Quiet/ });
  await expect(row.getByText("Interested", { exact: true })).toBeVisible();
  await expect(row.getByText("Gone quiet", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Journey Callfirst/ })).toHaveCount(0);
  await page.getByRole("link", { name: /^Needs a check/ }).click();
  await expect(page.getByRole("row", { name: /Journey Check/ })).toBeVisible();
});

test("a quiet lead who pays keeps the whole story", async ({ page }) => {
  await page.goto(`/leads/${quiet}`);
  const j = page.locator("section", { has: page.getByRole("heading", { name: "Journey" }) });
  await expect(j.getByRole("listitem")).toHaveCount(4);
  await expect(j.getByText("Date unknown")).toBeVisible();
  await j.getByLabel("Stage: how far they got").selectOption("first_payment");
  await j.getByLabel("Now: what is happening").selectOption("your_turn");
  await j.getByLabel("Reason (optional)").fill("Paid for ads");
  await j.getByRole("button", { name: "Update journey" }).click();
  await expect(j.getByText("27 days after the form · Paid for ads").first()).toBeVisible();
  await expect(j.getByRole("listitem").filter({ hasText: "Gone quiet" })).toBeVisible();
  const [l] = await q<{ status: string; paid: boolean }>(`select status, converted_at is not null paid from lead where id = $1`, [quiet]);
  expect(l).toEqual({ status: "converted", paid: true });
  // Saving the details form must not reset a won lead.
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => (await q<{ status: string }>(`select status from lead where id = $1`, [quiet]))[0].status).toBe("converted");
});

test("said no stops the follow-ups", async ({ page }) => {
  await page.goto(`/leads/${plain}`);
  expect(await page.getByRole("link", { name: /^WhatsApp/ }).getAttribute("href")).toBe("https://wa.me/923001234567");
  await page.getByLabel("Now: what is happening").selectOption("said_no");
  await page.getByRole("button", { name: "Update journey" }).click();
  await expect(page.getByText("Closed: Not interested")).toBeVisible();
});

test("insights show the typical time to each step", async ({ page }) => {
  await page.goto("/insights?period=30d");
  const s = page.locator("section", { has: page.getByRole("heading", { name: "How long it takes" }) });
  await expect(s.getByText("27.0 d")).toBeVisible();
});

for (const [name, width] of [["phone", 375], ["tablet", 768], ["desktop", 1440]] as const)
  test(`fits on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const [k, url] of [["lead", `/leads/${quiet}`], ["list", "/leads?seg=all"], ["insights", "/insights?period=30d"]] as const) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${k} at ${width}`).toBeLessThanOrEqual(0);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${k}-${name}.png`, fullPage: true });
    }
  });
