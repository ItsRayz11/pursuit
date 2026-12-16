import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { q } from "./db";

test.describe.configure({ mode: "serial" });
test.use({ storageState: "e2e/.owner.json" });

test("settings: what we sell feeds the fit score", async ({ page }) => {
  await page.goto("/settings#workspace");
  await page.getByLabel(/^What you sell/).fill("community, marketing");
  await page.getByRole("button", { name: "Save workspace" }).click();
  await expect(page.getByText("Saved.").first()).toBeVisible();
});

test("discover ranks hiring companies and adds one as a scored lead", async ({ page }) => {
  await page.goto("/discover");
  const nebula = page.locator(".co").filter({ hasText: "Nebula Labs" });
  await expect(nebula.locator("dt", { hasText: "Open roles" }).locator("+ dd")).toHaveText("3");
  const score = Number(await nebula.locator(".score b").textContent());
  expect(score).toBeGreaterThan(50);
  await expect(page.locator(".co").first()).toContainText("Nebula Labs"); // most fresh roles first
  await nebula.getByRole("button", { name: "Add as lead" }).click();
  await expect(nebula.getByRole("link", { name: "In your leads" })).toBeVisible();

  await page.goto("/leads");
  const row = page.locator("tbody tr").filter({ hasText: "Nebula Labs" });
  await expect(row.locator("[class*=tier-]")).toContainText(/A|B/);
});

test("adds a lead by hand, logs a reached call, and a follow-up is scheduled", async ({ page }) => {
  await page.goto("/leads/new");
  await page.getByLabel("Name").fill("Sara Buyer");
  await page.getByLabel("Phone or WhatsApp").fill("+923001234567");
  await page.getByLabel("Company").fill("Delta Corp");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { name: "Sara Buyer" })).toBeVisible();
  await page.getByRole("button", { name: /Log result/ }).first().click();
  await page.getByRole("radio", { name: "Call", exact: true }).check();
  await expect(page.getByRole("link", { name: /^Call/ }).first()).toHaveAttribute("href", "tel:+923001234567"); // direct call next to it
  await page.getByLabel(/What they said/).fill("Wants a call next week");
  const panel = page.getByRole("region", { name: /Log result for/ });
  await panel.getByLabel("Result").selectOption({ label: "Picked up" });
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.locator(".ok-msg")).toHaveText("Saved."); // the panel stays open for the next entry
  await page.getByRole("button", { name: /Activity/ }).click();
  await expect(page.locator("#tile-lead-lead-activity ul.tl")).toContainText("Picked up (call)");
  await expect(page.locator(".pill.warn, .pill.crit").first()).toContainText(/24H follow-up|follow-up/);

  // A reply with no result is still saved.
  await panel.getByLabel(/What they said/).fill("Send me the rates on WhatsApp");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#tile-lead-lead-activity ul.tl")).toContainText("Call: Send me the rates on WhatsApp");

  // Lead status: a final status with a reason closes it; an open status reopens it.
  await panel.getByRole("tab", { name: "Lead status" }).click();
  await panel.getByLabel("Lead status").selectOption({ label: "Low quality / invalid lead" });
  await panel.getByLabel("Reason").fill("Fake number");
  await panel.getByRole("button", { name: "Save status" }).click();
  await expect(page.locator(".pill.ok").first()).toContainText("Closed: Invalid lead");
  await panel.getByLabel("Lead status").selectOption({ label: "Interested" });
  await panel.getByRole("button", { name: "Save status" }).click();
  await expect(page.locator(".pill.ok", { hasText: "Closed" })).toHaveCount(0);
  await expect(page.locator(".pill.acc").first()).toContainText("Interested");
});

test("a duplicate phone is caught before saving", async ({ page }) => {
  await page.goto("/leads/new");
  await page.getByLabel("Name").fill("Sara Again");
  await page.getByLabel("Phone or WhatsApp").fill("+92 300 1234567");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.locator("p.err")).toContainText("already exists");
});

test("exports the lead list as CSV", async ({ page }) => {
  await page.goto("/leads");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export CSV" }).click()]);
  const text = readFileSync((await dl.path())!, "utf8");
  expect(text).toContain("Name,Company,Role,Email,Phone");
  expect(text).toContain("Sara Buyer");
  expect(text).toContain("Nebula Labs");
});

test("switching mode changes the navigation and Today", async ({ page }) => {
  await page.goto("/");
  await page.locator("nav.side").getByRole("radio", { name: "Find work" }).click();
  await expect(page.locator("nav.side").getByRole("link", { name: "Jobs" })).toBeVisible();
  await expect(page.getByText("Three steps to a steady job search")).toBeVisible();
  await page.locator("nav.side").getByRole("radio", { name: "Find clients" }).click();
  await expect(page.locator("nav.side").getByRole("link", { name: "Discover" })).toBeVisible();
});

test("each today tile opens a list with the same count", async ({ page }) => {
  for (const label of ["Contacted today", "Converted today", "Closed or dropped"]) {
    await page.goto("/");
    const tile = page.locator("main a.metric").filter({ hasText: label });
    const n = Number(await tile.locator(".v").textContent());
    await tile.click();
    await expect(page).toHaveURL(/seg=(contacted|converted|closed)_today/);
    await expect(page.locator(".seg a.on .c")).toHaveText(String(n));
    if (label === "Contacted today") await expect(page.locator("tbody tr").filter({ hasText: "Sara Buyer" })).toHaveCount(1);
  }
});

// If the leads-table test stops halfway, hand its two leads back to Olivia so later specs find them where they expect.
test.afterEach(async ({}, info) => {
  if (!info.title.startsWith("leads table") || info.status === info.expectedStatus) return;
  await q(`update lead l set owner_id = m.id from workspace_member m
           where m.workspace_id = l.workspace_id and m.display_name = 'Olivia Owner' and l.name in ('Sara Buyer', 'Nebula Labs')`);
});

test("leads table: choose columns (kept after reload) and assign several leads at once", async ({ page }) => {
  await page.goto("/leads");
  const phoneHead = page.locator("thead th[data-col=phone]");
  await expect(phoneHead).toBeHidden();
  await page.getByRole("button", { name: /Columns .*of \d+ columns/ }).click();
  await page.getByRole("group", { name: "Columns" }).getByRole("checkbox", { name: "Phone" }).check();
  await page.getByRole("group", { name: "Columns" }).getByRole("checkbox", { name: "Source" }).uncheck();
  await expect(phoneHead).toBeVisible();
  await expect(page.locator("thead th[data-col=source]")).toBeHidden();
  await page.reload();
  await expect(phoneHead).toBeVisible();
  await expect(page.locator("thead th[data-col=source]")).toBeHidden();
  // The server draws the saved columns itself (cookie), so the page does not jump after loading.
  const html = await (await page.request.get("/leads")).text();
  expect(html).toMatch(/data-hide="[^"]*source[^"]*"/);
  expect(html).not.toMatch(/data-hide="[^"]*phone[^"]*"/);

  const bar = page.getByRole("region", { name: "Bulk actions" });
  const all = page.getByRole("checkbox", { name: "Select all shown" });
  // One of two ticked: "select all" shows a partial selection; moving to another list clears it.
  await page.getByRole("checkbox", { name: /^Select .*Sara Buyer/ }).check();
  await expect(all).not.toBeChecked();
  expect(await all.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);
  await page.getByRole("link", { name: /^Active/ }).click();
  await expect(page).toHaveURL(/seg=active/);
  await expect(bar).toBeHidden();
  await page.goto("/leads");

  const rows = page.locator("tbody tr").filter({ hasText: /Sara Buyer|Nebula Labs/ });
  for (const name of ["Sara Buyer", "Nebula Labs"]) await page.getByRole("checkbox", { name: new RegExp(`^Select .*${name}`) }).first().check();
  await expect(all).toBeChecked();
  await expect(bar).toContainText("2 selected");
  await bar.getByLabel("Assign selected to").selectOption({ label: "Unassigned" });
  await bar.getByRole("button", { name: "Assign" }).click();
  await expect(bar.getByText("2 updated.")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Assign" })).toBeHidden(); // nothing left to assign until a new selection
  for (const sel of await rows.getByLabel("Owner").all()) await expect(sel.locator("option:checked")).toHaveText("Unassigned");
  await bar.getByRole("button", { name: "Close" }).click();
  await expect(bar).toBeHidden();
  await page.getByRole("link", { name: /^Unassigned/ }).click();
  await expect(page).toHaveURL(/seg=unassigned/);
  await expect(page.locator("tbody tr")).toHaveCount(2);

  // Hand them back, so later specs find Olivia's leads where they left them.
  await all.check();
  await bar.getByLabel("Assign selected to").selectOption({ label: "Olivia Owner" });
  await bar.getByRole("button", { name: "Assign" }).click();
  await expect(bar.getByText("2 updated.")).toBeVisible();
  await page.goto("/leads");
  for (const sel of await rows.getByLabel("Owner").all()) await expect(sel.locator("option:checked")).toHaveText("Olivia Owner");
  await page.getByRole("button", { name: /Columns .*of \d+ columns/ }).click();
  await page.getByRole("group", { name: "Columns" }).getByRole("button", { name: "Reset" }).click();
});
