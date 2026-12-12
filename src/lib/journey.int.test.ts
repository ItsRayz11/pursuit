/**
 * Stage, Now and their history against the local test database.
 * Run with: INTEGRATION=1 npx vitest run src/lib/journey.int.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { formatInTimeZone } from "date-fns-tz";
import { inQuietHours, readSettings } from "@/lib/schedule";
import { testCtx } from "@/test/ctx";

const d = process.env.INTEGRATION === "1" ? describe : describe.skip;

/** Card-flow settings whose quiet hours run from an hour ago to six hours from now, whatever the time is. */
const quietNow = () => {
  const at = (h: number) => formatInTimeZone(new Date(Date.now() + h * 3600e3), "Asia/Karachi", "HH:mm");
  return { milestones: true, quiet: { enabled: true, start: at(-1), end: at(6) } };
};
const isQuiet = (t: Date) => inQuietHours(t, "Asia/Karachi", readSettings(quietNow()).quiet);

d("the journey of a card lead (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let orm: typeof import("drizzle-orm");
  let eng: typeof import("@/lib/engine");
  let ctx: import("@/lib/session").Ctx;
  const uid = `jr-${Date.now()}`;
  const rid = () => crypto.randomUUID();

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    orm = await import("drizzle-orm");
    eng = await import("@/lib/engine");
    await db.insert(schema.user).values({ id: uid, name: "JR", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "JR", ownerUserId: uid, timezone: "Asia/Karachi", settings: { milestones: true } }).returning();
    const [m] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "admin", displayName: "JR" }).returning();
    ctx = testCtx({ userId: uid, memberId: m.id, name: "JR", role: "admin", workspaceId: w.id, tz: "Asia/Karachi" });
  });
  afterAll(async () => {
    if (process.env.INTEGRATION !== "1") return;
    await db.delete(schema.workspace).where(orm.eq(schema.workspace.id, ctx.workspaceId));
    await db.delete(schema.user).where(orm.eq(schema.user.id, uid));
  });

  const mk = async () => {
    const [l] = await db.insert(schema.lead).values({ workspaceId: ctx.workspaceId, name: "Test Person", ownerId: ctx.memberId, acquiredAt: new Date() }).returning();
    await db.insert(schema.followUpTask).values({ workspaceId: ctx.workspaceId, leadId: l.id, step: "contact_started", ownerId: ctx.memberId, dueAt: new Date(), dedupeKey: `${l.id}:contact_started:0` });
    return l.id;
  };
  const get = async (id: string) => (await db.select().from(schema.lead).where(orm.eq(schema.lead.id, id)))[0];
  const story = async (id: string) => (await db.select().from(schema.leadJourney).where(orm.eq(schema.leadJourney.leadId, id)).orderBy(schema.leadJourney.seq)).map((e) => e.to);
  const open = async (id: string) => (await db.select().from(schema.followUpTask).where(orm.and(orm.eq(schema.followUpTask.leadId, id), orm.eq(schema.followUpTask.status, "pending")))).length;
  const log = (leadId: string, outcome: import("@/lib/engine").Outcome) => eng.recordOutcome(ctx, { leadId, requestId: rid(), outcome, channel: "whatsapp" });

  it("keeps interested, quiet and paid in one story", async () => {
    const id = await mk();
    await log(id, "interested"); await log(id, "no_answer"); await log(id, "no_answer");
    expect(await get(id)).toMatchObject({ stage: "interested", nowState: "gone_quiet" });
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "spendingStartedAt", on: true });
    expect(await get(id)).toMatchObject({ stage: "first_payment", nowState: "your_turn", status: "converted", closedAt: null });
    expect((await get(id)).convertedAt).not.toBeNull();
    expect(await story(id)).toEqual(["interested", "waiting", "gone_quiet", "first_payment", "your_turn"]);
  });

  it("stops everything on a clear no, and a later payment opens the lead again", async () => {
    const id = await mk();
    await log(id, "interested");
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), now: "said_no", reason: "Uses another card" });
    expect(await get(id)).toMatchObject({ stage: "interested", nowState: "said_no", outcome: "not_interested", nextFollowUpAt: null });
    expect(await open(id)).toBe(0);
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "spendingStartedAt", on: true });
    expect(await get(id)).toMatchObject({ stage: "first_payment", nowState: "your_turn", closedAt: null, outcome: null, status: "converted" });
    expect(await open(id)).toBe(1);
    expect(await story(id)).toContain("said_no");
  });

  it("never lowers the stage by itself, but a person can correct it", async () => {
    const id = await mk();
    await log(id, "interested"); await log(id, "reached");
    expect((await get(id)).stage).toBe("interested");
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), stage: "card_active" });
    expect((await get(id)).cardPurchasedAt).not.toBeNull();
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), stage: "talking", reason: "Wrong lead" });
    const l = await get(id);
    expect(l).toMatchObject({ stage: "talking", status: "contacted", cardPurchasedAt: null });
    expect(await story(id)).toEqual(["interested", "waiting", "card_active", "talking"]);
  });

  it("does not demote a lead who has paid", async () => {
    const id = await mk();
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "spendingStartedAt", on: true });
    const paidAt = (await get(id)).convertedAt;
    await log(id, "interested");
    expect(await get(id)).toMatchObject({ stage: "first_payment", status: "converted" });
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), now: "said_no" });
    expect((await get(id)).convertedAt).toEqual(paidAt);
  });

  it("clearing a milestone goes back to the furthest one left", async () => {
    const id = await mk();
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "appDownloadedAt", on: true });
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "spendingStartedAt", on: true });
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "spendingStartedAt", on: false });
    expect(await get(id)).toMatchObject({ stage: "app_installed", status: "interested", convertedAt: null });
  });

  it("applies a double submit once", async () => {
    const id = await mk(); const requestId = rid();
    await Promise.all([1, 2, 3].map(() => eng.setJourney(ctx, { leadId: id, requestId, now: "call_first" })));
    expect(await story(id)).toEqual(["call_first"]);
  });

  it("keeps a no when only the stage is corrected, but still counts the payment", async () => {
    const id = await mk();
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), now: "said_no" });
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), stage: "first_payment" });
    expect(await get(id)).toMatchObject({ stage: "first_payment", nowState: "said_no", outcome: "not_interested" });
    expect((await get(id)).closedAt).not.toBeNull();
    expect((await get(id)).convertedAt).not.toBeNull();
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), stage: "interested" });
    expect((await get(id)).convertedAt).toBeNull();
  });

  it("stays quiet when only the stage changes, and talks again once reached", async () => {
    const id = await mk();
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), now: "gone_quiet" });
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), stage: "interested" });
    expect(await get(id)).toMatchObject({ status: "no_response", nowState: "gone_quiet" });
    await log(id, "reached");
    expect(await get(id)).toMatchObject({ status: "interested", nowState: "waiting" });
  });

  it("an old open page does not undo a newer stage", async () => {
    const id = await mk();
    await eng.setMilestone(ctx, { leadId: id, requestId: rid(), milestone: "cardPurchasedAt", on: true });
    // The page was opened when the lead was new, and only Now was changed on it.
    await eng.setJourney(ctx, { leadId: id, requestId: rid(), stage: "new", wasStage: "new", now: "busy", wasNow: "your_turn" });
    expect(await get(id)).toMatchObject({ stage: "card_active", nowState: "busy" });
  });

  it("finds a lead by any way of typing the number", async () => {
    const { listLeads } = await import("@/lib/leads");
    const [l] = await db.insert(schema.lead).values({ workspaceId: ctx.workspaceId, name: "Phone Person", phoneRaw: "+9203215550199", phoneNorm: "923215550199", acquiredAt: new Date() }).returning();
    for (const q of ["03215550199", "0321555", "+9203215550199", "+92 321 5550199", "5550199"]) expect((await listLeads(ctx, "all", q)).map((r) => r.id), q).toContain(l.id);
  });

  it("times the steps from today's form, and leaves out a stage that was corrected away", async () => {
    const { journeyTimes } = await import("@/lib/insights");
    const before = (await journeyTimes(ctx, { period: "7d", source: "timing" })).find((x) => x.label === "Interested")!;
    expect(before.leads).toBe(0);
    const late = new Date(Date.now() + 3 * 3600e3); // a date-only form is stored at noon, which can be later than the first chat
    const mkT = async () => (await db.insert(schema.lead).values({ workspaceId: ctx.workspaceId, name: "T", source: "timing", ownerId: ctx.memberId, acquiredAt: late }).returning())[0].id;
    const a = await mkT(), b = await mkT();
    await db.update(schema.lead).set({ acquiredAt: new Date(Date.now() + 60_000) }).where(orm.inArray(schema.lead.id, [a, b]));
    await eng.setJourney(ctx, { leadId: a, requestId: rid(), stage: "interested" });
    await eng.setJourney(ctx, { leadId: b, requestId: rid(), stage: "interested" });
    await eng.setJourney(ctx, { leadId: b, requestId: rid(), stage: "new" });
    const x = (await journeyTimes(ctx, { period: "7d", source: "timing" })).find((y) => y.label === "Interested")!;
    expect(x).toMatchObject({ leads: 1, medianDays: 0 });
  });

  it("gives file-imported leads a stage and a history", async () => {
    const { importRows } = await import("@/lib/import/run");
    await importRows(ctx, "client", [{ name: "Im One", status: "Interested" }, { name: "Im Two", status: "Not interested" }, { name: "Im Three" }], "list.csv");
    const by = async (name: string) => (await db.select().from(schema.lead).where(orm.and(orm.eq(schema.lead.workspaceId, ctx.workspaceId), orm.eq(schema.lead.name, name))))[0];
    expect(await by("Im One")).toMatchObject({ stage: "interested", nowState: "waiting" });
    expect(await story((await by("Im One")).id)).toEqual(["interested", "waiting"]);
    expect(await by("Im Two")).toMatchObject({ stage: "new", nowState: "said_no" });
    expect(await by("Im Three")).toMatchObject({ stage: "new", nowState: "your_turn" });
    expect(await story((await by("Im Three")).id)).toEqual([]);
  });

  it("never makes a file-imported card lead due in quiet hours", async () => {
    const { importRows } = await import("@/lib/import/run");
    const set = (settings: object) => db.update(schema.workspace).set({ settings }).where(orm.eq(schema.workspace.id, ctx.workspaceId));
    await set(quietNow());
    await importRows(ctx, "client", [{ name: "Im Night" }], "list.csv");
    await set({ milestones: true });
    const [l] = await db.select().from(schema.lead).where(orm.and(orm.eq(schema.lead.workspaceId, ctx.workspaceId), orm.eq(schema.lead.name, "Im Night")));
    expect(isQuiet(l.nextFollowUpAt!)).toBe(false);
  });
});

d("the journey read from the sheet (database, Google stubbed)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let orm: typeof import("drizzle-orm");
  let sync: typeof import("@/lib/sheetsync");
  let connId: string, wsId: string;
  const uid = `js-${Date.now()}`;
  const head = "Channel,Status,Status,Card Status,onboarded,id,created_time,full_name,email,whatsapp_number";
  let body: string[] = [];
  const row = (n: number, status: string, card = "", onboarded = "FALSE") => `Meta,📄 Jay,${status},${card},${onboarded},S${n},11/2/2026,Person ${n},p${n}@example.com,+92030012345${10 + n}`;
  const run = (...rows: string[]) => { body = rows; return sync.syncConnection(connId, "manual"); };
  const lead = async (n: number) => (await db.select().from(schema.lead).where(orm.and(orm.eq(schema.lead.connectionId, connId), orm.eq(schema.lead.externalId, `S${n}`))))[0];
  const story = async (n: number) => (await db.select().from(schema.leadJourney).where(orm.eq(schema.leadJourney.leadId, (await lead(n)).id)).orderBy(schema.leadJourney.seq)).map((e) => [e.to, e.at !== null]);

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    orm = await import("drizzle-orm");
    sync = await import("@/lib/sheetsync");
    await db.insert(schema.user).values({ id: uid, name: "Jay", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "JS", ownerUserId: uid, timezone: "Asia/Karachi", settings: { milestones: true } }).returning();
    wsId = w.id;
    await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "admin", displayName: "Jay" });
    const [c] = await db.insert(schema.spreadsheetConnection).values({ workspaceId: w.id, spreadsheetId: `JSHEET${Date.now()}`.padEnd(24, "x"), title: "T" }).returning();
    connId = c.id;
    await db.insert(schema.worksheetMapping).values({ connectionId: connId, sheetGid: "1", sheetTitle: "t", enabled: true, confirmedAt: new Date(), columnMap: (await import("@/lib/sheetparse")).DEFAULT_COLUMN_MAP });
    vi.stubGlobal("fetch", async () => new Response([head, ...body].join("\n"), { status: 200, headers: { "content-type": "text/csv" } }));
  });
  afterAll(async () => {
    if (process.env.INTEGRATION !== "1") return;
    vi.unstubAllGlobals();
    await db.delete(schema.workspace).where(orm.eq(schema.workspace.id, wsId));
    await db.delete(schema.user).where(orm.eq(schema.user.id, uid));
  });

  it("imports each row with its owner, stage and now, and leaves old dates unknown", async () => {
    await run(row(1, "⭐ Interested"), row(2, "✅ Onboarded", "", "TRUE"), row(3, "📩 Missing Inbox"), row(4, "👎 Low Quality"), row(5, "❌ Not Interested", "3.💳 Card Bought"), row(6, "⭐ Interested", "4.💸 Spending"));
    expect(await lead(1)).toMatchObject({ stage: "interested", nowState: "waiting", phoneNorm: "923001234511" });
    expect((await lead(1)).ownerId).not.toBeNull();
    expect(await story(1)).toEqual([["interested", false], ["waiting", false]]);
    expect(await lead(2)).toMatchObject({ stage: "card_active", nowState: "your_turn", closedAt: null, status: "interested" });
    expect(await lead(3)).toMatchObject({ stage: "new", nowState: "call_first" });
    expect((await lead(3)).nextFollowUpAt).not.toBeNull();
    expect(await lead(4)).toMatchObject({ nowState: "not_a_fit", outcome: "invalid" });
    expect(await lead(5)).toMatchObject({ stage: "card_active", nowState: "said_no", reviewNote: expect.stringContaining("Said no") });
    expect(await lead(6)).toMatchObject({ stage: "first_payment", status: "converted", convertedAt: null, closedAt: null });
  });

  it("remembers the interest when the sheet changes to No Response, then a payment", async () => {
    await run(row(1, "📵 No Response"));
    expect(await lead(1)).toMatchObject({ stage: "interested", nowState: "gone_quiet", closedAt: null });
    await run(row(1, "📵 No Response", "4.💸 Spending"));
    expect(await lead(1)).toMatchObject({ stage: "first_payment", nowState: "your_turn", status: "converted" });
    expect((await lead(1)).convertedAt).not.toBeNull();
    expect(await story(1)).toEqual([["interested", false], ["waiting", false], ["gone_quiet", true], ["first_payment", true], ["your_turn", true]]);
  });

  it("adds nothing when the sheet has not changed", async () => {
    const before = await story(1);
    await run(row(1, "📵 No Response", "4.💸 Spending"));
    expect(await story(1)).toEqual(before);
  });

  it("a step cleared in the CRM stays cleared when another column of the row changes", async () => {
    const eng = await import("@/lib/engine");
    const [m] = await db.select().from(schema.workspaceMember).where(orm.eq(schema.workspaceMember.workspaceId, wsId));
    const ctx = testCtx({ userId: uid, memberId: m.id, name: "Jay", role: "admin", workspaceId: wsId, tz: "Asia/Karachi" });
    await run(row(20, "⭐ Interested", "4.💸 Spending"));
    const l = await lead(20);
    await eng.setJourney(ctx, { leadId: l.id, requestId: crypto.randomUUID(), stage: "interested", reason: "Wrong person" });
    await run(row(20, "⭐ Interested", "4.💸 Spending").replace("Person 20", "Person Twenty"));
    expect(await lead(20)).toMatchObject({ name: "Person Twenty", stage: "interested", spendingStartedAt: null, status: "interested" });
    await run(row(20, "📵 No Response", "4.💸 Spending").replace("Person 20", "Person Twenty"));
    expect(await lead(20)).toMatchObject({ stage: "interested", spendingStartedAt: null });
  });

  it("flags a closed lead whose card column moves on", async () => {
    const eng = await import("@/lib/engine");
    const [m] = await db.select().from(schema.workspaceMember).where(orm.eq(schema.workspaceMember.workspaceId, wsId));
    const ctx = testCtx({ userId: uid, memberId: m.id, name: "Jay", role: "admin", workspaceId: wsId, tz: "Asia/Karachi" });
    await run(row(21, "⭐ Interested"));
    await eng.setJourney(ctx, { leadId: (await lead(21)).id, requestId: crypto.randomUUID(), now: "said_no" });
    await run(row(21, "⭐ Interested", "4.💸 Spending"));
    expect(await lead(21)).toMatchObject({ stage: "first_payment", nowState: "said_no", reviewNote: expect.stringContaining("First payment") });
  });

  it("settling a difference with the sheet's value keeps the card column", async () => {
    const ops = await import("@/lib/sheetops");
    await run(row(22, "⭐ Interested", "4.💸 Spending"));
    await db.update(schema.lead).set({ status: "cold" }).where(orm.eq(schema.lead.id, (await lead(22)).id));
    await run(row(22, "📵 No Response", "4.💸 Spending"));
    const [c] = await db.select().from(schema.syncConflict).where(orm.and(orm.eq(schema.syncConflict.leadId, (await lead(22)).id), orm.isNull(schema.syncConflict.resolvedAt)));
    await ops.resolveFieldConflict(wsId, uid, c.id, "sheet");
    expect(await lead(22)).toMatchObject({ status: "converted", stage: "first_payment" });
    expect((await lead(22)).custom).toMatchObject({ journeySheet: { card: "spending" } });
  });

  it("logs a status that goes back and forth every time", async () => {
    await run(row(23, "⭐ Interested")); await run(row(23, "📵 No Response")); await run(row(23, "⭐ Interested")); await run(row(23, "📵 No Response"));
    const acts = await db.select().from(schema.leadActivity).where(orm.eq(schema.leadActivity.leadId, (await lead(23)).id));
    expect(acts.filter((a) => a.summary?.startsWith("Progress from the sheet"))).toHaveLength(4);
  });

  it("reads every row again when the card steps are switched on later", async () => {
    const setting = (milestones: boolean) => db.update(schema.workspace).set({ settings: { milestones } }).where(orm.eq(schema.workspace.id, wsId));
    await setting(false);
    await run(row(24, "✅ Onboarded", "", "TRUE"), row(25, "📩 Missing Inbox"));
    expect(await lead(24)).toMatchObject({ outcome: "converted" });
    await setting(true);
    await run(row(24, "✅ Onboarded", "", "TRUE"), row(25, "📩 Missing Inbox"));
    expect(await lead(24)).toMatchObject({ stage: "card_active", nowState: "your_turn", closedAt: null, status: "interested", convertedAt: null });
    expect(await lead(25)).toMatchObject({ nowState: "call_first" });
    const due = async (n: number) => (await db.select().from(schema.followUpTask).where(orm.eq(schema.followUpTask.leadId, (await lead(n)).id))).length;
    expect([await due(24), await due(25)]).toEqual([0, 1]); // old customers do not all fall due at once
  });

  it("linking an owner's name does not make every old lead due at once", async () => {
    const ops = await import("@/lib/sheetops");
    const [m] = await db.select().from(schema.workspaceMember).where(orm.eq(schema.workspaceMember.workspaceId, wsId));
    const other = (n: number, s: string) => row(n, s).replace("📄 Jay", "📄 Zed");
    await run(other(26, "⭐ Interested"), other(27, "📩 Missing Inbox"));
    expect((await ops.linkAlias(wsId, uid, "Zed", m.id)).assigned).toBe(2);
    const due = async (n: number) => (await db.select().from(schema.followUpTask).where(orm.eq(schema.followUpTask.leadId, (await lead(n)).id))).length;
    expect([await due(26), await due(27)]).toEqual([0, 1]);
  });

  it("never makes a lead from the sheet due in quiet hours", async () => {
    const ops = await import("@/lib/sheetops");
    const [m] = await db.select().from(schema.workspaceMember).where(orm.eq(schema.workspaceMember.workspaceId, wsId));
    const [w] = await db.select().from(schema.workspace).where(orm.eq(schema.workspace.id, wsId));
    const set = (settings: unknown) => db.update(schema.workspace).set({ settings: settings as typeof w.settings, timezone: "Asia/Karachi" }).where(orm.eq(schema.workspace.id, wsId));
    await set(quietNow());
    await run(row(28, "📩 Missing Inbox"), row(29, "📩 Missing Inbox").replace("📄 Jay", "📄 Yan"));
    await ops.linkAlias(wsId, uid, "Yan", m.id);
    await set(w.settings);
    for (const n of [28, 29]) {
      const tasks = await db.select().from(schema.followUpTask).where(orm.eq(schema.followUpTask.leadId, (await lead(n)).id));
      expect(tasks.map((t) => isQuiet(t.dueAt))).toEqual([false]);
    }
  });

  it("a lead that moves forward in the sheet is followed up today or tomorrow, not weeks later", async () => {
    const T = schema.followUpTask;
    const tasks = async (n: number) => db.select().from(T).where(orm.and(orm.eq(T.leadId, (await lead(n)).id), orm.eq(T.status, "pending")));
    const far = new Date(Date.now() + 20 * 86_400_000);
    const ids = [30, 31, 32, 33];
    await run(...ids.map((n) => row(n, "⭐ Interested")));
    const [m] = await db.select().from(schema.workspaceMember).where(orm.eq(schema.workspaceMember.workspaceId, wsId));
    const add = async (n: number, dueAt: Date) => db.insert(T).values({ workspaceId: wsId, leadId: (await lead(n)).id, step: "final", ownerId: m.id, dueAt, dedupeKey: crypto.randomUUID() });
    const soon = new Date(Date.now() + 60_000);
    await add(30, far); await add(31, soon); await add(33, far); // 32 has no task at all
    const asked = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);
    await db.update(schema.lead).set({ chatProfile: { promised: asked } }).where(orm.eq(schema.lead.id, (await lead(33)).id));
    await run(...ids.map((n) => row(n, "⭐ Interested", "3.💳 Card Bought")));
    for (const n of [30, 32]) {
      const [t, ...more] = await tasks(n);
      expect(more).toEqual([]);
      expect(t.dueAt.getTime() - Date.now()).toBeLessThan(2 * 86_400_000);
      expect(t.notes).toBe("Moved forward in the sheet: Card active");
      expect((await lead(n)).nextFollowUpAt).toEqual(t.dueAt);
      expect((await lead(n)).lastReplyAt).not.toBeNull();
    }
    expect((await tasks(31))[0].dueAt).toEqual(soon); // already sooner
    expect((await tasks(33))[0].dueAt).toEqual(far); // they asked for a day
    expect((await lead(33)).lastReplyAt).not.toBeNull();
  });

  it("spreads many leads that move forward at once, 15 a day", async () => {
    const ids = Array.from({ length: 33 }, (_, i) => 40 + i);
    await run(...ids.map((n) => row(n, "⭐ Interested")));
    expect(await Promise.all(ids.map(async (n) => (await lead(n)).nextFollowUpAt))).toEqual(ids.map(() => null)); // the first reading makes nobody due
    await run(...ids.map((n) => row(n, "⭐ Interested", "3.💳 Card Bought")));
    const perDay = new Map<string, number>();
    for (const n of ids) {
      const day = formatInTimeZone((await lead(n)).nextFollowUpAt!, "Asia/Karachi", "yyyy-MM-dd");
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
    expect(perDay.size).toBeGreaterThanOrEqual(3);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(15);
  });

  it("keeps two weeks of sync runs", async () => {
    await db.insert(schema.syncJob).values({ connectionId: connId, trigger: "cron", status: "success", startedAt: new Date(Date.now() - 20 * 86_400_000) });
    await run(row(1, "📵 No Response"));
    const jobs = await db.select().from(schema.syncJob).where(orm.eq(schema.syncJob.connectionId, connId));
    expect(jobs.length).toBeGreaterThan(1);
    expect(jobs.every((j) => j.startedAt.getTime() > Date.now() - 15 * 86_400_000)).toBe(true);
  });
});
