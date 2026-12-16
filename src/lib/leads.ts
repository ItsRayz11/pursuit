import "server-only";
import { and, desc, eq, ilike, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { phoneSearch } from "@/lib/phone";
import type { Ctx } from "@/lib/session";
import { parseTabKeys, splitTabKey, tabKey, tabState, visibleTabTitle, type TabState } from "@/lib/tabs";

const L = schema.lead;

/** Base filter: this workspace, the current mode's lead kind, not merged away, and (for BDs) only their own leads. */
export function scope(c: Ctx): SQL {
  const parts = [eq(L.workspaceId, c.workspaceId), isNull(L.mergedIntoId), eq(L.kind, c.kind)];
  if (c.role === "bd") parts.push(eq(L.ownerId, c.memberId));
  return and(...parts)!;
}

/** Workspace + BD ownership, any lead kind. For opening one lead by id (links from alerts work in either mode). */
export function scopeAny(c: Ctx): SQL {
  const parts = [eq(L.workspaceId, c.workspaceId), isNull(L.mergedIntoId)];
  if (c.role === "bd") parts.push(eq(L.ownerId, c.memberId));
  return and(...parts)!;
}

/** The same context, working on a given lead kind (pages whose address decides the kind, like /applications). */
export const withKind = (c: Ctx, kind: Ctx["kind"]): Ctx => ({ ...c, kind, mode: kind === "application" ? "work" : "clients" });

const dayOf = (col: unknown, tz: string) => sql`(${col} at time zone ${tz})::date`;
const today = (tz: string) => sql`(now() at time zone ${tz})::date`;

/** "Today" activity, shared by the Today tiles and the list each tile opens, so the two always agree. */
const contactedToday = (tz: string) => sql`${dayOf(L.lastContactedAt, tz)} = ${today(tz)}`;
const convertedToday = (tz: string) => sql`${dayOf(L.convertedAt, tz)} = ${today(tz)}`;
const closedToday = (tz: string) => sql`${dayOf(L.closedAt, tz)} = ${today(tz)}`;

export async function overviewMetrics(c: Ctx) {
  const [r] = await db
    .select({
      newToday: sql<number>`count(*) filter (where ${dayOf(L.acquiredAt, c.tz)} = ${today(c.tz)})::int`,
      newYesterday: sql<number>`count(*) filter (where ${dayOf(L.acquiredAt, c.tz)} = ${today(c.tz)} - 1)::int`,
      active: sql<number>`count(*) filter (where ${L.closedAt} is null)::int`,
      unassigned: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.ownerId} is null)::int`,
      contactedToday: sql<number>`count(*) filter (where ${contactedToday(c.tz)})::int`,
      convertedToday: sql<number>`count(*) filter (where ${convertedToday(c.tz)})::int`,
      closedToday: sql<number>`count(*) filter (where ${closedToday(c.tz)})::int`,
      overdue: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.nextFollowUpAt} < now())::int`,
      dueToday: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.nextFollowUpAt} >= now() and ${dayOf(L.nextFollowUpAt, c.tz)} = ${today(c.tz)})::int`,
    })
    .from(L)
    .where(scope(c));
  return r;
}

/**
 * A lead showed interest if it is interested now, or its history says it was at some point (an outcome logged as interested, or a status
 * that moved to interested, whether typed in the CRM or brought in from the sheet). This is what makes "dropped after interest" countable.
 */
export const everInterested = sql`(${L.status} in ('interested', 'proposal_sent', 'converted') or exists (
  select 1 from lead_activity a where a.lead_id = ${L.id}
    and (a.outcome = 'interested' or a.data->>'status' = 'interested' or a.data->'changes'->'status'->>'to' = 'interested'))
  or ${L.stage} not in ('new', 'talking'))`;
/** Closed without converting. */
export const lost = sql`(${L.closedAt} is not null and coalesce(${L.outcome}::text, '') <> 'converted')`;

export type Seg = "all" | "new_today" | "unassigned" | "active" | "closed" | "overdue" | "interested" | "converted" | "lost" | "lost_interested" | "applied"
  | "call_first" | "quiet_interested" | "needs_review"
  | "contacted_today" | "converted_today" | "closed_today";
export const SEGS: [Seg, string][] = [
  ["all", "All"], ["new_today", "New today"], ["unassigned", "Unassigned"],
  ["overdue", "Overdue"], ["active", "Active"], ["applied", "Applied, waiting"], ["interested", "Interested"], ["converted", "Converted"],
  ["lost_interested", "Dropped after interest"], ["lost", "Lost"], ["closed", "Closed"],
];
/** Shown only to card teams (lib/journey.ts). */
export const JOURNEY_SEGS: [Seg, string][] = [["call_first", "Call first"], ["quiet_interested", "Interested, gone quiet"], ["needs_review", "Needs a check"]];
const callFirst = sql`(${L.closedAt} is null and ${L.nowState} = 'call_first')`;
const quietInterested = sql`(${L.closedAt} is null and ${L.nowState} = 'gone_quiet' and ${L.stage} in ('interested', 'app_installed', 'card_active'))`;
const needsReview = sql`(${L.reviewNote} is not null)`;
/** Opened from the Today tiles. Not in the filter row; shown there only while one is selected. */
export const TODAY_SEGS: [Seg, string][] = [["contacted_today", "Contacted today"], ["converted_today", "Converted today"], ["closed_today", "Closed today"]];
export const parseSeg = (v: string): Seg => ([...SEGS, ...JOURNEY_SEGS, ...TODAY_SEGS].some(([k]) => k === v) ? v : "all") as Seg;

export function segFilter(seg: Seg, tz: string): SQL | undefined {
  switch (seg) {
    case "new_today": return sql`${dayOf(L.acquiredAt, tz)} = ${today(tz)}`;
    case "unassigned": return and(isNull(L.closedAt), isNull(L.ownerId));
    case "overdue": return sql`${L.closedAt} is null and ${L.nextFollowUpAt} < now()`;
    case "active": return isNull(L.closedAt);
    case "closed": return sql`${L.closedAt} is not null`;
    case "interested": return sql`${L.closedAt} is null and ${L.status} in ('interested', 'proposal_sent')`;
    case "converted": return sql`${L.status} = 'converted'`;
    case "lost": return lost;
    case "lost_interested": return sql`${lost} and ${everInterested}`;
    case "applied": return sql`${L.closedAt} is null and ${L.status} = 'contacted'`;
    case "call_first": return callFirst;
    case "quiet_interested": return quietInterested;
    case "needs_review": return needsReview;
    case "contacted_today": return contactedToday(tz);
    case "converted_today": return convertedToday(tz);
    case "closed_today": return closedToday(tz);
    default: return undefined;
  }
}

/** Limits to leads imported from the given tabs (keys from parseTabKeys). Empty means every tab, including paused ones and manual leads. */
export function tabFilter(tab: string | string[]): SQL | undefined {
  const keys = parseTabKeys(tab);
  if (!keys.length) return undefined;
  return or(...keys.map((k) => {
    const { connectionId, gid } = splitTabKey(k);
    return connectionId ? and(eq(L.connectionId, connectionId), eq(L.sheetGid, gid)) : eq(L.sheetGid, gid);
  }));
}

export type TabOption = { key: string; gid: string; connectionId: string; title: string; n: number; state: TabState };

/**
 * Every tab that has a mapping (syncing, waiting or paused) or has leads in this workspace, with its real lead count in the caller's scope.
 * Counts are unique CRM leads (merged-away duplicates excluded). Names come from the saved mapping, never from an internal worksheet id.
 */
export async function trackedTabs(c: Ctx): Promise<TabOption[]> {
  const maps = await db.select({ connectionId: schema.worksheetMapping.connectionId, gid: schema.worksheetMapping.sheetGid, title: schema.worksheetMapping.sheetTitle, enabled: schema.worksheetMapping.enabled, confirmedAt: schema.worksheetMapping.confirmedAt })
    .from(schema.worksheetMapping)
    .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.worksheetMapping.connectionId))
    .where(eq(schema.spreadsheetConnection.workspaceId, c.workspaceId));
  const n = await db.select({ conn: L.connectionId, gid: L.sheetGid, n: sql<number>`count(*)::int` }).from(L).where(and(scope(c), isNotNull(L.sheetGid))).groupBy(L.connectionId, L.sheetGid);
  const by = new Map(n.map((x) => [`${x.conn}:${x.gid}`, x.n]));
  const out: TabOption[] = maps.map((m) => {
    const count = by.get(`${m.connectionId}:${m.gid}`) ?? 0;
    return { key: tabKey(m.connectionId, m.gid), gid: m.gid, connectionId: m.connectionId, title: visibleTabTitle(m.title), n: count, state: tabState(m, count > 0) };
  });
  // Leads whose tab mapping no longer exists are still reachable.
  const known = new Set(maps.map((m) => `${m.connectionId}:${m.gid}`));
  for (const x of n) if (x.conn && x.gid && !known.has(`${x.conn}:${x.gid}`)) out.push({ key: tabKey(x.conn, x.gid), gid: x.gid, connectionId: x.conn, title: "Removed tab", n: x.n, state: "paused" });
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

/** Newest first. The list page shows 200; the CSV export passes a higher limit. */
export async function listLeads(c: Ctx, seg: Seg, q: string, tab: string | string[] = "", limit = 200) {
  const search = q.trim();
  const where = and(
    scope(c),
    tabFilter(tab),
    segFilter(seg, c.tz),
    search
      ? or(ilike(L.name, `%${search}%`), ilike(L.company, `%${search}%`), ilike(L.title, `%${search}%`), ilike(L.emailNorm, `%${search.toLowerCase()}%`), ...phoneSearch(search).map((p) => ilike(L.phoneNorm, `%${p}%`)))
      : undefined,
  );
  return db
    .select({
      id: L.id, name: L.name, phone: L.phoneRaw, email: L.email, source: L.source, status: L.status, stage: L.stage, nowState: L.nowState, reviewNote: L.reviewNote, outcome: L.outcome,
      notQualified: sql<boolean>`coalesce(${L.custom}->>'notQualified', 'false') = 'true'`,
      company: L.company, title: L.title, location: L.location, score: L.score, tier: L.tier, kind: L.kind,
      nextFollowUpAt: L.nextFollowUpAt, acquiredAt: L.acquiredAt, closedAt: L.closedAt,
      ownerId: L.ownerId, owner: schema.workspaceMember.displayName, tabTitle: schema.worksheetMapping.sheetTitle,
      ms: sql<number>`(${L.appDownloadedAt} is not null)::int + (${L.referralSharedAt} is not null)::int + (${L.cardPurchasedAt} is not null)::int + (${L.spendingStartedAt} is not null)::int`,
    })
    .from(L)
    .leftJoin(schema.workspaceMember, eq(schema.workspaceMember.id, L.ownerId))
    .leftJoin(schema.worksheetMapping, and(eq(schema.worksheetMapping.connectionId, L.connectionId), eq(schema.worksheetMapping.sheetGid, L.sheetGid)))
    .where(where)
    .orderBy(desc(L.acquiredAt))
    .limit(limit);
}

export async function segCounts(c: Ctx, tab: string | string[] = "") {
  const [r] = await db
    .select({
      all: sql<number>`count(*)::int`,
      new_today: sql<number>`count(*) filter (where ${dayOf(L.acquiredAt, c.tz)} = ${today(c.tz)})::int`,
      unassigned: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.ownerId} is null)::int`,
      overdue: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.nextFollowUpAt} < now())::int`,
      active: sql<number>`count(*) filter (where ${L.closedAt} is null)::int`,
      closed: sql<number>`count(*) filter (where ${L.closedAt} is not null)::int`,
      interested: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.status} in ('interested', 'proposal_sent'))::int`,
      converted: sql<number>`count(*) filter (where ${L.status} = 'converted')::int`,
      lost: sql<number>`count(*) filter (where ${lost})::int`,
      lost_interested: sql<number>`count(*) filter (where ${lost} and ${everInterested})::int`,
      applied: sql<number>`count(*) filter (where ${L.closedAt} is null and ${L.status} = 'contacted')::int`,
      call_first: sql<number>`count(*) filter (where ${callFirst})::int`,
      quiet_interested: sql<number>`count(*) filter (where ${quietInterested})::int`,
      needs_review: sql<number>`count(*) filter (where ${needsReview})::int`,
      contacted_today: sql<number>`count(*) filter (where ${contactedToday(c.tz)})::int`,
      converted_today: sql<number>`count(*) filter (where ${convertedToday(c.tz)})::int`,
      closed_today: sql<number>`count(*) filter (where ${closedToday(c.tz)})::int`,
    })
    .from(L)
    .where(and(scope(c), tabFilter(tab)));
  return r as Record<Seg, number>;
}

export function relTime(d: Date | null, now = Date.now()) {
  if (!d) return "None";
  const diff = d.getTime() - now;
  const a = Math.abs(diff) / 36e5;
  const s = a < 1 ? `${Math.max(1, Math.round(a * 60))} min` : a < 48 ? `${Math.round(a)} h` : `${Math.round(a / 24)} d`;
  return diff < 0 ? `${s} overdue` : `in ${s}`;
}
