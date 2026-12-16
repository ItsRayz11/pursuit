import { expect, test } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

test.describe.configure({ mode: "serial" });
test.use({ storageState: "e2e/.ben.json" });

test("jobs feed searches and saves a job as an application", async ({ page }) => {
  await page.goto("/jobs");
  await expect(page.getByRole("heading", { name: "Jobs" })).toBeVisible();
  await page.getByLabel("Role, skill or company").fill("solidity");
  await page.getByRole("button", { name: "Search" }).click();
  const card = page.locator(".job").filter({ hasText: "Senior Solidity Engineer" });
  await expect(card).toBeVisible();
  await expect(page.locator(".job")).toHaveCount(1);
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("link", { name: "Saved" })).toBeVisible();

  await page.goto("/applications");
  const row = page.locator("tbody tr").filter({ hasText: "Senior Solidity Engineer" });
  await expect(row).toContainText("Orbit Finance");
  await expect(row).toContainText("Saved");
  await expect(row.locator("td").nth(1)).toHaveText("Saved");
});

test("the application detail uses job-search words and offers the apply kit", async ({ page }) => {
  await page.goto("/applications");
  await page.evaluate(() => { document.cookie = "leadview=page; path=/"; });
  await page.locator("tbody tr").filter({ hasText: "Senior Solidity Engineer" }).getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Senior Solidity Engineer" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Apply kit" })).toBeVisible();
  await expect(page.locator("select[name=status] option")).toContainText(["Saved", "Applied", "Interviewing", "Final round", "Withdrawn"]);
  await page.getByRole("button", { name: "Log result" }).first().click();
  await page.getByRole("tab", { name: "Lead status" }).click();
  await expect(page.locator("select[name=choice] option")).toContainText(["Applied", "Interviewing", "Final round", "Offer accepted", "Rejected"]);
});

test("career profile saves and survives a reload", async ({ page }) => {
  await page.goto("/profile");
  await page.getByLabel("Full name").fill("Ben Seeker");
  await page.getByLabel("Role you want next").fill("Community Manager");
  await page.getByRole("button", { name: "Add a skill" }).click();
  await page.locator(".repeat-item").last().getByLabel("Skill", { exact: true }).fill("Discord");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  await page.reload();
  await expect(page.getByLabel("Full name")).toHaveValue("Ben Seeker");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "New jobs for you" })).toBeVisible();
  await expect(page.locator(".list").getByText("Community Manager")).toBeVisible();
});

test("the apply kit explains what to do when no AI key exists, instead of inventing text", async ({ page }) => {
  await page.goto("/jobs");
  await page.locator(".job").filter({ hasText: "Community Manager" }).getByRole("link", { name: "Community Manager" }).click();
  await page.getByRole("link", { name: "Apply kit" }).click();
  await expect(page.getByText(/No AI key is set up/).first()).toBeVisible();
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.locator("p.err")).toContainText("No AI key is set up yet");
});

test("imports a CSV of applications, skipping duplicates", async ({ page }) => {
  mkdirSync("test-results", { recursive: true });
  const file = "test-results/apps.csv";
  writeFileSync(file, "﻿Company;Position;Status;Job Link\nAcme;Designer;Applied;https://acme.com/jobs/1\nAcme;Designer;Applied;https://acme.com/jobs/1\nBeta Co;Writer;Interview;\n;;;\n");
  await page.goto("/import?kind=application");
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByText(/3 rows, 4 columns/)).toBeVisible();
  await page.getByRole("button", { name: /Import 3 applications/ }).click();
  const report = page.getByRole("status").filter({ hasText: "Import finished" });
  await expect(report).toContainText("Added2");
  await expect(report).toContainText("Already there1");
  await page.goto("/applications?seg=interested");
  await expect(page.locator("tbody")).toContainText("Writer");
});
