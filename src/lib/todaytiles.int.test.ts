/**
 * Guard: each "today" tile on the Clients Today page opens a list with exactly the leads the tile counted, and old rate-limit rows
 * are pruned while live ones stay. Run with: INTEGRATION=1 npx vitest run src/lib/todaytiles
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testCtx } from "@/test/ctx";

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;

d("today tiles and their lists (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let leads: typeof import("@/lib/leads");
  let ctx: import("@/lib/session").Ctx;
  const uid = `tt-${Date.now()}`;

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    leads = await import("@/lib/leads");
    await db.insert(schema.user).values({ id: uid, name: "TT", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "TT", ownerUserId: uid, timezone: "UTC" }).returning();
    const [m] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "admin", displayName: "TT" }).returning();
    ctx = testCtx({ userId: uid, memberId: m.id, name: "TT", role: "admin", workspaceId: w.id, tz: "UTC" });
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const base = { workspaceId: w.id, acquiredAt: yesterday };
    await db.insert(schema.lead).values([
      { ...base, name: "Contacted today", status: "contacted", lastContactedAt: now },
      { ...base, name: "Contacted yesterday", status: "contacted", lastContactedAt: yesterday },
      { ...base, name: "Converted today", status: "converted", outcome: "converted", lastContactedAt: now, convertedAt: now, closedAt: now },
      { ...base, name: "Converted yesterday", status: "converted", outcome: "converted", convertedAt: yesterday, closedAt: yesterday },
      { ...base, name: "Dropped today", status: "not_interested", outcome: "not_interested", closedAt: now },
    ]);
  });
  afterAll(async () => {
    if (!RUN) return;
    await db.delete(schema.workspace).where(eq(schema.workspace.id, ctx.workspaceId));
    await db.delete(schema.user).where(eq(schema.user.id, uid));
  });

  it("each tile count equals the rows of the list it links to", async () => {
    const m = await leads.overviewMetrics(ctx);
    const names = async (seg: import("@/lib/leads").Seg) => (await leads.listLeads(ctx, seg, "")).map((r) => r.name).sort();
    expect(m.contactedToday).toBe(2);
    expect(await names("contacted_today")).toEqual(["Contacted today", "Converted today"]);
    expect(m.convertedToday).toBe(1);
    expect(await names("converted_today")).toEqual(["Converted today"]);
    expect(m.closedToday).toBe(2);
    expect(await names("closed_today")).toEqual(["Converted today", "Dropped today"]);
    const counts = await leads.segCounts(ctx);
    expect([counts.contacted_today, counts.converted_today, counts.closed_today]).toEqual([m.contactedToday, m.convertedToday, m.closedToday]);
  });

  it("unknown segments fall back to all", () => {
    expect(leads.parseSeg("closed_today")).toBe("closed_today");
    expect(leads.parseSeg("drop table")).toBe("all");
  });

  it("prunes only rate-limit rows idle for over a day", async () => {
    const { pruneRateLimits } = await import("@/lib/ratelimit");
    const stale = `${uid}-stale`, live = `${uid}-live`;
    await db.insert(schema.rateLimit).values([
      { id: stale, key: stale, count: 3, lastRequest: Date.now() - 2 * 86_400_000 },
      { id: live, key: live, count: 3, lastRequest: Date.now() },
    ]);
    expect(await pruneRateLimits()).toBeGreaterThanOrEqual(1);
    const left = (await db.select().from(schema.rateLimit)).map((r) => r.id);
    expect(left).toContain(live);
    expect(left).not.toContain(stale);
    await db.delete(schema.rateLimit).where(eq(schema.rateLimit.id, live));
  });
});
