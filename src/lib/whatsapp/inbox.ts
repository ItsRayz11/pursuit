import "server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { EngineError, recordSent, setJourney } from "@/lib/engine";
import { notify } from "@/lib/notify";
import { isCardFlow } from "@/lib/journey-db";
import type { Ctx } from "@/lib/session";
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

const quiet = (e: unknown) => { if (!(e instanceof EngineError)) throw e; };

/**
 * Applies Meta's events. Every step is safe to repeat: a message is stored once (by Meta's id), and the lead
 * changes reuse that id as their request id, so a retried webhook changes nothing twice.
 */
export async function handleEvents(events: WaEvent[]): Promise<{ stored: number }> {
  const numbers = new Map<string, NumberRow | null>();
  const numberOf = async (pid: string) => {
    if (!numbers.has(pid)) numbers.set(pid, (await db.select().from(N).where(and(eq(N.phoneNumberId, pid), eq(N.status, "connected"))).limit(1))[0] ?? null);
    return numbers.get(pid)!;
  };
  let stored = 0;
  for (const ev of events) {
    if (ev.kind === "removed") {
      await db.update(N).set({ status: "disconnected", disconnectedAt: new Date() }).where(and(eq(N.wabaId, ev.wabaId), eq(N.status, "connected")));
      continue;
    }
    const n = await numberOf(ev.phoneNumberId);
    if (!n) continue;
    if (ev.kind === "status") {
      // Updates can arrive out of order: never move "read" back to "delivered". A failure always wins.
      const order = ["sent", "delivered", "read"];
      const lower = order.slice(0, Math.max(order.indexOf(ev.status), 0));
      await db.update(W).set({ status: ev.status, error: ev.error }).where(and(eq(W.waId, ev.waId), eq(W.numberId, n.id),
        ev.status === "failed" ? undefined : sql`coalesce(${W.status}, 'sent') <> 'failed' and coalesce(${W.status}, 'sent') in ${lower.length ? sql`(${sql.join(lower.map((x) => sql`${x}`), sql`, `)})` : sql`('')`}`));
      continue;
    }
    const lead = await leadFor(n.workspaceId, ev.peer);
    if (!lead) continue; // not a lead: nothing is kept
    const [row] = await db.insert(W).values({
      workspaceId: n.workspaceId, leadId: lead.id, numberId: n.id, waId: ev.waId, direction: ev.kind, type: ev.type, text: ev.text,
      status: ev.kind === "out" ? "sent" : null, at: ev.at,
    }).onConflictDoNothing().returning({ id: W.id });
    if (!row) continue; // seen before
    stored++;

    const ctx = await ctxFor(n);
    const [ws] = await db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, n.workspaceId));
    const followUps = ctx && lead.kind === "client" && !lead.closedAt && isCardFlow(ws?.s);
    const shown = ev.text ?? `(${ev.type})`;

    if (ev.kind === "in") {
      // A reply is a reply even when the lead already shows "Your turn": the count of unanswered messages starts again from here.
      await db.update(L).set({ lastReplyAt: ev.at }).where(and(eq(L.id, lead.id), sql`(${L.lastReplyAt} is null or ${L.lastReplyAt} < ${ev.at})`));
      if (followUps) {
        const stop = isStop(ev.text);
        await setJourney(ctx, { leadId: lead.id, requestId: `wa:${ev.waId}`, now: stop ? "said_no" : "your_turn", reason: stop ? "Asked on WhatsApp to stop" : "Wrote on WhatsApp" }).catch(quiet);
      }
      const to = lead.ownerId ?? n.memberId;
      await dbTx.transaction((tx) => notify(tx, {
        workspaceId: n.workspaceId, memberId: to, kind: "reply", title: `${lead.name} wrote on WhatsApp`, body: shown.slice(0, 140), leadId: lead.id, dedupeKey: `wa:${ev.waId}`,
      }));
    } else if (followUps) {
      // Sent from the phone (or from Pursuit): record it like "Yes, sent", against the open draft if there is one.
      const [draft] = await db.select({ id: schema.leadMessage.id }).from(schema.leadMessage)
        .where(and(eq(schema.leadMessage.leadId, lead.id), eq(schema.leadMessage.status, "draft"))).orderBy(asc(schema.leadMessage.createdAt)).limit(1);
      await recordSent(ctx, { leadId: lead.id, requestId: `wa:${ev.waId}`, text: shown, draftId: draft?.id ?? null }).catch(quiet);
    }
  }
  return { stored };
}
