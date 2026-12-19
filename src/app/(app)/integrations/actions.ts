"use server";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { requireCtx } from "@/lib/session";
import { DEFAULT_COLUMN_MAP, type ColumnMap } from "@/lib/sheetparse";
import { PermanentSyncError, fetchSheetTitle, fetchTabList, syncConnection } from "@/lib/sheetsync";
import { parseSheetUrl } from "@/lib/sheetparse";
import { linkAlias, previewWorksheet, resolveFieldConflict, saveMapping, setProgressWriteback, setSummaryWriteback, setSyncMode } from "@/lib/sheetops";
import { pushConnection } from "@/lib/sheetwrite";
import { checkTabs, enableTabs, tabNames as names } from "@/lib/tabsave";
import { problemText } from "@/lib/tabs";
import { after } from "next/server";
import type { R } from "../actions";


async function manager() {
  const c = await requireCtx();
  if (c.role !== "admin" && c.role !== "manager") throw new PermanentSyncError("Only managers and admins can do this.");
  return c;
}
const fail = (e: unknown): R => {
  // An expired session redirects to /login; do not swallow that into a generic error.
  if ((e as { digest?: string } | null)?.digest?.startsWith("NEXT_REDIRECT")) throw e;
  if (e instanceof PermanentSyncError) return { error: e.message };
  console.error(e);
  return { error: "Something went wrong. Nothing was changed. Try again." };
};
/**
 * Work budget for one request. The host stops a request at 60 s; a sync cut off mid-run stays "running" and blocks the next one until reaped,
 * so every action finishes its sheet work inside 40 s counted from its own start, leaving room for the page refresh.
 */
const BUDGET_MS = 40_000;
const ok = (message: string): R => { revalidatePath("/integrations"); revalidatePath("/", "layout"); return { ok: true, message }; };

/**
 * Sheets are read through one shared Google service account, so the account can see every sheet anyone shared with it.
 * Two guards keep one workspace from reading another's sheet by its ID:
 *  1. Only workspaces a platform admin approved (workspace.settings.sheetsServiceAccount, set on /admin) may connect sheets.
 *  2. A spreadsheet already connected to a different workspace is refused.
 * Everyone else imports CSV/Excel files, which needs no shared credentials.
 */
async function assertSheetAccessAllowed(workspaceId: string, spreadsheetId: string) {
  const [w] = await db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, workspaceId));
  if (!(w?.s as { sheetsServiceAccount?: boolean } | undefined)?.sheetsServiceAccount) {
    throw new PermanentSyncError("Live Google Sheets sync is not enabled for this workspace. Use Import to upload a CSV or Excel export, or ask the platform admin to enable sheet sync.");
  }
  const [other] = await db.select({ id: schema.spreadsheetConnection.id }).from(schema.spreadsheetConnection)
    .where(and(eq(schema.spreadsheetConnection.spreadsheetId, spreadsheetId), ne(schema.spreadsheetConnection.workspaceId, workspaceId))).limit(1);
  if (other) throw new PermanentSyncError("This spreadsheet is already connected to another workspace.");
}


/**
 * Connects one tab (scope "tab") or every tab not yet connected (scope "all"). Tabs without the expected columns are reported by name, never half-connected.
 * A spreadsheet with many tabs is connected in batches that fit the time limit; running it again continues with the rest.
 */
async function connectTabs(c: Awaited<ReturnType<typeof manager>>, spreadsheetId: string, scope: "tab" | "all" | "pick", gid: string | null, picked: string[] = []): Promise<R> {
  await assertSheetAccessAllowed(c.workspaceId, spreadsheetId);
  const deadline = Date.now() + BUDGET_MS;
  let tabs: { gid: string; title: string }[];
  const [existing] = await db.select({ id: schema.spreadsheetConnection.id }).from(schema.spreadsheetConnection)
    .where(and(eq(schema.spreadsheetConnection.workspaceId, c.workspaceId), eq(schema.spreadsheetConnection.spreadsheetId, spreadsheetId)));
  const have = new Set<string>(existing
    ? (await db.select({ g: schema.worksheetMapping.sheetGid }).from(schema.worksheetMapping)
      .where(and(eq(schema.worksheetMapping.connectionId, existing.id), eq(schema.worksheetMapping.enabled, true)))).map((r) => r.g)
    : []);
  if (scope === "all") {
    const all = await fetchTabList(spreadsheetId);
    tabs = all.filter((t) => !have.has(t.gid));
    if (!tabs.length) return { error: `All ${all.length} tab${all.length === 1 ? " is" : "s are"} already connected.` };
  } else if (scope === "pick") {
    const all = await fetchTabList(spreadsheetId);
    tabs = all.filter((t) => picked.includes(t.gid) && !have.has(t.gid));
    if (!tabs.length) return { error: "Choose at least one tab that is not connected yet." };
  } else {
    const known = await fetchTabList(spreadsheetId).catch(() => []);
    tabs = [{ gid: gid!, title: known.find((t) => t.gid === gid)?.title ?? `Worksheet ${gid}` }];
  }
  const checked = await checkTabs(c, spreadsheetId, tabs, deadline, scope === "tab");
  // Tabs someone ticked by hand are added even when their headers differ from the defaults: they wait as "Fix columns" until mapped.
  // Empty or unreadable tabs are still left out.
  const lenient = scope === "pick";
  const good = lenient ? [...checked.good, ...checked.unmapped] : checked.good;
  const problems = lenient ? checked.problems.filter((x) => !checked.unmapped.some((u) => u.gid === x.gid)) : checked.problems;
  const { left } = checked;
  if (!good.length) {
    if (left) return { error: "Reading the tabs took too long. Nothing was connected; try again." };
    return { error: `${tabs.length === 1 ? "That tab" : "None of the selected tabs"} could not be connected. ${names(problems) || "No tabs found"}.` };
  }
  const conn = await enableTabs(c, spreadsheetId, good, scope);
  // A tab switched back on keeps the columns someone picked before; only tabs still on the default columns need picking.
  let needPick = 0;
  if (lenient && checked.unmapped.length) {
    const saved = await db.select({ g: schema.worksheetMapping.sheetGid, m: schema.worksheetMapping.columnMap }).from(schema.worksheetMapping)
      .where(and(eq(schema.worksheetMapping.connectionId, conn.id), inArray(schema.worksheetMapping.sheetGid, checked.unmapped.map((t) => t.gid))));
    needPick = saved.filter((x) => {
      const m = x.m as Partial<ColumnMap> | null;
      return (m?.externalId ?? DEFAULT_COLUMN_MAP.externalId) === DEFAULT_COLUMN_MAP.externalId && (m?.name ?? DEFAULT_COLUMN_MAP.name) === DEFAULT_COLUMN_MAP.name;
    }).length;
  }
  const fix = needPick ? ` ${needPick === 1 ? "1 needs its" : `${needPick} need their`} columns picked first.` : "";
  const more = left ? ` ${left} more did not fit in the time allowed; add them again to continue.` : "";
  // Skipped tabs go back as a list the page folds away, not as one long sentence.
  return { ...ok(`Added ${good.length} tab${good.length === 1 ? "" : "s"}. Open each to check its columns, then import.${fix}${more}`), details: problems.map(problemText) };
}

/** Connects exactly the tabs ticked in the picker. */
export async function connectPickedAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ spreadsheetId: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) }).safeParse(Object.fromEntries(fd));
  const gids = fd.getAll("gid").map(String).filter((g) => /^\d{1,12}$/.test(g)).slice(0, 60);
  if (!p.success) return { error: "Invalid request." };
  if (!gids.length) return { error: "Tick at least one tab." };
  try { return await connectTabs(await manager(), p.data.spreadsheetId, "pick", null, gids); } catch (e) { return fail(e); }
}

/**
 * Saves a spreadsheet by its link, with no tabs yet. It then has its own card, where tabs can be added now or later,
 * so a link once pasted is never lost. Pasting a sheet that is already saved just opens its card.
 */
export async function saveSheetAction(_p: R, fd: FormData): Promise<R> {
  const parsed = parseSheetUrl(String(fd.get("url") ?? "").trim());
  if (!parsed) return { error: "That does not look like a Google Sheets link. Copy the address from your browser (https://docs.google.com/spreadsheets/d/…)." };
  try {
    const c = await manager();
    const gid = parsed.gid ? `&gid=${parsed.gid}` : "";
    const [mine] = await db.select({ id: schema.spreadsheetConnection.id, title: schema.spreadsheetConnection.title }).from(schema.spreadsheetConnection)
      .where(and(eq(schema.spreadsheetConnection.workspaceId, c.workspaceId), eq(schema.spreadsheetConnection.spreadsheetId, parsed.spreadsheetId)));
    if (mine) return { ok: true, message: `“${mine.title ?? "This spreadsheet"}” is already saved. Pick its tabs below.`, link: `/integrations?add=${mine.id}${gid}#sheet-${mine.id}` };
    await assertSheetAccessAllowed(c.workspaceId, parsed.spreadsheetId);
    const title = await fetchSheetTitle(parsed.spreadsheetId);
    const [conn] = await db.insert(schema.spreadsheetConnection).values({ workspaceId: c.workspaceId, spreadsheetId: parsed.spreadsheetId, title: title ?? "Google Sheet", mode: "read_only" })
      .onConflictDoNothing().returning({ id: schema.spreadsheetConnection.id });
    if (!conn) return { error: "This spreadsheet was saved a moment ago. Refresh the page." };
    await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "sheet.save", entity: "spreadsheet_connection", entityId: conn.id, data: {} });
    revalidatePath("/integrations");
    return { ok: true, message: `Saved “${title ?? "Google Sheet"}”. Pick the tabs to import now, or come back to it any time.`, link: `/integrations?add=${conn.id}${gid}#sheet-${conn.id}` };
  } catch (e) { return fail(e); }
}

/** Removes a saved spreadsheet that never imported a lead. One with leads stays, so no lead loses its link to the sheet. */
export async function removeSheetAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ connectionId: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    const [conn] = await db.select({ id: schema.spreadsheetConnection.id, title: schema.spreadsheetConnection.title }).from(schema.spreadsheetConnection)
      .where(and(eq(schema.spreadsheetConnection.id, p.data.connectionId), eq(schema.spreadsheetConnection.workspaceId, c.workspaceId)));
    if (!conn) return { error: "Spreadsheet not found." };
    // Same lock a sync takes to start, so no import can begin between the checks and the delete.
    const blocked = await dbTx.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"sheetsync:" + conn.id}))`);
      const [running] = await tx.select({ id: schema.syncJob.id }).from(schema.syncJob).where(and(eq(schema.syncJob.connectionId, conn.id), eq(schema.syncJob.status, "running"),
        sql`${schema.syncJob.startedAt} > now() - interval '3 minutes'`)).limit(1);
      if (running) return "An import is running. Try again when it finishes.";
      const [any] = await tx.select({ id: schema.lead.id }).from(schema.lead).where(eq(schema.lead.connectionId, conn.id)).limit(1);
      if (any) return "Leads were imported from this spreadsheet, so it stays. Remove its tabs to stop syncing.";
      await tx.delete(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, conn.id));
      return null;
    });
    if (blocked) return { error: blocked };
    await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "sheet.remove", entity: "spreadsheet_connection", entityId: conn.id, data: { title: conn.title } });
    return ok(`Removed “${conn.title ?? "Google Sheet"}”.`);
  } catch (e) { return fail(e); }
}

/** Stops tracking one tab. Leads already imported stay in the CRM; other tabs are untouched. */
export async function stopTabAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ mappingId: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    const [row] = await db.select({ id: schema.worksheetMapping.id }).from(schema.worksheetMapping)
      .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.worksheetMapping.connectionId))
      .where(and(eq(schema.worksheetMapping.id, p.data.mappingId), eq(schema.spreadsheetConnection.workspaceId, c.workspaceId)));
    if (!row) return { error: "Worksheet not found." };
    await db.update(schema.worksheetMapping).set({ enabled: false, confirmedAt: null }).where(eq(schema.worksheetMapping.id, row.id));
    await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "sheet.stop_tab", entity: "worksheet_mapping", entityId: row.id, data: {} });
    return ok("Stopped. Leads already imported from this tab stay in the CRM.");
  } catch (e) { return fail(e); }
}

export async function confirmMappingAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ mappingId: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  const deadline = Date.now() + BUDGET_MS;
  try {
    const c = await manager();
    const [row] = await db.select({ m: schema.worksheetMapping }).from(schema.worksheetMapping)
      .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.worksheetMapping.connectionId))
      .where(and(eq(schema.worksheetMapping.id, p.data.mappingId), eq(schema.spreadsheetConnection.workspaceId, c.workspaceId)));
    if (!row) return { error: "Worksheet not found." };
    await db.update(schema.worksheetMapping).set({ confirmedAt: new Date(), enabled: true }).where(eq(schema.worksheetMapping.id, row.m.id));
    const s = await syncConnection(row.m.connectionId, "initial", c.userId, deadline);
    if (!s.ran) return { error: "A sync is already running for this sheet. Wait a minute and check the history below." };
    if (s.partial) return ok(`Imported ${s.created} leads so far. It did not finish in the time allowed and will continue automatically on the next run.`);
    return ok(`Import done: ${s.created} new, ${s.updated} updated, ${s.skipped} skipped${s.assigned ? `, ${s.assigned} assigned to their owner` : ""}.`);
  } catch (e) { return fail(e); }
}

/** Confirms every tab of a connection that still waits for confirmation, then imports once. */
export async function confirmAllAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ connectionId: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  const deadline = Date.now() + BUDGET_MS;
  try {
    const c = await manager();
    const [conn] = await db.select({ id: schema.spreadsheetConnection.id, s: schema.spreadsheetConnection.spreadsheetId }).from(schema.spreadsheetConnection)
      .where(and(eq(schema.spreadsheetConnection.id, p.data.connectionId), eq(schema.spreadsheetConnection.workspaceId, c.workspaceId)));
    if (!conn) return { error: "Connection not found." };
    // Only tabs whose columns are all found are confirmed; a tab still showing "Fix columns" keeps waiting for its own mapping.
    const waiting = await db.select().from(schema.worksheetMapping)
      .where(and(eq(schema.worksheetMapping.connectionId, conn.id), eq(schema.worksheetMapping.enabled, true), isNull(schema.worksheetMapping.confirmedAt)));
    // Read up to 4 tabs at a time: one after another a big sheet uses up the import's time, all at once hits Google's per-minute limit.
    const ready: string[] = [];
    let unreadable = 0;
    for (let i = 0; i < waiting.length && Date.now() < deadline - 15_000; i += 4) {
      await Promise.all(waiting.slice(i, i + 4).map(async (m) => {
        const map = { ...DEFAULT_COLUMN_MAP, ...(m.columnMap as Partial<ColumnMap>) } as ColumnMap;
        try {
          const pv = await previewWorksheet(conn.s, m.sheetGid, map, m.headerRow, c.tz);
          if (!pv.missing.length) ready.push(m.id);
        } catch { unreadable++; }
      }));
    }
    const held = waiting.length - ready.length - unreadable;
    const heldNote = (held > 0 ? ` ${held} tab${held === 1 ? "" : "s"} still need${held === 1 ? "s" : ""} columns picked.` : "")
      + (unreadable ? ` ${unreadable} could not be read just now; try again.` : "");
    if (!ready.length) return { error: `No tab is ready yet.${heldNote}` };
    await db.update(schema.worksheetMapping).set({ confirmedAt: new Date() }).where(inArray(schema.worksheetMapping.id, ready));
    if (Date.now() > deadline - 10_000) return ok(`Marked ${ready.length} tab${ready.length === 1 ? "" : "s"} for import. Reading the sheet took a while, so the import runs on the next sync (within 2 minutes).${heldNote}`);
    const s = await syncConnection(conn.id, "initial", c.userId, deadline);
    if (!s.ran) return { error: "A sync is already running for this sheet. Wait a minute and check the history below." };
    if (s.partial) return ok(`Imported ${s.created} leads so far. It did not finish in the time allowed and will continue automatically on the next run.${heldNote}`);
    return ok(`Import done: ${s.created} new, ${s.updated} updated, ${s.skipped} skipped${s.assigned ? `, ${s.assigned} assigned to their owner` : ""}.${heldNote}`);
  } catch (e) { return fail(e); }
}

export async function syncNowAction(_p: R, fd: FormData): Promise<R> {
  const started = Date.now();
  const p = z.object({ connectionId: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    const [conn] = await db.select({ id: schema.spreadsheetConnection.id }).from(schema.spreadsheetConnection)
      .where(and(eq(schema.spreadsheetConnection.id, p.data.connectionId), eq(schema.spreadsheetConnection.workspaceId, c.workspaceId)));
    if (!conn) return { error: "Connection not found." };
    const s = await syncConnection(conn.id, "manual", c.userId, Date.now() + BUDGET_MS - 10_000);
    if (!s.ran) return { error: "A sync is already running for this sheet, or no worksheet is confirmed yet." };
    // Read first, then send the CRM's own changes the other way (two-way connections only; a no-op otherwise). A failure here must not hide the sync result.
    await pushConnection(conn.id, { deadline: Math.min(Date.now() + 15_000, started + BUDGET_MS + 10_000) }).catch((e) => console.error("write-back after sync", e));
    if (s.partial) return ok(`Synced ${s.created} new so far. It did not finish in the time allowed and will continue on the next run.`);
    return ok(`Sync finished: ${s.created} new, ${s.updated} updated, ${s.progressed} progress updates from the sheet, ${s.assigned} assigned, ${s.skipped} skipped.`);
  } catch (e) { return fail(e); }
}

export async function aliasAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ alias: z.string().min(1).max(80), memberId: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Pick a team member." };
  try {
    const c = await manager();
    const r = await linkAlias(c.workspaceId, c.userId, p.data.alias, p.data.memberId);
    return ok(r.assigned ? `Saved. ${r.assigned} lead${r.assigned === 1 ? "" : "s"} already imported with this name ${r.assigned === 1 ? "is" : "are"} now assigned, and future syncs assign it automatically.` : "Saved. Future syncs assign this name to that person.");
  } catch (e) { return fail(e); }
}

export async function conflictAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ conflictId: z.string().uuid(), choice: z.enum(["crm", "sheet"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    const r = await resolveFieldConflict(c.workspaceId, c.userId, p.data.conflictId, p.data.choice);
    // Keeping the CRM value means the sheet must now take it: push in the background instead of waiting for the next run.
    if (p.data.choice === "crm" && r.leadId) after(() => pushConnection(r.connectionId, { leadId: r.leadId!, deadline: Date.now() + 20_000 }).then(() => undefined, console.error));
    return ok(p.data.choice === "sheet" ? "Took the sheet's value." : "Kept the CRM value.");
  } catch (e) { return fail(e); }
}

export async function sheetModeAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ connectionId: z.string().uuid(), mode: z.enum(["read_only", "two_way"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    await setSyncMode(c.workspaceId, c.userId, p.data.connectionId, p.data.mode);
    return ok(p.data.mode === "two_way"
      ? "Two-way sync is on. Edits in the CRM are written to the sheet, and the sheet's edits keep coming in."
      : "Back to read-only. The sheet is no longer written to.");
  } catch (e) { return fail(e); }
}

export async function progressWritebackAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ connectionId: z.string().uuid(), on: z.enum(["1", "0"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    await setProgressWriteback(c.workspaceId, c.userId, p.data.connectionId, p.data.on === "1");
    return ok(p.data.on === "1"
      ? "Status and follow-up stage will now be written to the sheet when they change in the CRM."
      : "Status and follow-up stage are no longer written to the sheet. They are still read from it.");
  } catch (e) { return fail(e); }
}

export async function summaryWritebackAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ connectionId: z.string().uuid(), on: z.enum(["1", "0"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  try {
    const c = await manager();
    await setSummaryWriteback(c.workspaceId, c.userId, p.data.connectionId, p.data.on === "1");
    return ok(p.data.on === "1"
      ? "Each lead's row will get a short line in the “Pursuit summary” column. The first leads are written at the next sync."
      : "The “Pursuit summary” column is no longer updated. What is already there stays.");
  } catch (e) { return fail(e); }
}

/**
 * Moves a tab's header row only. The column dropdowns list the headers of the saved row, so a sheet with a title line above its headers
 * could never be fixed through the full save (its columns are checked against the new row). This saves the row, then the page reloads
 * that row's headers for picking. The tab waits for confirmation again.
 */
export async function headerRowAction(_p: R, fd: FormData): Promise<R> {
  const p = z.object({ mappingId: z.string().uuid(), headerRow: z.coerce.number().int().min(1).max(20) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Pick a row between 1 and 20." };
  try {
    const c = await manager();
    const [row] = await db.select({ id: schema.worksheetMapping.id }).from(schema.worksheetMapping)
      .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.worksheetMapping.connectionId))
      .where(and(eq(schema.worksheetMapping.id, p.data.mappingId), eq(schema.spreadsheetConnection.workspaceId, c.workspaceId)));
    if (!row) return { error: "Worksheet not found." };
    await db.update(schema.worksheetMapping).set({ headerRow: p.data.headerRow, confirmedAt: null }).where(eq(schema.worksheetMapping.id, row.id));
    await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "sheet.header_row", entity: "worksheet_mapping", entityId: row.id, data: { headerRow: p.data.headerRow } });
    return ok(`Reading headers from row ${p.data.headerRow}. Pick the columns again.`);
  } catch (e) { return fail(e); }
}

export async function saveMappingAction(_p: R, fd: FormData): Promise<R> {
  const g = (k: string) => String(fd.get(k) ?? "").trim();
  const p = z.object({
    mappingId: z.string().uuid(), externalId: z.string().min(1).max(120), name: z.string().min(1).max(120),
    acquiredAt: z.string().max(120), campaign: z.string().max(120), source: z.string().max(120), owner: z.string().max(120), sheetStatus: z.string().max(120),
    followUp: z.string().max(120), notes: z.string().max(120), summary: z.string().max(120),
    headerRow: z.coerce.number().int().min(1).max(20),
  }).safeParse({
    mappingId: g("mappingId"), externalId: g("externalId"), name: g("name"), acquiredAt: g("acquiredAt"), campaign: g("campaign"),
    source: g("source"), owner: g("owner"), sheetStatus: g("sheetStatus"), followUp: g("followUp"), notes: g("notes"), summary: g("summary"),
    headerRow: g("headerRow") || "1",
  });
  if (!p.success) return { error: "Choose the lead id column and the name column." };
  const contact = fd.getAll("contact").map(String).map((x) => x.trim()).filter(Boolean).slice(0, 10);
  try {
    const c = await manager();
    await saveMapping(c.workspaceId, c.userId, p.data.mappingId, { ...p.data, contact });
    return ok("Columns saved. Check the rows, then import.");
  } catch (e) { return fail(e); }
}
