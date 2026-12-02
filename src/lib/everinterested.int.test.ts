/**
 * Guard: "interested at some point" must read the activity history, not only the current status.
 * (Correlated subqueries are easy to get wrong in Drizzle: a column placed directly in a SELECT field renders unqualified.)
 * Run with: INTEGRATION=1 npx vitest run src/lib/everinterested
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testCtx } from "@/test/ctx";

const RUN = process.env.INTEGRATION === "1";
const d = RUN ? describe : describe.skip;

d("interest history counts (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let insights: typeof import("@/lib/insights");
  let leads: typeof import("@/lib/leads");
  let ctx: import("@/lib/session").Ctx;
  const uid = `ei-${Date.now()}`;

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    insights = await import("@/lib/insights");
    leads = await import("@/lib/leads");
    await db.insert(schema.user).values({ id: uid, name: "EI", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "EI", ownerUserId: uid, timezone: "UTC" }).returning();
    const [m] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "admin", displayName: "EI" }).returning();
    ctx = testCtx({ userId: uid, memberId: m.id, name: "EI", role: "admin", workspaceId: w.id, tz: "UTC" });
    const now = new Date();
    // Showed interest (logged outcome), then lost as no response.
    const [a] = await db.insert(schema.lead).values({ workspaceId: w.id, name: "Was interested", acquiredAt: now, status: "no_response", outcome: "no_response", closedAt: now }).returning();
    await db.insert(schema.leadActivity).values({ leadId: a.id, workspaceId: w.id, type: "contacted", outcome: "interested", summary: "Interested on the call" });
    // Lost without ever being interested.
    await db.insert(schema.lead).values({ workspaceId: w.id, name: "Never interested", acquiredAt: now, status: "not_interested", outcome: "not_interested", closedAt: now });
  });
  afterAll(async () => {
    if (!RUN) return;
    await db.delete(schema.workspace).where(eq(schema.workspace.id, ctx.workspaceId));
    await db.delete(schema.user).where(eq(schema.user.id, uid));
  });

  it("the pipeline counts a lead lost after interest", async () => {
    const p = await insights.pipeline(ctx, { period: "7d" });
    expect(p.lost).toBe(2);
    expect(p.interestedEver).toBe(1);
    expect(p.lostAfterInterest).toBe(1);
  });

  it("the leads segment counts agree", async () => {
    const s = await leads.segCounts(ctx);
    expect(s.lost).toBe(2);
    expect(s.lost_interested).toBe(1);
  });
});
