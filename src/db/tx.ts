import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { isLocalDatabase } from "./driver";
import { localPool } from "./index";
import * as schema from "./schema";

/**
 * Transactional client. The Neon HTTP client in ./index cannot run multi-statement transactions,
 * so every state transition in the follow-up engine goes through this one (WebSocket pool on Neon, pg Pool locally).
 */
function neonTx() {
  const g = globalThis as unknown as { __lfPool?: Pool };
  const pool = g.__lfPool ?? new Pool({ connectionString: process.env.DATABASE_URL });
  if (process.env.NODE_ENV !== "production") g.__lfPool = pool;
  return drizzle(pool, { schema });
}
type DbTx = ReturnType<typeof neonTx>;

export const dbTx: DbTx = isLocalDatabase() ? (drizzlePg(localPool(), { schema }) as unknown as DbTx) : neonTx();
export type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
