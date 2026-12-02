import { expect, type Page } from "@playwright/test";
import { E2E } from "../playwright.config";

export const OWNER = { name: "Olivia Owner", email: E2E.owner, password: "Owner-pass-12345!" };
export const BEN = { name: "Ben Seeker", email: "ben@e2e.test", password: "Ben-pass-123456!" };

export async function register(page: Page, u: { name: string; email: string; password: string }) {
  await page.goto("/register");
  await page.getByLabel("Your name").fill(u.name);
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password", { exact: true }).fill(u.password);
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding/);
}

export async function signIn(page: Page, u: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password", { exact: true }).fill(u.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
