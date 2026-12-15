import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { decryptSecret } from "@/lib/crypto";
import { EngineError, recordSent } from "@/lib/engine";
import { isCardFlow } from "@/lib/journey-db";
import type { Ctx } from "@/lib/session";
import { callName } from "@/lib/followup/redact";
import { workspaceSettings } from "@/lib/workspace-settings";
import { errLine } from "@/lib/log-error";
import { sendTemplate, sendText, type Template } from "./graph";

const N = schema.waNumber, W = schema.waMessage, L = schema.lead;
export const DEFAULT_DAILY_CAP = 100;
const DAY = 24 * 3600e3;

/** What the send box needs: whether this person can send from Pursuit, whether the 24 hours are open, and the templates. */
export type SendInfo = { window: boolean; closesAt: string | null; templates: Template[]; firstName: string; left: number; cap: number };

async function myNumber(c: Ctx) {
  const [n] = await db.select().from(N).where(and(eq(N.workspaceId, c.workspaceId), eq(N.memberId, c.memberId), eq(N.status, "connected"))).orderBy(desc(N.connectedAt)).limit(1);
  return n?.tokenEnc ? n : null;
}

/** The lead's last message to this number. Meta delivers normal messages only in the 24 hours after it, per number. */
async function lastIn(leadId: string, numberId: string) {
  const [m] = await db.select({ at: W.at }).from(W).where(and(eq(W.leadId, leadId), eq(W.numberId, numberId), eq(W.direction, "in"))).orderBy(desc(W.at)).limit(1);
  return m?.at ?? null;
}

async function sentToday(c: Ctx, numberId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(W).where(and(eq(W.numberId, numberId), eq(W.source, "pursuit"),
    sql`(${W.at} at time zone ${c.tz})::date = (now() at time zone ${c.tz})::date`));
  return r?.n ?? 0;
}

/** Paid sending is off unless an admin switched it on. */
export const sendingOn = (s: { waSendFromPursuit?: unknown }) => s.waSendFromPursuit === true;
const capOf = async (c: Ctx) => { const v = Number((await workspaceSettings(c.workspaceId)).waDailyCap); return Number.isFinite(v) && v >= 0 ? Math.floor(v) : DEFAULT_DAILY_CAP; };

/** Null when this person has no connected number with a token: the free "Open in WhatsApp" stays the only way. */
export async function sendInfo(c: Ctx, lead: { id: string; name: string }): Promise<SendInfo | null> {
  if (!sendingOn(await workspaceSettings(c.workspaceId))) return null;
  const n = await myNumber(c);
  if (!n) return null;
  const [last, used, cap] = await Promise.all([lastIn(lead.id, n.id), sentToday(c, n.id), capOf(c)]);
  const open = last ? Date.now() - last.getTime() < DAY : false;
  return {
    window: open, closesAt: open && last ? new Date(last.getTime() + DAY).toISOString() : null,
    templates: Array.isArray(n.templates) ? (n.templates as Template[]) : [], firstName: callName(lead.name), left: Math.max(cap - used, 0), cap,
  };
}

export const friendly = (e: { error: string; code?: number }) =>
  e.code === 131047 ? "More than 24 hours since they wrote, so Meta only delivers a template now."
  : e.code === 131026 ? "Meta could not deliver to this number. It may not be on WhatsApp."
  : e.code === 190 ? "The saved token has expired. An admin needs to connect the number again."
  : e.code === 131056 || e.code === 130429 || e.code === 80007 ? "Meta says too many messages too fast. Wait a few minutes."
  : e.code === 132000 || e.code === 132001 || e.code === 132007 ? "Meta did not accept this template (missing, changed or paused). Refresh templates in Settings."
  : e.code === 133010 ? "This number is not registered with Meta's WhatsApp API yet."
  : e.code === 131042 ? "Meta has a payment problem on the business account. Check billing in Meta."
  : e.error;

/**
 * Sends one message from Pursuit through Meta (billed per message) and records it like "Yes, sent".
 * A normal message needs the 24 hours since the lead last wrote; outside them only an approved template is allowed.
 */
export async function sendFromPursuit(c: Ctx, i: { leadId: string; text?: string; draftId?: string | null; template?: { name: string; language: string; params: string[] } }) {
  if (c.role === "viewer") throw new EngineError("Your role is read-only.");
  const [lead] = await db.select().from(L).where(and(eq(L.id, i.leadId), eq(L.workspaceId, c.workspaceId)));
  if (!lead) throw new EngineError("Lead not found.");
  if (c.role === "bd" && lead.ownerId !== c.memberId) throw new EngineError("This lead belongs to someone else.");
  if (lead.closedAt || ["said_no", "not_a_fit"].includes(lead.nowState ?? "")) throw new EngineError("This lead is closed or said no. Nothing was sent.");
  if (lead.kind !== "client" || !isCardFlow(await workspaceSettings(c.workspaceId))) throw new EngineError("Turn on WhatsApp drafts and milestones in Settings first.");
  if (!lead.phoneNorm) throw new EngineError("This lead has no phone number.");
  if (!sendingOn(await workspaceSettings(c.workspaceId))) throw new EngineError("Sending from Pursuit is off. Use Open in WhatsApp, which is free.");
  const n = await myNumber(c);
  if (!n) throw new EngineError("Your WhatsApp number is not connected. Use Open in WhatsApp instead.");
  const cap = await capOf(c);
  let token: string;
  try { token = decryptSecret(n.tokenEnc!); } catch { throw new EngineError("The saved token cannot be read. An admin needs to connect the number again."); }

  let text: string;
  let r: Awaited<ReturnType<typeof sendText>>;
  // Each send takes a place in today's count before it goes, under a lock per number, so two clicks can never pass the limit.
  const take = (body: string, type: string) => dbTx.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wa-cap:${n.id}`}))`);
    const [u] = await tx.select({ n: sql<number>`count(*)::int` }).from(W).where(and(eq(W.numberId, n.id), eq(W.source, "pursuit"),
      sql`(${W.at} at time zone ${c.tz})::date = (now() at time zone ${c.tz})::date`));
    if ((u?.n ?? 0) >= cap) throw new EngineError(`You reached today's limit of ${cap} messages from Pursuit. Use Open in WhatsApp, or ask an admin to raise it.`);
    const [row] = await tx.insert(W).values({ workspaceId: c.workspaceId, leadId: lead.id, numberId: n.id, waId: `pending:${randomUUID()}`, direction: "out", type, text: body, status: "sending", source: "pursuit", at: new Date() }).returning({ id: W.id });
    return row.id;
  });
  let slot: string;
  if (i.template) {
    const t = ((n.templates as Template[] | null) ?? []).find((x) => x.name === i.template!.name && x.language === i.template!.language);
    if (!t) throw new EngineError("That template is not approved for this number. Refresh templates in Settings.");
    const params = i.template.params.map((p) => p.trim().replace(/\s+/g, " ").slice(0, 200));
    if (params.length !== t.params || params.some((p) => !p)) throw new EngineError("Fill in every blank in the template.");
    text = t.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, k) => params[Number(k) - 1] ?? "");
    slot = await take(text, "template");
    r = await sendTemplate(n.phoneNumberId, token, lead.phoneNorm, { name: t.name, language: t.language, params });
  } else {
    text = (i.text ?? "").trim().slice(0, 2000);
    if (!text) throw new EngineError("Write the message first.");
    const last = await lastIn(lead.id, n.id);
    if (!last || Date.now() - last.getTime() >= DAY) throw new EngineError("More than 24 hours since they wrote, so Meta only delivers a template now.");
    slot = await take(text, "text");
    r = await sendText(n.phoneNumberId, token, lead.phoneNorm, text);
  }
  if (!r.ok && r.unknown) {
    // It may have gone out: keep its place in today's count and say so, rather than invite a second (billed) copy.
    await db.update(W).set({ status: "unknown" }).where(eq(W.id, slot)).catch(() => undefined);
    throw new EngineError("Meta did not confirm in time. It may have been sent: check WhatsApp before sending again.");
  }
  if (!r.ok) {
    await db.delete(W).where(eq(W.id, slot));
    // An expired or revoked token will fail every send: take the number out until an admin connects it again.
    if (r.code === 190) await db.update(N).set({ status: "disconnected", disconnectedAt: new Date(), tokenEnc: null }).where(eq(N.id, n.id));
    throw new EngineError(friendly(r));
  }
  // Already sent: a problem recording it must not make the person send it again, but they need to know.
  let recorded = true;
  try {
    await db.update(W).set({ waId: r.id, status: "sent", at: new Date() }).where(eq(W.id, slot));
    await recordSent(c, { leadId: lead.id, requestId: `wa:${r.id}`, text, draftId: i.draftId ?? null });
  } catch (e) { recorded = false; console.error("whatsapp record", e instanceof EngineError ? e.message : errLine(e)); }
  return { id: r.id, recorded };
}
