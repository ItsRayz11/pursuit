import { expect, test } from "@playwright/test";
import { q } from "./db";
import { OWNER } from "./helpers";

// The send queue shows one due lead at a time. There is no AI key in this run, so the automatic draft explains that instead.
test.use({ storageState: "e2e/.owner.json" });

test("the send queue walks through due leads one at a time", async ({ page }) => {
  const [{ ws, me }] = await q<{ ws: string; me: string }>(`select m.workspace_id ws, m.id me from workspace_member m join "user" u on u.id = m.user_id where u.email = $1`, [OWNER.email]);
  await q(`update workspace set settings = coalesce(settings,'{}'::jsonb) || '{"milestones":true}'::jsonb where id = $1`, [ws]);
  const ids: string[] = [];
  for (const [name, phone, ago] of [["Queue First", "0300 1110001", "400 days"], ["Queue Second", "0300 1110002", "399 days"]]) {
    const [{ id }] = await q<{ id: string }>(`insert into lead(workspace_id,owner_id,name,phone_raw,phone_norm,source,acquired_at)
      values($1,$2,$3,$4,$5,'ig',now() - interval '2 days') returning id`, [ws, me, name, phone, phone.replace(/\D/g, "").replace(/^0/, "92")]);
    await q(`insert into follow_up_task(workspace_id,lead_id,step,due_at,dedupe_key) values($1,$2,'h24',now() - $3::interval,$4)`, [ws, id, ago, `q-${id}`]);
    // Leads who wrote back come first in the queue; these two are such leads, and the oldest due of them.
    await q(`update lead set now_state = 'your_turn', last_reply_at = now() - interval '2 days' where id = $1`, [id]);
    ids.push(id);
  }
  await page.goto("/followups");
  await page.getByRole("link", { name: "Send queue" }).click();
  await expect(page).toHaveURL(/\/followups\/send$/);
  await expect(page.getByRole("heading", { name: "Queue First" })).toBeVisible();
  await expect(page.locator("#next").getByText(/AI key/i)).toBeVisible();
  await page.getByRole("link", { name: "Skip", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Queue Second" })).toBeVisible();
  await q(`delete from lead where id = any($1::uuid[])`, [ids]);
});
