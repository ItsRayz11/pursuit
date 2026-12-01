/**
 * Local PostgreSQL 17 for development and tests (no Docker, no admin rights): `npm run db:local`.
 * Data lives in ./.pgdata (git-ignored). Creates the databases "pursuit" and "pursuit_test" on first run.
 * Keep this process running while the app or the tests use the database.
 */
import { existsSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

const PORT = Number(process.env.LOCAL_PG_PORT ?? 5544);
const dir = "./.pgdata";
// UTF8 explicitly: Windows initdb otherwise picks the console code page (WIN1252), which rejects non-Latin text.
const pg = new EmbeddedPostgres({
  databaseDir: dir, user: "postgres", password: "postgres", port: PORT, persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

if (!existsSync(`${dir}/PG_VERSION`)) await pg.initialise();
await pg.start();
for (const name of ["pursuit", "pursuit_test"]) {
  try { await pg.createDatabase(name); } catch { /* already exists */ }
}
console.log(`Postgres ready on postgres://postgres:postgres@localhost:${PORT}/pursuit (Ctrl+C to stop)`);

const stop = async () => { await pg.stop(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30); // keep the process alive
