import type { Metadata } from "next";
import Link from "next/link";
import { and, eq, inArray } from "drizzle-orm";
import { ExternalLink } from "lucide-react";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { savedSignalIds, searchJobs } from "@/lib/signals/query";
import { FUNDING, PROGRAMS, collabType } from "@/lib/career/opportunities";
import { jobSnippet } from "@/lib/signals/normalize";
import { ago } from "@/lib/publicstats";
import { safeHref } from "@/lib/url";
import { requestNow } from "@/lib/time";
import { Pager } from "@/components/Pager";
import { SaveButton } from "@/components/SaveButton";
import { saveJobAction } from "../jobs/actions";
import { saveOpportunityAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Opportunities" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const TABS = [["collabs", "Collaborations"], ["programs", "Ambassador programs"], ["funding", "Grants and scholarships"]] as const;
type Tab = (typeof TABS)[number][0];
const match = (q: string, ...fields: (string | string[])[]) => !q || fields.flat().join(" ").toLowerCase().includes(q.toLowerCase());

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const tab: Tab = (TABS.map((t) => t[0]) as string[]).includes(one(sp.tab)) ? (one(sp.tab) as Tab) : "collabs";
  const q = one(sp.q).trim().slice(0, 100);
  const type = one(sp.type), region = one(sp.region);
  const now = requestNow();

  const live = tab === "collabs" ? await searchJobs({ collab: true, q, days: 60, page: Number(one(sp.page)) || 1 }) : null;
  const savedLive = live ? await savedSignalIds(c.workspaceId, "application", live.rows.map((r) => r.id)) : new Set<string>();
  const curated = tab === "funding"
    ? FUNDING.filter((f) => (!type || f.type === type) && (!region || f.region === region) && match(q, f.title, f.organization, f.description, f.tags))
    : PROGRAMS.filter((p) => (!type || p.type === type) && match(q, p.title, p.organization, p.description, p.tags));
  const tracked = tab !== "collabs" && curated.length
    ? await db.select({ t: schema.lead.title, co: schema.lead.company, id: schema.lead.id }).from(schema.lead)
      .where(and(eq(schema.lead.workspaceId, c.workspaceId), eq(schema.lead.kind, "application"), inArray(schema.lead.title, curated.map((x) => x.title))))
    : [];
  // Same title and organization, so two programs that share a name are not confused.
  const tkey = (title: string | null, org: string | null) => `${(title ?? "").toLowerCase()}|${(org ?? "").toLowerCase()}`;
  const trackedBy = new Map(tracked.map((t) => [tkey(t.t, t.co), t.id]));
  const types = [...new Set((tab === "funding" ? FUNDING : PROGRAMS).map((x) => x.type))];
  const regions = [...new Set(FUNDING.map((f) => f.region))];

  return (
    <>
      <header className="top">
        <div><h1>Opportunities</h1><p>Ambassador and community roles, KOL and partnership posts, grants, fellowships and scholarships.</p></div>
      </header>
      <nav className="seg" aria-label="Opportunity types">
        {TABS.map(([k, l]) => <Link key={k} href={`/opportunities?tab=${k}`} className={tab === k ? "on" : ""} aria-current={tab === k ? "page" : undefined}>{l}</Link>)}
      </nav>

      <section className="panel glass">
        <form className="jobfilters" action="/opportunities" role="search">
          <input type="hidden" name="tab" value={tab} />
          <label className="field grow"><span>Search</span><input type="search" name="q" defaultValue={q} placeholder={tab === "funding" ? "Ethereum, Pakistan, research" : "ambassador, KOL, Discord"} /></label>
          {tab !== "collabs" && (
            <label className="field"><span>Type</span><select name="type" defaultValue={type}><option value="">Any</option>{types.map((t) => <option key={t}>{t}</option>)}</select></label>
          )}
          {tab === "funding" && (
            <label className="field"><span>Region</span><select name="region" defaultValue={region}><option value="">Any</option>{regions.map((r) => <option key={r}>{r}</option>)}</select></label>
          )}
          <button className="btn">Search</button>
        </form>
      </section>

      {tab === "collabs" && live && (
        live.rows.length === 0 ? (
          <section className="panel glass empty">{q ? <>No collaboration posts match. <Link href="/opportunities">Clear the search</Link></> : "No collaboration posts in the last 60 days yet. The feed refreshes every 30 minutes."}</section>
        ) : (
          <>
            <p className="sub">{live.total.toLocaleString("en-US")} posts from the last 60 days that mention ambassador, KOL, moderator, community, partnership or grant work.</p>
            <ul className="joblist">{live.rows.map((j) => (
              <li key={j.id} className="glass job">
                <div className="job-main">
                  <Link href={`/jobs/${j.id}`} className="job-title">{j.title}</Link>
                  <div className="job-meta"><b>{j.company}</b><span className="pill acc">{collabType(`${j.title} ${j.description ?? ""}`)}</span></div>
                  {jobSnippet(j.description) && <p className="job-desc">{jobSnippet(j.description)}</p>}
                  <div className="job-foot"><span className="sub">{j.source}, {ago((j.postedAt ?? j.firstSeenAt).toISOString(), now)}</span></div>
                </div>
                <div className="job-acts">
                  <SaveButton action={saveJobAction.bind(null, j.id)} label="Save" doneLabel="Saved" saved={savedLive.has(j.id)} savedHref="/applications" quiet />
                  {safeHref(j.url) && <a className="chip" href={safeHref(j.url)!} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={15} aria-hidden />Open post</a>}
                </div>
              </li>
            ))}</ul>
            <Pager page={live.page} pages={live.pages} base="/opportunities" params={{ tab, q: q || undefined }} />
          </>
        )
      )}

      {tab !== "collabs" && (
        <>
          <p className="sub">A hand-picked list. Amounts, deadlines and eligibility change, so check each program&apos;s own site before applying.</p>
          {curated.length === 0 ? <section className="panel glass empty">Nothing matches. <Link href={`/opportunities?tab=${tab}`}>Clear filters</Link></section> : (
            <ul className="cogrid">{curated.map((x) => {
              const f = tab === "funding" ? FUNDING.find((y) => y.id === x.id) : undefined;
              const done = trackedBy.get(tkey(x.title, x.organization));
              return (
                <li key={x.id} className="glass co">
                  <div className="co-head">
                    <div><b className="co-name">{x.title}</b><span className="sub">{x.organization}{f && f.region !== "Global" ? ` · ${f.region}` : ""}</span></div>
                    <span className="pill acc">{x.type}</span>
                  </div>
                  <p className="co-why" style={{ color: "inherit" }}>{x.description}</p>
                  {f && <p className="co-why">Deadline: {f.deadline} · Amount: {f.amount}</p>}
                  <div className="co-acts">
                    <SaveButton action={saveOpportunityAction.bind(null, x.id)} label="Track" doneLabel="Tracking" saved={Boolean(done)} savedHref={done ? `/leads/${done}` : "/applications"} quiet />
                    {safeHref(x.url) && <a className="chip" href={safeHref(x.url)!} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={15} aria-hidden />Visit site</a>}
                  </div>
                </li>
              );
            })}</ul>
          )}
        </>
      )}
    </>
  );
}
