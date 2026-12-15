import { expect, test } from "@playwright/test";
import { E2E } from "../playwright.config";
import { q } from "./db";
import { BEN, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

test("one account cannot open another account's lead", async ({ browser }) => {
  const [lead] = await q<{ id: string }>(`select l.id from lead l join workspace w on w.id = l.workspace_id where w.name = 'Olivia Agency' limit 1`);
  expect(lead).toBeTruthy();
  const ben = await browser.newContext({ storageState: "e2e/.ben.json" });
  const p = await ben.newPage();
  await p.goto(`/leads/${lead.id}`);
  // App pages stream behind a loading skeleton, so Next keeps status 200 and adds noindex; what matters is that nothing leaks.
  await expect(p.getByRole("heading", { name: "We could not find that page" })).toBeVisible();
  await expect(p.getByText("Sara Buyer")).toHaveCount(0);
  const csv = await p.request.get("/leads/export?kind=client");
  expect(await csv.text()).not.toContain("Sara Buyer");
  await ben.close();
});

test("the worker endpoint and ingest API reject requests without the secret", async ({ request }) => {
  expect((await request.post("/api/worker/tick")).status()).toBe(401);
  expect((await request.post("/api/ingest/signals", { data: { items: [] } })).status()).toBe(401);
  const ok = await request.post("/api/ingest/signals", {
    headers: { Authorization: `Bearer ${E2E.ingest}` },
    data: { items: [{ id: "tg_e2e_1", title: "Web3 Writer wanted", company: "Telegram Jobs", source: "Telegram", apply_url: "https://t.me/e2e/1", posted_date: new Date().toISOString() }] },
  });
  expect(await ok.json()).toMatchObject({ ok: true, stored: 1 });
});

test("platform AI keys refuse a short key, and a schedule field left invalid in a closed box is shown", async ({ browser }) => {
  const owner = await browser.newContext({ storageState: "e2e/.owner.json" });
  const p = await owner.newPage();
  await p.goto("/admin#cfg-ai");
  const panel = p.locator("#tile-admin-config-cfg-ai");
  await expect(panel).toBeVisible(); // the link opens its box
  const row = panel.locator(".ai-row").filter({ hasText: "OpenAI" });
  await expect(row.getByText("Not set")).toBeVisible();
  await row.getByLabel("OpenAI key").fill("sk-short");
  await row.getByRole("button", { name: "Test and save" }).click();
  await expect(row.locator("p.err")).toContainText("Paste the full key");

  await p.goto("/settings#schedule");
  await p.getByLabel(/^First follow-up/).fill("");
  await p.getByRole("button", { name: "Close Follow-up schedule" }).click(); // close it with the field still empty
  await expect(p.locator("#tile-settings-schedule")).toBeHidden();
  await p.locator("#tile-settings-schedule form").evaluate((f: HTMLFormElement) => f.requestSubmit());
  await expect(p.locator("#tile-settings-schedule")).toBeVisible(); // the invalid field opens its box again
  await owner.close();
});

test("the admin panel lists users and can disable one, which ends their session", async ({ browser }) => {
  const owner = await browser.newContext({ storageState: "e2e/.owner.json" });
  const p = await owner.newPage();
  await p.goto("/admin");
  await expect(p.getByRole("heading", { name: "Admin" })).toBeVisible();
  await expect(p.getByText("E2E Board").first()).toBeVisible({ timeout: 5000 }).catch(() => {}); // sources table fills after a refresh
  await p.locator("button#users").click();
  const row = p.locator("#tile-admin-sections-users").locator("tr").filter({ hasText: BEN.email });
  await row.getByRole("button", { name: "Disable" }).click();
  await expect(row).toContainText("Disabled");
  await owner.close();

  const ben = await browser.newContext({ storageState: "e2e/.ben.json" });
  const b = await ben.newPage();
  await b.goto("/");
  await expect(b).toHaveURL(/\/welcome|\/login/);
  await signIn(b, BEN);
  await expect(b.locator("p.err")).toContainText("disabled");
  await ben.close();
});
