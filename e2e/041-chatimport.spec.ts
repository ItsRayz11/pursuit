import { expect, test } from "@playwright/test";
import { makeZip } from "../src/test/makezip";
import { q } from "./db";
import { OWNER } from "./helpers";

// Chats exported from WhatsApp are read in the browser, matched to leads by phone, and saved on the lead. No AI key is needed.
test.use({ storageState: "e2e/.owner.json" });

const shots = process.env.CHATIMPORT_SHOTS;

test("imports WhatsApp chat exports onto the matching leads", async ({ page }) => {
  const [{ ws, me }] = await q<{ ws: string; me: string }>(`select m.workspace_id ws, m.id me from workspace_member m join "user" u on u.id = m.user_id where u.email = $1`, [OWNER.email]);
  await q(`update workspace set settings = coalesce(settings,'{}'::jsonb) || '{"milestones":true}'::jsonb where id = $1`, [ws]);
  const ids: string[] = [];
  for (const [name, phone] of [["Import Phone Lead", "0300 1220001"], ["Import Zip Lead Muhammad Abdullah Rehman Siddiqui", "0300 1220002"]]) {
    const [{ id }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,source,acquired_at)
      values($1,$2,$3,$4,$5,'ig',now() - interval '9 days') returning id`, [ws, me, name, phone, phone.replace(/\D/g, "").replace(/^0/, "92")]);
    ids.push(id);
  }
  const d = new Date(Date.now() - 3 * 86400e3).toLocaleDateString("en-GB");
  const chat = (who: string) => `${d}, 10:00 - ${who}: card ki fee kitni hai\n${d}, 10:30 - Olivia Owner: ji 5 dollar\n${d}, 11:00 - ${who}: <Media omitted>`;
  const zip = makeZip([{ name: "_chat.txt", data: `[${d}, 10:00:00] +92 300 1220002: salam card chahiye\n[${d}, 10:05:00] Olivia Owner: ji zaroor`, deflate: true }, { name: "PTT-1.opus", data: "x" }]);

  await page.goto("/followups");
  await page.getByRole("link", { name: "Import WhatsApp chats" }).click();
  await expect(page).toHaveURL(/\/followups\/import$/);
  await page.locator('input[type="file"]').setInputFiles([
    { name: "WhatsApp Chat with +92 300 1220001.txt", mimeType: "text/plain", buffer: Buffer.from(chat("+92 300 1220001")) },
    { name: "WhatsApp Chat - Someone.zip", mimeType: "application/zip", buffer: Buffer.from(zip) },
    { name: "shopping.txt", mimeType: "text/plain", buffer: Buffer.from("eggs\nmilk") },
  ]);
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByRole("combobox")).toHaveValue("Import Phone Lead •0001");
  await expect(rows.nth(1).getByRole("combobox")).toHaveValue(/^Import Zip Lead .*•0002$/);
  await expect(rows.nth(1)).toContainText("1 voice note not included");
  // A wrong match can be changed by searching the leads; clearing it unchecks the row.
  await rows.nth(0).getByRole("combobox").fill("");
  await expect(rows.nth(0).getByRole("checkbox")).not.toBeChecked();
  await rows.nth(0).getByRole("combobox").fill("Import Phone Lead •0001");
  await expect(rows.nth(0).getByRole("checkbox")).toBeChecked();
  await expect(rows.nth(2)).toContainText("Not a WhatsApp chat export");
  if (shots) for (const [w, h] of [[1440, 900], [768, 1024], [375, 812]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.screenshot({ path: `${shots}/import-${w}.png`, fullPage: true });
    const wide = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 5).map((e) => `${e.tagName}.${e.className}`));
    expect(wide, `wider than ${w}px`).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByRole("button", { name: "Save 2 chats" }).click();
  await expect(page.getByRole("status")).toContainText("Saved 2");
  const saved = await q<{ n: number }>(`select count(*)::int n from lead_conversation where lead_id = any($1::uuid[]) and status = 'imported' and source = 'export'`, [ids]);
  expect(saved[0].n).toBe(2);

  // On the lead: the imported chat is listed, and Read with AI (no key in this run) still leaves it to check by hand.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/leads/${ids[0]}#conversations`);
  await page.locator("#conversations summary", { hasText: "Imported chats (1)" }).click();
  if (shots) await page.locator("#conversations").screenshot({ path: `${shots}/lead-imported.png` });
  await page.getByRole("button", { name: "Read with AI" }).click();
  await expect(page.locator("#conversations").getByRole("alert")).toContainText("drafts still use it");
  await expect(page.getByRole("heading", { name: "Check what this means" })).toHaveCount(0);
  await q(`delete from lead where id = any($1::uuid[])`, [ids]);
});
