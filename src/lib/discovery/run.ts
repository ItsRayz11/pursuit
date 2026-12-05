import "server-only";
import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { runWithKey } from "@/lib/ai";
import { PROVIDER_LABEL } from "@/lib/ai/providers";
import { WEB_SEARCH_PROVIDERS, callWebSearch } from "@/lib/ai/websearch";
import { dataKeys, type DataProvider } from "@/lib/datakeys";
import { liveSearchPrompt, parseLiveResults } from "./live";
import { searchDecodoMaps, searchHackerNews, searchQuora, searchSerperMaps, type Found, type SearchQuery } from "./sources";

export const WEB_SOURCES = {
  hn: { label: "Hacker News", what: "Launches and posts from the last 30 days. Free.", needs: null },
  ai: { label: "AI web search", what: "Your AI key searches the web and cites a page for every company.", needs: "ai" },
  serper: { label: "Google Maps, no website (Serper)", what: "Local businesses without a website.", needs: "serper" },
  decodo: { label: "Google Maps (Decodo)", what: "Local businesses, with or without a website.", needs: "decodo" },
  quora: { label: "Quora questions (Firecrawl)", what: "People asking about what you sell. Read before contacting.", needs: "firecrawl" },
} as const;
export type WebSource = keyof typeof WEB_SOURCES;
export const WEB_SOURCE_IDS = Object.keys(WEB_SOURCES) as WebSource[];
export const DAILY_RUNS = 20;
/** Deadlines per source: AI search reads several pages, the others are plain API calls. */
const SOURCE_MS = 25_000;
const AI_MS = 50_000;
/** A run still unfinished after this long was cut off (the server function ended) and is shown as failed. */
const STALE_MS = 5 * 60_000;

/** Thrown when the workspace already ran DAILY_RUNS searches in the last 24 hours. */
export class DailyLimitError extends Error {}

export type Outcome = { source: WebSource; found: number; error?: string; skipped?: string; ms: number };
export type RunParams = SearchQuery & { sources: WebSource[]; outcomes?: Outcome[] };

/**
 * Runs one source with a deadline that really cancels it: the signal aborts the source's requests, so nothing keeps running
 * (or billing) after the search has answered. The whole search must fit in one server request of about a minute.
 */
async function timed(source: WebSource, fn: (signal: AbortSignal) => Promise<Found[]>, ms = SOURCE_MS): Promise<{ items: Found[]; outcome: Outcome }> {
  const t0 = Date.now();
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const items = await Promise.race([
      fn(ctl.signal),
      new Promise<never>((_, rej) => { timer = setTimeout(() => { ctl.abort(); rej(new Error(`Timed out after ${ms / 1000}s`)); }, ms); }),
    ]);
    return { items, outcome: { source, found: items.length, ms: Date.now() - t0 } };
  } catch (e) {
    return { items: [], outcome: { source, found: 0, ms: Date.now() - t0, error: e instanceof Error ? e.message.slice(0, 200) : "Failed" } };
  } finally {
    clearTimeout(timer);
  }
}

export async function runsToday(workspaceId: string): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.discoveryRun)
    .where(and(eq(schema.discoveryRun.workspaceId, workspaceId), gte(schema.discoveryRun.startedAt, sql`now() - interval '1 day'`)));
  return n;
}

/**
 * Searches the chosen sources in parallel and stores what came back as one discovery_run. A source without its key is
 * skipped with a reason; a failing source reports its error and never hides the others. Nothing becomes a lead until the
 * user adds it.
 */
export async function runWebSearch(args: { workspaceId: string; userId: string; query: SearchQuery; sources: WebSource[]; services: string[] }) {
  const { workspaceId, userId, query } = args;
  const keys = await dataKeys(workspaceId, ["serper", "decodo", "firecrawl"] as DataProvider[]);
  // Count and insert under a per-workspace lock, so searches started at the same moment cannot all pass the daily cap.
  const run = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`discovery:${workspaceId}`}))`);
    await tx.update(schema.discoveryRun).set({ status: "failed", finishedAt: new Date() }).where(and(
      eq(schema.discoveryRun.workspaceId, workspaceId), isNull(schema.discoveryRun.finishedAt), lt(schema.discoveryRun.startedAt, new Date(Date.now() - STALE_MS)),
    ));
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.discoveryRun)
      .where(and(eq(schema.discoveryRun.workspaceId, workspaceId), gte(schema.discoveryRun.startedAt, sql`now() - interval '1 day'`)));
    if (n >= DAILY_RUNS) return null;
    const [row] = await tx.insert(schema.discoveryRun).values({ workspaceId, startedBy: userId, params: { ...query, sources: args.sources } satisfies RunParams })
      .returning({ id: schema.discoveryRun.id });
    return row;
  });
  if (!run) throw new DailyLimitError();

  try {
    const skip = (source: WebSource, why: string) => Promise.resolve({ items: [] as Found[], outcome: { source, found: 0, ms: 0, skipped: why } as Outcome });
    const tasks = args.sources.map((src) => {
      switch (src) {
        case "hn": return query.keywords.length ? timed(src, (sig) => searchHackerNews(query, sig)) : skip(src, "Needs at least one keyword");
        case "serper": return keys.serper ? timed(src, (sig) => searchSerperMaps(query, keys.serper!, sig)) : skip(src, "Add a Serper key in Settings");
        case "decodo": return keys.decodo ? timed(src, (sig) => searchDecodoMaps(query, keys.decodo!, sig)) : skip(src, "Add a Decodo key in Settings");
        case "quora": return keys.firecrawl ? timed(src, (sig) => searchQuora(query, keys.firecrawl!, sig)) : skip(src, "Add a Firecrawl key in Settings");
        case "ai": return timed(src, async (sig) => {
          const r = await runWithKey({ workspaceId, userId, useCase: "web_search", providers: WEB_SEARCH_PROVIDERS }, async (k) => ({
            text: await callWebSearch(k.provider, k.key, liveSearchPrompt(query, args.services), sig), provider: k.provider,
          }));
          if (!r.ok) throw new Error(r.error);
          return parseLiveResults(r.value.text, `AI web search (${PROVIDER_LABEL[r.value.provider]})`);
        }, AI_MS);
      }
    });
    const done = await Promise.all(tasks);

    // One entry per company or place across sources; the first source to find it keeps it.
    const seen = new Set<string>();
    const items: Found[] = [];
    for (const d of done) for (const it of d.items) {
      const k = it.name.toLowerCase().replace(/\W+/g, "");
      if (!k || seen.has(k)) continue;
      seen.add(k);
      items.push(it);
    }
    const outcomes = done.map((d) => d.outcome);
    const failed = outcomes.filter((o) => o.error).length;
    const ran = outcomes.filter((o) => !o.skipped).length;
    const status = ran === 0 ? "failed" : failed === 0 ? "success" : failed === ran ? "failed" : "partial";
    await db.update(schema.discoveryRun).set({
      status, results: items.slice(0, 150), params: { ...query, sources: args.sources, outcomes } satisfies RunParams, finishedAt: new Date(),
    }).where(eq(schema.discoveryRun.id, run.id));
    return { runId: run.id, status, found: items.length, outcomes };
  } catch (e) {
    // Never leave a run looking "still running" because something outside the sources threw.
    await db.update(schema.discoveryRun).set({ status: "failed", finishedAt: new Date() }).where(eq(schema.discoveryRun.id, run.id));
    throw e;
  }
}

export async function recentRuns(workspaceId: string, limit = 8) {
  return db.select({ id: schema.discoveryRun.id, params: schema.discoveryRun.params, status: schema.discoveryRun.status, leadsAdded: schema.discoveryRun.leadsAdded, startedAt: schema.discoveryRun.startedAt, n: sql<number>`jsonb_array_length(${schema.discoveryRun.results})::int` })
    .from(schema.discoveryRun).where(eq(schema.discoveryRun.workspaceId, workspaceId)).orderBy(desc(schema.discoveryRun.startedAt)).limit(limit);
}

export async function getRun(workspaceId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select().from(schema.discoveryRun).where(and(eq(schema.discoveryRun.workspaceId, workspaceId), eq(schema.discoveryRun.id, id))).limit(1);
  if (!r) return null;
  const stale = !r.finishedAt && Date.now() - r.startedAt.getTime() > STALE_MS;
  return { ...r, params: r.params as RunParams, results: r.results as Found[], stale };
}
