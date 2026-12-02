import { Pool } from "pg";
import { readFileSync } from "node:fs";

const url = readFileSync(".env.staging", "utf8").match(/^DATABASE_URL=(.*)$/m)![1].trim();
// Hard guard: end-to-end tests wipe tables, so they only ever run against the local test database.
if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error("e2e must only run against the local test database (.env.staging)");
const pool = new Pool({ connectionString: url, max: 3 });

export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query(text, params)).rows as T[];
}
export const E2E_DB_URL = url;
