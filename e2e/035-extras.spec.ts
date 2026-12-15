import { expect, test } from "@playwright/test";

// Pages ported from Leads-Gen and web3-career-hub. The e2e server has no AI or data keys, so nothing here reaches an outside
// service: every AI or paid path must explain what is missing instead of inventing a result.
test.describe.configure({ mode: "serial" });

test.describe("work mode extras", () => {
  test.use({ storageState: "e2e/.ben.json" });

  test("opportunities lists collaboration posts from the feed and tracks a curated grant", async ({ page }) => {
    await page.goto("/opportunities");
    await expect(page.locator(".job").filter({ hasText: "Community Manager" }).first()).toBeVisible();

    await page.getByRole("link", { name: "Grants and scholarships" }).click();
    await page.getByLabel("Search").fill("Gitcoin");
    await page.getByRole("button", { name: "Search" }).click();
    const card = page.locator(".co").filter({ hasText: "Gitcoin Grants" });
    await expect(card).toContainText("Deadline");
    await card.getByRole("button", { name: "Track" }).click();
    await expect(card.getByRole("link", { name: "Tracking" })).toBeVisible();
    await page.goto("/applications");
    await expect(page.getByText("Gitcoin Grants").first()).toBeVisible();
  });

  test("the prompt library hands a style to the writer", async ({ page }) => {
    await page.goto("/documents/prompts");
    await page.locator("li").filter({ hasText: "Human Cover Letter" }).getByRole("link", { name: "Use in writer" }).click();
    await expect(page.getByLabel("Style (optional)")).toHaveValue("human-cover-letter");
    await expect(page.getByLabel("Tone")).toHaveValue("conversational");
  });

  test("the AI writing check and the assistant explain a missing key", async ({ page }) => {
    await page.goto("/documents/ai-check");
    await page.getByRole("textbox").fill("I am writing to express my interest. I am passionate about leveraging synergy in a fast-paced, dynamic environment every day.");
    await page.getByRole("button", { name: "Check" }).click();
    await expect(page.locator("p.err")).toContainText("No AI key is set up yet");

    await page.goto("/assistant");
    await page.getByLabel("Message").fill("How do I prepare for an interview?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator("p.err")).toContainText("No AI key is set up yet");
    await expect(page.locator(".bubble.user")).toContainText("prepare for an interview");
  });

  test("LinkedIn import explains a missing key and changes nothing", async ({ page }) => {
    await page.goto("/profile");
    await page.getByRole("button", { name: "Import from LinkedIn" }).click();
    await page.getByLabel("Your LinkedIn profile text").fill("Ben Seeker\nCommunity Manager at Orbit\n".repeat(8));
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.locator(".err").first()).toContainText("No AI key is set up yet");
  });
});

test.describe("clients mode extras", () => {
  test.use({ storageState: "e2e/.owner.json" });

  test("web search shows which sources need a key", async ({ page }) => {
    await page.goto("/discover");
    await page.getByRole("link", { name: "Search the web" }).click();
    await expect(page).toHaveURL(/\/discover\/search/);
    await expect(page.getByRole("checkbox", { name: "Hacker News" })).toBeEnabled();
    await expect(page.getByRole("checkbox", { name: /^Google Maps, no website \(Serper\)/ })).toBeDisabled();
    await expect(page.getByRole("checkbox", { name: /AI web search/ })).toBeDisabled();
  });

  test("a data key is saved encrypted and shown only by its first and last characters", async ({ page }) => {
    await page.goto("/settings#data-keys");
    await expect(page.locator("#tile-settings-data-keys")).toBeVisible(); // the link opens its box
    const row = page.locator(".data-row").filter({ hasText: "Hunter" });
    await row.getByLabel("Hunter key").fill("hunter-test-key-12345678");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row.locator("code")).toHaveText("hunter••••5678");
    await expect(page.locator("body")).not.toContainText("hunter-test-key-12345678");
    // Delete asks first; keeping it changes nothing.
    await row.getByRole("button", { name: "Delete" }).click();
    await row.getByRole("button", { name: "Keep it" }).click();
    await expect(row.locator("code")).toHaveText("hunter••••5678");
    await row.getByRole("button", { name: "Delete" }).click();
    await row.getByRole("button", { name: "Yes, delete" }).click();
    await expect(row.getByLabel("Hunter key")).toBeVisible();
  });

  test("find contacts says how to find the company website first", async ({ page }) => {
    await page.goto("/leads");
    await page.locator("tbody tr").filter({ hasText: "Sara Buyer" }).getByRole("link").first().click();
    await page.getByRole("button", { name: /^Contacts/ }).click();
    await page.getByRole("button", { name: "Find contacts" }).click();
    // Delta Corp has no website and no search key is connected, so it says how to get one.
    await expect(page.locator("p.err")).toContainText("No website found for “Delta Corp”");
  });
});
