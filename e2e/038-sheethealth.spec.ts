import { expect, test } from "@playwright/test";
import { q } from "./db";
import { E2E } from "../playwright.config";

test.describe.configure({ mode: "serial" });
test.use({ storageState: "e2e/.owner.json" });

const SHOTS = process.env.SHOT_DIR;
let connId = "";

test.beforeAll(async () => {
  const [ws] = await q<{ id: string }>(`select w.id from workspace w join "user" u on u.id = w.owner_user_id where u.email = $1 limit 1`, [E2E.owner]);
  const [c] = await q<{ id: string }>(`insert into spreadsheet_connection (workspace_id, spreadsheet_id, title, healthy, last_error)
    values ($1, 'E2EHEALTHSHEETxxxxxxxxxx', 'Card leads', false, 'Sheet is not shared with the service account') returning id`, [ws.id]);
  connId = c.id;
  await q(`insert into worksheet_mapping (connection_id, sheet_gid, sheet_title, enabled, confirmed_at) values ($1, '0', 'Leads', true, now())`, [connId]);
  await q(`insert into sync_job (connection_id, trigger, status, error, finished_at) values ($1, 'cron', 'failed', 'Sheet is not shared with the service account', now())`, [connId]);
  await q(`insert into sync_conflict (connection_id, field, sheet_value) values ($1, 'unmapped_owner', 'Sam')`, [connId]);
});

test.afterAll(async () => { if (connId) await q(`delete from spreadsheet_connection where id = $1`, [connId]); });

test("Today warns the manager about a broken sheet and unmatched owner names", async ({ page, context }) => {
  await context.addCookies([{ name: "pursuit_mode", value: "clients", url: E2E.base }]);
  await page.goto("/");
  const box = page.getByRole("region", { name: "Google Sheets status" });
  await expect(box).toContainText("Card leads");
  await expect(box).toContainText("Needs attention");
  await expect(box).toContainText("not shared with the service account");
  await expect(box).toContainText("1 owner name matches no teammate");
  if (SHOTS) {
    await box.screenshot({ path: `${SHOTS}/today-desktop.png` });
    await page.setViewportSize({ width: 375, height: 800 });
    await box.screenshot({ path: `${SHOTS}/today-375.png` });
  }
  await box.getByRole("link", { name: /Open Sheets/ }).click();
  await expect(page).toHaveURL(new RegExp(`/integrations#sheet-${connId}`));
});

test("once the sheet recovers, only the owner-name note stays", async ({ page, context }) => {
  await q(`update spreadsheet_connection set healthy = true, last_error = null where id = $1`, [connId]);
  await q(`insert into sync_job (connection_id, trigger, status, finished_at) values ($1, 'cron', 'success', now())`, [connId]);
  await context.addCookies([{ name: "pursuit_mode", value: "clients", url: E2E.base }]);
  await page.goto("/");
  const box = page.getByRole("region", { name: "Google Sheets status" });
  await expect(box).not.toContainText("Needs attention");
  await expect(box.getByRole("link", { name: /Match names/ })).toHaveAttribute("href", "/integrations#owners");
});

test("the admin panel shows each workspace's sheet health", async ({ page }) => {
  await q(`insert into sync_job (connection_id, trigger, status, error, finished_at) values ($1, 'cron', 'failed', 'Rate limited by Google', now() + interval '1 second')`, [connId]);
  await page.goto("/admin");
  await page.getByRole("button", { name: /^Workspaces/ }).click();
  const table = page.locator("#tile-admin-sections-workspaces");
  await expect(table.getByRole("columnheader", { name: "Sheet health" })).toBeVisible();
  await expect(table).toContainText("Card leads");
  await expect(table).toContainText("Needs attention");
  await expect(table).toContainText("1 owner name unmatched");
  if (SHOTS) await table.screenshot({ path: `${SHOTS}/admin.png` });
});
