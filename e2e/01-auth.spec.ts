import { expect, test } from "@playwright/test";
import { BEN, OWNER, register, signIn } from "./helpers";
import { q } from "./db";
import { E2E } from "../playwright.config";

test.describe.configure({ mode: "serial" });

test("landing page shows the live feed and the job/lead lens", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (m) => { if (/Content.Security.Policy/i.test(m.text())) blocked.push(m.text()); });
  const res = await page.goto("/");
  // Scripts need this request's nonce; nothing inline-only is allowed, and the page still runs (the lens toggle below is React).
  const csp = res?.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every hiring post is two opportunities.");
  const reader = page.locator(".reader");
  await expect(reader.getByText("Community Manager").first()).toBeVisible();
  await expect(reader.getByText(/Save it, get a tailored CV/).first()).toBeVisible();
  await page.getByRole("radio", { name: "a lead for me" }).click();
  await expect(reader.getByText(/Building a marketing team/).first()).toBeVisible();
  expect(blocked).toEqual([]);
  // Every page gets its own policy and nonce, and Next puts that nonce on its scripts.
  for (const path of ["/welcome", "/login", "/register", "/privacy", "/leads"]) {
    const r = await page.request.get(path);
    const h = r.headers()["content-security-policy"] ?? "";
    const nonce = h.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce, path).toBeTruthy();
    expect(h, path).not.toBe(csp);
    expect(await r.text(), path).toContain(`nonce="${nonce}"`);
  }
  expect((await page.request.get("/api/auth/ok")).headers()["content-security-policy"]).toContain("default-src 'none'");
});

test("sign-up validates before sending", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("X");
  await page.getByLabel("Email").fill("x@e2e.test");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await expect(page.getByText(/more characters/)).toBeVisible();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/register/);
});

test("owner signs up, onboards into Clients, and claims the admin panel with the setup code", async ({ page }) => {
  await register(page, OWNER);
  await page.getByRole("radio", { name: /Find clients/ }).check();
  await page.getByLabel("Workspace name").fill("Olivia Agency");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /Today, Olivia/ })).toBeVisible();
  await expect(page.getByText("Start with your first leads")).toBeVisible();
  // No email provider here, so OWNER_EMAIL is unproven: typing it at sign-up must not grant admin.
  await expect(page.locator("nav.side").getByRole("link", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin-claim");
  await page.getByLabel("Setup code").fill("not-the-code");
  await page.getByRole("button", { name: "Make me admin" }).click();
  await expect(page.locator("p.err")).toHaveText("That setup code is wrong.");
  await page.getByLabel("Setup code").fill(E2E.claim);
  await page.getByRole("button", { name: "Make me admin" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/");
  await expect(page.locator("nav.side").getByRole("link", { name: "Admin" })).toBeVisible();
  const [u] = await q<{ platform_role: string }>(`select platform_role from "user" where email = $1`, [OWNER.email]);
  expect(u.platform_role).toBe("admin");
  await page.context().storageState({ path: "e2e/.owner.json" });
});

test("a second person signs up into Work mode and lands on the career profile", async ({ page }) => {
  await register(page, BEN);
  await page.getByRole("radio", { name: /Find work/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/profile\?welcome=1/);
  await expect(page.getByRole("heading", { name: "Career profile" })).toBeVisible();
  await expect(page.locator("nav.side").getByRole("link", { name: "Admin" })).toHaveCount(0);
  // The owner already claimed admin, so the setup page is gone, even for someone who would know the code.
  await page.goto("/admin-claim");
  await expect(page.getByRole("heading", { name: "We could not find that page" })).toBeVisible();
  await page.context().storageState({ path: "e2e/.ben.json" });
});

test("wrong password is refused with a plain message; the right one works", async ({ page }) => {
  await signIn(page, { email: BEN.email, password: "Wrong-pass-0000" });
  await expect(page.locator("p.err")).toHaveText("Email or password is incorrect.");
  await signIn(page, BEN);
  await expect(page.getByRole("heading", { name: /Today, Ben/ })).toBeVisible();
});

test("a regular user gets a 404 at /admin; signed-out visitors are sent to sign in", async ({ browser }) => {
  const ben = await browser.newContext({ storageState: "e2e/.ben.json" });
  const p = await ben.newPage();
  const res = await p.goto("/admin");
  expect(res?.status()).toBe(404);
  await ben.close();
  const anon = await browser.newContext();
  const a = await anon.newPage();
  await a.goto("/leads");
  await expect(a).toHaveURL(/\/login/);
  await anon.close();
});

test("forgot password says honestly when email is not configured", async ({ page }) => {
  await page.goto("/forgot-password");
  await expect(page.getByText(/Email sending is not set up/)).toBeVisible();
});
