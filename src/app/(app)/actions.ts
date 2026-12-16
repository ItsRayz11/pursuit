"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireCtx } from "@/lib/session";
import { pushLeadNow } from "@/lib/sheetwrite";
import {
  EngineError, NoReplyFlow, addNote, assignLead, bulkAssign, bulkReschedule, closeLead, recordOutcome, recordReply, reopenLead,
  scheduleNext, setJourney, setMilestone, updateLead,
} from "@/lib/engine";
import { schema } from "@/db";
import { NOWS, STAGES } from "@/lib/journey";

export type R = { ok?: boolean; error?: string; message?: string; link?: string; details?: string[] } | undefined;

const uuid = z.string().uuid();
const req = z.string().min(8).max(80);
const isoDate = z.string().datetime().optional().or(z.literal("").transform(() => undefined));
const fail = (e: unknown): R => {
  if (e instanceof EngineError) return { error: e.message };
  console.error(e);
  return { error: "Something went wrong. Nothing was changed. Try again." };
};
const done = (message: string): R => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};
const obj = (fd: FormData) => Object.fromEntries(fd) as Record<string, string>;

export async function logOutcomeAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({
    leadId: uuid, requestId: req, notes: z.string().max(2000).optional(), nextAt: isoDate,
    outcome: z.enum(schema.interactionOutcomeEnum.enumValues).optional(), channel: z.enum(schema.channelEnum.enumValues),
    resultLabel: z.string().trim().max(60).optional(), channelLabel: z.string().trim().max(40).optional(), reply: z.literal("1").optional(),
  }).safeParse(obj(fd));
  if (!p.success) return { error: "Choose a channel and a result." };
  try {
    const ctx = await requireCtx();
    if (!p.data.outcome) {
      // Only what they said, no result: kept as a note under the channel, so a reply is never lost for want of a result.
      const text = p.data.notes?.trim();
      if (!text) return { error: "Choose a result or write what they said." };
      const label = p.data.channelLabel || { whatsapp: "WhatsApp", call: "Call", email: "Email", sms: "SMS", other: "Other" }[p.data.channel];
      const r = await addNote(ctx, { leadId: p.data.leadId, requestId: p.data.requestId, text: `${label}: ${text}` });
      if (!r.duplicate) after(() => pushLeadNow(p.data.leadId));
      return done(r.duplicate ? "Already saved." : "Saved to the activity.");
    }
    const outcome = p.data.outcome;
    if (p.data.reply && p.data.channel === "whatsapp") {
      // "Seen and replied" on a card lead is their answer: it becomes your turn, and what they said feeds the next draft.
      try {
        const r = await recordReply(ctx, { leadId: p.data.leadId, requestId: p.data.requestId, text: p.data.notes, at: new Date() });
        if (!r.duplicate) after(() => pushLeadNow(p.data.leadId));
        return done(r.duplicate ? "Already saved." : "Saved. It is your turn: the next message answers them.");
      } catch (e) { if (!(e instanceof NoReplyFlow)) throw e; }
    }
    const r = await recordOutcome(ctx, { ...p.data, outcome, nextAt: p.data.nextAt ? new Date(p.data.nextAt) : null });
    if (!r.duplicate) after(() => pushLeadNow(p.data.leadId)); // the lead's stage may have moved: tell a two-way sheet
    return done(r.duplicate ? "Already saved." : "Saved.");
  } catch (e) { return fail(e); }
}

export async function scheduleAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, requestId: req, at: z.string().datetime(), notes: z.string().max(1000).optional() }).safeParse(obj(fd));
  if (!p.success) return { error: "Pick a date and time." };
  try {
    const ctx = await requireCtx();
    const r = await scheduleNext(ctx, { ...p.data, at: new Date(p.data.at) });
    if (!r.duplicate) after(() => pushLeadNow(p.data.leadId)); // the next date is part of the sheet's summary line
    return done("Follow-up scheduled.");
  } catch (e) { return fail(e); }
}

export async function assignAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, requestId: req, ownerId: z.string().uuid().or(z.literal("")), reason: z.string().max(300).optional() }).safeParse(obj(fd));
  if (!p.success) return { error: "Invalid assignment." };
  try {
    const ctx = await requireCtx();
    const r = await assignLead(ctx, { leadId: p.data.leadId, ownerId: p.data.ownerId || null, requestId: p.data.requestId, reason: p.data.reason });
    return done("unchanged" in r && r.unchanged ? "Already assigned to them." : "Assigned.");
  } catch (e) { return fail(e); }
}

/**
 * The "Lead status" half of Log result. `choice` is "s:<status>" for an open status, or "c:<outcome>" for a final one, which closes
 * the lead when `close` is ticked (a win always closes). A closed lead is reopened first, so its status can always be changed here.
 */
const OPEN_STATUS = ["new", "contacted", "interested", "proposal_sent", "cold"] as const;
export async function leadStatusAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({
    leadId: uuid, requestId: req, choice: z.string().regex(/^[sc]:[a-z_]+$/), close: z.literal("1").optional(), reason: z.string().trim().max(500).optional(),
  }).safeParse(obj(fd));
  if (!p.success) return { error: "Choose a status." };
  const [kind, value] = p.data.choice.split(":") as ["s" | "c", string];
  const outcome = kind === "c" ? schema.outcomeEnum.enumValues.find((o) => o === value) : undefined;
  const status = kind === "s" ? OPEN_STATUS.find((s) => s === value) : undefined;
  if (!outcome && !status) return { error: "Choose a status." };
  const { leadId, requestId, reason } = p.data;
  try {
    const ctx = await requireCtx();
    const { db } = await import("@/db");
    const { and, eq } = await import("drizzle-orm");
    const [lead] = await db.select({ closedAt: schema.lead.closedAt, outcome: schema.lead.outcome, status: schema.lead.status }).from(schema.lead)
      .where(and(eq(schema.lead.id, leadId), eq(schema.lead.workspaceId, ctx.workspaceId))).limit(1);
    if (!lead) return { error: "Lead not found." };
    const closing = !!outcome && (p.data.close === "1" || outcome === "converted");
    if (closing && lead.closedAt && lead.outcome === outcome) {
      if (reason) await addNote(ctx, { leadId, requestId: `${requestId}:n`, text: reason });
      return done("Already closed with that status.");
    }
    if (lead.closedAt) await reopenLead(ctx, { leadId, requestId: `${requestId}:o` });
    let message: string;
    if (closing) {
      await closeLead(ctx, { leadId, requestId: `${requestId}:c`, outcome: outcome!, reason: reason || undefined });
      message = "Status saved and the lead is closed.";
    } else {
      // A final status kept open: the lead stays workable as "Cold", with the status written in its notes.
      const to = status ?? "cold";
      // Reopening sets a status of its own, so after a reopen the chosen one is always written.
      if (lead.closedAt || to !== lead.status) await updateLead(ctx, { leadId, requestId: `${requestId}:s`, status: to });
      const said = outcome ? `Status: ${outcome.replace(/_/g, " ")} (kept open)${reason ? `. ${reason}` : ""}` : reason;
      if (said) await addNote(ctx, { leadId, requestId: `${requestId}:n`, text: said });
      message = lead.closedAt ? "Reopened and status saved." : "Status saved.";
    }
    after(() => pushLeadNow(leadId));
    return done(message);
  } catch (e) { return fail(e); }
}

export async function updateLeadAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({
    leadId: uuid, requestId: req, name: z.string().max(200).optional(), phone: z.string().max(60).optional(),
    email: z.string().max(200).optional(), source: z.string().max(100).optional(), campaign: z.string().max(100).optional(),
    status: z.string().max(40).optional(), priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    company: z.string().max(200).optional(), title: z.string().max(200).optional(), website: z.string().max(300).optional(),
    location: z.string().max(200).optional(), notes: z.string().max(4000).optional(),
  }).safeParse(obj(fd));
  if (!p.success) return { error: "Check the fields and try again." };
  const { normalizeWebsiteInput } = await import("@/lib/url");
  const website = p.data.website === undefined ? undefined : normalizeWebsiteInput(p.data.website);
  if (website === null) return { error: "Use a web address that starts with http:// or https://, or just the domain." };
  try {
    const ctx = await requireCtx();
    const r = await updateLead(ctx, { ...p.data, website });
    if (!("unchanged" in r && r.unchanged) && !r.duplicate) after(() => pushLeadNow(p.data.leadId)); // two-way sheets get the edit in seconds
    return done("unchanged" in r && r.unchanged ? "Nothing to change." : "Saved.");
  } catch (e) { return fail(e); }
}

export async function noteAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, requestId: req, text: z.string().max(2000) }).safeParse(obj(fd));
  if (!p.success) return { error: "Write a note first." };
  try {
    const ctx = await requireCtx();
    const r = await addNote(ctx, p.data);
    if (!r.duplicate) after(() => pushLeadNow(p.data.leadId)); // the newest note is part of the sheet's summary line
    return done("Note added.");
  } catch (e) { return fail(e); }
}

export async function milestoneAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({
    leadId: uuid, requestId: req, on: z.enum(["1", "0"]),
    milestone: z.enum(["appDownloadedAt", "referralSharedAt", "cardPurchasedAt", "spendingStartedAt"]),
  }).safeParse(obj(fd));
  if (!p.success) return { error: "Invalid milestone." };
  try {
    const ctx = await requireCtx();
    await setMilestone(ctx, { ...p.data, on: p.data.on === "1" });
    after(() => pushLeadNow(p.data.leadId));
    return done("Updated.");
  } catch (e) { return fail(e); }
}

export async function journeyAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ leadId: uuid, requestId: req, stage: z.enum(STAGES).optional(), now: z.enum(NOWS).optional(), wasStage: z.enum(STAGES).optional(), wasNow: z.enum(NOWS).optional(), reason: z.string().max(300).optional() }).safeParse(obj(fd));
  if (!p.success) return { error: "Choose a stage and what is happening now." };
  try {
    const ctx = await requireCtx();
    const r = await setJourney(ctx, p.data);
    if (!r.duplicate) after(() => pushLeadNow(p.data.leadId));
    return done("unchanged" in r && r.unchanged ? "Nothing to change." : "Journey updated.");
  } catch (e) { return fail(e); }
}

export async function bulkAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({
    kind: z.enum(["assign", "reschedule"]), requestId: req, ids: z.string().min(36),
    ownerId: z.string().uuid().or(z.literal("")).optional(), hours: z.coerce.number().min(1).max(24 * 30).optional(),
  }).safeParse(obj(fd));
  if (!p.success) return { error: "Select leads and choose an action." };
  const ids = p.data.ids.split(",").filter((x) => uuid.safeParse(x).success);
  if (!ids.length) return { error: "Select at least one lead." };
  try {
    const ctx = await requireCtx();
    const r = p.data.kind === "assign"
      ? await bulkAssign(ctx, ids, p.data.ownerId || null, p.data.requestId)
      : await bulkReschedule(ctx, ids, p.data.hours ?? 24, p.data.requestId);
    revalidatePath("/", "layout");
    return r.failed.length ? { ok: true, message: `${r.done} updated, ${r.failed.length} skipped.`, error: r.failed[0].split(": ")[1] } : { ok: true, message: `${r.done} updated.` };
  } catch (e) { return fail(e); }
}
