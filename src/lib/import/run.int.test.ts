/** Run with: INTEGRATION=1 npx vitest run src/lib/import (needs `npm run db:local`). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testCtx } from "@/test/ctx";

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;

d("import (database)", () => {
  let run: typeof import("./run");
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let ctx: import("@/lib/session").Ctx;
  const uid = `imp-${Date.now()}`;

  beforeAll(async () => {
    run = await import("./run");
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    await db.insert(schema.user).values({ id: uid, name: "Imp", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "Import test", ownerUserId: uid }).returning();
    const [m] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "admin", displayName: "Imp" }).returning();
    ctx = testCtx({ userId: uid, memberId: m.id, name: "Imp", role: "admin", workspaceId: w.id, tz: "UTC" });
  });
  afterAll(async () => {
    if (!RUN) return;
    await db.delete(schema.workspace).where(eq(schema.workspace.id, ctx.workspaceId));
    await db.delete(schema.user).where(eq(schema.user.id, uid));
  });

  it("imports 5,000 messy rows: skips nameless rows and duplicates, schedules follow-ups, keeps outcomes", async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({
      name: i % 100 === 0 ? "" : `Person ${i}`,
      email: i % 7 === 0 ? "dup@acme.com" : `p${i}@acme.com`,
      company: i % 100 === 0 ? "" : "Acme", status: i % 500 === 1 ? "Rejected" : "Applied",
      website: i === 3 ? "javascript:alert(1)" : undefined,
    }));
    const r = await run.importRows(ctx, "application", rows, "test.csv");
    expect(r.errors).toEqual([]);
    expect(r.skipped).toBe(50);
    expect(r.duplicates).toBeGreaterThan(600);
    expect(r.created + r.duplicates + r.skipped).toBe(5000);
    const leads = await db.select().from(schema.lead).where(eq(schema.lead.workspaceId, ctx.workspaceId));
    expect(leads).toHaveLength(r.created);
    expect(leads.find((l) => l.custom && (l.custom as { importedRow: number }).importedRow === 5)?.website).toBeNull();
    const rejected = leads.filter((l) => l.outcome === "not_interested");
    expect(rejected.length).toBeGreaterThan(0);
    expect(rejected.every((l) => l.closedAt && !l.nextFollowUpAt)).toBe(true);
    const tasks = await db.select().from(schema.followUpTask).where(eq(schema.followUpTask.workspaceId, ctx.workspaceId));
    expect(tasks).toHaveLength(leads.filter((l) => !l.closedAt).length);
  }, 120_000);

  it("running the same file again creates nothing", async () => {
    const r = await run.importRows(ctx, "application", [{ name: "Person 1", email: "p1@acme.com" }], "test.csv");
    expect(r).toMatchObject({ created: 0, duplicates: 1 });
  });

  it("reads stage words", () => {
    expect(run.readStage("Interview scheduled").status).toBe("interested");
    expect(run.readStage("Closed - won")).toMatchObject({ status: "converted", outcome: "converted" });
    expect(run.readStage("")).toMatchObject({ status: "new" });
  });
});
