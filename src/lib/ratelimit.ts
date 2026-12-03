import "server-only";
import { lt } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * Deletes sign-in rate-limit counters nobody has touched for a day. Every window is at most a minute, so these rows no longer limit
 * anything; without this the table grows by one row per visitor address and path. Returns how many rows went.
 */
export async function pruneRateLimits(olderThanMs = 86_400_000): Promise<number> {
  const gone = await db.delete(schema.rateLimit).where(lt(schema.rateLimit.lastRequest, Date.now() - olderThanMs)).returning({ id: schema.rateLimit.id });
  return gone.length;
}
