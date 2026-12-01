/**
 * Vitest global setup for INTEGRATION=1 runs: makes sure the test database has one workspace with an admin member,
 * which the integration suites pick up. Never runs against a non-local database.
 */
import { config } from "dotenv";
import { Pool } from "pg";

export default async function setup() {
  if (process.env.INTEGRATION !== "1") return;
  config({ path: ".env.staging", quiet: true });
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error("Integration tests only run against the local test database (.env.staging).");
  const pool = new Pool({ connectionString: url });
  const { rows } = await pool.query(`select 1 from workspace_member where role = 'admin' limit 1`);
  if (!rows.length) {
    await pool.query(`insert into "user"(id, name, email, email_verified) values ('int-admin', 'Int Admin', 'int-admin@test.local', true) on conflict do nothing`);
    const w = await pool.query(`insert into workspace(name, timezone, owner_user_id, onboarded_at) values ('Int workspace', 'Asia/Karachi', 'int-admin', now()) returning id`);
    await pool.query(`insert into workspace_member(workspace_id, user_id, role, display_name) values ($1, 'int-admin', 'admin', 'Int Admin')`, [w.rows[0].id]);
  }
  await pool.end();
}
