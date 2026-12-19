import "server-only";
import { and, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { db, schema } from "@/db";
import { DEFAULT_COLUMN_MAP, indexesOf, resolveMap, type ColumnMap } from "@/lib/sheetparse";
import { buildNewRow, indexRows, planLeadWrites, type Values, type WriteField } from "@/lib/sheetplan";
import { learnLabels, planProgressWrite, sheetText } from "@/lib/sheetlabels";
import { clean, stateOf } from "@/lib/sheetprogress";
import { SheetsAccessError, SheetsTransientError, appendRowsApi, prepareColumnApi, readTableApi, serviceAccountConfigured, writeCellsApi } from "@/lib/sheetsapi";
import { SUMMARY_ACTIONS, SUMMARY_HEADER, SUMMARY_VERSION, summaryColumn, summaryText, type SummaryTouch } from "@/lib/sheetsummary";
import { isCardFlow } from "@/lib/journey-db";

/**
 * Writes CRM changes back to the Google Sheet (two-way mode only).
 *
 * There is no queue: a lead needs writing exactly when one of its source fields differs from `custom.sheetBase`
 * (what the sheet last said). That makes every run safe to repeat and every failure self-healing. The next run simply tries again.
 */

const L = schema.lead;
const BATCH = 200;

export type PushSummary = { updated: number; adopted: number; conflicts: number; appended: number; skipped: number; errors: string[] };
const empty = (): PushSummary => ({ updated: 0, adopted: 0, conflicts: 0, appended: 0, skipped: 0, errors: [] });

const colMap = (m: { columnMap: unknown }) => ({ ...DEFAULT_COLUMN_MAP, ...(m.columnMap as Partial<ColumnMap>) }) as ColumnMap;
const crmValues = (l: typeof L.$inferSelect): Values => ({ name: l.name, phoneRaw: l.phoneRaw, email: l.email, campaign: l.campaign, source: l.source });
const asValues = (b: unknown): Values => {
  const o = (b ?? {}) as Record<string, string | null | undefined>;
  return { name: o.name ?? null, phoneRaw: o.phoneRaw ?? null, email: o.email ?? null, campaign: o.campaign ?? null, source: o.source ?? null };
};
/** Records a difference unless the same one is already open. One statement, so two runs at the same moment cannot both add it. */
async function raiseConflict(connectionId: string, leadId: string, field: string, sheetValue: string | null, crmValue: string | null) {
  await db.execute(sql`insert into sync_conflict (connection_id, lead_id, field, sheet_value, crm_value)
    select ${connectionId}::uuid, ${leadId}::uuid, ${field}, ${sheetValue}, ${crmValue}
    where not exists (select 1 from sync_conflict where lead_id = ${leadId}::uuid and field = ${field} and resolved_at is null)`);
}
const errText = (e: unknown) => (e instanceof Error ? e.message : "failed");

/** Moves the recorded "what the sheet says" baseline for some fields, without touching anything else on the lead. */
async function setBaseline(leadId: string, entries: [WriteField, string | null][]) {
  if (!entries.length) return;
  let expr = sql`coalesce(${L.custom}, '{}'::jsonb)`;
  for (const [f, v] of entries) {
    expr = sql`jsonb_set(${expr}, ${`{sheetBase,${f}}`}::text[], ${v === null ? sql`'null'::jsonb` : sql`to_jsonb(${v}::text)`}, true)`;
  }
  await db.update(L).set({ custom: expr }).where(eq(L.id, leadId));
}

/** Pushes pending CRM edits for one connection (or just one lead) into the sheet. Fields changed on both sides become conflicts. */
export async function pushConnection(connectionId: string, opts: { leadId?: string; deadline?: number } = {}): Promise<PushSummary> {
  const out = empty();
  if (!serviceAccountConfigured()) return out;
  const [conn] = await db.select().from(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connectionId));
  if (!conn || conn.mode !== "two_way") return out;
  const maps = await db.select().from(schema.worksheetMapping).where(and(
    eq(schema.worksheetMapping.connectionId, conn.id), eq(schema.worksheetMapping.enabled, true)));

  for (const m of maps.filter((x) => x.confirmedAt)) {
    try {
      const pending = await db.select().from(L).where(and(
        eq(L.connectionId, conn.id), eq(L.sheetGid, m.sheetGid), sql`${L.externalId} is not null`, isNull(L.mergedIntoId),
        sql`${L.custom}->'sheetBase' is not null`,
        sql`(${L.name} is distinct from ${L.custom}->'sheetBase'->>'name'
          or ${L.phoneRaw} is distinct from ${L.custom}->'sheetBase'->>'phoneRaw'
          or ${L.email} is distinct from ${L.custom}->'sheetBase'->>'email'
          or ${L.campaign} is distinct from ${L.custom}->'sheetBase'->>'campaign'
          or ${L.source} is distinct from ${L.custom}->'sheetBase'->>'source')`,
        opts.leadId ? eq(L.id, opts.leadId) : undefined,
      )).limit(BATCH);
      if (!pending.length) { // nothing to write: do not even read the sheet
        await pushSummary(conn, m, opts, out, await pushProgress(conn, m, opts, out));
        continue;
      }

      const map = colMap(m);
      const headerRow = Math.max(0, m.headerRow - 1);
      const table = await readTableApi(conn.spreadsheetId, m.sheetGid, opts.deadline);
      const headers = (table[headerRow] ?? []).map((h) => h ?? "");
      const rows = indexRows(table, headerRow, indexesOf(headers, map.externalId));

      const open = await db.select({ leadId: schema.syncConflict.leadId, field: schema.syncConflict.field }).from(schema.syncConflict).where(and(
        eq(schema.syncConflict.connectionId, conn.id), isNull(schema.syncConflict.resolvedAt), inArray(schema.syncConflict.leadId, pending.map((p) => p.id))));
      const openBy = new Map<string, Set<string>>();
      for (const o of open) if (o.leadId) openBy.set(o.leadId, (openBy.get(o.leadId) ?? new Set()).add(o.field));

      const cells: { row: number; col: number; value: string }[] = [];
      const after: { lead: typeof L.$inferSelect; entries: [WriteField, string | null][]; wrote: WriteField[] }[] = [];
      for (const lead of pending) {
        const row = rows.get((lead.externalId ?? "").trim());
        if (!row) { out.skipped++; continue; } // the row was deleted or its id changed; the lead stays in the CRM
        const crm = crmValues(lead);
        const plans = planLeadWrites({
          table, headerRow, rowNumber: row, map, base: asValues((lead.custom as { sheetBase?: unknown }).sheetBase), crm, openConflicts: openBy.get(lead.id) ?? new Set(),
        });
        const entries: [WriteField, string | null][] = [], wrote: WriteField[] = [];
        for (const p of plans) {
          if (p.kind === "write") { cells.push({ row, col: p.col, value: p.value }); entries.push([p.field, crm[p.field]]); wrote.push(p.field); }
          else if (p.kind === "adopt") { entries.push([p.field, crm[p.field]]); out.adopted++; }
          else if (p.kind === "conflict") {
            await raiseConflict(conn.id, lead.id, p.field, p.sheetValue, p.crmValue);
            out.conflicts++;
          } else out.skipped++;
        }
        if (entries.length) after.push({ lead, entries, wrote });
      }

      // Write first, then move baselines. If the write fails nothing is recorded, so the next run retries it.
      for (let i = 0; i < cells.length; i += 400) await writeCellsApi(conn.spreadsheetId, m.sheetGid, cells.slice(i, i + 400), opts.deadline);
      for (const a of after) {
        await setBaseline(a.lead.id, a.entries);
        if (a.wrote.length) {
          out.updated++;
          await db.insert(schema.leadActivity).values({
            leadId: a.lead.id, workspaceId: conn.workspaceId, type: "synced", actorId: null,
            summary: `Wrote to the sheet: ${a.wrote.join(", ")}`, idempotencyKey: `push:${a.lead.id}:${a.lead.version}:${a.wrote.join(",")}`,
          }).onConflictDoNothing();
        }
      }
      await pushProgress(conn, m, opts, out, table);
      await pushSummary(conn, m, opts, out, table);
    } catch (e) {
      out.errors.push(`“${m.sheetTitle}”: ${errText(e)}`);
      if (!(e instanceof SheetsAccessError || e instanceof SheetsTransientError)) console.error("sheet write-back", e);
    }
  }
  return out;
}

/** A lead nobody has worked yet: the state blank sheet cells stand for. */
const FRESH = { status: "new", step: "contact_started", closed: false } as const;

type Conn = typeof schema.spreadsheetConnection.$inferSelect;
type Mapping = typeof schema.worksheetMapping.$inferSelect;

/**
 * Writes the CRM's status and follow-up stage into the sheet's own dropdown cells, and the lead's notes into the Notes cell.
 * On for every tab of a two-way sheet unless its switch was turned off.
 * Same three-way rule as the other fields (see planProgressWrite): a change made on both sides becomes a difference for a person to settle.
 */
async function pushProgress(conn: Conn, m: Mapping, opts: { leadId?: string; deadline?: number }, out: PushSummary, known?: string[][]): Promise<string[][] | undefined> {
  if ((m.valueMaps as { writeProgress?: boolean } | null)?.writeProgress === false) return known;
  const saved = colMap(m);
  const pending = await db.select().from(L).where(and(
    eq(L.connectionId, conn.id), eq(L.sheetGid, m.sheetGid), sql`${L.externalId} is not null`, isNull(L.mergedIntoId),
    sql`${L.custom}->'sheetProgress' is not null`,
    sql`((${L.custom}->'progressBase' is not null and (${L.status}::text is distinct from ${L.custom}->'progressBase'->>'status'
      or ${L.followUpStep}::text is distinct from ${L.custom}->'progressBase'->>'step'
      or (${L.closedAt} is not null) is distinct from ((${L.custom}->'progressBase'->>'closed')::boolean)))
      or (${L.custom}->'progressBase' is null and coalesce(${L.custom}->'sheetProgress'->>'status', '') = '' and coalesce(${L.custom}->'sheetProgress'->>'stage', '') = ''
        and (${L.status}::text <> ${FRESH.status} or ${L.followUpStep}::text <> ${FRESH.step} or ${L.closedAt} is not null))
      or (${L.custom} ? 'sheetNotes' and coalesce(${L.notes}, '') is distinct from ${L.custom}->>'sheetNotes'))`,
    opts.leadId ? eq(L.id, opts.leadId) : undefined,
  )).limit(BATCH);
  if (!pending.length) return known;

  const headerRow = Math.max(0, m.headerRow - 1);
  const table = known ?? await readTableApi(conn.spreadsheetId, m.sheetGid, opts.deadline);
  const headers = (table[headerRow] ?? []).map((h) => h ?? "");
  const map = resolveMap(headers, saved); // two "Status" columns: never write a status over the owner's name
  const statusCol = indexesOf(headers, map.sheetStatus)[0], stageCol = indexesOf(headers, map.followUp)[0];
  // Notes are left to the summary when it is written into the same column (it carries the notes).
  const sumOn = (m.valueMaps as { writeSummary?: boolean } | null)?.writeSummary === true;
  const sumCol = sumOn ? indexesOf(headers, map.summary || SUMMARY_HEADER)[0] : undefined;
  const notesAt = map.notes && map.notes !== SUMMARY_HEADER ? indexesOf(headers, map.notes)[0] : undefined;
  const notesCol = notesAt !== undefined && notesAt === sumCol ? undefined : notesAt;
  if (statusCol === undefined && stageCol === undefined && notesCol === undefined) return table;
  const labels = learnLabels(table, headerRow, map.sheetStatus, map.followUp);
  const rows = indexRows(table, headerRow, indexesOf(headers, map.externalId));
  const open = await db.select({ leadId: schema.syncConflict.leadId }).from(schema.syncConflict).where(and(
    eq(schema.syncConflict.connectionId, conn.id), eq(schema.syncConflict.field, "progress"), isNull(schema.syncConflict.resolvedAt),
    inArray(schema.syncConflict.leadId, pending.map((p) => p.id))));
  const hasOpen = new Set(open.map((o) => o.leadId));

  const cells: { row: number; col: number; value: string }[] = [];
  const after: { lead: typeof L.$inferSelect; seen: { status: string; stage: string }; wrote: boolean }[] = [];
  const notesDone: { lead: typeof L.$inferSelect; text: string }[] = [];
  for (const lead of pending) {
    const row = rows.get((lead.externalId ?? "").trim());
    if (!row) { out.skipped++; continue; }
    const line = table[row - 1] ?? [];
    // Notes: written only while the cell still holds what the sheet last gave Pursuit. If someone changed the cell meanwhile,
    // the next sync reads it and keeps both texts, so nothing typed on either side is lost.
    const lastNote = (lead.custom as { sheetNotes?: unknown } | null)?.sheetNotes;
    const text = (lead.notes ?? "").trim();
    if (notesCol !== undefined && typeof lastNote === "string" && text !== lastNote && (line[notesCol] ?? "").trim() === lastNote) {
      cells.push({ row, col: notesCol + 1, value: text }); notesDone.push({ lead, text });
    }
    const cust = (lead.custom ?? {}) as { progressBase?: { status: string; step: string; closed: boolean }; sheetProgress: { status: string; stage: string } };
    // Blank status and stage cells never gave the CRM a state, so there is no baseline to compare with. Blank means "not worked yet":
    // compared with a fresh lead, whatever was done here since is written to the sheet.
    const blank = !(cust.sheetProgress?.status ?? "").trim() && !(cust.sheetProgress?.stage ?? "").trim();
    const base = cust.progressBase ?? (blank ? FRESH : undefined);
    if (hasOpen.has(lead.id) || !base) continue;
    const seen = { status: statusCol === undefined ? "" : (line[statusCol] ?? "").trim(), stage: stageCol === undefined ? "" : (line[stageCol] ?? "").trim() };
    const plan = planProgressWrite({
      crm: { status: lead.status, step: lead.followUpStep, closed: !!lead.closedAt, outcome: lead.outcome ?? null },
      base, t0: cust.sheetProgress, cells: seen, labels, hasStatusCol: statusCol !== undefined, hasStageCol: stageCol !== undefined,
    });
    if (plan.kind === "none") continue;
    if (plan.kind === "conflict") {
      await raiseConflict(conn.id, lead.id, "progress", plan.sheetText, plan.crmText);
      out.conflicts++; continue;
    }
    if (plan.kind === "write") {
      if (plan.status !== undefined && statusCol !== undefined) { cells.push({ row, col: statusCol + 1, value: plan.status }); seen.status = plan.status; }
      if (plan.stage !== undefined && stageCol !== undefined) { cells.push({ row, col: stageCol + 1, value: plan.stage }); seen.stage = plan.stage; }
    }
    after.push({ lead, seen, wrote: plan.kind === "write" });
  }
  // Write first, then move the bookkeeping: if the write fails nothing is recorded and the next run tries again.
  for (let i = 0; i < cells.length; i += 400) await writeCellsApi(conn.spreadsheetId, m.sheetGid, cells.slice(i, i + 400), opts.deadline);
  for (const n of notesDone) {
    await db.update(L).set({ custom: sql`jsonb_set(coalesce(${L.custom}, '{}'::jsonb), '{sheetNotes}', to_jsonb(${n.text}::text), true)` }).where(eq(L.id, n.lead.id));
    out.updated++;
    await db.insert(schema.leadActivity).values({
      leadId: n.lead.id, workspaceId: conn.workspaceId, type: "synced", actorId: null, summary: "Wrote the notes to the sheet",
      idempotencyKey: `pushnotes:${n.lead.id}:${n.lead.version}:${n.text.length}`,
    }).onConflictDoNothing();
  }
  for (const a of after) {
    const patch = { progressBase: stateOf({ status: a.lead.status, followUpStep: a.lead.followUpStep, closedAt: a.lead.closedAt, followUpAttempts: 0, firstContactedAt: null }), sheetProgress: a.seen };
    // The journey remembers the same cells, so this write is not read back as news from the sheet.
    const js = (a.lead.custom as { journeySheet?: Record<string, string> } | null)?.journeySheet;
    if (js) Object.assign(patch, { journeySheet: { ...js, status: clean(a.seen.status), stage: clean(a.seen.stage) } });
    await db.update(L).set({ custom: sql`coalesce(${L.custom}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` }).where(eq(L.id, a.lead.id));
    if (a.wrote) {
      out.updated++;
      await db.insert(schema.leadActivity).values({
        leadId: a.lead.id, workspaceId: conn.workspaceId, type: "synced", actorId: null,
        summary: `Wrote status and follow-up stage to the sheet: ${sheetText(a.seen)}`, idempotencyKey: `pushprogress:${a.lead.id}:${a.lead.version}`,
      }).onConflictDoNothing();
    } else out.adopted++;
  }
  return table;
}

const SUMMARY_TYPES = ["contacted", "no_answer", "closed", "reopened"] as const;

/**
 * Writes each lead's record (where it stands, then its calls and messages, newest first) into the tab's "Pursuit summary"
 * column, for tabs where that switch is on.
 * Pursuit owns that column; the team's Notes column is never touched. A lead is due when it, or its notes and results, changed
 * after the last summary (custom.summaryAt). Unchanged text is not written again, and a lead whose row is gone is marked done too,
 * so a batch is never stuck on the same leads.
 */
async function pushSummary(conn: Conn, m: Mapping, opts: { leadId?: string; deadline?: number }, out: PushSummary, known?: string[][]) {
  const vm = (m.valueMaps ?? {}) as { writeSummary?: boolean; summaryError?: string; summaryTarget?: string };
  if (vm.writeSummary !== true) return;
  if (vm.summaryError) return; // stopped with a reason shown on the Sheets page, until the switch is turned on again
  const A = schema.leadActivity;
  // A newly chosen column starts empty for this summary: every lead of the tab is written there over the next runs.
  const target = colMap(m).summary || SUMMARY_HEADER;
  if (vm.summaryTarget !== target) {
    await db.update(L).set({ custom: sql`${L.custom} - 'summaryAt'` }).where(and(eq(L.connectionId, conn.id), eq(L.sheetGid, m.sheetGid)));
    await db.update(schema.worksheetMapping).set({ valueMaps: sql`coalesce(${schema.worksheetMapping.valueMaps}, '{}'::jsonb) || jsonb_build_object('summaryTarget', ${target}::text)` })
      .where(eq(schema.worksheetMapping.id, m.id));
  }
  const since = sql`coalesce((${L.custom}->>'summaryAt')::timestamptz, 'epoch'::timestamptz)`;
  // A little before the database clock at the read: a note or result saved in a transaction still open now has an older
  // timestamp, so the next run looks again. That costs no write when the text is unchanged.
  const found = await db.select({ lead: L, stamp: sql<string>`(now() - interval '2 minutes')::text` }).from(L).where(and(
    eq(L.connectionId, conn.id), eq(L.sheetGid, m.sheetGid), sql`${L.externalId} is not null`, isNull(L.mergedIntoId),
    // One lead just edited (pushLeadNow) is always looked at; the periodic run takes only those that changed.
    // A lead whose cell holds an older format of the record (summaryV) is due once, so a new format reaches every row.
    opts.leadId ? eq(L.id, opts.leadId) : sql`(${L.custom}->>'summaryAt' is null or ${L.updatedAt} > ${since}
      or coalesce(${L.custom}->>'summaryV', '1') <> ${String(SUMMARY_VERSION)}
      or exists (select 1 from ${A} where ${A.leadId} = ${L.id} and ${A.occurredAt} > ${since} and ${inArray(A.type, [...SUMMARY_TYPES])}))`,
  )).limit(BATCH);
  if (!found.length) return;
  const pending = found.map((f) => f.lead), stamp = found[0].stamp;
  const mark = async (done: { id: string; seen: Date; text: string | null }[]) => {
    if (!done.length) return;
    // One statement for the whole batch. The later of the read time and the lead's own edit time, so an app clock a little
    // ahead of the database never leaves a lead due forever.
    const rows = sql.join(done.map((d) => sql`(${d.id}::uuid, ${d.seen.toISOString()}::timestamptz, ${d.text}::text)`), sql`, `);
    await db.execute(sql`update lead set custom = coalesce(lead.custom, '{}'::jsonb)
        || jsonb_build_object('summaryAt', greatest(${stamp}::timestamptz, v.seen), 'summaryV', ${String(SUMMARY_VERSION)}::text)
        || case when v.txt is null then '{}'::jsonb else jsonb_build_object('summaryText', v.txt) end
      from (values ${rows}) as v(id, seen, txt) where lead.id = v.id`);
  };

  const headerRow = Math.max(0, m.headerRow - 1);
  const table = known ?? await readTableApi(conn.spreadsheetId, m.sheetGid, opts.deadline);
  const headers = (table[headerRow] ?? []).map((h) => h ?? "");
  const map = colMap(m);
  let col: number, add = false;
  if (map.summary) {
    // A column the team picked: never added, and it may be their Notes column.
    const at = indexesOf(headers, map.summary)[0];
    if (at === undefined) {
      await stopSummary(m, `The summary column “${map.summary}” is no longer in the sheet. Pick it again in the tab's columns, then turn Write a summary off and on again.`, out);
      return;
    }
    col = at;
  } else {
    const spot = summaryColumn(table, headerRow);
    ({ col, add } = spot);
    if (!add && indexesOf(headers, map.notes).includes(col)) {
      // A "Pursuit summary" header the tab also reads as notes, without choosing it: say so once and stop trying.
      await stopSummary(m, `The “${SUMMARY_HEADER}” column is also chosen as the Notes column. Pick it as the summary column in the tab's columns, or pick another Notes column.`, out);
      return;
    }
  }
  // Written into the Notes column, the summary carries the lead's own notes too, so nothing the team wrote disappears from the cell.
  const intoNotes = indexesOf(headers, map.notes).includes(col);
  const rows = indexRows(table, headerRow, indexesOf(headers, map.externalId));
  const [ws] = await db.select({ tz: schema.workspace.timezone, settings: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, conn.workspaceId));
  const tz = ws?.tz ?? "UTC", card = isCardFlow(ws?.settings);

  // Every result a person logged on these leads, newest first, in one query; each lead lists its newest SUMMARY_ACTIONS.
  const ids = pending.map((p) => p.id);
  const logged = await db.select({ leadId: A.leadId, summary: A.summary, at: A.occurredAt, data: A.data }).from(A)
    .where(and(inArray(A.leadId, ids), inArray(A.type, ["contacted", "no_answer", "closed", "reopened"]), sql`${A.actorId} is not null`))
    .orderBy(A.leadId, sql`${A.occurredAt} desc`);
  const touchesOf = new Map<string, SummaryTouch[]>();
  for (const t of logged) {
    const list = touchesOf.get(t.leadId) ?? [];
    if (list.length < SUMMARY_ACTIONS) list.push({ text: t.summary ?? "", at: t.at, note: ((t.data ?? {}) as { notes?: string | null }).notes ?? null });
    touchesOf.set(t.leadId, list);
  }

  const lines: { row: number; text: string }[] = [];
  const done: { id: string; seen: Date; text: string | null }[] = [];
  for (const lead of pending) {
    const row = rows.get((lead.externalId ?? "").trim());
    if (!row) { out.skipped++; done.push({ id: lead.id, seen: lead.updatedAt, text: null }); continue; }
    if (intoNotes) {
      // Text in the Notes cell that Pursuit has not read yet is a fresh note from the team: the next sync brings it into the lead,
      // and the summary is written after that. Until then the lead stays due and the cell is left alone.
      const now = ((table[row - 1] ?? [])[col] ?? "").trim();
      const known = lead.custom as { summaryText?: unknown; sheetNotes?: unknown } | null;
      const mine = (v: unknown) => typeof v === "string" && v.trim() === now;
      if (now && !mine(known?.summaryText) && !mine(known?.sheetNotes)) continue;
    }
    const text = summaryText({
      card: card && lead.kind === "client", status: lead.status, stage: lead.stage, nowState: lead.nowState, attempts: lead.followUpAttempts,
      nextAt: lead.nextFollowUpAt, closedAt: lead.closedAt, outcome: lead.outcome ?? null,
      touches: touchesOf.get(lead.id) ?? [], notes: intoNotes ? lead.notes : null,
    }, tz);
    if (add || ((table[row - 1] ?? [])[col] ?? "") !== text) lines.push({ row, text });
    done.push({ id: lead.id, seen: lead.updatedAt, text });
  }
  if (opts.deadline && Date.now() > opts.deadline - 3_000) return; // out of time: nothing is marked, the next run does it

  if (lines.length && add) {
    try {
      // Never over a column that only looks empty (formulas showing nothing), and grow the grid when it is full.
      col = await prepareColumnApi(conn.spreadsheetId, m.sheetGid, col, opts.deadline);
      await writeCellsApi(conn.spreadsheetId, m.sheetGid, [{ row: headerRow + 1, col: col + 1, value: SUMMARY_HEADER }], opts.deadline);
    } catch (e) {
      if (e instanceof SheetsAccessError) {
        await stopSummary(m, `Could not add the “${SUMMARY_HEADER}” column (${errText(e)}). Add a column with that header, then turn Write a summary off and on again.`, out);
        return;
      }
      throw e;
    }
    // A new column is empty for every row: all of this tab's leads are filled in over the next runs, not only the ones that changed.
    await db.update(L).set({ custom: sql`${L.custom} - 'summaryAt'` }).where(and(eq(L.connectionId, conn.id), eq(L.sheetGid, m.sheetGid)));
  }
  // Write first, then record: if the write fails nothing is marked done and the next run tries again.
  const cells = lines.map((x) => ({ row: x.row, col: col + 1, value: x.text }));
  for (let i = 0; i < cells.length; i += 400) await writeCellsApi(conn.spreadsheetId, m.sheetGid, cells.slice(i, i + 400), opts.deadline);
  await mark(done);
  out.updated += lines.length;
}

/** Stops the summary for one tab with a reason the Sheets page shows, so a sheet that cannot take it is not read on every run. */
async function stopSummary(m: Mapping, why: string, out: PushSummary) {
  await db.update(schema.worksheetMapping).set({ valueMaps: sql`coalesce(${schema.worksheetMapping.valueMaps}, '{}'::jsonb) || jsonb_build_object('summaryError', ${why}::text)` })
    .where(eq(schema.worksheetMapping.id, m.id));
  out.errors.push(`“${m.sheetTitle}”: ${why}`);
}

/** Best-effort push right after a lead is edited, so the sheet updates in seconds. The periodic run covers any failure. */
export async function pushLeadNow(leadId: string): Promise<void> {
  try {
    const [l] = await db.select({ c: L.connectionId }).from(L).where(eq(L.id, leadId));
    if (l?.c) await pushConnection(l.c, { leadId, deadline: Date.now() + 20_000 });
  } catch (e) { console.error("push lead", e); }
}

/** Adds one CRM-created lead as a new row at the end of the first connected tab of a two-way sheet. Safe to repeat. */
export async function appendLeadToSheet(leadId: string, deadline?: number): Promise<"added" | "none" | "failed"> {
  if (!serviceAccountConfigured()) return "none";
  try {
    const [lead] = await db.select().from(L).where(and(eq(L.id, leadId), isNull(L.connectionId), isNull(L.externalId), isNull(L.mergedIntoId)));
    if (!lead || lead.createdBy === "sheet-sync") return "none";
    const [target] = await db.select({ conn: schema.spreadsheetConnection, m: schema.worksheetMapping }).from(schema.worksheetMapping)
      .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.worksheetMapping.connectionId))
      .where(and(eq(schema.spreadsheetConnection.workspaceId, lead.workspaceId), eq(schema.spreadsheetConnection.mode, "two_way"),
        eq(schema.worksheetMapping.enabled, true), sql`${schema.worksheetMapping.confirmedAt} is not null`))
      .orderBy(schema.spreadsheetConnection.createdAt, schema.worksheetMapping.sheetTitle).limit(1);
    if (!target) return "none";
    const [ws] = await db.select({ tz: schema.workspace.timezone }).from(schema.workspace).where(eq(schema.workspace.id, lead.workspaceId));
    const map = colMap(target.m);
    const headerRow = Math.max(0, target.m.headerRow - 1);
    const table = await readTableApi(target.conn.spreadsheetId, target.m.sheetGid, deadline);
    const headers = (table[headerRow] ?? []).map((h) => h ?? "");
    const externalId = `crm-${lead.id.replace(/-/g, "").slice(0, 12)}`;
    const exists = indexRows(table, headerRow, indexesOf(headers, map.externalId)).has(externalId); // an earlier attempt may have written the row already
    if (!exists) {
      const row = buildNewRow(headers, map, {
        externalId, name: lead.name, phone: lead.phoneRaw, email: lead.email, campaign: lead.campaign, source: lead.source,
        created: formatInTimeZone(lead.acquiredAt, ws?.tz ?? "UTC", "yyyy-MM-dd HH:mm"),
      });
      if (!row) return "failed";
      await appendRowsApi(target.conn.spreadsheetId, target.m.sheetGid, [row], deadline);
    }
    const cust = (lead.custom ?? {}) as Record<string, unknown>;
    await db.update(L).set({
      connectionId: target.conn.id, sheetGid: target.m.sheetGid, externalId, lastSyncedAt: new Date(),
      sourceUrl: `https://docs.google.com/spreadsheets/d/${target.conn.spreadsheetId}/edit?gid=${target.m.sheetGid}`,
      custom: { ...cust, sheetBase: crmValues(lead) },
    }).where(and(eq(L.id, lead.id), isNull(L.connectionId)));
    await db.insert(schema.leadActivity).values({
      leadId: lead.id, workspaceId: lead.workspaceId, type: "synced", actorId: null,
      summary: `Added to the sheet “${target.conn.title ?? "Google Sheet"}”`, idempotencyKey: `append:${lead.id}`,
    }).onConflictDoNothing();
    return "added";
  } catch (e) {
    console.error("append lead to sheet", e);
    return "failed";
  }
}

/** Runs write-back for every two-way connection, then retries recent CRM-created leads that never reached the sheet. */
export async function pushAllTwoWay(budgetMs = 20_000): Promise<PushSummary> {
  const deadline = Date.now() + budgetMs;
  const total = empty();
  if (!serviceAccountConfigured()) return total;
  const conns = await db.select({ id: schema.spreadsheetConnection.id, ws: schema.spreadsheetConnection.workspaceId }).from(schema.spreadsheetConnection)
    .where(eq(schema.spreadsheetConnection.mode, "two_way"));
  for (const c of conns) {
    if (Date.now() > deadline) break;
    const r = await pushConnection(c.id, { deadline });
    for (const k of ["updated", "adopted", "conflicts", "appended", "skipped"] as const) total[k] += r[k];
    total.errors.push(...r.errors);
  }
  const wsIds = [...new Set(conns.map((c) => c.ws))];
  if (wsIds.length) {
    const recent = await db.select({ id: L.id }).from(L).where(and(
      inArray(L.workspaceId, wsIds), isNull(L.connectionId), isNull(L.externalId), isNull(L.mergedIntoId),
      ne(L.createdBy, "sheet-sync"), gt(L.createdAt, new Date(Date.now() - 24 * 3600e3)))).limit(20);
    for (const l of recent) {
      if (Date.now() > deadline) break;
      if ((await appendLeadToSheet(l.id, deadline)) === "added") total.appended++;
    }
  }
  return total;
}
