import "server-only";
import { and, count, eq, isNull } from "drizzle-orm";
import { schema } from "@/db";
import { dbTx, type Tx } from "@/db/tx";
import type { Ctx } from "@/lib/session";
import { notify } from "@/lib/notify";
import {
  dueFor, nextStep, readSettings, retryAt, type Settings, type Step,
} from "@/lib/schedule";
import { cardFlowOf, recordJourney } from "@/lib/journey-db";
import { NOW_LABEL, STAGE_LABEL, isStop, milestonesOf, rank, stageOfMilestone, type Now, type Stage } from "@/lib/journey";

const L = schema.lead;
const T = schema.followUpTask;
const A = schema.leadActivity;

export class EngineError extends Error {}

export type Outcome = (typeof schema.interactionOutcomeEnum.enumValues)[number];
export type Channel = (typeof schema.channelEnum.enumValues)[number];
export type LeadOutcome = (typeof schema.outcomeEnum.enumValues)[number];
type LeadRow = typeof L.$inferSelect;
type TaskRow = typeof T.$inferSelect;
type LeadUpdate = Partial<typeof L.$inferInsert>;

export const OUTCOME_LABEL: Record<Outcome, string> = {
  reached: "Spoke to lead", no_answer: "No answer", interested: "Interested",
  callback_requested: "Callback requested", converted: "Converted", not_interested: "Not interested", dropped: "Dropped",
};
const CHANNEL_LABEL: Record<Channel, string> = { call: "call", whatsapp: "WhatsApp", email: "email", sms: "SMS", other: "contact" };

/* ---------------- helpers ---------------- */

async function loadLead(tx: Tx, ctx: Ctx, leadId: string): Promise<LeadRow> {
  const [lead] = await tx.select().from(L)
    .where(and(eq(L.id, leadId), eq(L.workspaceId, ctx.workspaceId), isNull(L.mergedIntoId)))
    .for("update");
  if (!lead) throw new EngineError("Lead not found.");
  if (ctx.role === "viewer") throw new EngineError("Your role is read-only.");
  if (ctx.role === "bd" && lead.ownerId !== ctx.memberId) throw new EngineError("This lead belongs to someone else.");
  return lead;
}

function requireManager(ctx: Ctx) {
  if (ctx.role !== "admin" && ctx.role !== "manager") throw new EngineError("Only managers and admins can do this.");
}

async function settingsOf(tx: Tx, ctx: Ctx): Promise<Settings> {
  const [w] = await tx.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, ctx.workspaceId));
  return readSettings(w?.s);
}

async function seen(tx: Tx, leadId: string, key: string) {
  const [e] = await tx.select({ id: A.id }).from(A).where(and(eq(A.leadId, leadId), eq(A.idempotencyKey, key))).limit(1);
  return !!e;
}

async function pendingTask(tx: Tx, leadId: string): Promise<TaskRow | undefined> {
  const [t] = await tx.select().from(T).where(and(eq(T.leadId, leadId), eq(T.status, "pending"))).for("update");
  return t;
}

async function log(tx: Tx, ctx: Ctx, lead: LeadRow, a: {
  type: (typeof schema.activityTypeEnum.enumValues)[number]; summary: string; key?: string;
  channel?: Channel | null; outcome?: Outcome | null; data?: Record<string, unknown>;
}) {
  await tx.insert(A).values({
    leadId: lead.id, workspaceId: ctx.workspaceId, type: a.type, actorId: ctx.userId, summary: a.summary,
    channel: a.channel ?? null, outcome: a.outcome ?? null, data: a.data ?? {}, idempotencyKey: a.key ?? null,
  }).onConflictDoNothing();
}

/** One task per lead+step+attempt number. The partial unique index also guarantees a single open task per lead. */
async function createTask(tx: Tx, ctx: Ctx, lead: LeadRow, step: Step, dueAt: Date, extra: { anchor?: Date | null; priority?: "low" | "normal" | "high" | "urgent"; ownerId?: string | null } = {}) {
  const [{ n }] = await tx.select({ n: count() }).from(T).where(and(eq(T.leadId, lead.id), eq(T.step, step)));
  const [t] = await tx.insert(T).values({
    workspaceId: ctx.workspaceId, leadId: lead.id, step, dueAt,
    ownerId: extra.ownerId === undefined ? lead.ownerId : extra.ownerId,
    priority: extra.priority ?? "normal", anchorAt: extra.anchor ?? null, createdBy: ctx.userId,
    dedupeKey: `${lead.id}:${step}:${n}`,
  }).returning();
  return t;
}

/** Moves the lead on after a task was completed. Returns the lead fields to write. */
async function advance(tx: Tx, ctx: Ctx, lead: LeadRow, task: TaskRow, anchor: Date, now: Date, s: Settings): Promise<LeadUpdate> {
  const next = nextStep(task.step);
  if (!next) return { followUpStep: "completed", nextFollowUpAt: null };
  const due = dueFor(next, anchor, now, s);
  await createTask(tx, ctx, lead, next, due, { anchor });
  return { followUpStep: next, nextFollowUpAt: due };
}

function closeFields(lead: LeadRow, outcome: LeadOutcome, now: Date, reason?: string | null): LeadUpdate {
  const status = outcome === "converted" ? "converted" : outcome === "not_interested" ? "not_interested" : outcome === "no_response" ? "no_response" : "cold";
  return {
    outcome, status, closedAt: now, closureReason: reason || null, followUpStep: "completed", nextFollowUpAt: null,
    // Someone who paid and later stops is still a conversion; its date is kept.
    convertedAt: outcome === "converted" ? lead.convertedAt ?? now : rank(lead.stage) >= rank("first_payment") ? lead.convertedAt : null,
  };
}

async function saveLead(tx: Tx, ctx: Ctx, lead: LeadRow, upd: LeadUpdate, now: Date) {
  await tx.update(L).set({ ...upd, updatedAt: now, updatedBy: ctx.userId, version: lead.version + 1 }).where(eq(L.id, lead.id));
}

/** What a logged result says about the journey. Two unanswered attempts in a row count as "gone quiet". */
function journeyOf(outcome: Outcome, lead: LeadRow): { stage?: Stage; now?: Now } {
  switch (outcome) {
    case "reached": return { stage: "talking", now: "waiting" };
    case "interested": return { stage: "interested", now: "waiting" };
    case "callback_requested": return { stage: "talking", now: "busy" };
    case "converted": return { stage: "first_payment", now: "your_turn" };
    case "not_interested": return { now: "said_no" };
    case "dropped": return { now: "not_a_fit" };
    case "no_answer": return lead.lastResult === "no_answer" ? { now: "gone_quiet" } : lead.nowState === "call_first" ? {} : { now: "waiting" };
  }
}

const NOW_OF_CLOSE: Record<LeadOutcome, Now> = {
  converted: "your_turn", not_interested: "said_no", no_response: "gone_quiet", dropped: "not_a_fit", duplicate: "not_a_fit", invalid: "not_a_fit", other: "not_a_fit",
};

/** Fields that open a closed lead again, with a follow-up task so it cannot be forgotten. */
async function reopenFields(tx: Tx, ctx: Ctx, lead: LeadRow, now: Date): Promise<LeadUpdate> {
  const s = await settingsOf(tx, ctx);
  const upd: LeadUpdate = { outcome: null, closedAt: null, closureReason: null, convertedAt: null, status: lead.firstContactedAt ? "contacted" : "new" };
  if (rank(lead.stage) >= rank("first_payment") && await cardFlowOf(tx, ctx.workspaceId)) Object.assign(upd, { status: "converted", convertedAt: lead.convertedAt ?? now });
  const step: Step = lead.firstContactedAt ? "h24" : "contact_started";
  upd.followUpStep = step;
  if (lead.ownerId && !(await pendingTask(tx, lead.id))) {
    const due = dueFor(step, lead.firstContactedAt ?? now, now, s);
    await createTask(tx, ctx, lead, step, due, { anchor: lead.firstContactedAt });
    upd.nextFollowUpAt = due;
  }
  return upd;
}

/* ---------------- record a contact attempt / result ---------------- */

export async function recordOutcome(ctx: Ctx, i: {
  leadId: string; requestId: string; outcome: Outcome; channel: Channel; notes?: string; nextAt?: Date | null;
}) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `outcome:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    if (lead.closedAt) throw new EngineError("This lead is closed. Reopen it first.");

    const now = new Date();
    const s = await settingsOf(tx, ctx);
    const task = await pendingTask(tx, lead.id);
    const contacted = i.outcome !== "no_answer";
    const upd: LeadUpdate = { followUpAttempts: lead.followUpAttempts + 1, lastResult: i.outcome };
    if (contacted) {
      upd.lastContactedAt = now;
      if (!lead.firstContactedAt) upd.firstContactedAt = now;
    }
    const anchor = (upd.firstContactedAt as Date | undefined) ?? lead.firstContactedAt ?? now;
    const via = CHANNEL_LABEL[i.channel];
    const notes = i.notes?.trim() || null;
    let summary = `${OUTCOME_LABEL[i.outcome]} (${via})`;
    let type: "contacted" | "no_answer" | "closed" = i.outcome === "no_answer" ? "no_answer" : "contacted";

    const finishTask = async (t: TaskRow) => {
      await tx.update(T).set({
        status: "completed", outcome: i.outcome, channel: i.channel, notes, completedAt: now, completedBy: ctx.userId,
        attempts: t.attempts + 1, updatedAt: now,
      }).where(eq(T.id, t.id));
    };

    switch (i.outcome) {
      case "no_answer": {
        if (!task) { summary += ". No follow-up is scheduled"; break; }
        const attempts = task.attempts + 1;
        if (attempts >= s.maxNoAnswer) {
          // The sequence moves on, but the lead is never closed because of unanswered attempts.
          await finishTask(task);
          Object.assign(upd, await advance(tx, ctx, lead, task, anchor, now, s));
          summary += `. ${attempts} unanswered attempts, moving to the next step`;
        } else {
          const at = retryAt(now, s);
          await tx.update(T).set({ attempts, dueAt: at, channel: i.channel, notes, updatedAt: now }).where(eq(T.id, task.id));
          upd.nextFollowUpAt = at;
          summary += `. Retry scheduled (attempt ${attempts} of ${s.maxNoAnswer})`;
        }
        break;
      }
      case "reached":
      case "interested": {
        // Someone who had gone quiet and answers now is back where they were, not still "no response".
        if (i.outcome === "reached" && lead.kind === "client" && lead.status === "no_response") upd.status = rank(lead.stage) >= rank("interested") ? "interested" : "contacted";
        else if (lead.status === "new" || (i.outcome === "interested" && lead.status !== "proposal_sent" && lead.status !== "converted")) upd.status = i.outcome === "interested" ? "interested" : "contacted";
        if (task) {
          await finishTask(task);
          Object.assign(upd, await advance(tx, ctx, lead, task, anchor, now, s));
        }
        break;
      }
      case "callback_requested": {
        const at = i.nextAt ?? new Date(now.getTime() + 24 * 3_600_000);
        if (at.getTime() < now.getTime() - 60_000) throw new EngineError("Pick a callback time in the future.");
        if (lead.status === "new") upd.status = "contacted";
        else if (lead.kind === "client" && lead.status === "no_response") upd.status = rank(lead.stage) >= rank("interested") ? "interested" : "contacted";
        const step: Step = task ? (task.step as Step) : lead.followUpStep === "completed" ? "final" : lead.followUpStep;
        if (task) await finishTask(task);
        await createTask(tx, ctx, lead, step, at, { anchor, priority: "high" });
        upd.followUpStep = step;
        upd.nextFollowUpAt = at;
        summary += ` for ${at.toISOString()}`;
        break;
      }
      case "converted":
      case "not_interested":
      case "dropped": {
        if (task) await finishTask(task);
        Object.assign(upd, closeFields(lead, i.outcome, now, notes));
        type = "closed";
        break;
      }
    }

    if (i.outcome === "converted" && !lead.spendingStartedAt && await cardFlowOf(tx, ctx.workspaceId)) upd.spendingStartedAt = now;
    Object.assign(upd, await recordJourney(tx, lead, { ...journeyOf(i.outcome, lead), at: now, source: "crm", actorId: ctx.userId, reason: i.outcome === "not_interested" || i.outcome === "callback_requested" ? notes : null }));
    await saveLead(tx, ctx, lead, upd, now);
    await log(tx, ctx, lead, { type, summary, key, channel: i.channel, outcome: i.outcome, data: { notes, taskId: task?.id ?? null } });
    return { duplicate: false as const, nextAt: (upd.nextFollowUpAt as Date | null | undefined) ?? lead.nextFollowUpAt };
  });
}

/* ---------------- schedule / reschedule ---------------- */

export async function scheduleNext(ctx: Ctx, i: { leadId: string; requestId: string; at: Date; notes?: string }) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `schedule:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    if (lead.closedAt) throw new EngineError("This lead is closed. Reopen it first.");
    const now = new Date();
    if (i.at.getTime() < now.getTime() - 60_000) throw new EngineError("Pick a time in the future.");
    const task = await pendingTask(tx, lead.id);
    const step: Step = task ? (task.step as Step) : lead.followUpStep === "completed" ? "final" : lead.followUpStep;
    if (task) await tx.update(T).set({ status: "rescheduled", notes: i.notes?.trim() || task.notes, updatedAt: now }).where(eq(T.id, task.id));
    await createTask(tx, ctx, lead, step, i.at, { anchor: lead.firstContactedAt, priority: task?.priority ?? "normal" });
    await saveLead(tx, ctx, lead, { followUpStep: step, nextFollowUpAt: i.at }, now);
    await log(tx, ctx, lead, { type: "followup_rescheduled", summary: `Follow-up rescheduled to ${i.at.toISOString()}`, key, data: { from: task?.dueAt ?? null, to: i.at, notes: i.notes ?? null } });
    return { duplicate: false as const };
  });
}

/* ---------------- assignment ---------------- */

export async function assignLead(ctx: Ctx, i: { leadId: string; ownerId: string | null; requestId: string; reason?: string }) {
  requireManager(ctx);
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `assign:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    let ownerName = "nobody";
    if (i.ownerId) {
      const [m] = await tx.select().from(schema.workspaceMember)
        .where(and(eq(schema.workspaceMember.id, i.ownerId), eq(schema.workspaceMember.workspaceId, ctx.workspaceId), eq(schema.workspaceMember.active, true)));
      if (!m) throw new EngineError("That team member is not active in this workspace.");
      if (m.role === "viewer") throw new EngineError("Read-only members cannot own leads.");
      ownerName = m.displayName;
    }
    if (lead.ownerId === i.ownerId) return { duplicate: false as const, unchanged: true as const };
    const now = new Date();
    const s = await settingsOf(tx, ctx);
    const upd: LeadUpdate = { ownerId: i.ownerId };
    let task = await pendingTask(tx, lead.id);
    if (task) {
      await tx.update(T).set({ ownerId: i.ownerId, updatedAt: now }).where(eq(T.id, task.id));
    } else if (i.ownerId && !lead.closedAt && !lead.firstContactedAt) {
      const due = dueFor("contact_started", now, now, s);
      task = await createTask(tx, ctx, lead, "contact_started", due, { ownerId: i.ownerId });
      upd.followUpStep = "contact_started";
      upd.nextFollowUpAt = due;
    }
    await saveLead(tx, ctx, lead, upd, now);
    await log(tx, ctx, lead, {
      type: "assigned", summary: `Assigned to ${ownerName}${i.reason ? `: ${i.reason}` : ""}`, key,
      data: { from: lead.ownerId, to: i.ownerId, reason: i.reason ?? null },
    });
    if (i.ownerId && i.ownerId !== ctx.memberId) {
      await notify(tx, { workspaceId: ctx.workspaceId, memberId: i.ownerId, kind: "assignment", title: `New lead: ${lead.name}`, body: i.reason, leadId: lead.id, taskId: task?.id, dedupeKey: `assign:${lead.id}:${key}` });
    }
    return { duplicate: false as const };
  });
}

/* ---------------- close / reopen ---------------- */

export async function closeLead(ctx: Ctx, i: { leadId: string; outcome: LeadOutcome; reason?: string; requestId: string }) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `close:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    if (lead.closedAt) throw new EngineError("This lead is already closed.");
    const now = new Date();
    const task = await pendingTask(tx, lead.id);
    if (task) await tx.update(T).set({ status: "cancelled", updatedAt: now, notes: `Lead closed: ${i.outcome}` }).where(eq(T.id, task.id));
    const journey = await recordJourney(tx, lead, { stage: i.outcome === "converted" ? "first_payment" : null, now: NOW_OF_CLOSE[i.outcome], at: now, source: "crm", actorId: ctx.userId, reason: i.reason });
    const paid: LeadUpdate = i.outcome === "converted" && !lead.spendingStartedAt && await cardFlowOf(tx, ctx.workspaceId) ? { spendingStartedAt: now } : {};
    await saveLead(tx, ctx, lead, { ...closeFields(lead, i.outcome, now, i.reason), ...paid, ...journey }, now);
    await log(tx, ctx, lead, { type: "closed", summary: `Closed as ${i.outcome.replace("_", " ")}${i.reason ? `: ${i.reason}` : ""}`, key, data: { outcome: i.outcome, reason: i.reason ?? null } });
    return { duplicate: false as const };
  });
}

export async function reopenLead(ctx: Ctx, i: { leadId: string; requestId: string }) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `reopen:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    if (!lead.closedAt) throw new EngineError("This lead is not closed.");
    const now = new Date();
    const upd = await reopenFields(tx, ctx, lead, now);
    Object.assign(upd, await recordJourney(tx, lead, { now: "your_turn", at: now, source: "crm", actorId: ctx.userId, reason: "Reopened" }));
    await saveLead(tx, ctx, lead, upd, now);
    await log(tx, ctx, lead, { type: "reopened", summary: "Lead reopened", key });
    return { duplicate: false as const };
  });
}

/* ---------------- edits, notes, milestones ---------------- */

const EDITABLE_STATUS = ["new", "contacted", "interested", "proposal_sent", "cold"] as const;

export async function updateLead(ctx: Ctx, i: {
  leadId: string; requestId: string;
  name?: string; phone?: string | null; email?: string | null; source?: string | null; campaign?: string | null;
  status?: string; priority?: "low" | "normal" | "high" | "urgent";
  company?: string | null; title?: string | null; website?: string | null; location?: string | null; notes?: string | null;
  /** A line added to the end of the notes as they are inside this transaction, so a concurrent edit is not overwritten. Skipped when already there. */
  appendNotes?: string;
}) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `edit:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    const upd: LeadUpdate = {};
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const set = <K extends keyof LeadUpdate>(k: K, v: LeadUpdate[K], label = String(k)) => {
      if (v !== undefined && v !== (lead as Record<string, unknown>)[k as string]) { upd[k] = v; changes[label] = { from: (lead as Record<string, unknown>)[k as string], to: v }; }
    };
    if (i.name !== undefined) { if (!i.name.trim()) throw new EngineError("Name cannot be empty."); set("name", i.name.trim()); }
    if (i.phone !== undefined) {
      const { normalizePhone } = await import("@/lib/phone");
      const p = i.phone?.trim() || null;
      set("phoneRaw", p, "phone");
      if (p !== lead.phoneRaw) upd.phoneNorm = normalizePhone(p);
    }
    if (i.email !== undefined) { const e = i.email?.trim() || null; set("email", e); if (e !== lead.email) upd.emailNorm = e ? e.toLowerCase() : null; }
    if (i.source !== undefined) set("source", i.source?.trim() || null);
    if (i.campaign !== undefined) set("campaign", i.campaign?.trim() || null);
    if (i.company !== undefined) set("company", i.company?.trim() || null);
    if (i.title !== undefined) set("title", i.title?.trim() || null);
    if (i.location !== undefined) set("location", i.location?.trim() || null);
    if (i.notes !== undefined) set("notes", i.notes?.trim() || null);
    if (i.appendNotes?.trim() && !(upd.notes ?? lead.notes ?? "").includes(i.appendNotes.trim())) {
      set("notes", [upd.notes ?? lead.notes, i.appendNotes.trim()].filter(Boolean).join("\n"));
    }
    if (i.website !== undefined) {
      const w = i.website?.trim() || null;
      set("website", w);
      if (w !== lead.website) { const { normalizeDomain } = await import("@/lib/signals/normalize"); upd.companyDomain = normalizeDomain(w); }
    }
    if (i.priority) set("priority", i.priority);
    let statusChange = false;
    if (i.status && i.status !== lead.status) {
      if (!(EDITABLE_STATUS as readonly string[]).includes(i.status)) throw new EngineError("Use Close lead to set a final status.");
      if (lead.closedAt) throw new EngineError("Reopen the lead before changing its status.");
      upd.status = i.status as LeadRow["status"];
      changes.status = { from: lead.status, to: i.status };
      statusChange = true;
    }
    if (Object.keys(changes).length === 0) return { duplicate: false as const, unchanged: true as const };
    const now = new Date();
    if (statusChange) {
      const stage: Stage | null = i.status === "contacted" ? "talking" : i.status === "interested" || i.status === "proposal_sent" ? "interested" : null;
      Object.assign(upd, await recordJourney(tx, lead, { stage, at: now, source: "crm", actorId: ctx.userId }));
    }
    await saveLead(tx, ctx, lead, upd, now);
    await log(tx, ctx, lead, {
      type: statusChange && Object.keys(changes).length === 1 ? "status_changed" : "edited",
      summary: `Updated ${Object.keys(changes).join(", ")}`, key, data: { changes },
    });
    return { duplicate: false as const };
  });
}

export async function addNote(ctx: Ctx, i: { leadId: string; requestId: string; text: string }) {
  const text = i.text.trim();
  if (!text) throw new EngineError("Write a note first.");
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `note:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    await log(tx, ctx, lead, { type: "note", summary: text.slice(0, 2000), key });
    return { duplicate: false as const };
  });
}

export const MILESTONES = ["appDownloadedAt", "referralSharedAt", "cardPurchasedAt", "spendingStartedAt"] as const;
export type Milestone = (typeof MILESTONES)[number];
const MS_LABEL: Record<Milestone, string> = {
  appDownloadedAt: "App downloaded", referralSharedAt: "Referral code shared", cardPurchasedAt: "Card purchased", spendingStartedAt: "Spending started",
};

export async function setMilestone(ctx: Ctx, i: { leadId: string; requestId: string; milestone: Milestone; on: boolean }) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `ms:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    const now = new Date();
    if (Boolean(lead[i.milestone]) === i.on) return { duplicate: false as const, unchanged: true as const };
    const upd: LeadUpdate = { [i.milestone]: i.on ? now : null };
    const cardFlow = await cardFlowOf(tx, ctx.workspaceId);
    const paid = i.milestone === "spendingStartedAt";
    if (i.on) {
      // Someone who said no or went quiet, and then used the card after all, is an open lead again. Their history keeps both.
      const back = cardFlow && !!lead.closedAt && lead.outcome !== "converted";
      if (back) Object.assign(upd, await reopenFields(tx, ctx, lead, now), { status: "interested" });
      if (cardFlow && paid) Object.assign(upd, { status: "converted", convertedAt: lead.convertedAt ?? now });
      const moved = back || (cardFlow && paid);
      Object.assign(upd, await recordJourney(tx, lead, { stage: stageOfMilestone(i.milestone), now: moved ? "your_turn" : null, at: now, source: "crm", actorId: ctx.userId }));
    } else if (stageOfMilestone(i.milestone) === lead.stage) {
      // Clearing the milestone that gave the lead its stage is a correction: go back to the furthest one still recorded.
      const left = MILESTONES.filter((m) => m !== i.milestone && lead[m]).map(stageOfMilestone);
      const stage = left.reduce<Stage>((a, b) => (rank(b) > rank(a) ? b : a), "interested");
      Object.assign(upd, await recordJourney(tx, lead, { stage, at: now, source: "crm", actorId: ctx.userId, reason: "Corrected", manual: true }));
      if (cardFlow && paid && lead.status === "converted" && !lead.closedAt) Object.assign(upd, { status: "interested", convertedAt: null });
    }
    await saveLead(tx, ctx, lead, upd, now);
    await log(tx, ctx, lead, { type: "milestone", summary: `${MS_LABEL[i.milestone]} ${i.on ? "recorded" : "cleared"}`, key });
    return { duplicate: false as const };
  });
}

/**
 * Sets Stage or Now by hand. Going back a stage is allowed here and kept in the history as a correction.
 * "Said no" and "Not a fit" close the lead and cancel its follow-up; choosing anything else opens a closed lead again.
 */
export async function setJourney(ctx: Ctx, i: {
  leadId: string; requestId: string; stage?: Stage; now?: Now; reason?: string;
  /** What the form showed when it was opened. A field left as it was is not a change, even when the lead has moved on since. */
  wasStage?: Stage; wasNow?: Now;
}) {
  return dbTx.transaction(async (tx) => {
    const lead = await loadLead(tx, ctx, i.leadId);
    const key = `journey:${i.requestId}`;
    if (await seen(tx, lead.id, key)) return { duplicate: true as const };
    if (lead.kind !== "client") throw new EngineError("Stages apply to client leads only.");
    const now = new Date();
    const toStage = i.stage && i.stage !== lead.stage && i.stage !== i.wasStage ? i.stage : undefined;
    const toNow = i.now && i.now !== lead.nowState && i.now !== i.wasNow ? i.now : undefined;
    if (!toStage && !toNow && !lead.reviewNote) return { duplicate: false as const, unchanged: true as const };
    const upd: LeadUpdate = { reviewNote: null };
    const said: string[] = [];

    if (toNow && isStop(toNow)) {
      const task = await pendingTask(tx, lead.id);
      if (task) await tx.update(T).set({ status: "cancelled", updatedAt: now, notes: NOW_LABEL[toNow] }).where(eq(T.id, task.id));
      Object.assign(upd, closeFields(lead, toNow === "said_no" ? "not_interested" : "invalid", now, i.reason));
    } else if (toNow && lead.closedAt) {
      Object.assign(upd, await reopenFields(tx, ctx, lead, now));
    }
    if (toStage) {
      const need = milestonesOf(toStage);
      for (const m of MILESTONES) {
        if (need.includes(m)) { if (!lead[m]) upd[m] = now; }
        else if (lead[m] && rank(stageOfMilestone(m)) > rank(toStage)) upd[m] = null;
      }
      said.push(`Stage: ${STAGE_LABEL[toStage]}`);
    }
    if (toNow) said.push(`Now: ${NOW_LABEL[toNow]}`);
    // Keep the plain status in step, so lists, reports and the sheet agree with the stage.
    const closed = upd.closedAt === undefined ? lead.closedAt : upd.closedAt;
    const stage = toStage ?? (lead.stage as Stage);
    const won = rank(stage) >= rank("first_payment");
    // Paid and later said no is still a conversion, and correcting the stage corrects that too.
    if (closed && toStage) upd.convertedAt = won ? lead.convertedAt ?? now : null;
    if (!closed) {
      upd.status = won ? "converted" : (toNow ?? lead.nowState) === "gone_quiet" ? "no_response" : rank(stage) >= rank("interested") ? "interested" : stage === "talking" ? "contacted" : "new";
      upd.convertedAt = won ? lead.convertedAt ?? now : null;
    }
    Object.assign(upd, await recordJourney(tx, lead, { stage: toStage, now: toNow, at: now, source: "crm", actorId: ctx.userId, reason: i.reason, manual: true }));
    await saveLead(tx, ctx, lead, upd, now);
    await log(tx, ctx, lead, { type: "edited", summary: `${said.join(". ") || "Checked and confirmed"}${i.reason?.trim() ? ` (${i.reason.trim()})` : ""}`, key, data: { stage: toStage ?? null, now: toNow ?? null } });
    return { duplicate: false as const };
  });
}

/* ---------------- bulk ---------------- */

export async function bulkAssign(ctx: Ctx, ids: string[], ownerId: string | null, requestId: string, reason?: string) {
  requireManager(ctx);
  const results = { done: 0, failed: [] as string[] };
  for (const id of ids.slice(0, 200)) {
    try { await assignLead(ctx, { leadId: id, ownerId, requestId: `${requestId}:${id}`, reason }); results.done++; }
    catch (e) { results.failed.push(`${id}: ${(e as Error).message}`); }
  }
  return results;
}

export async function bulkReschedule(ctx: Ctx, ids: string[], hours: number, requestId: string) {
  const results = { done: 0, failed: [] as string[] };
  const at = new Date(Date.now() + hours * 3_600_000);
  for (const id of ids.slice(0, 200)) {
    try { await scheduleNext(ctx, { leadId: id, at, requestId: `${requestId}:${id}` }); results.done++; }
    catch (e) { results.failed.push(`${id}: ${(e as Error).message}`); }
  }
  return results;
}
