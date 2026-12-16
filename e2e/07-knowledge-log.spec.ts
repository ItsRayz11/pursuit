import { expect, test } from "@playwright/test";

test.use({ storageState: "e2e/.owner.json" });

test("Settings: the knowledge base takes a text entry and lists it", async ({ page }) => {
  await page.goto("/settings#knowledge");
  await expect(page.getByRole("heading", { name: "Knowledge", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Text entry" }).click();
  await page.getByLabel("Title", { exact: true }).filter({ visible: true }).fill("About Olivia Agency");
  await page.getByLabel("Text", { exact: true }).fill("We run community and KOL campaigns for crypto exchanges. Prices start at $2,000 a month.");
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page.locator(".kb-list")).toContainText("About Olivia Agency");
  await page.getByRole("button", { name: "Delete About Olivia Agency" }).click();
  await expect(page.locator(".kb-list, .kb-empty")).not.toContainText("About Olivia Agency");
});

test("a link to a private address is refused", async ({ page }) => {
  await page.goto("/settings#knowledge");
  await page.getByRole("button", { name: "Website or social link" }).click();
  await page.getByLabel("Address").fill("http://127.0.0.1:3100/");
  await page.getByRole("button", { name: "Add link" }).click();
  await expect(page.locator(".kb-form .err")).toContainText(/not a public website|unusual port/);
});

test("Log result: a custom result can be added, used and removed", async ({ page }) => {
  await page.goto("/settings#log-options");
  await page.getByLabel("New result").fill("Asked for price list");
  await page.getByLabel("For channel").selectOption({ label: "WhatsApp only" });
  await page.getByRole("button", { name: "Add result" }).click();
  await expect(page.locator(".lo")).toContainText("Asked for price list");

  await page.goto("/leads/new");
  await page.getByLabel("Name").fill("Kamran Custom");
  await page.getByLabel("Phone or WhatsApp").fill("+923005550101");
  await page.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByRole("heading", { name: "Kamran Custom" })).toBeVisible();
  await page.getByRole("button", { name: /Log result/ }).first().click();
  await page.getByRole("radio", { name: "WhatsApp", exact: true }).check();
  const panel = page.getByRole("region", { name: /Log result for/ });
  await panel.getByLabel("Result").selectOption({ label: "Asked for price list" });
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.locator(".ok-msg")).toHaveText("Saved.");
  await page.getByRole("button", { name: /Activity/ }).click();
  await expect(page.locator("#tile-lead-lead-activity ul.tl")).toContainText("Asked for price list (WhatsApp)");

  await page.goto("/settings#log-options");
  await page.getByRole("button", { name: "Remove Asked for price list" }).click();
  await expect(page.locator(".lo")).not.toContainText("Asked for price list");
});

test("AI draft opens in place on the lead and asks for a key when there is none", async ({ page }) => {
  await page.goto("/leads");
  // With activation milestones on, the lead's own drafts live in Next message; the list row keeps an AI draft button.
  await page.getByRole("button", { name: "AI draft for Kamran Custom" }).first().click();
  const sheet = page.getByRole("dialog", { name: /AI draft/ });
  await expect(sheet.getByRole("radiogroup", { name: "Channel" })).toBeVisible();
  await sheet.getByRole("button", { name: "Write draft" }).click();
  await expect(sheet.locator(".err")).toBeVisible();
  await expect(page).not.toHaveURL(/documents/);
});

test("Admin: configuration folds, sections are tiles, guides hold the long text", async ({ page }) => {
  await page.goto("/admin");
  const cfg = page.locator("details#config");
  await expect(cfg).toHaveAttribute("open", "");
  await page.locator("button#cfg-google").click();
  const panel = page.locator("#tile-admin-config-cfg-google");
  await expect(panel.getByText("Adds Continue with Google to sign-in.")).toBeVisible();
  await expect(panel.getByText(/authorised redirect URI/)).toBeHidden();
  await panel.getByText("How to set up").click();
  await expect(panel.getByRole("link", { name: /Google Cloud/ })).toBeVisible();
  await cfg.locator("summary").first().click();
  await expect(cfg).not.toHaveAttribute("open", "");
  for (const t of ["Job sources", "Users", "Workspaces", "AI usage", "Recent activity"]) await expect(page.getByRole("button", { name: new RegExp(t) }).first()).toBeVisible();
});
