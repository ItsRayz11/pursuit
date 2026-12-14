import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { EngineError, recordSent, setJourney } from "@/lib/engine";
import { notify } from "@/lib/notify";
import { isCardFlow } from "@/lib/journey-db";
import type { Ctx } from "@/lib/session";
import { nearlySame } from "@/lib/followup/similar";
import { errLine } from "@/lib/log-error";
import { isStop, type WaEvent } from "./webhook";

const N = schema.waNumber, W = schema.waMessage, L = schema.lead;
type NumberRow = typeof N.$inferSelect;

/**
 * Acts for the teammate whose phone the number is. "manager" only so a lead they do not own is not refused:
 * the message really happened, whoever owns the lead.
 */
async function ctxFor(n: NumberRow): Promise<Ctx | null> {
  const [r] = await db.select({ m: schema.workspaceMember, w: schema.workspace, email: schema.user.email })
    .from(schema.workspaceMember)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.workspaceMember.workspaceId))
    .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMember.userId))
    .where(and(eq(schema.workspaceMember.id, n.memberId), eq(schema.workspaceMember.workspaceId, n.workspaceId)));
  if (!r) return null;
  return {
    userId: r.m.userId, email: r.email, memberId: r.m.id, name: r.m.displayName, role: "manager",
    workspaceId: r.w.id, workspaceName: r.w.name, tz: r.w.timezone, mode: "clients", kind: "client", platformRole: "user", onboarded: true,
  } as Ctx;
}

/** The lead with this WhatsApp number: an open one first, then the newest. */
async function leadFor(workspaceId: string, digits: string) {
  const [l] = await db.select().from(L)
    .where(and(eq(L.workspaceId, workspaceId), eq(L.phoneNorm, digits), isNull(L.mergedIntoId)))
    .orderBy(sql`${L.closedAt} is not null`, desc(L.createdAt)).limit(1);
  return l ?? null;
}

/** The engine refusing (lead closed, follow-ups off) is normal here; anything else is a real failure. */
const quiet = (e: unknown) => { if (!(e instanceof EngineError)) throw e; console.warn("whatsapp skip:", e.message); };

/**
 * Applies Meta's events. Every step is safe to repeat: a message is stored once (by Meta's id), and the lead
 * changes reuse that id as their request id. A retry after a failure runs the lead changes again (they skip what is done),
 * so a database error halfway never leaves a reply stored but unanswered.
 */
export async function handleEvents(events: WaEvent[]): Promise<{ stored: number }> {
  const numbers = new Map<string, NumberRow | null>();
  const numberOf = async (pid: string) => {
    if (!numbers.has(pid)) numbers.set(pid, (await db.select().from(N).where(and(eq(N.phoneNumberId, pid), eq(N.status, "connected"))).limit(1))[0] ?? null);
    return numbers.get(pid)!;
  };
  // One history batch can hold hundreds of messages from the same few chats: look each lead and setting up once.
  const leads = new Map<string, Awaited<ReturnType<typeof leadFor>>>();
  const leadOf = async (ws: string, peer: string) => {
    if (!leads.has(`${ws}:${peer}`)) leads.set(`${ws}:${peer}`, await leadFor(ws, peer));
    return leads.get(`${ws}:${peer}`)!;
  };
  const ctxs = new Map<string, { ctx: Ctx | null; flow: boolean }>();
  const setupOf = async (n: NumberRow) => {
    if (!ctxs.has(n.id)) {
      const [ws] = await db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, n.workspaceId));
      const ctx = await ctxFor(n);
      // The number's owner left the workspace: messages are still stored, but follow-up changes need a teammate.
      if (!ctx) console.warn("whatsapp: number has no active member, follow-up changes skipped", n.id);
      ctxs.set(n.id, { ctx, flow: isCardFlow(ws?.s) });
    }
    return ctxs.get(n.id)!;
  };
  let stored = 0;
  let failed = 0;
  // One event that keeps failing must not hold back the others: each runs on its own, and a failure is reported at the
  // end so Meta retries the batch (the events that worked skip what they already did).
  for (const ev of events) {
    try { stored += await one(ev); }
    catch (e) { failed++; console.error("whatsapp event", ev.kind, "waId" in ev ? ev.waId : "", errLine(e)); }
  }
  if (failed) throw new Error(`${failed} of ${events.length} WhatsApp events failed`);
  return { stored };

  async function one(ev: WaEvent): Promise<number> {
    let stored = 0;
    if (ev.kind === "removed") {
      const gone = await db.update(N).set({ status: "disconnected", disconnectedAt: new Date(), tokenEnc: null })
        .where(and(eq(N.wabaId, ev.wabaId), eq(N.status, "connected"))).returning({ id: N.id, workspaceId: N.workspaceId, memberId: N.memberId, display: N.display });
      for (const g of gone) await dbTx.transaction((tx) => notify(tx, {
        workspaceId: g.workspaceId, memberId: g.memberId, kind: "whatsapp", title: "WhatsApp number disconnected",
        body: `Meta removed Pursuit's access to ${g.display ?? "your number"}. Messages stop arriving until an admin connects it again.`, dedupeKey: `wa-removed:${g.id}:${Date.now() >> 16}`,
      }));
      return stored;
    }
    const n = await numberOf(ev.phoneNumberId);
    if (!n) return stored;
    if (ev.kind === "status") {
      // Updates can arrive out of order: never move "read" back to "delivered". A failure always wins.
      const order = ["sent", "delivered", "read"];
      const lower = order.slice(0, Math.max(order.indexOf(ev.status), 0));
      const [hit] = await db.update(W).set({ status: ev.status, error: ev.error }).where(and(eq(W.waId, ev.waId), eq(W.numberId, n.id),
        ev.status === "failed" ? sql`coalesce(${W.status}, 'sent') <> 'failed'` : sql`coalesce(${W.status}, 'sent') <> 'failed' and coalesce(${W.status}, 'sent') in ${lower.length ? sql`(${sql.join(lower.map((x) => sql`${x}`), sql`, `)})` : sql`('')`}`))
        .returning({ leadId: W.leadId, source: W.source });
      // Meta accepts most sends and reports a failure later: tell whoever sent it from Pursuit, since it was already counted as sent.
      if (ev.status === "failed" && hit?.source === "pursuit") {
        const [l] = await db.select({ name: L.name }).from(L).where(eq(L.id, hit.leadId));
        await dbTx.transaction((tx) => notify(tx, {
          workspaceId: n.workspaceId, memberId: n.memberId, kind: "whatsapp", title: `Not delivered to ${l?.name ?? "a lead"}`,
          body: (ev.error ?? "Meta could not deliver the message.").slice(0, 140), leadId: hit.leadId, dedupeKey: `wa-fail:${ev.waId}`,
        }));
      }
      return stored;
    }
    const lead = await leadOf(n.workspaceId, ev.peer);
    if (!lead) return stored; // not a lead: nothing is kept
    const [row] = await db.insert(W).values({
      workspaceId: n.workspaceId, leadId: lead.id, numberId: n.id, waId: ev.waId, direction: ev.kind, type: ev.type, text: ev.text,
      status: ev.kind === "out" ? "sent" : null, at: ev.at, source: ev.history ? "history" : "live",
    }).onConflictDoNothing().returning({ id: W.id });
    if (row) stored++;
    if (ev.history) {
      if (!row) return stored; // seen before
      // Past chats only fill in the thread and the last reply time: no alerts, no new plan for messages from months ago.
      if (ev.kind === "in") await db.update(L).set({ lastReplyAt: ev.at }).where(and(eq(L.id, lead.id), sql`(${L.lastReplyAt} is null or ${L.lastReplyAt} < ${ev.at})`));
      return stored;
    }

    const { ctx, flow } = await setupOf(n);
    const followUps = ctx && lead.kind === "client" && !lead.closedAt && flow;
    const shown = ev.text ?? `(${ev.type})`;

    if (ev.kind === "in") {
      // A reply is a reply even when the lead already shows "Your turn": the count of unanswered messages starts again from here.
      await db.update(L).set({ lastReplyAt: ev.at }).where(and(eq(L.id, lead.id), sql`(${L.lastReplyAt} is null or ${L.lastReplyAt} < ${ev.at})`));
      // A draft written before they answered no longer fits: the next one is written with their message in view.
      // On a retry, only drafts older than the message: one written since then already saw it.
      await db.update(schema.leadMessage).set({ status: "replaced" }).where(and(eq(schema.leadMessage.leadId, lead.id), eq(schema.leadMessage.status, "draft"),
        row ? undefined : sql`${schema.leadMessage.createdAt} < ${ev.at}`));
      if (followUps) {
        const stop = isStop(ev.text);
        await setJourney(ctx, { leadId: lead.id, requestId: `wa:${ev.waId}`, now: stop ? "said_no" : "your_turn", reason: stop ? "Asked on WhatsApp to stop" : "Wrote on WhatsApp" }).catch(quiet);
      }
      const to = lead.ownerId ?? n.memberId;
      await dbTx.transaction((tx) => notify(tx, {
        workspaceId: n.workspaceId, memberId: to, kind: "reply", title: `${lead.name} wrote on WhatsApp`, body: shown.slice(0, 140), leadId: lead.id, dedupeKey: `wa:${ev.waId}`,
      }));
    } else if (followUps) {
      // Sent from the phone: record it like "Yes, sent". Several messages typed in a row (within 30 minutes, with no reply
      // between) are one follow-up, not several, so a burst of texts does not mark the lead as gone quiet.
      const [last] = await db.select({ at: schema.leadMessage.sentAt }).from(schema.leadMessage)
        .where(and(eq(schema.leadMessage.leadId, lead.id), eq(schema.leadMessage.status, "sent"))).orderBy(desc(schema.leadMessage.sentAt)).limit(1);
      const burst = last?.at && ev.at.getTime() - last.at.getTime() < 30 * 60e3 && ev.at.getTime() >= last.at.getTime() - 60e3
        && (!lead.lastReplyAt || last.at > lead.lastReplyAt);
      if (!burst) {
        // Against the open draft only when this is that draft (perhaps edited); otherwise it is a message of its own.
        const [draft] = await db.select({ id: schema.leadMessage.id, text: schema.leadMessage.text }).from(schema.leadMessage)
          .where(and(eq(schema.leadMessage.leadId, lead.id), eq(schema.leadMessage.status, "draft"))).orderBy(asc(schema.leadMessage.createdAt)).limit(1);
        const match = draft && (draft.text.trim() === shown.trim() || nearlySame({ text: draft.text, name: lead.name }, { text: shown, name: lead.name }));
        await recordSent(ctx, { leadId: lead.id, requestId: `wa:${ev.waId}`, text: shown, draftId: match ? draft.id : null }).catch(quiet);
      }
    }
    return stored;
  }
}
