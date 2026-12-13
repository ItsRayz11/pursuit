import { inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * One line per connected Google Sheet, for the Today page and the admin panel.
 * - error: the newest run failed, the host cut it off, or the last finished run found a problem
 * - importing: the newest run stopped at the time limit after saving rows; the next run carries on
 * - stalled: tabs have been live for an hour and nothing has run in that hour (the worker is not reaching it)
 * - ok: anything else
 */
export type SheetState = "ok" | "importing" | "stalled" | "error";
export type SheetHealth = {
  id: string; workspaceId: string; title: string; state: SheetState;
  reason: string | null; lastRunAt: Date | null; lastSuccessAt: Date | null; unmatchedOwners: number;
};

const CUT_OFF_MS = 3 * 60_000; // same rule as the Sheets page: no request lives past 60 s
const STALLED_MS = 60 * 60_000;

export function sheetState(x: {
  healthy: boolean; liveTabs: number; liveSince?: Date | null;
  jobStatus: string | null; jobStartedAt: Date | null; jobSaved?: number; now?: number;
}): SheetState {
  const now = x.now ?? Date.now();
  const cut = x.jobStatus === "running" && !!x.jobStartedAt && x.jobStartedAt.getTime() < now - CUT_OFF_MS;
  if (x.jobStatus === "failed" || cut || !x.healthy) return "error";
  // With no run yet, the hour counts from when the newest tab went live, so a tab confirmed a moment ago is not "stalled".
  const since = x.jobStartedAt ?? x.liveSince ?? null;
  if (x.liveTabs > 0 && since && since.getTime() < now - STALLED_MS) return "stalled";
  // A run that hit the time limit without saving anything (the cron tick had no time left for it) says nothing new.
  if (x.jobStatus === "partial" && (x.jobSaved ?? 0) > 0) return "importing";
  return "ok";
}

const firstLine = (s: string | null | undefined) => (s ? s.split("\n").find((l) => l.trim()) ?? null : null);

export async function sheetHealth(workspaceIds?: string[]): Promise<SheetHealth[]> {
  if (workspaceIds && workspaceIds.length === 0) return [];
  const C = schema.spreadsheetConnection;
  const J = schema.syncJob;
  // The outer table is named in full: a bare column inside a subquery would bind to the inner table.
  const conn = sql.raw(`"spreadsheet_connection"."id"`);
  const newest = (col: string) => sql.raw(`(select j.${col} from sync_job j where j.connection_id = "spreadsheet_connection"."id" order by j.started_at desc limit 1)`);
  const rows = await db.select({
    id: C.id, workspaceId: C.workspaceId, title: C.title, healthy: C.healthy, lastError: C.lastError, lastSuccessAt: C.lastSuccessfulSyncAt,
    liveTabs: sql<number>`(select count(*)::int from worksheet_mapping m where m.connection_id = ${conn} and m.enabled and m.confirmed_at is not null)`,
    liveSince: sql<Date | null>`(select max(m.confirmed_at) from worksheet_mapping m where m.connection_id = ${conn} and m.enabled)`.mapWith(C.createdAt),
    unmatched: sql<number>`(select count(distinct s.sheet_value)::int from sync_conflict s where s.connection_id = ${conn} and s.resolved_at is null and s.field = 'unmapped_owner')`,
    jobStatus: sql<string | null>`${newest("status")}::text`,
    jobStartedAt: sql<Date | null>`${newest("started_at")}`.mapWith(J.startedAt),
    jobError: sql<string | null>`${newest("error")}`,
    jobSaved: sql<number | null>`${newest("rows_created + j.rows_updated")}`,
  }).from(C).where(workspaceIds ? inArray(C.workspaceId, workspaceIds) : undefined);

  return rows.map((r) => {
    const state = sheetState({ healthy: r.healthy, liveTabs: r.liveTabs, liveSince: r.liveSince, jobStatus: r.jobStatus, jobStartedAt: r.jobStartedAt, jobSaved: r.jobSaved ?? 0 });
    const reason = state === "error"
      ? firstLine(r.jobStatus === "failed" || r.jobStatus === "running" ? r.jobError : r.lastError) ?? firstLine(r.lastError)
        ?? (r.jobStatus === "running" ? "The server stopped the last sync before it finished. The next one carries on." : "The last sync did not finish.")
      : state === "stalled" ? "No sync has run for over an hour."
      : null;
    return { id: r.id, workspaceId: r.workspaceId, title: r.title ?? "Google Sheet", state, reason, lastRunAt: r.jobStartedAt, lastSuccessAt: r.lastSuccessAt, unmatchedOwners: r.unmatched };
  });
}
