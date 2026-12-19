import "server-only";
import { isPlaceholderTitle } from "@/lib/tabs";
import { createHash, randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import { db, schema } from "@/db";
import { dbTx, type Tx } from "@/db/tx";
import { notify } from "@/lib/notify";
import { dayKey, dueFor, readSettings } from "@/lib/schedule";
import type { ChatProfile } from "@/lib/followup/prompts";
import { fit, promisedAt, slotOn } from "@/lib/followup/timing";
import { clean, isNotQualified, mayApplyProgress, notQualified, planProgress, stateOf, type ProgressBase } from "@/lib/sheetprogress";
import { cardDue, cardFlowOf, isCardFlow, recordJourney } from "@/lib/journey-db";
import { STAGE_LABEL, journeyFromSheet, isStop, rank, type Stage } from "@/lib/journey";
import { sheetText, type Seen } from "@/lib/sheetlabels";
import { SheetsAccessError, SheetsTransientError, listTabsApi, readTableApi, serviceAccountConfigured, spreadsheetTitleApi } from "@/lib/sheetsapi";
import { leadDomain } from "@/lib/discovery/enrich";
import { DEFAULT_COLUMN_MAP, decodeEntities, parseCsv, parseTabList, parseWorksheet, weakKeys, type ColumnMap, type ParsedRow } from "@/lib/sheetparse";

const L = schema.lead;
const CHUNK = 200;
/** Rows written at the same time, each in its own transaction (see ingest). Stays under the connection pool size. */
const PARALLEL = 8; // under the WebSocket pool's 10 connections
const MAX_BYTES = 15 * 1024 * 1024;
const RECENT_LEAD_MS = 7 * 86_400_000; // only fresh leads get an immediate contact task on import
/** Fields the sheet may update, and only while the CRM value is still the one the sheet last wrote. */
export const SOURCE_FIELDS = ["name", "phoneRaw", "email", "campaign", "source"] as const;
export type SourceField = (typeof SOURCE_FIELDS)[number];
export type Base = Record<SourceField, string | null>;

/** Bump when the importer learns to read something new: every row is then read once more, and nothing else changes. */
// 6: every row is read once more for owner names, tab owners, notes and statuses seen but never applied.
// 7: "marketing qualified" is read, and the follow-up rules for it, "No response" and contacted leads reach every row once.
const HASH_VERSION = 7;
/** The card flow reads the same row differently, so switching it on reads every row once more. */
const hashRow = (r: ParsedRow, cardFlow = false) =>
  createHash("sha256").update(JSON.stringify([HASH_VERSION, r.name, r.phoneRaw, r.email, r.campaign, r.source, r.sheetStatus, r.ownerAlias, r.progress, r.company, r.website, ...(cardFlow ? ["card"] : [])])).digest("hex").slice(0, 32);
/** Company, website and company domain from the sheet. They only fill empty fields: a value the team typed is never replaced. */
const companyFields = (r: ParsedRow, have?: { company: string | null; website: string | null; companyDomain: string | null }) => {
  const out: { company?: string; website?: string; companyDomain?: string } = {};
  if (r.company && !have?.company) out.company = r.company;
  if (r.website && !have?.website) out.website = r.website;
  const domain = leadDomain(r.website, r.email);
  if (domain && !have?.companyDomain) out.companyDomain = domain;
  return out;
};
const baseOf = (r: ParsedRow): Base => ({ name: r.name, phoneRaw: r.phoneRaw, email: r.email, campaign: r.campaign, source: r.source });

export class PermanentSyncError extends Error {}
/** Ran out of the time budget. Not a sheet fault: the job is marked partial and the next run carries on. */
export class BudgetError extends Error {}

/**
 * Reads one worksheet as CSV through Google's export endpoint. This works for sheets shared by link and needs no credentials.
 * A private sheet returns an HTML sign-in page, which is reported as a clear, recoverable error
 * (the OAuth reader replaces this function once Google credentials exist).
 */
export async function fetchWorksheetCsv(spreadsheetId: string, gid: string, deadline?: number): Promise<string[][]> {
  // Preferred: the Sheets API as the service account, which also works for private sheets.
  // Not shared with it? Fall back to the public CSV link so existing link-shared connections keep working.
  if (serviceAccountConfigured()) {
    try { return await readTableApi(spreadsheetId, gid, deadline); }
    catch (e) {
      if (e instanceof SheetsAccessError) {
        try { return await fetchCsv(spreadsheetId, gid, deadline); }
        catch (e2) { throw e2 instanceof PermanentSyncError ? new PermanentSyncError(e.message) : e2; } // the API message says how to fix access
      }
      throw apiFailure(e, deadline);
    }
  }
  return fetchCsv(spreadsheetId, gid, deadline);
}

/** Turns a temporary Sheets API failure into the errors the sync loop understands. */
export function apiFailure(e: unknown, deadline?: number): unknown {
  if (e instanceof SheetsTransientError) return deadline && Date.now() > deadline - 2_000 ? new BudgetError(e.message) : new Error(e.message);
  if (e instanceof SheetsAccessError) return new PermanentSyncError(e.message);
  return e;
}

async function fetchCsv(spreadsheetId: string, gid: string, deadline?: number): Promise<string[][]> {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline ? deadline - Date.now() : 15_000;
    if (left < 2_000) throw new BudgetError("Out of time for this run; the next run continues.");
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(Math.min(15_000, left)), redirect: "follow", cache: "no-store" });
      if (res.status === 429 || res.status >= 500) throw new Error(`Google returned ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !type.includes("csv")) throw new PermanentSyncError("The sheet is not readable. Share it as “anyone with the link can view” or connect with Google.");
      if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new PermanentSyncError("The worksheet is larger than 15 MB.");
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > MAX_BYTES) throw new PermanentSyncError("The worksheet is larger than 15 MB.");
      return parseCsv(buf.toString("utf8"));
    } catch (e) {
      if (e instanceof PermanentSyncError || e instanceof BudgetError) throw e;
      lastErr = e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); // exponential backoff
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Google could not be reached.");
}

/** Lists the tabs of a link-shared spreadsheet (needs no credentials). Throws a clear error when the sheet is private or the list cannot be found. */
export async function fetchTabList(spreadsheetId: string): Promise<{ gid: string; title: string }[]> {
  let apiMessage: string | null = null;
  if (serviceAccountConfigured()) {
    try { const tabs = await listTabsApi(spreadsheetId, undefined, true); if (tabs.length) return tabs; }
    catch (e) { if (!(e instanceof SheetsAccessError)) throw apiFailure(e); apiMessage = e.message; } // not shared with the service account: try the public page
  }
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/htmlview`;
  let res: Response;
  try { res = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: "follow", cache: "no-store", headers: { "user-agent": "Mozilla/5.0" } }); }
  catch { throw new Error("Google could not be reached. Try again."); }
  const html = res.ok ? (await res.text()).slice(0, 3 * 1024 * 1024) : "";
  const tabs = parseTabList(html);
  if (!tabs.length) throw new PermanentSyncError(apiMessage ?? "Could not list the tabs of this sheet. Make sure it is shared as “anyone with the link can view”, or connect one tab at a time.");
  return tabs;
}

/** The spreadsheet's name, or null when Google will not say. Best effort: never throws. */
export async function fetchSheetTitle(spreadsheetId: string): Promise<string | null> {
  if (serviceAccountConfigured()) {
    try { const t = await spreadsheetTitleApi(spreadsheetId); if (t) return t.slice(0, 120); } catch { /* not shared with it: try the public page */ }
  }
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/htmlview`, { signal: AbortSignal.timeout(10_000), redirect: "follow", cache: "no-store", headers: { "user-agent": "Mozilla/5.0" } });
    if (!res.ok) return null;
    const m = (await res.text()).slice(0, 200_000).match(/<title>([^<]*)<\/title>/i);
    const t = m && decodeEntities(m[1]).replace(/\s*-\s*Google (Sheets|Drive|Docs)\s*$/i, "").trim();
    return t && !/^(sign in|google sheets)/i.test(t) ? t.slice(0, 120) : null;
  } catch { return null; }
}

export type SyncSummary = {
  seen: number; created: number; updated: number; skipped: number; assigned: number; possibleDuplicates: number; conflicts: number; progressed: number;
  skippedReasons: string[]; ran: boolean; partial?: boolean;
};
const emptySummary = (): SyncSummary => ({ seen: 0, created: 0, updated: 0, skipped: 0, assigned: 0, possibleDuplicates: 0, conflicts: 0, progressed: 0, skippedReasons: [], ran: true });

/** Matches sheet names to people: explicit admin aliases first, then an exact (case-insensitive) display name. */
async function ownerResolver(workspaceId: string) {
  const members = await db.select({ id: schema.workspaceMember.id, name: schema.workspaceMember.displayName, role: schema.workspaceMember.role })
    .from(schema.workspaceMember).where(and(eq(schema.workspaceMember.workspaceId, workspaceId), eq(schema.workspaceMember.active, true)));
  const aliases = await db.select().from(schema.identityAlias).where(eq(schema.identityAlias.workspaceId, workspaceId));
  const ok = new Map(members.filter((m) => m.role !== "viewer").map((m) => [m.id, m]));
  const byAlias = new Map(aliases.map((a) => [a.alias.toLowerCase(), a.memberId]));
  const byName = new Map(members.map((m) => [m.name.trim().toLowerCase(), m.id]));
  // The sheet usually says just "Fazal" for "Fazal Elahi": a first name counts when only one active teammate has it.
  const byFirst = new Map<string, string[]>();
  for (const m of members) { if (!ok.has(m.id)) continue; const f = m.name.trim().toLowerCase().split(/\s+/)[0]; if (f) byFirst.set(f, [...(byFirst.get(f) ?? []), m.id]); }
  return (alias: string | null): { memberId: string | null; unmapped: boolean } => {
    if (!alias?.trim()) return { memberId: null, unmapped: false };
    const k = alias.trim().toLowerCase();
    if (byAlias.has(k)) { const id = byAlias.get(k) ?? null; return { memberId: id && ok.has(id) ? id : null, unmapped: false }; }
    const first = byFirst.get(k);
    const id = byName.get(k) ?? (first?.length === 1 ? first[0] : undefined);
    return id && ok.has(id) ? { memberId: id, unmapped: false } : { memberId: null, unmapped: true };
  };
}

type Resolver = Awaited<ReturnType<typeof ownerResolver>>;

/** "Facebook Instant Form - WhatsApp (Fazal)" -> "Fazal": the name in brackets at the end of a tab's title, if any. */
export function tabOwnerOf(title: string | null | undefined): string | null {
  return title?.match(/\(([^()]{2,40})\)\s*$/)?.[1]?.trim() || null;
}

/** Sheet notes and app notes when both changed: the sheet's text, then any app lines it does not already contain. */
export function mergeNotes(sheet: string, app: string): string {
  const extra = app.split("\n").map((x) => x.trim()).filter((x) => x && !sheet.includes(x));
  return [sheet.trim(), ...extra].filter(Boolean).join("\n").slice(0, 4000);
}

export async function syncConnection(
  connectionId: string, trigger: "manual" | "cron" | "initial", actorUserId?: string, deadline?: number,
): Promise<SyncSummary> {
  const [conn] = await db.select().from(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connectionId));
  if (!conn) throw new Error("Connection not found");
  const [ws] = await db.select().from(schema.workspace).where(eq(schema.workspace.id, conn.workspaceId));
  const settings = readSettings(ws.settings);
  const maps = await db.select().from(schema.worksheetMapping)
    .where(and(eq(schema.worksheetMapping.connectionId, conn.id), eq(schema.worksheetMapping.enabled, true)));
  const confirmed = maps.filter((m) => m.confirmedAt);
  // Repair id-style names ("Worksheet 123") with the tab's real title. Best effort: a failure here never affects the sync.
  if (maps.some((m) => isPlaceholderTitle(m.sheetTitle))) {
    try {
      const live = await fetchTabList(conn.spreadsheetId);
      for (const m of maps) {
        const t = live.find((x) => x.gid === m.sheetGid);
        if (t && isPlaceholderTitle(m.sheetTitle) && t.title !== m.sheetTitle) {
          await db.update(schema.worksheetMapping).set({ sheetTitle: t.title }).where(eq(schema.worksheetMapping.id, m.id));
          m.sheetTitle = t.title;
        }
      }
    } catch { /* keep the old name */ }
  }
  // Waiting for confirmation is a normal state, not a failure: do nothing and leave health untouched.
  if (!confirmed.length) return { ...emptySummary(), ran: false };

  // Reap jobs killed mid-run (no request lives past 60 s on the host, so 3 minutes means it was cut off), then claim the connection atomically. The advisory lock makes "check, then insert" safe against a
  // second sync (cron, GitHub schedule, manual button) starting at the same instant.
  const job = await dbTx.transaction(async (tx) => {
    const [{ ok }] = (await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext(${"sheetsync:" + conn.id})) as ok`)).rows as { ok: boolean }[];
    if (!ok) return null;
    await tx.update(schema.syncJob).set({ status: "failed", finishedAt: new Date(), error: "The server stopped it before it finished (time limit). The next sync carries on." })
      .where(and(eq(schema.syncJob.connectionId, conn.id), eq(schema.syncJob.status, "running"), sql`${schema.syncJob.startedAt} < now() - interval '3 minutes'`));
    const [live] = await tx.select({ id: schema.syncJob.id }).from(schema.syncJob)
      .where(and(eq(schema.syncJob.connectionId, conn.id), eq(schema.syncJob.status, "running"))).limit(1);
    if (live) return null;
    // A run every two minutes adds up. Two weeks of them is plenty to see what happened.
    await tx.delete(schema.syncJob).where(and(eq(schema.syncJob.connectionId, conn.id), sql`${schema.syncJob.startedAt} < now() - interval '14 days'`));
    const [j] = await tx.insert(schema.syncJob).values({ connectionId: conn.id, trigger, status: "running" }).returning();
    return j;
  });
  if (!job) return { ...emptySummary(), ran: false };
  const total = emptySummary();
  const errors: string[] = [];
  let budgetHit = false;
  let tabsRead = 0; // tabs whose rows this run fetched from Google

  try {
    const resolve = await ownerResolver(conn.workspaceId);
    for (const m of confirmed) {
      try {
        const table = await fetchWorksheetCsv(conn.spreadsheetId, m.sheetGid, deadline);
        tabsRead++;
        const map = { ...DEFAULT_COLUMN_MAP, ...(m.columnMap as Partial<ColumnMap>) } as ColumnMap;
        const parsed = parseWorksheet(table, map, ws.timezone, fromZonedTime, Math.max(0, m.headerRow - 1));
        if (parsed.missingColumns.length) { errors.push(`“${m.sheetTitle}”: columns not found: ${parsed.missingColumns.join(", ")}`); continue; }
        const skippedN = parsed.skipped.reduce((a, s) => a + s.count, 0);
        total.seen += parsed.rows.length + skippedN;
        total.skipped += skippedN;
        total.skippedReasons.push(...parsed.skipped.map((s) => `${s.count} × ${s.reason}`));
        // ingest adds to `total` as each chunk commits, so counts stay true even if a later chunk fails.
        // A tab named for one person ("… WhatsApp (Fazal)") owns its rows while their owner cell is still empty, so new leads arrive assigned.
        const tabOwner = tabOwnerOf(m.sheetTitle);
        const resolveTab: Resolver = (alias) => resolve(alias?.trim() ? alias : tabOwner);
        await ingest(conn, ws, settings, m.sheetGid, parsed.rows, resolveTab, total, deadline);
      } catch (e) {
        if (e instanceof BudgetError) { budgetHit = true; break; }
        errors.push(`“${m.sheetTitle}”: ${e instanceof Error ? e.message : "failed"}`);
        if (!(e instanceof PermanentSyncError)) console.error("sheet sync", e);
      }
    }
    const failed = errors.length > 0;
    total.partial = budgetHit;
    const status = !failed ? (budgetHit ? "partial" : "success") : confirmed.length > errors.length ? "partial" : "failed";
    if (budgetHit) errors.push("Not finished in the time allowed; the next run continues from where it stopped.");
    await db.update(schema.syncJob).set({
      status, finishedAt: new Date(), rowsSeen: total.seen, rowsCreated: total.created, rowsUpdated: total.updated, rowsSkipped: total.skipped,
      error: failed || budgetHit ? errors.join("\n").slice(0, 1500) : null,
    }).where(eq(schema.syncJob.id, job.id));
    // A run that ran out of time after reading every tab proved the sheet works: it clears an old error. One that stopped
    // before reading them all (no time left, Google busy) proves nothing and leaves health as it was. Only a run that
    // reaches the end counts as a finished sync.
    const readAll = tabsRead === confirmed.length;
    if (failed || !budgetHit || readAll) {
      await db.update(schema.spreadsheetConnection).set(
        failed ? { healthy: false, lastError: errors.join("\n").slice(0, 1500) }
          : budgetHit ? { healthy: true, lastError: null }
          : { healthy: true, lastError: null, lastSuccessfulSyncAt: new Date() },
      ).where(eq(schema.spreadsheetConnection.id, conn.id));
    }
    if (trigger !== "cron" && actorUserId) {
      await db.insert(schema.auditLog).values({ workspaceId: conn.workspaceId, actorId: actorUserId, action: "sheet.sync", entity: "spreadsheet_connection", entityId: conn.id, data: { ...total } });
    }
    return total;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "failed";
    await db.update(schema.syncJob).set({ status: "failed", finishedAt: new Date(), error: msg.slice(0, 1500), rowsCreated: total.created, rowsUpdated: total.updated }).where(eq(schema.syncJob.id, job.id));
    await db.update(schema.spreadsheetConnection).set({ healthy: false, lastError: msg.slice(0, 1500) }).where(eq(schema.spreadsheetConnection.id, conn.id));
    throw e;
  }
}

const MOVED = "Moved forward in the sheet";
/** When many leads move forward at once, at most this many per person fall due on one day. */
const MOVED_PER_DAY = 15;

/** One last message to someone marked "No response" in the sheet. Task notes start with this, so those tasks can be counted per day. */
const NUDGE = "Last nudge: no response in the sheet";
const NUDGE_DAYS = 7;
const DAY_MS = 86_400_000;

/** The next good moment to write to a lead the sheet just moved forward, on the first day that still has room. */
async function movedSlot(tx: Tx, workspaceId: string, lead: typeof L.$inferSelect, ownerId: string, now: Date): Promise<Date | null> {
  return spreadSlot(tx, workspaceId, lead, ownerId, now, MOVED, 0, true);
}

/**
 * A time at least `fromDay` days ahead, on the first day where fewer than MOVED_PER_DAY of this person's open tasks carry `tag`.
 * Spreads a batch (a sheet edited all at once, or every "No response" lead on first sight) so it never lands on one day.
 */
async function spreadSlot(tx: Tx, workspaceId: string, lead: typeof L.$inferSelect, ownerId: string, now: Date, tag: string, fromDay: number, keepPromise: boolean): Promise<Date | null> {
  const [ws] = await tx.select({ settings: schema.workspace.settings, timezone: schema.workspace.timezone }).from(schema.workspace).where(eq(schema.workspace.id, workspaceId));
  const profile = (lead.chatProfile ?? {}) as ChatProfile;
  const i = { now, tz: ws.timezone, quiet: readSettings(ws.settings).quiet, replyMin: profile.replyMin, seed: lead.id };
  if (keepPromise && promisedAt({ ...i, promised: profile.promised })) return null; // they asked for a time: that stays
  const T = schema.followUpTask;
  // Rows are written several at a time: hold this person's lock until commit, so two rows never both take the last place on a day.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tag + ":" + ownerId}))`);
  for (let n = fromDay; n < fromDay + 60; n++) {
    const at = slotOn(n, i);
    if (!at) continue;
    const day = fromZonedTime(`${dayKey(at, i.tz)}T00:00:00`, i.tz);
    const [{ c }] = await tx.select({ c: count() }).from(T).where(and(eq(T.workspaceId, workspaceId), eq(T.ownerId, ownerId), eq(T.status, "pending"), like(T.notes, `${tag}%`),
      gte(T.dueAt, day), lt(T.dueAt, new Date(day.getTime() + 86_400_000))));
    if (c < MOVED_PER_DAY) return at;
  }
  return null;
}

const OPEN_STEPS = new Set(["contact_started", "h24", "h48", "final"]);
/** Statuses that mean someone already talked to the lead. */
const FORWARD = new Set(["contacted", "interested", "proposal_sent"]);
const finalOf = (set: { followUpStep?: string }, lead: { followUpStep: string }) => set.followUpStep ?? lead.followUpStep;
const STEP_LABEL: Record<string, string> = { contact_started: "Contact started", h24: "24H follow-up", h48: "48H follow-up", final: "Final follow-up", completed: "Completed" };

/**
 * Brings what the team already recorded in the sheet into the CRM: owner (for leads still unassigned), status, follow-up stage,
 * card milestones and notes. Rules: a CRM edit always wins (see mayApplyProgress); milestones only ever get added; notes are added
 * to the timeline, never overwritten; no notification is sent, so a backfill cannot flood anyone.
 */
export async function applyProgress(tx: Tx, conn: typeof schema.spreadsheetConnection.$inferSelect, leadId: string, r: ParsedRow, resolve: Resolver, now: Date, out: { assigned: number; progressed: number; conflicts?: number }, opts: { forced?: boolean; cardFlow?: boolean } = {}) {
  const [lead] = await tx.select().from(L).where(eq(L.id, leadId)).for("update");
  if (!lead) return;
  const set: Partial<typeof L.$inferInsert> = {};
  const said: string[] = [];
  const cust = (lead.custom ?? {}) as Record<string, unknown> & { progressBase?: ProgressBase; sheetProgress?: Seen; journeySheet?: Record<string, string> };
  const cardFlow = opts.cardFlow ?? await cardFlowOf(tx, conn.workspaceId);

  let ownerId = lead.ownerId;
  if (!ownerId) {
    const { memberId } = resolve(r.ownerAlias);
    if (memberId) {
      ownerId = memberId; set.ownerId = memberId; out.assigned++;
      await tx.insert(schema.leadActivity).values({
        leadId: lead.id, workspaceId: conn.workspaceId, type: "assigned", actorId: null,
        summary: r.ownerAlias ? `Assigned from the sheet owner column (“${r.ownerAlias}”)` : "Assigned from the sheet tab’s name", idempotencyKey: `assign:sheet:${lead.id}`,
      }).onConflictDoNothing();
    }
  }

  const plan = planProgress({ status: r.sheetStatus, stage: r.progress.stage, card: r.progress.card, salesQualified: r.progress.salesQualified, completedMeeting: r.progress.completedMeeting, onboarded: r.progress.onboarded }, { cardFlow });
  // Box unticked and no status written: the team filters these rows out and never works them, so they get no follow-ups.
  // A person settling a difference passes a row rebuilt from what was seen, without this column: keep what the sheet last said.
  const unqualified = opts.forced ? isNotQualified(cust) : notQualified(r.progress.marketingQualified, r.sheetStatus);
  // What the sheet says about Stage and Now. On first sight nobody knows when it happened; after that, a change is dated when it is noticed.
  const said2 = { status: r.sheetStatus, stage: r.progress.stage, card: r.progress.card, onboarded: r.progress.onboarded };
  const journey = journeyFromSheet(said2);
  const journeySeen = Object.fromEntries(Object.entries(said2).map(([k, v]) => [k, clean(v)]));
  // Only what is new in the row counts. Otherwise a step a person cleared here would come back with the next unrelated edit of that row.
  const was = cust.journeySheet;
  const wasStage = was ? journeyFromSheet(was).stage : null;
  const wasSteps = was ? planProgress(was, { cardFlow }).milestones : [];
  const firstLook = cardFlow && !cust.journeySheet;
  const journeyMoved = cardFlow && !!cust.journeySheet && JSON.stringify(cust.journeySheet) !== JSON.stringify(journeySeen);
  // "forced" is a person choosing the sheet's value for a difference: treat the lead as still matching, so the sheet's state is applied.
  const base = opts.forced ? stateOf(lead) : cust.progressBase;
  const sheetHasState = !!(plan.status || plan.step || plan.closeAs);
  // What the sheet's two cells said when the CRM last matched them. The sheet's progress is applied only when those cells changed (or on first
  // sight), never because some other column of the row changed: otherwise an unrelated edit would undo a CRM status the sheet has no wording for.
  const seen: Seen = { status: r.sheetStatus ?? "", stage: r.progress.stage ?? "" };
  const t0 = cust.sheetProgress;
  const sheetMoved = !!t0 && (clean(seen.status) !== clean(t0.status) || clean(seen.stage) !== clean(t0.stage));
  // Newest change wins: a status or stage someone changed in the sheet since the last look is applied even when the lead was also
  // changed here (changes made here reach the sheet within seconds, so a sheet edit noticed later is the newer one). A state the sheet
  // already had but that was never applied (a word not known back then, or a lead changed here at the time) is applied once the lead
  // is back to what the sheet last gave it, or was never touched here.
  const lastApplied = cust.sheetApplied as Seen | undefined;
  const notApplied = !lastApplied || clean(lastApplied.status) !== clean(seen.status) || clean(lastApplied.stage) !== clean(seen.stage);
  const canApply = sheetHasState && (!!opts.forced || sheetMoved || (mayApplyProgress(lead, base) && (!t0 || firstLook || notApplied)));
  let stepSet: string | null = null;
  if (canApply) {
    if (plan.closeAs) {
      if (!lead.closedAt || lead.outcome !== plan.closeAs) {
        Object.assign(set, { outcome: plan.closeAs, status: plan.closeAs === "invalid" ? "cold" as const : plan.closeAs, closedAt: lead.closedAt ?? now, closureReason: "Marked in the sheet", followUpStep: "completed" as const, nextFollowUpAt: null, convertedAt: plan.closeAs === "converted" ? now : cardFlow ? lead.convertedAt : null });
        await tx.update(schema.followUpTask).set({ status: "cancelled", updatedAt: now, notes: `Closed from the sheet: ${plan.closeAs}` })
          .where(and(eq(schema.followUpTask.leadId, lead.id), eq(schema.followUpTask.status, "pending")));
        said.push(`closed as ${plan.closeAs.replace("_", " ")}`);
      }
    } else {
      if (lead.closedAt) {
        Object.assign(set, { closedAt: null, outcome: null, closureReason: null, convertedAt: null }); said.push("reopened");
        // A reopened lead must not stay at "completed": the sheet's stage wins, otherwise it starts again at the first step.
        // On the first look at a card sheet every old customer reopens at once, so they get no task: hundreds would fall due together.
        if (!plan.step && lead.followUpStep === "completed") { set.followUpStep = "contact_started"; if (!firstLook) stepSet = "contact_started"; }
      }
      if (plan.status && plan.status !== lead.status) { set.status = plan.status; said.push(`status ${plan.status.replace("_", " ")}`); }
      if (plan.step && plan.step !== lead.followUpStep) { set.followUpStep = plan.step; said.push(STEP_LABEL[plan.step]); }
      if (plan.step && OPEN_STEPS.has(plan.step)) stepSet = plan.step; // also when it equals the default stage: the lead still needs its task
    }
  }
  const newSteps = cardFlow && was && !opts.forced ? plan.milestones.filter((m) => !wasSteps.includes(m)) : plan.milestones;
  for (const m of newSteps) if (!lead[m]) { set[m] = now; said.push(m.replace(/At$/, "").replace(/([A-Z])/g, " $1").toLowerCase()); }

  let movedTo: Stage | null = null;
  if (cardFlow) {
    const closedHere = set.closedAt !== undefined ? set.closedAt !== null : !!lead.closedAt;
    // Paid according to the card column, even when the CRM status was changed by hand: a payment is a fact, not an opinion.
    if (newSteps.includes("spendingStartedAt") && !closedHere) {
      if ((set.status ?? lead.status) !== "converted") { set.status = "converted"; said.push("first payment"); }
      if (!lead.convertedAt && !firstLook) set.convertedAt = now;
    }
    if (firstLook || journeyMoved || opts.forced) {
      const news = !was || opts.forced || (!!journey.stage && rank(journey.stage) > rank(wasStage ?? "new"));
      const stage = news ? journey.stage : null;
      const rose = !!stage && rank(stage) > rank(lead.stage);
      const woke = !firstLook && rose && rank(stage!) >= rank("app_installed") && !isStop(journey.now) && !closedHere;
      const nowState = woke ? "your_turn" as const : canApply ? journey.now : null;
      Object.assign(set, await recordJourney(tx, lead, { stage, now: nowState, at: firstLook ? null : now, source: "sheet", actorId: null }));
      const late = closedHere && !firstLook && rose && rank(stage!) >= rank("card_active") ? `The sheet says they reached “${STAGE_LABEL[stage!]}”, but this lead is closed.` : null;
      // A real change in the sheet, not the first reading of an old row: old customers must not all fall due at once.
      if (rose && was && !firstLook && !closedHere && !isStop(journey.now)) movedTo = stage;
      const review = journey.review ?? late;
      if (review !== null || journeyMoved) set.reviewNote = review;
      // Filled the form but never wrote: someone has to phone them.
      if (nowState === "call_first" && !closedHere && finalOf(set, lead) === "contact_started") stepSet = "contact_started";
    }
  }

  // A follow-up stage with an owner needs an open task, or it never shows in the follow-up lists. Due later today, not overdue.
  const finalStep = finalOf(set, lead);
  const closedNow = set.closedAt !== undefined ? set.closedAt !== null : !!lead.closedAt;
  // Ticked again (or given a status) after being left out: an untouched lead gets its first contact task back.
  if (isNotQualified(cust) && !unqualified && finalStep === "contact_started" && !lead.firstContactedAt) stepSet = "contact_started";
  if (movedTo) set.lastReplyAt = now; // they did something, so the messages before it no longer count as unanswered
  const slot = movedTo && ownerId && !closedNow && !unqualified ? await movedSlot(tx, conn.workspaceId, lead, ownerId, now) : null;
  if (movedTo && ownerId && slot) {
    const notes = `${MOVED}: ${STAGE_LABEL[movedTo]}`;
    const T = schema.followUpTask;
    const [open] = await tx.select({ id: T.id, dueAt: T.dueAt }).from(T).where(and(eq(T.leadId, lead.id), eq(T.status, "pending"))).limit(1);
    if (open) {
      // Only ever sooner. A follow-up that is already due stays where it is.
      if (open.dueAt > slot) { await tx.update(T).set({ dueAt: slot, notes, updatedAt: now }).where(eq(T.id, open.id)); set.nextFollowUpAt = slot; }
    } else {
      const step = OPEN_STEPS.has(finalStep) ? finalStep as "contact_started" | "h24" | "h48" | "final" : "final";
      const [t] = await tx.insert(T).values({ workspaceId: conn.workspaceId, leadId: lead.id, step, dueAt: slot, ownerId, notes, priority: "normal", createdBy: "sheet-sync", dedupeKey: `${lead.id}:moved:${movedTo}:${lead.version}` })
        .onConflictDoNothing().returning({ id: T.id });
      if (t) { set.followUpStep = step; set.nextFollowUpAt = slot; }
    }
  } else if (stepSet && ownerId && !closedNow && !unqualified && OPEN_STEPS.has(finalStep)) {
    const [open] = await tx.select({ id: schema.followUpTask.id }).from(schema.followUpTask)
      .where(and(eq(schema.followUpTask.leadId, lead.id), eq(schema.followUpTask.status, "pending"))).limit(1);
    if (!open) {
      const [ws] = await tx.select({ settings: schema.workspace.settings, timezone: schema.workspace.timezone }).from(schema.workspace).where(eq(schema.workspace.id, conn.workspaceId));
      const due = cardDue(new Date(now.getTime() + 2 * 3600e3), ws);
      const [t] = await tx.insert(schema.followUpTask).values({
        workspaceId: conn.workspaceId, leadId: lead.id, step: finalStep as "contact_started" | "h24" | "h48" | "final", dueAt: due, ownerId,
        priority: "normal", createdBy: "sheet-sync", dedupeKey: `${lead.id}:${finalStep}:sheet`,
      }).onConflictDoNothing().returning({ id: schema.followUpTask.id });
      if (t) set.nextFollowUpAt = due;
    }
  }

  // Which follow-up stays open, from what the sheet says now. Runs on every changed row, so leads read before these rules existed are
  // put right on their next read too.
  const sheetNoResponse = plan.status === "no_response" && !plan.closeAs && ((set.status as string | undefined) ?? lead.status) === "no_response";
  let lastNudge = typeof cust.lastNudge === "string" ? cust.lastNudge : undefined;
  if (!sheetNoResponse) lastNudge = undefined; // a later "No response" gets its own last nudge
  if (!closedNow) {
    const T = schema.followUpTask;
    const [open] = await tx.select().from(T).where(and(eq(T.leadId, lead.id), eq(T.status, "pending"))).limit(1);
    const status = (set.status as string | undefined) ?? lead.status;
    const nowState = (set.nowState as string | undefined) ?? lead.nowState;
    if (unqualified) {
      // Only the automatic first-contact task goes. A follow-up someone planned after talking to them stays.
      if (open?.step === "contact_started") {
        await tx.update(T).set({ status: "cancelled", updatedAt: now, notes: "Not marketing qualified in the sheet" }).where(eq(T.id, open.id));
        set.nextFollowUpAt = null;
      }
    } else if (sheetNoResponse) {
      // One last nudge about a week after the sheet first said "No response", then nothing more.
      if (!lastNudge && ownerId) {
        let fromDay = NUDGE_DAYS;
        if (!sheetMoved) {
          // Read before this rule existed: count the week from when Pursuit first saw it go quiet.
          const [seenAt] = await tx.select({ at: schema.leadJourney.recordedAt }).from(schema.leadJourney)
            .where(and(eq(schema.leadJourney.leadId, lead.id), eq(schema.leadJourney.field, "now"), eq(schema.leadJourney.to, "gone_quiet")))
            .orderBy(desc(schema.leadJourney.seq)).limit(1);
          if (seenAt) fromDay = Math.max(1, Math.ceil(NUDGE_DAYS - (now.getTime() - seenAt.at.getTime()) / DAY_MS));
        }
        const at = await spreadSlot(tx, conn.workspaceId, lead, ownerId, now, NUDGE, fromDay, false);
        if (at) {
          if (open) await tx.update(T).set({ status: "cancelled", updatedAt: now, notes: "No response in the sheet: replaced by one last nudge" }).where(eq(T.id, open.id));
          await tx.insert(T).values({
            workspaceId: conn.workspaceId, leadId: lead.id, step: "final", dueAt: at, ownerId, notes: NUDGE, priority: "normal",
            createdBy: "sheet-sync", dedupeKey: `${lead.id}:nudge:${now.getTime()}`,
          }).onConflictDoNothing();
          set.followUpStep = "final"; set.nextFollowUpAt = at;
          lastNudge = now.toISOString();
        }
      }
    } else if (open?.step === "contact_started" && FORWARD.has(status) && nowState !== "call_first") {
      // The sheet says they were contacted, so "Contact started" is over: the next step is the 24H follow-up.
      // Just marked in the sheet: 24 hours from now. An old task from before: the next working hours, it is overdue already.
      const [ws] = await tx.select({ settings: schema.workspace.settings, timezone: schema.workspace.timezone }).from(schema.workspace).where(eq(schema.workspace.id, conn.workspaceId));
      const due = movedTo ? open.dueAt : cardDue(new Date(now.getTime() + (sheetMoved ? 24 : 2) * 3600e3), ws);
      await tx.update(T).set({ step: "h24", dueAt: due, updatedAt: now, notes: open.notes ?? "Contacted according to the sheet" }).where(eq(T.id, open.id));
      set.followUpStep = "h24"; set.nextFollowUpAt = due;
    }
  }

  const sourceState = { status: (set.status as string | undefined) ?? lead.status, step: (set.followUpStep as string | undefined) ?? lead.followUpStep, closed: closedNow };
  const applied = said.length > 0;
  const flags = { salesQualified: plan.flags.salesQualified, completedMeeting: plan.flags.completedMeeting, onboarded: plan.flags.onboarded, referralCode: r.progress.referralCode, cardStatus: r.progress.card };

  // The recorded cells move only when the CRM followed the sheet (or on first sight) or the CRM already matches them, so a change made on
  // both sides stays visible and becomes a difference for a person to settle, never a silent overwrite.
  const nextT0 = canApply || !t0 || (sheetMoved && mayApplyProgress(lead, base)) ? seen : t0;
  if (base && t0 && sheetMoved && !canApply && !opts.forced) {
    const crmText = `${lead.status.replace("_", " ")} | ${STEP_LABEL[lead.followUpStep] ?? lead.followUpStep}`;
    const open = await tx.select().from(schema.syncConflict).where(and(eq(schema.syncConflict.leadId, lead.id), eq(schema.syncConflict.field, "progress"), isNull(schema.syncConflict.resolvedAt)));
    if (!open.some((o) => o.sheetValue === sheetText(seen) && o.crmValue === crmText)) {
      if (open.length) await tx.update(schema.syncConflict).set({ resolvedAt: now, resolution: "superseded by a newer difference" }).where(inArray(schema.syncConflict.id, open.map((o) => o.id)));
      await tx.insert(schema.syncConflict).values({ connectionId: conn.id, leadId: lead.id, field: "progress", sheetValue: sheetText(seen), crmValue: crmText });
      if (out.conflicts !== undefined) out.conflicts++;
    }
  }
  // The baseline records what the sheet last gave the CRM. It moves only when the CRM still matched it, so a CRM edit is never overwritten.
  if (canApply) {
    // The sheet's newer state settles any open difference about this lead's progress.
    await tx.update(schema.syncConflict).set({ resolvedAt: now, resolution: "the sheet’s newer status was applied" })
      .where(and(eq(schema.syncConflict.leadId, lead.id), eq(schema.syncConflict.field, "progress"), isNull(schema.syncConflict.resolvedAt)));
  }

  // Notes: the sheet's Notes cell and the lead's notes are one text. Whichever side changed since the last look wins; both changed, both kept.
  // A Notes cell holding the summary Pursuit wrote there is Pursuit's own text, not a note from the team.
  const ownSummary = typeof cust.summaryText === "string" ? cust.summaryText.trim() : null;
  const cellNote = opts.forced || r.progress.notes === null ? undefined : r.progress.notes.trim();
  const sheetNote = cellNote !== undefined && cellNote !== "" && cellNote === ownSummary ? undefined : cellNote;
  const lastNote = typeof cust.sheetNotes === "string" ? cust.sheetNotes : undefined;
  if (sheetNote !== undefined && sheetNote !== lastNote) {
    const app = (lead.notes ?? "").trim();
    const appChanged = lastNote === undefined ? !!app : app !== lastNote;
    const next = !appChanged || !app ? sheetNote : app.includes(sheetNote) ? app : mergeNotes(sheetNote, app);
    if (next !== app) set.notes = next || null;
  }

  const newCustom = {
    ...cust, ...(opts.forced ? {} : { sheetFlags: flags }), sheetProgress: nextT0, ...(cardFlow ? { journeySheet: journeySeen } : {}),
    ...(canApply ? { progressBase: sourceState, sheetApplied: seen } : {}), ...(sheetNote !== undefined ? { sheetNotes: sheetNote } : {}),
    notQualified: unqualified, lastNudge,
  };
  if (!lastNudge) delete newCustom.lastNudge;
  const changed = Object.keys(set).length > 0;
  if (changed || JSON.stringify(newCustom) !== JSON.stringify(cust)) {
    await tx.update(L).set({ ...set, custom: newCustom, updatedAt: changed ? now : lead.updatedAt, updatedBy: changed ? "sheet-sync" : lead.updatedBy, version: changed ? lead.version + 1 : lead.version }).where(eq(L.id, lead.id));
  }
  if (applied) {
    out.progressed++;
    await tx.insert(schema.leadActivity).values({
      leadId: lead.id, workspaceId: conn.workspaceId, type: "synced", actorId: null, summary: `Progress from the sheet: ${said.join(", ")}`,
      data: { status: sourceState.status, step: sourceState.step, closed: sourceState.closed },
      idempotencyKey: `progress:${lead.id}:${lead.version}:${hashRow(r)}`,
    }).onConflictDoNothing();
  }
  const note = opts.forced ? null : r.progress.notes?.trim();
  if (note) {
    await tx.insert(schema.leadActivity).values({
      leadId: lead.id, workspaceId: conn.workspaceId, type: "note", actorId: null, summary: `Note from the sheet: ${note}`,
      idempotencyKey: `sheetnote:${createHash("sha1").update(note).digest("hex").slice(0, 16)}`,
    }).onConflictDoNothing();
  }
}

async function ingest(
  conn: typeof schema.spreadsheetConnection.$inferSelect, ws: typeof schema.workspace.$inferSelect,
  settings: ReturnType<typeof readSettings>, gid: string, rows: ParsedRow[], resolve: Resolver, out: SyncSummary, deadline?: number,
) {
  const now = new Date();
  const cardFlow = isCardFlow(ws.settings);
  const hours = (d: Date) => (cardFlow ? fit(d, ws.timezone, settings.quiet) : d);

  for (let i = 0; i < rows.length; i += CHUNK) {
    if (deadline && Date.now() > deadline) throw new BudgetError("Out of time for this run; the rest is imported on the next run.");
    const chunk = rows.slice(i, i + CHUNK);
    const ids = chunk.map((r) => r.externalId);
    const existing = await db.select({ id: L.id, externalId: L.externalId, hash: L.sourceRowHash, name: L.name, phoneRaw: L.phoneRaw, email: L.email, campaign: L.campaign, source: L.source, custom: L.custom })
      .from(L).where(and(eq(L.connectionId, conn.id), eq(L.sheetGid, gid), inArray(L.externalId, ids)));
    const have = new Map(existing.map((e) => [e.externalId!, e]));

    // A lead first imported without a usable id may have one now, or the other way round. Find it by phone or email within this tab,
    // so fixing the id column never creates the same person twice.
    const unmatched = chunk.filter((r) => !have.has(r.externalId));
    if (unmatched.length) {
      const phones = unmatched.map((r) => r.phoneNorm).filter((x): x is string => !!x), emails = unmatched.map((r) => r.emailNorm).filter((x): x is string => !!x);
      const pool = phones.length || emails.length
        ? await db.select({ id: L.id, externalId: L.externalId, hash: L.sourceRowHash, name: L.name, phoneRaw: L.phoneRaw, email: L.email, campaign: L.campaign, source: L.source, custom: L.custom, phoneNorm: L.phoneNorm, emailNorm: L.emailNorm })
            .from(L).where(and(eq(L.connectionId, conn.id), eq(L.sheetGid, gid), isNull(L.mergedIntoId),
              or(phones.length ? inArray(L.phoneNorm, phones) : undefined, emails.length ? inArray(L.emailNorm, emails) : undefined)))
        : [];
      const taken = new Set(existing.map((e) => e.id));
      for (const r of unmatched) {
        const keys = weakKeys(r);
        const hit = pool.find((e) => !taken.has(e.id) && (r.weakId ? weakKeys(e).some((k) => keys.includes(k)) : /^[pe]:/.test(e.externalId ?? "") && weakKeys(e).some((k) => keys.includes(k))));
        if (!hit) continue;
        taken.add(hit.id);
        have.set(r.externalId, hit);
        if (!r.weakId) await db.update(L).set({ externalId: r.externalId }).where(eq(L.id, hit.id));
      }
    }

    const fresh = chunk.filter((r) => !have.has(r.externalId));
    const changed = chunk.filter((r) => { const e = have.get(r.externalId); return e && e.hash !== hashRow(r, cardFlow); });

    // Possible duplicates: same phone or email already known in this workspace, or earlier in this same batch.
    const phones = [...new Set(fresh.map((r) => r.phoneNorm).filter((x): x is string => !!x))];
    const emails = [...new Set(fresh.map((r) => r.emailNorm).filter((x): x is string => !!x))];
    const dupes = phones.length || emails.length
      ? await db.select({ id: L.id, phone: L.phoneNorm, email: L.emailNorm }).from(L).where(and(
          eq(L.workspaceId, conn.workspaceId), isNull(L.mergedIntoId),
          sql`(${phones.length ? inArray(L.phoneNorm, phones) : sql`false`} or ${emails.length ? inArray(L.emailNorm, emails) : sql`false`})`))
      : [];

    const planned = fresh.map((r) => ({ r, id: randomUUID() }));
    const seenInBatch: { id: string; phone: string | null; email: string | null }[] = [];
    const plan = planned.map(({ r, id }) => {
      const pool = [...dupes, ...seenInBatch];
      const dup = pool.find((d) => (r.phoneNorm && d.phone === r.phoneNorm) || (r.emailNorm && d.email === r.emailNorm))?.id ?? null;
      seenInBatch.push({ id, phone: r.phoneNorm, email: r.emailNorm });
      const { memberId } = resolve(r.ownerAlias);
      // History must not flood people: only recent, untouched leads get an immediate contact task.
      const age = r.acquiredAt ? now.getTime() - r.acquiredAt.getTime() : null;
      const recent = age !== null && age <= RECENT_LEAD_MS && age >= -86_400_000;
      const untouched = !r.sheetStatus && !notQualified(r.progress.marketingQualified, r.sheetStatus);
      const due = memberId && recent && untouched ? hours(dueFor("contact_started", now, now, settings)) : null;
      return { r, id, memberId, due, dup };
    });

    // Each row is written in its own short transaction, several at once. With a far-away database every query is slow, and one big
    // transaction cut off by the host's time limit rolls everything back, so a sheet would never get past its first rows. Rows commit on
    // their own; before each round, the time the last round took is checked against what is left, so a run stops cleanly and the next
    // run carries on from the rows not yet written (their hash still differs, or they do not exist yet).
    const work = [
      ...plan.map((p) => ({ run: () => writeBatch(conn, gid, [p], [], have, resolve, now, cardFlow, out), unknown: !p.memberId && p.r.ownerAlias && resolve(p.r.ownerAlias).unmapped ? { alias: p.r.ownerAlias, leadId: p.id } : null })),
      ...changed.map((r) => ({ run: () => writeBatch(conn, gid, [], [r], have, resolve, now, cardFlow, out), unknown: null })),
    ];
    let lastMs = 0;
    for (let b = 0; b < work.length; b += PARALLEL) {
      if (deadline && Date.now() + Math.max(1_000, lastMs * 1.5) > deadline) throw new BudgetError("Out of time for this run; the rest is imported on the next run.");
      const t0 = Date.now();
      const round = work.slice(b, b + PARALLEL);
      const results = await Promise.allSettled(round.map((w) => w.run()));
      // Owner names nobody is matched to yet: one open "match this name" question each, asked once per round, not inside every row's
      // transaction (a whole sheet with the same unknown name would otherwise queue its parallel writes on one lock).
      const unknown = new Map(round.flatMap((w, i) => (w.unknown && results[i].status === "fulfilled" ? [[w.unknown.alias, w.unknown.leadId] as const] : [])));
      if (unknown.size) await askOwnerMatch(conn.id, unknown);
      const failed = results.find((x): x is PromiseRejectedResult => x.status === "rejected");
      if (failed) throw failed.reason;
      lastMs = Date.now() - t0;
    }
  }
}

/** Opens one "match owner name" conflict per unknown name, unless one is already open. Locked per name, so parallel runs agree. */
async function askOwnerMatch(connectionId: string, unknown: Map<string, string>) {
  const C = schema.syncConflict;
  for (const [alias, leadId] of unknown) {
    await dbTx.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`unmapped:${connectionId}:${alias}`}))`);
      const [open] = await tx.select({ id: C.id }).from(C).where(and(eq(C.connectionId, connectionId), eq(C.field, "unmapped_owner"), eq(C.sheetValue, alias), isNull(C.resolvedAt))).limit(1);
      if (!open) await tx.insert(C).values({ connectionId, leadId, field: "unmapped_owner", sheetValue: alias, crmValue: null });
    });
  }
}

/** Writes new and changed rows in one transaction; `out` is only updated once it commits. */
async function writeBatch(
  conn: typeof schema.spreadsheetConnection.$inferSelect, gid: string, plan: { r: ParsedRow; id: string; memberId: string | null; due: Date | null; dup: string | null }[],
  changed: ParsedRow[], have: Map<string, { id: string }>, resolve: Resolver, now: Date, cardFlow: boolean, out: SyncSummary,
) {
    await dbTx.transaction(async (tx) => {
      const chunkOut = { created: 0, updated: 0, assigned: 0, possibleDuplicates: 0, conflicts: 0, progressed: 0 };
      if (plan.length) {
        const inserted = await tx.insert(L).values(plan.map((p) => ({
          id: p.id, workspaceId: conn.workspaceId, name: p.r.name, phoneRaw: p.r.phoneRaw, phoneNorm: p.r.phoneNorm,
          email: p.r.email, emailNorm: p.r.emailNorm, source: p.r.source, campaign: p.r.campaign, ...companyFields(p.r),
          ownerId: p.memberId, followUpStep: "contact_started" as const, nextFollowUpAt: p.due,
          acquiredAt: p.r.acquiredAt ?? now, importedAt: now, connectionId: conn.id, sheetGid: gid, externalId: p.r.externalId,
          sourceRowHash: hashRow(p.r, cardFlow), sourceRaw: p.r.raw, sourceUrl: `https://docs.google.com/spreadsheets/d/${conn.spreadsheetId}/edit?gid=${gid}`,
          custom: {
            sheetStatus: p.r.sheetStatus, ownerNameInSheet: p.r.ownerAlias, sheetBase: baseOf(p.r),
            ...(p.r.acquiredAt ? {} : { acquiredDateMissing: true }), ...(p.dup ? { possibleDuplicateOf: p.dup } : {}),
          },
          lastSyncedAt: now, createdBy: "sheet-sync", updatedBy: "sheet-sync",
        }))).onConflictDoNothing().returning({ id: L.id });
        const made = new Set(inserted.map((x) => x.id));
        for (const p of plan) {
          if (!made.has(p.id)) continue; // a concurrent sync inserted it first
          chunkOut.created++;
          await tx.insert(schema.leadActivity).values({
            leadId: p.id, workspaceId: conn.workspaceId, type: "imported", actorId: null,
            summary: `Imported from “${conn.title ?? "Google Sheet"}”`, data: { externalId: p.r.externalId }, idempotencyKey: `import:${p.r.externalId}`,
          }).onConflictDoNothing();
          if (p.dup) {
            chunkOut.possibleDuplicates++;
            await tx.insert(schema.leadActivity).values({
              leadId: p.id, workspaceId: conn.workspaceId, type: "note", actorId: null,
              summary: "Possible duplicate: the same phone or email already exists on another lead. Nothing was merged.", data: { otherLeadId: p.dup }, idempotencyKey: `dup:${p.r.externalId}`,
            }).onConflictDoNothing();
          }
          if (p.memberId) {
            chunkOut.assigned++;
            await tx.insert(schema.leadActivity).values({
              leadId: p.id, workspaceId: conn.workspaceId, type: "assigned", actorId: null,
              summary: `${p.r.ownerAlias ? `Assigned from the sheet owner column (“${p.r.ownerAlias}”)` : "Assigned from the sheet tab’s name"}${p.due ? "" : ". Older or already-worked lead, so no contact task was created"}`,
              idempotencyKey: `assign:import:${p.r.externalId}`,
            }).onConflictDoNothing();
          }
          if (p.memberId && p.due) {
            await tx.insert(schema.followUpTask).values({
              workspaceId: conn.workspaceId, leadId: p.id, step: "contact_started", dueAt: p.due, ownerId: p.memberId,
              priority: "normal", createdBy: "sheet-sync", dedupeKey: `${p.id}:contact_started:0`,
            }).onConflictDoNothing();
            await notify(tx, { workspaceId: conn.workspaceId, memberId: p.memberId, kind: "assignment", title: `New lead: ${p.r.name}`, leadId: p.id, dedupeKey: `assign:import:${p.id}` });
          }
          await applyProgress(tx, conn, p.id, p.r, resolve, now, chunkOut, { cardFlow });
        }
      }

      // The sheet may change a field only while the CRM still holds the value the sheet last wrote.
      // If someone edited it in the CRM, the CRM value wins and the difference is recorded as a conflict.
      for (const r of changed) {
        const [e] = await tx.select().from(L).where(eq(L.id, have.get(r.externalId)!.id)).for("update"); // fresh and locked: a CRM edit cannot slip in between
        if (!e) continue;
        const cust = (e.custom ?? {}) as Record<string, unknown> & { sheetBase?: Base };
        const oldBase = cust.sheetBase;
        const next = baseOf(r);
        const set: Partial<typeof L.$inferInsert> = {};
        const newBase: Base = { ...(oldBase ?? next) };
        const applied: string[] = [];
        for (const k of SOURCE_FIELDS) {
          const crm = (e[k] as string | null) ?? null;
          if (crm === next[k]) { newBase[k] = next[k]; continue; }
          const was = oldBase ? (oldBase[k] ?? null) : undefined;
          if (oldBase && was === next[k]) continue; // the sheet did not change this field; the CRM value is the team's, leave it alone
          if (oldBase && crm === was) {
            (set as Record<string, unknown>)[k] = next[k];
            if (k === "phoneRaw") set.phoneNorm = r.phoneNorm;
            if (k === "email") set.emailNorm = r.emailNorm;
            newBase[k] = next[k]; applied.push(k);
          } else {
            // Only the newest difference per lead and field stays open; older ones are superseded.
            const open = await tx.select().from(schema.syncConflict).where(and(
              eq(schema.syncConflict.leadId, e.id), eq(schema.syncConflict.field, k), isNull(schema.syncConflict.resolvedAt)));
            if (open.some((o) => o.sheetValue === (next[k] ?? "") && o.crmValue === crm)) continue;
            if (open.length) {
              await tx.update(schema.syncConflict).set({ resolvedAt: now, resolution: "superseded by a newer difference" })
                .where(inArray(schema.syncConflict.id, open.map((o) => o.id)));
            }
            await tx.insert(schema.syncConflict).values({ connectionId: conn.id, leadId: e.id, field: k, sheetValue: next[k] ?? "", crmValue: crm });
            chunkOut.conflicts++;
          }
        }
        const fill = companyFields(r, e);
        await tx.update(L).set({
          ...set, ...fill, sourceRowHash: hashRow(r, cardFlow), sourceRaw: r.raw, lastSyncedAt: now, updatedAt: now, updatedBy: "sheet-sync", version: e.version + (applied.length ? 1 : 0),
          custom: { ...cust, sheetStatus: r.sheetStatus, ownerNameInSheet: r.ownerAlias, sheetBase: newBase },
        }).where(eq(L.id, e.id));
        if (applied.length) {
          await tx.insert(schema.leadActivity).values({
            leadId: e.id, workspaceId: conn.workspaceId, type: "synced", actorId: null, summary: `Updated from the sheet: ${applied.join(", ")}`,
            idempotencyKey: `sync:${e.id}:${e.version}:${hashRow(r)}`,
          }).onConflictDoNothing();
          chunkOut.updated++;
        }
        await applyProgress(tx, conn, e.id, r, resolve, now, chunkOut, { cardFlow });
      }
      // Counted only after the chunk commits (the callback returning without throwing).
      out.created += chunkOut.created; out.updated += chunkOut.updated; out.assigned += chunkOut.assigned;
      out.possibleDuplicates += chunkOut.possibleDuplicates; out.conflicts += chunkOut.conflicts; out.progressed += chunkOut.progressed;
    });
}

/** Runs every connection with a confirmed mapping inside a time budget. One failing sheet never blocks the others. */
export async function syncAllConnections(budgetMs = 35_000): Promise<{ connections: number; created: number; failed: number; skipped: number }> {
  const deadline = Date.now() + budgetMs;
  const conns = await db.select({ id: schema.spreadsheetConnection.id }).from(schema.spreadsheetConnection)
    // Least recently attempted first, so a big import that hits the time limit on every run never starves the others.
    .orderBy(sql`(select max(j.started_at) from sync_job j where j.connection_id = "spreadsheet_connection"."id") asc nulls first`);
  const r = { connections: conns.length, created: 0, failed: 0, skipped: 0 };
  for (const c of conns) {
    if (Date.now() > deadline) { r.skipped++; continue; }
    try {
      const s = await syncConnection(c.id, "cron", undefined, deadline);
      if (!s.ran) r.skipped++; else r.created += s.created;
    } catch { r.failed++; }
  }
  return r;
}
