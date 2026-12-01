/**
 * Applies ./drizzle migrations. Neon URLs go over HTTP (drizzle-kit migrate needs a websocket, which many networks block);
 * localhost URLs use node-postgres.
 * Usage: npm run db:migrate                       (uses .env.local)
 *        DATABASE_URL=... npx tsx scripts/migrate.mts
 */
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const host = new URL(url).hostname;

if (host === "localhost" || host === "127.0.0.1") {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const pool = new Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  await pool.end();
} else {
  const { neon } = await import("@neondatabase/serverless");
  const { drizzle } = await import("drizzle-orm/neon-http");
  const { migrate } = await import("drizzle-orm/neon-http/migrator");
  await migrate(drizzle(neon(url)), { migrationsFolder: "drizzle" });
}
console.log("migrations applied to", host, new URL(url).pathname);
