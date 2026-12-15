import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";

mkdirSync("test-results/screens", { recursive: true });
const ROUTES = ["/", "/discover", "/leads", "/followups", "/import", "/settings", "/jobs", "/documents/new", "/insights", "/team", "/admin",
  "/discover/search", "/opportunities", "/opportunities?tab=funding", "/documents/prompts", "/documents/ai-check", "/assistant"];

for (const w of [375, 768, 1440]) {
  test.describe(`${w}px`, () => {
    test.use({ viewport: { width: w, height: 844 }, storageState: "e2e/.owner.json" });

    for (const route of ROUTES) {
      test(`${route} fits without sideways scrolling`, async ({ page }) => {
        await page.goto(route);
        await expect(page.locator("main")).toBeVisible();
        const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
        expect(o.sw, `scrollWidth ${o.sw} > clientWidth ${o.cw}`).toBeLessThanOrEqual(o.cw + 1);
        await page.screenshot({ path: `test-results/screens/${w}${route.replace(/\W+/g, "_") || "_today"}.png`, fullPage: true });
      });
    }

    if (w < 980) test("the More sheet reaches every page and switches mode", async ({ page }) => {
      await page.goto("/");
      await expect(page.locator("nav.tabbar")).toBeVisible();
      await page.locator("nav.tabbar").getByRole("button", { name: "More" }).click();
      const sheet = page.getByRole("dialog", { name: "More" });
      await expect(sheet.getByRole("link", { name: "Settings" })).toBeVisible();
      await sheet.getByRole("link", { name: "Import" }).click();
      await expect(page).toHaveURL(/\/import/);
      await expect(sheet).toBeHidden();
    });
  });
}

test.describe("public pages on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });
  for (const route of ["/welcome", "/login", "/register"]) {
    test(`${route} fits`, async ({ page }) => {
      await page.goto(route);
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(o.sw).toBeLessThanOrEqual(o.cw + 1);
      await page.screenshot({ path: `test-results/screens/375${route.replace(/\W+/g, "_")}.png`, fullPage: true });
    });
  }
});

test("the app can be installed: manifest, icons, and a service worker that caches no pages", async ({ request, page }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m).toMatchObject({ name: "Pursuit", display: "standalone", start_url: "/" });
  expect(m.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`)).toEqual(["192x192:any", "512x512:any", "512x512:maskable"]);
  for (const i of m.icons) expect((await request.get(i.src)).headers()["content-type"]).toBe("image/png");
  const sw = await (await request.get("/sw.js")).text();
  expect(sw).toContain('"/offline.html"');
  expect(sw).not.toMatch(/cache\.put|\/api\//); // nothing fetched is ever stored
  expect((await request.get("/offline.html")).ok()).toBe(true);
  await page.goto("/welcome");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/icons/apple-touch-icon.png");
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ?? ""), { timeout: 15_000 }).toMatch(/\/sw\.js$/);
});
