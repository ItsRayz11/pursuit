"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireCtx } from "@/lib/session";
import { EngineError, recordReply, recordSent } from "@/lib/engine";
import { NOWS, STAGES } from "@/lib/journey";
import { confirmConversation, deleteConversation, readImported, saveConversation, writeDraft } from "@/lib/followup/service";
import { pushLeadNow } from "@/lib/sheetwrite";
import { sendFromPursuit } from "@/lib/whatsapp/send";
import { errLine } from "@/lib/log-error";
import type { R } from "../actions";

const uuid = z.string().uuid();
const req = z.string().min(8).max(80);
const opt = (n: number) => z.string().trim().max(n).optional().transform((v) => v || null);
const fail = (e: unknown): R => {
  if (e instanceof EngineError) return { error: e.message };
  console.error("follow-up", errLine(e)); // a failed query lists its values: never log the conversation itself
  return { error: "Something went wrong. Nothing was changed. Try again." };
};
const done = (message: string): R => { revalidatePath("/", "layout"); return { ok: true, message }; };
const obj = (fd: FormData) => Object.fromEntries(fd) as Record<string, string>;

export async function addConversationAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, text: z.string().max(200_000) }).safeParse(obj(fd));
  if (!p.success) return { error: String(fd.get("text") ?? "").length > 200_000 ? "That is too long. Paste the most recent part of the chat." : "Paste the chat or write what was said." };
  try {
    const c = await requireCtx();
    const r = await saveConversation(c, p.data.leadId, p.data.text);
    return done(r.note ?? "Read. Check it below, then save it to the lead.");
  } catch (e) { return fail(e); }
}

export async function readImportedAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, conversationId: uuid }).safeParse(obj(fd));
  if (!p.success) return { error: "That chat is no longer here." };
  try {
    const note = await readImported(await requireCtx(), p.data.leadId, p.data.conversationId);
    return done(note ?? "Read. Check it above, then save it to the lead.");
  } catch (e) { return fail(e); }
}

export async function confirmConversationAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({
    leadId: uuid, conversationId: uuid, requestId: req, stage: z.enum(STAGES), now: z.enum(NOWS),
    summary: opt(400), objection: opt(200), currentCard: opt(80), language: opt(40), handoff: opt(150),
    promisedDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional(), promisedTime: z.string().regex(/^\d{2}:\d{2}$/).or(z.literal("")).optional(),
    waitDays: z.coerce.number().int().min(0).max(90).optional(), waitReason: opt(150),
    account: z.enum(["ad_spender", "normal"]).or(z.literal("")).optional(), prefers: z.enum(["text", "voice", "call"]).or(z.literal("")).optional(),
  }).safeParse(obj(fd));
  if (!p.success) return { error: "Check the fields and try again." };
  const v = p.data;
  try {
    const c = await requireCtx();
    const r = await confirmConversation(c, {
      leadId: v.leadId, conversationId: v.conversationId, requestId: v.requestId, stage: v.stage, now: v.now,
      profile: {
        summary: v.summary, objection: v.objection, currentCard: v.currentCard, language: v.language, handoff: v.handoff,
        promised: v.promisedDay ? `${v.promisedDay}${v.promisedTime ? `T${v.promisedTime}` : ""}` : null,
        wait: v.waitDays ? { days: v.waitDays, reason: v.waitReason ?? "" } : null, account: v.account || null, prefers: v.prefers || null,
      },
    });
    if (!r.duplicate) after(() => pushLeadNow(v.leadId));
    return done(r.duplicate ? "Already saved." : "Saved to the lead. The next follow-up is planned.");
  } catch (e) { return fail(e); }
}

export async function deleteConversationAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, conversationId: uuid }).safeParse(obj(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    await deleteConversation(await requireCtx(), p.data.leadId, p.data.conversationId);
    return done("Deleted.");
  } catch (e) { return fail(e); }
}

export async function draftAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid }).safeParse(obj(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const r = await writeDraft(await requireCtx(), p.data.leadId);
    if (!r.ok) return { error: r.error };
    return done("");
  } catch (e) { return fail(e); }
}

/** The person says the message went out. Opening WhatsApp alone never records anything. */
export async function sentAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, requestId: req, text: z.string().trim().min(1).max(2000), draftId: uuid.or(z.literal("")).optional() }).safeParse(obj(fd));
  if (!p.success) return { error: "Write the message you sent." };
  try {
    const c = await requireCtx();
    const r = await recordSent(c, { ...p.data, draftId: p.data.draftId || null });
    if (!r.duplicate) after(() => pushLeadNow(p.data.leadId));
    return done(r.duplicate ? "Already recorded." : "Recorded. The next follow-up is planned.");
  } catch (e) { return fail(e); }
}

/** They answered on WhatsApp, which Pursuit cannot see: Now becomes Your turn and the next message answers them. */
export async function theyRepliedAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, requestId: req, text: z.string().max(4000).optional(), at: z.string().datetime().or(z.literal("")).optional() }).safeParse(obj(fd));
  if (!p.success) {
    const bad = new Set(p.error.issues.map((i) => i.path[0]));
    return { error: bad.has("text") ? "That is too long. Paste only their last message." : bad.has("at") ? "Pick when they replied." : "Invalid request. Reload the page and try again." };
  }
  const at = p.data.at ? new Date(p.data.at) : new Date();
  if (at.getTime() > Date.now() + 5 * 60_000) return { error: "That time is in the future. Pick when they replied." };
  if (at.getTime() < Date.now() - 90 * 86_400_000) return { error: "That is more than 90 days ago. Add it as a conversation on the lead instead." };
  try {
    const c = await requireCtx();
    const r = await recordReply(c, { leadId: p.data.leadId, requestId: p.data.requestId, text: p.data.text, at });
    if (!r.duplicate) after(() => pushLeadNow(p.data.leadId));
    return done(r.duplicate ? "Already logged." : "Logged. It is your turn: the next message answers them.");
  } catch (e) { return fail(e); }
}

/** One click: sends through the connected WhatsApp number (Meta bills it) and records it. Template fields send a template. */
export async function sendNowAction(_p: R, fd: FormData): Promise<R> {
  const o = obj(fd);
  const p = z.object({ leadId: uuid, text: z.string().max(2000).optional(), draftId: uuid.or(z.literal("")).optional(),
    tname: z.string().max(512).optional(), tlang: z.string().max(20).optional() }).safeParse(o);
  if (!p.success) return { error: "Invalid request." };
  const params = Object.keys(o).filter((k) => /^p\d+$/.test(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((k) => o[k]);
  try {
    const c = await requireCtx();
    const s = await sendFromPursuit(c, {
      leadId: p.data.leadId, text: p.data.text, draftId: p.data.draftId || null,
      template: p.data.tname ? { name: p.data.tname, language: p.data.tlang ?? "", params } : undefined,
    });
    after(() => pushLeadNow(p.data.leadId));
    return done(s.recorded ? "Sent from your WhatsApp number." : "Sent, but Pursuit could not record it. Do not send again: press Yes, sent with the same text.");
  } catch (e) { return fail(e); }
}
