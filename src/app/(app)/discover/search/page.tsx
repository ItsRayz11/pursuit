import type { Metadata } from "next";
import Link from "next/link";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { connectedDataProviders } from "@/lib/datakeys";
import { platformKeys } from "@/lib/ai/providers";
import { loadPlatformConfig } from "@/lib/platform-config";
import { WEB_SEARCH_PROVIDERS } from "@/lib/ai/websearch";
import { DAILY_RUNS, WEB_SOURCES, WEB_SOURCE_IDS, getRun, recentRuns, runsToday } from "@/lib/discovery/run";
import { workspaceServices } from "@/lib/workspace-settings";
import { ago } from "@/lib/publicstats";
import { requestNow } from "@/lib/time";
import { SaveButton } from "@/components/SaveButton";
import { DiscoverTabs } from "@/components/discover/DiscoverTabs";
import { WebSearchForm, type SourceOption } from "@/components/discover/WebSearchForm";
import { addFoundLeadAction } from "./actions";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Search the web" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const safe = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

export default async function WebSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const [connected, services, runs, used, aiKeys] = await Promise.all([
    connectedDataProviders(c.workspaceId), workspaceServices(c.workspaceId), recentRuns(c.workspaceId), runsToday(c.workspaceId),
    db.select({ p: schema.providerKey.provider }).from(schema.providerKey)
      .where(and(eq(schema.providerKey.workspaceId, c.workspaceId), eq(schema.providerKey.enabled, true), inArray(schema.providerKey.provider, WEB_SEARCH_PROVIDERS))),
  ]);
  if (!aiKeys.length) await loadPlatformConfig();
  const aiReady = aiKeys.length > 0 || platformKeys().some((k) => WEB_SEARCH_PROVIDERS.includes(k.provider));
  const sources: SourceOption[] = WEB_SOURCE_IDS.map((id) => {
    const s = WEB_SOURCES[id];
    const ready = !s.needs || (s.needs === "ai" ? aiReady : connected.has(s.needs));
    return { id, label: s.label, what: s.what, ready, why: s.needs === "ai" ? "Needs a Claude, OpenAI or Gemini key" : `Needs a ${s.needs} key` };
  });
  const runId = one(sp.run) || runs[0]?.id || "";
  const run = runId ? await getRun(c.workspaceId, runId) : null;
  const names = run?.results.map((r) => r.name.toLowerCase()) ?? [];
  const existing = names.length ? await db.select({ k: sql<string>`lower(${schema.lead.company})`, id: schema.lead.id }).from(schema.lead)
    .where(and(eq(schema.lead.workspaceId, c.workspaceId), eq(schema.lead.kind, "client"), inArray(sql`lower(${schema.lead.company})`, names))) : [];
  const have = new Map(existing.map((e) => [e.k, e.id]));
  const now = requestNow();

  return (
    <>
      <header className="top">
        <div className="top-title"><h1>Discover</h1><DiscoverTabs on="search" /><span className="sub title-tip">{Math.max(0, DAILY_RUNS - used)} of {DAILY_RUNS} searches left today <Tip>Searches Hacker News, Google Maps, Quora and the open web for possible clients. The limit counts the last 24 hours.</Tip></span></div>
      </header>

      <WebSearchForm sources={sources} defaults={{ keywords: run?.params.keywords.join(", ") ?? services.slice(0, 3).join(", "), location: run?.params.location ?? "" }} />

      {run && (
        <section className="panel glass" aria-live="polite">
          <div className="panel-head">
            <h2>{run.params.keywords.join(", ") || "Search"}{run.params.location ? ` in ${run.params.location}` : ""}</h2>
            <span className="sub">{run.finishedAt ? `${run.results.length} found, ${ago(run.startedAt.toISOString(), now)}` : run.stale ? "This search did not finish. Run it again." : "Still running. Refresh in a moment."}</span>
          </div>
          {run.params.outcomes && (
            <div className="chips" style={{ marginBottom: 12 }}>
              {run.params.outcomes.map((o) => (
                <span key={o.source} className={`pill ${o.error ? "crit" : o.skipped ? "mute" : "ok"}`} title={o.error ?? o.skipped ?? undefined}>
                  {WEB_SOURCES[o.source]?.label ?? o.source}: {o.error ? "failed" : o.skipped ? "skipped" : o.found}
                </span>
              ))}
            </div>
          )}
          {run.params.outcomes?.filter((o) => o.error || o.skipped).map((o) => (
            <p key={o.source} className="sub">{WEB_SOURCES[o.source]?.label}: {o.error ?? o.skipped}</p>
          ))}
          {run.results.length === 0 ? <div className="empty">Nothing found. Try broader keywords or another source.</div> : (
            <ul className="cogrid" style={{ marginTop: 12 }}>
              {run.results.map((r, i) => {
                const src = safe(r.url), site = safe(r.website);
                return (
                  <li key={i} className="glass co">
                    <div className="co-head">
                      <div><b className="co-name">{r.name}</b><span className="sub">{r.source}{r.address ? ` · ${r.address}` : ""}</span></div>
                      {r.meta?.relevance ? <span className={`pill ${r.meta.relevance === "high" ? "ok" : r.meta.relevance === "medium" ? "acc" : "mute"}`}>{String(r.meta.relevance)}</span> : null}
                    </div>
                    <p className="co-why" style={{ color: "inherit" }}>{r.text}</p>
                    <p className="co-why">
                      {[r.meta?.contact ? `Named: ${r.meta.contact}` : null, typeof r.meta?.rating === "number" ? `Rated ${r.meta.rating}${typeof r.meta.reviews === "number" ? ` (${r.meta.reviews})` : ""}` : null,
                        r.meta?.noWebsite ? "No website" : null, typeof r.meta?.points === "number" ? `${r.meta.points} points` : null, r.meta?.needsReview ? "Check who asked before reaching out" : null]
                        .filter(Boolean).join(" · ")}
                    </p>
                    <div className="co-acts">
                      <SaveButton action={addFoundLeadAction.bind(null, run.id, i)} label="Add as lead" doneLabel="In your leads" saved={have.has(r.name.toLowerCase())} savedHref={have.get(r.name.toLowerCase()) ? `/leads/${have.get(r.name.toLowerCase())}` : "/leads"} quiet />
                      {src && <a className="chip" href={src} target="_blank" rel="noopener noreferrer nofollow">Source</a>}
                      {site && <a className="chip" href={site} target="_blank" rel="noopener noreferrer nofollow">{host(site)}</a>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {runs.length > 1 && (
        <section className="panel glass">
          <h2>Earlier searches</h2>
          <ul className="list">{runs.map((r) => {
            const p = r.params as { keywords?: string[]; location?: string };
            return (
              <li key={r.id}>
                <div><Link href={`/discover/search?run=${r.id}`}>{p.keywords?.join(", ") || "Search"}{p.location ? ` in ${p.location}` : ""}</Link>
                  <span className="sub">{r.n} found{r.leadsAdded ? `, ${r.leadsAdded} added as leads` : ""}</span></div>
                <span className="sub num">{ago(r.startedAt.toISOString(), now)}</span>
              </li>
            );
          })}</ul>
        </section>
      )}
    </>
  );
}
