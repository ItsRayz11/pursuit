/**
 * Sending from Pursuit through Meta (mocked fetch: nothing leaves this machine), templates, the daily limit,
 * the imported history and drafts that read the WhatsApp chat. Run with: INTEGRATION=1 npx vitest run src/lib/whatsapp
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testCtx } from "@/test/ctx";

const ai = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock("@/lib/ai", () => ({ generate: vi.fn(async (a: { system: string; prompt: string }) => { ai.asked.push(a.prompt); return { ok: false, error: "No AI key is set up yet." }; }) }));

const d = process.env.INTEGRATION === "1" ? describe : describe.skip;

d("WhatsApp sending (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let orm: typeof import("drizzle-orm");
  let send: typeof import("./send");
  let inbox: typeof import("./inbox");
  let ctx: import("@/lib/session").Ctx;
  let other = "";
  const uid = `ws-${Date.now()}`;
  const pid = `8${Date.now()}`;
  const calls: { url: string; body: Record<string, unknown> | null }[] = [];
  let meta: (url: string) => { status: number; body: object } = () => ({ status: 200, body: { messages: [{ id: `wamid.s.${calls.length}.${Math.random()}` }] } });

  beforeAll(async () => {
    process.env.TOKEN_ENCRYPTION_KEY ||= "int-token-key-0123456789abcdef";
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
      const r = meta(url);
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    }));
    ({ db, schema } = await import("@/db"));
    orm = await import("drizzle-orm");
    send = await import("./send");
    inbox = await import("./inbox");
    const { encryptSecret } = await import("@/lib/crypto");
    await db.insert(schema.user).values({ id: uid, name: "Sana", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "WS", ownerUserId: uid, timezone: "Asia/Karachi", settings: { milestones: true, waSendFromPursuit: true, waDailyCap: 3 } }).returning();
    const [m] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "bd", displayName: "Sana Seller" }).returning();
    const [o] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid + "x", role: "bd", displayName: "Other" }).returning().catch(async () => {
      await db.insert(schema.user).values({ id: uid + "x", name: "O", email: `${uid}x@test.local` });
      return db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid + "x", role: "bd", displayName: "Other" }).returning();
    });
    other = o.id;
    ctx = testCtx({ userId: uid, memberId: m.id, name: "Sana Seller", role: "bd", workspaceId: w.id, tz: "Asia/Karachi" });
    await db.insert(schema.waNumber).values({ workspaceId: w.id, memberId: m.id, phoneNumberId: pid, wabaId: "123456", tokenEnc: encryptSecret("tok"),
      templates: [{ name: "check_in", language: "en", category: "MARKETING", body: "Salam {{1}}, {{2}}", params: 2 }] });
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    if (process.env.INTEGRATION !== "1") return;
    await db.delete(schema.workspace).where(orm.eq(schema.workspace.id, ctx.workspaceId));
    await db.delete(schema.user).where(orm.inArray(schema.user.id, [uid, uid + "x"]));
  });
  beforeEach(() => { calls.length = 0; ai.asked = []; meta = () => ({ status: 200, body: { messages: [{ id: `wamid.s.${Date.now()}.${Math.random()}` }] } }); });

  let k = 0;
  const mk = async (o: Partial<typeof schema.lead.$inferInsert> = {}) => {
    const phone = `9230055${String(++k).padStart(5, "0")}`;
    const [l] = await db.insert(schema.lead).values({ workspaceId: ctx.workspaceId, name: "Muhammad Imran", phoneRaw: phone, phoneNorm: phone, ownerId: ctx.memberId, acquiredAt: new Date(), ...o }).returning();
    await db.insert(schema.followUpTask).values({ workspaceId: ctx.workspaceId, leadId: l.id, step: "contact_started", ownerId: l.ownerId, dueAt: new Date(), dedupeKey: `${l.id}:cs` });
    return l;
  };
  const wrote = (l: { phoneNorm: string | null }, text: string, at = new Date()) =>
    inbox.handleEvents([{ kind: "in", phoneNumberId: pid, peer: l.phoneNorm!, waId: `wamid.in.${Math.random()}`, at, type: "text", text }]);
  const sentRows = (id: string) => db.select().from(schema.leadMessage).where(orm.and(orm.eq(schema.leadMessage.leadId, id), orm.eq(schema.leadMessage.status, "sent")));

  it("inside the 24 hours, Send now goes through Meta and is recorded once", async () => {
    const l = await mk();
    expect((await send.sendInfo(ctx, l))?.window).toBe(false);
    await wrote(l, "Card kaise milega?");
    const info = await send.sendInfo(ctx, l);
    expect(info).toMatchObject({ window: true, firstName: "Imran", cap: 3, left: 3 });
    await send.sendFromPursuit(ctx, { leadId: l.id, text: "Ji, link ye hai" });
    expect(calls[0].url).toMatch(new RegExp(`/v\\d+\\.0/${pid}/messages$`));
    expect(calls[0].body).toMatchObject({ to: l.phoneNorm, type: "text", text: { body: "Ji, link ye hai" } });
    expect((await sentRows(l.id)).map((m) => m.text)).toEqual(["Ji, link ye hai"]);
    const [w] = await db.select().from(schema.waMessage).where(orm.and(orm.eq(schema.waMessage.leadId, l.id), orm.eq(schema.waMessage.direction, "out")));
    expect(w).toMatchObject({ source: "pursuit", status: "sent", text: "Ji, link ye hai" });
  });

  it("outside the 24 hours only a template goes, with its blanks filled", async () => {
    const l = await mk();
    await wrote(l, "hello", new Date(Date.now() - 30 * 3600e3));
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, text: "Salam" })).rejects.toThrow(/only delivers a template/);
    expect(calls).toHaveLength(0);
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, template: { name: "check_in", language: "en", params: ["Imran", ""] } })).rejects.toThrow(/every blank/);
    await send.sendFromPursuit(ctx, { leadId: l.id, template: { name: "check_in", language: "en", params: ["Imran", "koi sawal?"] } });
    expect(calls[0].body).toMatchObject({ type: "template", template: { name: "check_in", language: { code: "en" }, components: [{ type: "body", parameters: [{ type: "text", text: "Imran" }, { type: "text", text: "koi sawal?" }] }] } });
    expect((await sentRows(l.id)).map((m) => m.text)).toEqual(["Salam Imran, koi sawal?"]);
  });

  it("refuses: other people's leads, said no, the daily limit, and Meta's errors in plain words", async () => {
    const theirs = await mk({ ownerId: other });
    await wrote(theirs, "hi");
    await expect(send.sendFromPursuit(ctx, { leadId: theirs.id, text: "x" })).rejects.toThrow(/someone else/);
    const no = await mk({ nowState: "said_no" });
    await expect(send.sendFromPursuit(ctx, { leadId: no.id, text: "x" })).rejects.toThrow(/said no/);
    const l = await mk();
    await wrote(l, "hi");
    meta = () => ({ status: 400, body: { error: { code: 131047, message: "Re-engagement message" } } });
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, text: "x" })).rejects.toThrow(/only delivers a template/);
    meta = () => ({ status: 200, body: { messages: [{ id: `wamid.cap.${Math.random()}` }] } });
    // The first test used one of the 3, this uses the rest, and the next one is refused.
    await send.sendFromPursuit(ctx, { leadId: l.id, text: "one" });
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, text: "two" })).rejects.toThrow(/today's limit of 3/);
  });

  it("history fills the thread and the reply time without alerts or a new plan", async () => {
    const l = await mk();
    const before = (await db.select().from(schema.lead).where(orm.eq(schema.lead.id, l.id)))[0];
    const old = new Date(Date.now() - 40 * 86400e3);
    await inbox.handleEvents([
      { kind: "in", phoneNumberId: pid, peer: l.phoneNorm!, waId: `wamid.h.${Math.random()}`, at: old, type: "text", text: "Pehle baat hui thi", history: true },
      { kind: "out", phoneNumberId: pid, peer: l.phoneNorm!, waId: `wamid.h.${Math.random()}`, at: old, type: "text", text: "Ji", history: true },
    ]);
    const after = (await db.select().from(schema.lead).where(orm.eq(schema.lead.id, l.id)))[0];
    expect(after.lastReplyAt?.getTime()).toBe(old.getTime());
    expect(after.nowState).toBe(before.nowState);
    expect(await sentRows(l.id)).toHaveLength(0);
    expect(await db.select().from(schema.notification).where(orm.eq(schema.notification.leadId, l.id))).toHaveLength(0);
    expect((await db.select().from(schema.waMessage).where(orm.eq(schema.waMessage.leadId, l.id))).map((m) => m.source)).toEqual(["history", "history"]);
  });

  it("a reply retires the old draft, and the next draft reads the WhatsApp chat", async () => {
    const l = await mk();
    await db.insert(schema.leadMessage).values({ workspaceId: ctx.workspaceId, leadId: l.id, text: "Old draft", status: "draft" });
    await wrote(l, "Mujhe card ka fee batayen");
    expect(await db.select().from(schema.leadMessage).where(orm.and(orm.eq(schema.leadMessage.leadId, l.id), orm.eq(schema.leadMessage.status, "draft")))).toHaveLength(0);
    const { writeDraft } = await import("@/lib/followup/service");
    await writeDraft(ctx, l.id);
    expect(ai.asked.join("\n")).toContain("LEAD: Mujhe card ka fee batayen");
  });

  it("two clicks at once never pass the daily limit, and a failed send frees its place", async () => {
    const l = await mk();
    await wrote(l, "hi");
    const [{ n: used }] = await db.select({ n: orm.sql<number>`count(*)::int` }).from(schema.waMessage).where(orm.and(orm.eq(schema.waMessage.source, "pursuit"), orm.eq(schema.waMessage.workspaceId, ctx.workspaceId)));
    const room = 4;
    await db.update(schema.workspace).set({ settings: { milestones: true, waSendFromPursuit: true, waDailyCap: used + room } }).where(orm.eq(schema.workspace.id, ctx.workspaceId));
    meta = () => ({ status: 400, body: { error: { code: 131026, message: "x" } } });
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, text: "fails" })).rejects.toThrow(/could not deliver/);
    meta = () => ({ status: 200, body: { messages: [{ id: `wamid.race.${Math.random()}` }] } });
    const r = await Promise.allSettled(Array.from({ length: 7 }, (_, k) => send.sendFromPursuit(ctx, { leadId: l.id, text: `race ${k}` })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(room);
    expect(await db.select().from(schema.waMessage).where(orm.and(orm.eq(schema.waMessage.leadId, l.id), orm.like(schema.waMessage.waId, "pending:%")))).toHaveLength(0);
  });

  it("phone messages typed in a row count as one follow-up, and only a matching draft is used", async () => {
    const l = await mk();
    await db.insert(schema.leadMessage).values({ workspaceId: ctx.workspaceId, leadId: l.id, text: "Imran bhai card ka form bhar diya aap ne kya?", status: "draft" });
    const echo = (text: string, at: Date) => inbox.handleEvents([{ kind: "out", phoneNumberId: pid, peer: l.phoneNorm!, waId: `wamid.e.${Math.random()}`, at, type: "text", text }]);
    const t = Date.now();
    await echo("Unrelated hello", new Date(t));
    await echo("aur ek baat", new Date(t + 60e3));
    await echo("teesri baat", new Date(t + 120e3));
    const rows = await sentRows(l.id);
    expect(rows.map((m) => m.text)).toEqual(["Unrelated hello"]);
    const [lead] = await db.select().from(schema.lead).where(orm.eq(schema.lead.id, l.id));
    expect(lead.followUpAttempts).toBe(1);
    expect(lead.nowState).not.toBe("gone_quiet");
  });

  it("a retried webhook still finishes the lead changes the first try did not", async () => {
    const l = await mk();
    const waId = `wamid.retry.${Math.random()}`;
    // The message row exists (first try stored it) but nothing else happened.
    const [n] = await db.select().from(schema.waNumber).where(orm.eq(schema.waNumber.phoneNumberId, pid));
    await db.insert(schema.waMessage).values({ workspaceId: ctx.workspaceId, leadId: l.id, numberId: n.id, waId, direction: "in", type: "text", text: "Jawab", at: new Date() });
    await inbox.handleEvents([{ kind: "in", phoneNumberId: pid, peer: l.phoneNorm!, waId, at: new Date(), type: "text", text: "Jawab" }]);
    const [lead] = await db.select().from(schema.lead).where(orm.eq(schema.lead.id, l.id));
    expect(lead.nowState).toBe("your_turn");
    expect(await db.select().from(schema.notification).where(orm.eq(schema.notification.leadId, l.id))).toHaveLength(1);
    await inbox.handleEvents([{ kind: "in", phoneNumberId: pid, peer: l.phoneNorm!, waId, at: new Date(), type: "text", text: "Jawab" }]);
    expect(await db.select().from(schema.notification).where(orm.eq(schema.notification.leadId, l.id))).toHaveLength(1);
  });

  it("a send Meta later reports failed alerts the sender; a timeout keeps its place and says check first", async () => {
    const l = await mk();
    await wrote(l, "hi");
    await db.update(schema.workspace).set({ settings: { milestones: true, waSendFromPursuit: true, waDailyCap: 1000 } }).where(orm.eq(schema.workspace.id, ctx.workspaceId));
    const { id } = await send.sendFromPursuit(ctx, { leadId: l.id, text: "will fail later" });
    await inbox.handleEvents([{ kind: "status", phoneNumberId: pid, waId: id, status: "failed", error: "Message undeliverable" }]);
    const alerts = await db.select().from(schema.notification).where(orm.and(orm.eq(schema.notification.leadId, l.id), orm.eq(schema.notification.kind, "whatsapp")));
    expect(alerts.map((a) => a.title)).toEqual(["Not delivered to Muhammad Imran"]);
    meta = () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); };
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, text: "slow" })).rejects.toThrow(/may have been sent/);
    const [row] = await db.select().from(schema.waMessage).where(orm.and(orm.eq(schema.waMessage.leadId, l.id), orm.eq(schema.waMessage.text, "slow")));
    expect(row.status).toBe("unknown");
  });

  it("one broken event does not stop the rest of the batch", async () => {
    const a = await mk(), b = await mk();
    const bad = { kind: "in", phoneNumberId: pid, peer: a.phoneNorm!, waId: `wamid.bad.${Math.random()}`, at: new Date("invalid"), type: "text", text: "x" } as const;
    await expect(inbox.handleEvents([bad, { kind: "in", phoneNumberId: pid, peer: b.phoneNorm!, waId: `wamid.ok.${Math.random()}`, at: new Date(), type: "text", text: "ok" }])).rejects.toThrow(/1 of 2/);
    expect(await db.select().from(schema.waMessage).where(orm.eq(schema.waMessage.leadId, b.id))).toHaveLength(1);
  });

  it("is off unless an admin turns it on: no Send now, and the server refuses", async () => {
    const l = await mk();
    await wrote(l, "hi");
    await db.update(schema.workspace).set({ settings: { milestones: true } }).where(orm.eq(schema.workspace.id, ctx.workspaceId));
    expect(await send.sendInfo(ctx, l)).toBeNull();
    await expect(send.sendFromPursuit(ctx, { leadId: l.id, text: "x" })).rejects.toThrow(/Sending from Pursuit is off/);
    expect(calls).toHaveLength(0);
  });
});
