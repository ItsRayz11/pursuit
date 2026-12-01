/**
 * Picks the Postgres driver from DATABASE_URL.
 * Neon (production, previews): HTTP for single queries, WebSocket pool for transactions.
 * localhost (development and tests, see scripts/dev-db.mts): node-postgres for both.
 * Both expose the same Drizzle query API, so callers never branch on the driver.
 */
export function isLocalDatabase(url = process.env.DATABASE_URL ?? ""): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}
