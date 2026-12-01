/** Run with: INTEGRATION=1 npx vitest run src/lib/signals (needs `npm run db:local`). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobItem } from "./jobsources";

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;

d("signal refresh (database)", () => {
  let refresh: typeof import("./refresh");
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let sql: typeof import("drizzle-orm").sql;
  const tag = `inttest-${Date.now()}`;
  const item = (n: number): JobItem => ({
    id: `${tag}-${n}`, title: `Role ${n}`, company: "Int Co", location: "Remote", work_type: "remote", description: "d", skills: [],
    posted_date: new Date().toISOString(), source: tag, apply_url: `https://example.com/${n}`, sector: "general", salary: "",
  });

  beforeAll(async () => {
    refresh = await import("./refresh");
    ({ db, schema } = await import("@/db"));
    ({ sql } = await import("drizzle-orm"));
  });
  afterAll(async () => {
    if (!RUN) return;
    await db.delete(schema.signal).where(sql`${schema.signal.source} = ${tag}`);
  });

  it("a throwing or hanging source is reported while the others are stored", async () => {
    const r = await refresh.refreshSignals({
      trigger: "test", force: true,
      sources: [
        { name: "good", run: async () => [item(1), item(2), item(2)] },
        { name: "broken", run: async () => { throw new Error("HTTP 503"); } },
        { name: "keyless", run: async () => [item(9)], needs: "PURSUIT_TEST_MISSING_KEY" },
      ],
    });
    expect(r.skipped).toBe(false);
    if (r.skipped) return;
    expect(r.status).toBe("partial");
    const by = Object.fromEntries(r.results.map((x) => [x.source, x]));
    expect(by.good.stored).toBe(2); // the duplicate inside one batch is stored once
    expect(by.broken.error).toBe("HTTP 503");
    expect(by.keyless.skipped).toMatch(/PURSUIT_TEST_MISSING_KEY/);
  });

  it("seeing the same post again updates it instead of duplicating", async () => {
    await refresh.refreshSignals({ trigger: "test", force: true, sources: [{ name: "good", run: async () => [{ ...item(1), title: "Role 1 (updated)" }] }] });
    const rows = await db.select().from(schema.signal).where(sql`${schema.signal.source} = ${tag}`);
    expect(rows).toHaveLength(2);
    expect(rows.find((x) => x.externalId === `${tag}-1`)?.title).toBe("Role 1 (updated)");
  });

  it("without force, a recent successful run means the refresh is skipped", async () => {
    await refresh.refreshSignals({ trigger: "test", force: true, sources: [{ name: "good", run: async () => [item(3)] }] });
    const r = await refresh.refreshSignals({ trigger: "test", sources: [{ name: "good", run: async () => [item(4)] }] });
    expect(r.skipped).toBe(true);
  });
});
