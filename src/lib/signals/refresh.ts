import "server-only";
import { and, desc, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { JOB_SOURCES, type JobItem, type JobSource } from "./jobsources";
import { cleanText, companyDomainFrom, prettyCompany, safeDate } from "./normalize";

export type SourceResult = { source: string; found: number; stored: number; ms: number; error?: string; skipped?: string };
export type SignalInput = typeof schema.signal.$inferInsert;

/** Maps one feed item to a signal row. Returns null when the item has no usable title or link. */
export function toSignal(j: JobItem, now = Date.now()): SignalInput | null {
  const title = cleanText(j.title, 300);
  if (!title || !j.id) return null;
  const url = /^https?:\/\//i.test(j.apply_url ?? "") ? j.apply_url : null;
  return {
    source: j.source || "Unknown",
    externalId: String(j.id).slice(0, 300),
    title,
    company: prettyCompany(cleanText(j.company, 200) || "Unknown company"),
    companyDomain: companyDomainFrom(url),
    location: cleanText(j.location, 200) || null,
    workType: j.work_type || null,
    sector: j.sector || "general",
    salary: cleanText(j.salary, 100) || null,
    skills: (j.skills ?? []).map((s) => cleanText(String(s), 40)).filter(Boolean).slice(0, 8),
    description: cleanText(j.description, 2000) || null,
    url,
    postedAt: safeDate(j.posted_date, now),
    lastSeenAt: new Date(now),
  };
}

/** Upserts by (source, externalId): a post seen again refreshes lastSeenAt and its fields, never duplicates. */
export async function storeSignals(rows: SignalInput[]): Promise<number> {
  let stored = 0;
  const S = schema.signal;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const res = await db.insert(S).values(chunk).onConflictDoUpdate({
      target: [S.source, S.externalId],
      set: {
        title: sql`excluded.title`, company: sql`excluded.company`, location: sql`excluded.location`, workType: sql`excluded.work_type`,
        sector: sql`excluded.sector`, salary: sql`excluded.salary`, skills: sql`excluded.skills`, description: sql`excluded.description`,
        url: sql`excluded.url`, postedAt: sql`coalesce(excluded.posted_at, ${S.postedAt})`, lastSeenAt: sql`excluded.last_seen_at`,
      },
    }).returning({ id: S.id });
    stored += res.length;
  }
  return stored;
}

/** Runs one source with a hard deadline so a hung feed cannot hold the whole refresh. */
export async function runSource(src: JobSource, timeoutMs = 25_000): Promise<{ items: JobItem[]; result: SourceResult }> {
  const t0 = Date.now();
  if (src.needs && !process.env[src.needs]) {
    return { items: [], result: { source: src.name, found: 0, stored: 0, ms: 0, skipped: `Needs ${src.needs}` } };
  }
  try {
    const items = await Promise.race([
      src.run(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`Timed out after ${timeoutMs / 1000}s`)), timeoutMs)),
    ]);
    return { items, result: { source: src.name, found: items.length, stored: 0, ms: Date.now() - t0 } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { items: [], result: { source: src.name, found: 0, stored: 0, ms: Date.now() - t0, error: msg.slice(0, 200) } };
  }
}

const STALE_MINUTES = 30;
/** A run unfinished after this long is treated as crashed and released. */
const LOCK_MINUTES = 10;
/** After a failed run (every source errored), wait this long before trying again. */
const FAILED_BACKOFF_MINUTES = 10;

/**
 * Fetches every source in parallel, stores what came back, and records one ingest_run row with per-source results.
 * A source that throws, times out or needs a missing key is reported in its row and never fails the others.
 * Without `force`, it does nothing when a refresh succeeded in the last 30 minutes or failed in the last 10.
 * Only one built-in refresh runs at a time: the unique index ingest_run_one_running_uq lets exactly one insert win.
 * Rows from the ingest API (external workers) never count as a refresh.
 */
export async function refreshSignals(opts: { trigger: string; force?: boolean; sources?: JobSource[] } = { trigger: "manual" }) {
  const R = schema.ingestRun;
  const builtIn = sql`${R.trigger} <> 'ingest_api'`;
  if (!opts.force) {
    const [recent] = await db.select({ id: R.id }).from(R)
      .where(and(builtIn, sql`${R.finishedAt} is not null and (
        (${R.status} <> 'failed' and ${R.finishedAt} > now() - make_interval(mins => ${STALE_MINUTES}))
        or (${R.status} = 'failed' and ${R.finishedAt} > now() - make_interval(mins => ${FAILED_BACKOFF_MINUTES})))`)).limit(1);
    if (recent) return { skipped: true as const };
  }
  // Release a run that crashed without finishing, then claim the single running slot.
  await db.update(R).set({ status: "failed", finishedAt: new Date() })
    .where(and(builtIn, isNull(R.finishedAt), sql`${R.startedAt} < now() - make_interval(mins => ${LOCK_MINUTES})`));
  const claimed = await db.insert(R).values({ trigger: opts.trigger }).onConflictDoNothing().returning({ id: R.id });
  if (!claimed.length) return { skipped: true as const };
  const run = claimed[0];
  const sources = opts.sources ?? JOB_SOURCES;
  const outcomes = await Promise.all(sources.map((s) => runSource(s)));

  const now = Date.now();
  const results: SourceResult[] = [];
  let total = 0;
  for (const { items, result } of outcomes) {
    const seen = new Set<string>();
    const rows = items.map((j) => toSignal(j, now)).filter((r): r is SignalInput => {
      if (!r || seen.has(r.externalId)) return false;
      seen.add(r.externalId);
      return true;
    });
    try {
      result.stored = await storeSignals(rows);
    } catch (e) {
      result.error = `Store failed: ${e instanceof Error ? e.message.slice(0, 150) : String(e)}`;
    }
    total += result.stored;
    results.push(result);
  }
  const failed = results.filter((r) => r.error).length;
  const status = failed === 0 ? "success" : failed === results.length ? "failed" : "partial";
  await db.update(R).set({ status, results, stored: total, finishedAt: new Date() }).where(sql`${R.id} = ${run.id}`);
  return { skipped: false as const, runId: run.id, status, stored: total, results };
}

export async function lastIngestRuns(limit = 10) {
  return db.select().from(schema.ingestRun).where(sql`${schema.ingestRun.trigger} <> 'ingest_api'`).orderBy(desc(schema.ingestRun.startedAt)).limit(limit);
}
