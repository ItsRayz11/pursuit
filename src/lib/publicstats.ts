import "server-only";
import { desc, sql } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import { db, schema } from "@/db";
import { COLLAB_SOURCE_PREFIX } from "@/lib/career/opportunities";

export type PublicPost = { id: string; title: string; company: string; location: string | null; sector: string | null; postedAt: string | null; source: string };

/** Live numbers for the public pages (landing, sign-in). Cached for 10 minutes; never exposes anything user-owned. */
export const publicStats = unstable_cache(async () => {
  const S = schema.signal;
  // Collab-channel posts are offers, not hiring posts.
  const jobsOnly = sql`${S.source} not like ${`${COLLAB_SOURCE_PREFIX}%`}`;
  try {
    const [[c], latest] = await Promise.all([
      db.select({
        total: sql<number>`count(*)::int`,
        week: sql<number>`count(*) filter (where coalesce(${S.postedAt}, ${S.firstSeenAt}) > now() - interval '7 days')::int`,
        companies: sql<number>`count(distinct lower(${S.company}))::int`,
        sources: sql<number>`count(distinct ${S.source})::int`,
      }).from(S).where(jobsOnly),
      db.select({ id: S.id, title: S.title, company: S.company, location: S.location, sector: S.sector, postedAt: S.postedAt, source: S.source })
        .from(S).where(sql`${S.postedAt} is not null and ${S.postedAt} <= now() and ${jobsOnly}`).orderBy(desc(S.postedAt)).limit(40),
    ]);
    // One post per company, so a burst from a single employer does not fill the whole window.
    const seen = new Set<string>();
    const varied = latest.filter((l) => { const k = l.company.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
    return { ...c, latest: varied.map((l) => ({ ...l, postedAt: l.postedAt?.toISOString() ?? null })) as PublicPost[] };
  } catch {
    return { total: 0, week: 0, companies: 0, sources: 0, latest: [] as PublicPost[] };
  }
}, ["public-stats"], { revalidate: 600 });

export function ago(iso: string | null, now = Date.now()) {
  if (!iso) return "";
  const m = Math.max(1, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
