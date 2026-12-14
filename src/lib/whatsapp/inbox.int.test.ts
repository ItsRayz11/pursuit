/**
 * Meta's WhatsApp events against the local test database: replies, phone-sent copies, stop, failures and retries.
 * Run with: INTEGRATION=1 npx vitest run src/lib/whatsapp
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const d = process.env.INTEGRATION === "1" ? describe : describe.skip;

d("WhatsApp inbox (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let orm: typeof import("drizzle-orm");
  let inbox: typeof import("./inbox");
  let wsId = "", me = "";
  const uid = `wa-${Date.now()}`;
  const pid = `9${Date.now()}`;
  let n = 0;
  const wid = () => `wamid.${uid}.${++n}`;

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    orm = await import("drizzle-orm");
    inbox = await import("./inbox");
    await db.insert(schema.user).values({ id: uid, name: "Sana", email: `${uid}@test.local` });
    const [w] = await db.insert(schema.workspace).values({ name: "WA", ownerUserId: uid, timezone: "Asia/Karachi", settings: { milestones: true } }).returning();
    const [m] = await db.insert(schema.workspaceMember).values({ workspaceId: w.id, userId: uid, role: "bd", displayName: "Sana Seller" }).returning();
    wsId = w.id; me = m.id;
    await db.insert(schema.waNumber).values({ workspaceId: wsId, memberId: me, phoneNumberId: pid, wabaId: `w${pid}` });
  });
  afterAll(async () => {
    if (process.env.INTEGRATION !== "1") return;
    await db.delete(schema.workspace).where(orm.eq(schema.workspace.id, wsId));
    await db.delete(schema.user).where(orm.eq(schema.user.id, uid));
  });

  const mk = async (phone: string, owner: string | null = me) => {
    const [l] = await db.insert(schema.lead).values({ workspaceId: wsId, name: "Imran Example", phoneRaw: phone, phoneNorm: phone, ownerId: owner, acquiredAt: new Date() }).returning();
    await db.insert(schema.followUpTask).values({ workspaceId: wsId, leadId: l.id, step: "contact_started", ownerId: owner, dueAt: new Date(Date.now() + 5 * 86400e3), dedupeKey: `${l.id}:cs` });
    return l.id;
  };
  const get = async (id: string) => (await db.select().from(schema.lead).where(orm.eq(schema.lead.id, id)))[0];
  const stored = (id: string) => db.select().from(schema.waMessage).where(orm.eq(schema.waMessage.leadId, id)).orderBy(schema.waMessage.at);
  const sent = (id: string) => db.select().from(schema.leadMessage).where(orm.and(orm.eq(schema.leadMessage.leadId, id), orm.eq(schema.leadMessage.status, "sent")));
  const incoming = (peer: string, text: string, waId = wid()) => ({ kind: "in" as const, phoneNumberId: pid, peer, waId, at: new Date(), type: "text", text });
  const echo = (peer: string, text: string, waId = wid()) => ({ kind: "out" as const, phoneNumberId: pid, peer, waId, at: new Date(), type: "text", text });

  it("a reply lands on the lead, makes it our turn and alerts the owner, once", async () => {
    const id = await mk("923001110001", null); // not even the number's owner: a reply still counts
    const ev = incoming("923001110001", "Card ka process kya hai?");
    expect(await inbox.handleEvents([ev])).toEqual({ stored: 1 });
    expect(await inbox.handleEvents([ev])).toEqual({ stored: 0 }); // Meta retried
    const l = await get(id);
    expect(l.nowState).toBe("your_turn");
    expect(l.lastReplyAt).not.toBeNull();
    expect((await stored(id)).map((m) => [m.direction, m.text])).toEqual([["in", "Card ka process kya hai?"]]);
    const alerts = await db.select().from(schema.notification).where(orm.eq(schema.notification.leadId, id));
    expect(alerts.map((a) => [a.kind, a.title])).toEqual([["reply", "Imran Example wrote on WhatsApp"]]);
  });

  it("a message sent from the phone is recorded as sent, and Yes, sent afterwards does not count it twice", async () => {
    const id = await mk("923001110002");
    await inbox.handleEvents([echo("923001110002", "Salam Imran, card ka link ye hai")]);
    expect((await sent(id)).map((m) => m.text)).toEqual(["Salam Imran, card ka link ye hai"]);
    const l = await get(id);
    expect(l.nowState).toBe("waiting");
    expect(l.followUpAttempts).toBe(1);
    const { recordSent } = await import("@/lib/engine");
    const { testCtx } = await import("@/test/ctx");
    const ctx = testCtx({ userId: uid, memberId: me, name: "Sana Seller", role: "bd", workspaceId: wsId, tz: "Asia/Karachi" });
    expect(await recordSent(ctx, { leadId: id, requestId: crypto.randomUUID(), text: "Salam Imran, card ka link ye hai" })).toEqual({ duplicate: true });
    expect(await sent(id)).toHaveLength(1);
  });

  it("stop ends the follow-ups", async () => {
    const id = await mk("923001110003");
    await inbox.handleEvents([incoming("923001110003", "Stop")]);
    const l = await get(id);
    expect(l.nowState).toBe("said_no");
    const pending = await db.select().from(schema.followUpTask).where(orm.and(orm.eq(schema.followUpTask.leadId, id), orm.eq(schema.followUpTask.status, "pending")));
    expect(pending).toHaveLength(0);
  });

  it("keeps nothing from people who are not leads, or from numbers that are not connected", async () => {
    expect(await inbox.handleEvents([incoming("923009999999", "hello")])).toEqual({ stored: 0 });
    const id = await mk("923001110004");
    expect(await inbox.handleEvents([{ ...incoming("923001110004", "hi"), phoneNumberId: "000" }])).toEqual({ stored: 0 });
    expect(await stored(id)).toHaveLength(0);
  });

  it("marks failed deliveries, and a removed account stops collection", async () => {
    const id = await mk("923001110005");
    const e = echo("923001110005", "Kal baat karte hain");
    await inbox.handleEvents([e, { kind: "status", phoneNumberId: pid, waId: e.waId, status: "failed", error: "Message undeliverable" }]);
    expect((await stored(id)).map((m) => [m.status, m.error])).toEqual([["failed", "Message undeliverable"]]);
    const r = echo("923001110005", "Theek hai");
    await inbox.handleEvents([r, { kind: "status", phoneNumberId: pid, waId: r.waId, status: "read", error: null }, { kind: "status", phoneNumberId: pid, waId: r.waId, status: "delivered", error: null }]);
    expect((await stored(id)).map((m) => m.status)).toEqual(["failed", "read"]); // a late "delivered" does not undo "read"
    await inbox.handleEvents([{ kind: "removed", wabaId: `w${pid}` }]);
    const [num] = await db.select().from(schema.waNumber).where(orm.eq(schema.waNumber.phoneNumberId, pid));
    expect(num.status).toBe("disconnected");
    expect(await inbox.handleEvents([incoming("923001110005", "hello?")])).toEqual({ stored: 0 });
  });
});
