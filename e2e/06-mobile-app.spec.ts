import { expect, test } from "@playwright/test";

test.use({ storageState: "e2e/.owner.json" });

test("Settings has a Mobile app tile with a QR code and phone steps on a computer", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: /Mobile app/ }).click();
  await expect(page.getByAltText(/QR code for http/)).toBeVisible();
  await expect(page.getByText("Install app", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("Add to Home Screen").first()).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: /Copy link/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Link copied." })).toBeVisible();
  await page.screenshot({ path: "test-results/screens/mobile-app-1440.png", fullPage: true });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
  test("shows the add-to-home-screen steps instead of a QR code", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: /Mobile app/ }).click();
    await expect(page.getByText("Add to your home screen")).toBeVisible();
    await expect(page.getByAltText(/QR code/)).toHaveCount(0);
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/screens/mobile-app-375.png", fullPage: true });
  });
});
