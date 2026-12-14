import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test.describe.configure({ mode: "serial" });
test.use({ storageState: "e2e/.owner.json" });

test("settings: what we sell feeds the fit score", async ({ page }) => {
  await page.goto("/settings");
  await page.getByLabel("What you sell, comma separated").fill("community, marketing");
  await page.getByRole("button", { name: "Save workspace" }).click();
  await expect(page.getByText("Saved.").first()).toBeVisible();
});

test("discover ranks hiring companies and adds one as a scored lead", async ({ page }) => {
  await page.goto("/discover");
  const nebula = page.locator(".co").filter({ hasText: "Nebula Labs" });
  await expect(nebula).toContainText("3 open roles");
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
  await page.getByRole("radio", { name: "Spoke to lead" }).check();
  await page.getByRole("button", { name: "Save result" }).click();
  await expect(page.locator(".tl")).toContainText("Spoke to lead (call)");
  await expect(page.locator(".pill.warn, .pill.crit").first()).toContainText(/24H follow-up|follow-up/);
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

  const rows = page.locator("tbody tr").filter({ hasText: /Sara Buyer|Nebula Labs/ });
  for (const name of ["Sara Buyer", "Nebula Labs"]) await page.getByRole("checkbox", { name: new RegExp(`^Select .*${name}`) }).first().check();
  const bar = page.getByRole("region", { name: "Bulk actions" });
  await expect(bar).toContainText("2 selected");
  await bar.getByLabel("Assign selected to").selectOption({ label: "Unassigned" });
  await bar.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByText("2 updated.").first()).toBeVisible();
  for (const sel of await rows.getByLabel("Owner").all()) await expect(sel.locator("option:checked")).toHaveText("Unassigned");
  await bar.getByRole("button", { name: "Close" }).click();
  await expect(bar).toBeHidden();
  await page.getByRole("link", { name: /^Unassigned/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);

  // Hand them back, so later specs find Olivia's leads where they left them.
  await page.getByRole("checkbox", { name: "Select all shown" }).check();
  await bar.getByLabel("Assign selected to").selectOption({ label: "Olivia Owner" });
  await bar.getByRole("button", { name: "Assign" }).click();
  await expect(bar.getByText("2 updated.")).toBeVisible();
  await page.goto("/leads");
  for (const sel of await rows.getByLabel("Owner").all()) await expect(sel.locator("option:checked")).toHaveText("Olivia Owner");
  await page.getByRole("button", { name: /Columns .*of \d+ columns/ }).click();
  await page.getByRole("group", { name: "Columns" }).getByRole("button", { name: "Reset" }).click();
});
