import "server-only";
import { and, desc, eq, gte, ilike, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { COLLAB_SOURCE_PREFIX, COLLAB_SQL_REGEX } from "@/lib/career/opportunities";

const S = schema.signal;
/** Collab-channel posts are offers, not jobs: shown only on Opportunities. */
const notCollabPost = () => sql`${S.source} not like ${`${COLLAB_SOURCE_PREFIX}%`}`;

export type JobFilters = { q?: string; sector?: string; work?: string; source?: string; days?: number; page?: number; collab?: boolean; /** roleRegex() of the roles picked */ roleRe?: string | null };
export const SECTORS = ["blockchain", "engineering", "marketing", "design", "product", "general"] as const;
export const WORK_TYPES = ["remote", "hybrid", "onsite", "freelance"] as const;
export const PAGE_SIZE = 30;

/** Posts that count as "recent": posted in the window, or first seen in it when the source gives no date. */
/** Whole days between 1 and 365, whatever arrives from the address bar (make_interval takes an integer). */
export const clampDays = (d: unknown, fallback = 30) => { const n = Math.trunc(Number(d)); return Number.isFinite(n) && n >= 1 ? Math.min(365, n) : fallback; };
const within = (days: number) => sql`coalesce(${S.postedAt}, ${S.firstSeenAt}) >= now() - make_interval(days => ${clampDays(days)})`;

function where(f: JobFilters): SQL | undefined {
  const parts: (SQL | undefined)[] = [within(f.days ?? 30)];
  const q = f.q?.trim();
  if (q) {
    const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const w of words) {
      const like = `%${w.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      parts.push(or(ilike(S.title, like), ilike(S.company, like), ilike(S.description, like), sql`exists (select 1 from unnest(${S.skills}) s where s ilike ${like})`));
    }
  }
  if (f.sector && (SECTORS as readonly string[]).includes(f.sector)) parts.push(eq(S.sector, f.sector));
  if (f.work && (WORK_TYPES as readonly string[]).includes(f.work)) parts.push(eq(S.workType, f.work));
  if (f.source) parts.push(eq(S.source, f.source));
  if (f.roleRe) parts.push(sql`${S.title} ~* ${f.roleRe}`);
  if (f.collab) parts.push(sql`(${S.title} || ' ' || coalesce(${S.description}, '')) ~* ${COLLAB_SQL_REGEX}`);
  else parts.push(notCollabPost());
  return and(...parts);
}

export async function searchJobs(f: JobFilters) {
  const page = Math.max(1, Math.min(100, f.page ?? 1));
  const w = where(f);
  const [rows, [{ n }]] = await Promise.all([
    db.select({
      id: S.id, title: S.title, company: S.company, location: S.location, workType: S.workType, sector: S.sector, salary: S.salary,
      skills: S.skills, url: S.url, source: S.source, postedAt: S.postedAt, firstSeenAt: S.firstSeenAt,
      description: sql<string>`left(${S.description}, 280)`,
    }).from(S).where(w)
      .orderBy(sql`coalesce(${S.postedAt}, ${S.firstSeenAt}) desc`, desc(S.id))
      .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(S).where(w),
  ]);
  return { rows, total: n, page, pages: Math.max(1, Math.ceil(n / PAGE_SIZE)) };
}
export type JobRow = Awaited<ReturnType<typeof searchJobs>>["rows"][number];

export async function jobSources() {
  return db.selectDistinct({ s: S.source }).from(S).where(notCollabPost()).orderBy(S.source).then((r) => r.map((x) => x.s));
}

export async function getSignal(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [s] = await db.select().from(S).where(eq(S.id, id)).limit(1);
  return s ?? null;
}

/** Recent posts whose title or skills match any of the keywords (career profile target role and skills). */
export async function matchingJobs(keywords: string[], limit = 6) {
  const kws = keywords.map((k) => k.trim()).filter((k) => k.length >= 2).slice(0, 12);
  if (!kws.length) return [];
  const likes = kws.map((k) => `%${k.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
  return db.select({ id: S.id, title: S.title, company: S.company, location: S.location, postedAt: S.postedAt, firstSeenAt: S.firstSeenAt, url: S.url, source: S.source })
    .from(S)
    .where(and(within(14), notCollabPost(), or(...likes.map((l) => or(ilike(S.title, l), sql`exists (select 1 from unnest(${S.skills}) s where s ilike ${l})`)))))
    .orderBy(sql`coalesce(${S.postedAt}, ${S.firstSeenAt}) desc`).limit(limit);
}

/** Which of these signals the workspace already saved as an application or added as a lead (to mark them in lists). */
export async function savedSignalIds(workspaceId: string, kind: "client" | "application", ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db.select({ s: schema.lead.signalId }).from(schema.lead)
    .where(and(eq(schema.lead.workspaceId, workspaceId), eq(schema.lead.kind, kind), isNotNull(schema.lead.signalId), inArray(schema.lead.signalId, ids)));
  return new Set(rows.map((r) => r.s!));
}

export type CompanyFilters = { q?: string; sector?: string; days?: number; minRoles?: number; page?: number; roleRe?: string | null };

/**
 * Companies hiring right now: recent posts grouped by company, with role counts, newest post, sectors and a sample of titles.
 * The grouping key is the lower-cased company name; ATS board tokens and display names for the same company still merge.
 */
export async function hiringCompanies(f: CompanyFilters) {
  const days = f.days ?? 30;
  const page = Math.max(1, Math.min(50, f.page ?? 1));
  const parts: (SQL | undefined)[] = [within(days), notCollabPost(), sql`${S.company} not in ('Unknown company', 'Company')`];
  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    parts.push(or(ilike(S.company, like), ilike(S.title, like)));
  }
  if (f.sector && (SECTORS as readonly string[]).includes(f.sector)) parts.push(eq(S.sector, f.sector));
  if (f.roleRe) parts.push(sql`${S.title} ~* ${f.roleRe}`);
  const key = sql`lower(${S.company})`;
  const minRoles = Math.max(1, f.minRoles ?? 1);
  const base = db.select({
    key: sql<string>`${key}`.as("key"),
    company: sql<string>`min(${S.company})`.as("company"),
    roles: sql<number>`count(*)::int`.as("roles"),
    newest: sql<Date>`max(coalesce(${S.postedAt}, ${S.firstSeenAt}))`.as("newest"),
    fresh7: sql<number>`count(*) filter (where coalesce(${S.postedAt}, ${S.firstSeenAt}) >= now() - interval '7 days')::int`.as("fresh7"),
    sectors: sql<string[]>`array_agg(distinct ${S.sector})`.as("sectors"),
    titles: sql<string[]>`(array_agg(${S.title} order by coalesce(${S.postedAt}, ${S.firstSeenAt}) desc))[1:4]`.as("titles"),
    domain: sql<string | null>`max(${S.companyDomain})`.as("domain"),
    lastSeen: sql<Date>`max(${S.lastSeenAt})`.as("last_seen"),
    fresh2: sql<number>`count(*) filter (where coalesce(${S.postedAt}, ${S.firstSeenAt}) >= now() - interval '48 hours')::int`.as("fresh2"),
    sources: sql<string[]>`array_agg(distinct ${S.source})`.as("sources"),
    sampleUrl: sql<string | null>`(array_agg(${S.url} order by coalesce(${S.postedAt}, ${S.firstSeenAt}) desc))[1]`.as("sample_url"),
  }).from(S).where(and(...parts)).groupBy(key).having(sql`count(*) >= ${minRoles}`).as("g");
  const [rows, [{ n }]] = await Promise.all([
    db.select().from(base).orderBy(sql`fresh7 desc, roles desc, newest desc`).limit(24).offset((page - 1) * 24),
    db.select({ n: sql<number>`count(*)::int` }).from(base),
  ]);
  return { rows, total: n, page, pages: Math.max(1, Math.ceil(n / 24)) };
}
export type HiringCompany = Awaited<ReturnType<typeof hiringCompanies>>["rows"][number];

/** All recent posts of one company (case-insensitive name), newest first. */
export async function companyPosts(company: string, days = 60) {
  return db.select({ id: S.id, title: S.title, location: S.location, workType: S.workType, sector: S.sector, url: S.url, postedAt: S.postedAt, firstSeenAt: S.firstSeenAt, source: S.source, description: S.description, salary: S.salary })
    .from(S).where(and(sql`lower(${S.company}) = ${company.toLowerCase()}`, within(days)))
    .orderBy(sql`coalesce(${S.postedAt}, ${S.firstSeenAt}) desc`).limit(50);
}

/** Jobs first seen in each window, for "added today / 7 days / ..." on Discover. Optionally only titles matching roleRe. */
export async function jobsAdded(roleRe?: string | null) {
  const n = (days: number) => sql<number>`count(*) filter (where ${S.firstSeenAt} >= now() - make_interval(days => ${days}))::int`;
  const [r] = await db.select({ d1: n(1), d7: n(7), d30: n(30), d180: n(180), d365: n(365) }).from(S)
    .where(and(notCollabPost(), gte(S.firstSeenAt, sql`now() - interval '365 days'`), roleRe ? sql`${S.title} ~* ${roleRe}` : undefined));
  return r;
}

export async function signalCountSince(hours: number) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(S).where(gte(S.firstSeenAt, sql`now() - make_interval(hours => ${hours})`));
  return n;
}

/** Recent posts for several companies at once (lower-cased names), for scoring a page of Discover results in one query. */
export async function postsForCompanies(keys: string[], days = 60) {
  if (!keys.length) return new Map<string, Awaited<ReturnType<typeof companyPosts>>>();
  const rows = await db.select({ key: sql<string>`lower(${S.company})`, id: S.id, title: S.title, location: S.location, workType: S.workType, sector: S.sector, url: S.url, postedAt: S.postedAt, firstSeenAt: S.firstSeenAt, source: S.source, description: S.description, salary: S.salary })
    .from(S).where(and(inArray(sql`lower(${S.company})`, keys), within(days)));
  const m = new Map<string, typeof rows>();
  for (const r of rows) { const a = m.get(r.key) ?? []; a.push(r); m.set(r.key, a); }
  return m;
}
