import type { Metadata } from "next";
import Link from "next/link";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { SECTORS, hiringCompanies, postsForCompanies } from "@/lib/signals/query";
import { companyDomainFrom } from "@/lib/signals/normalize";
import { scoreCompany } from "@/lib/scoring/score";
import { ago } from "@/lib/publicstats";
import { Pager } from "@/components/Pager";
import { SaveButton } from "@/components/SaveButton";
import { RefreshFeedButton } from "@/components/RefreshFeedButton";
import { DiscoverTabs } from "@/components/discover/DiscoverTabs";
import { addCompanyLeadAction } from "../jobs/actions";
import { workspaceServices } from "@/lib/workspace-settings";
import { requestNow } from "@/lib/time";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Discover" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const f = { q: one(sp.q), sector: one(sp.sector), days: Number(one(sp.days)) || 30, minRoles: Number(one(sp.min)) || 1, page: Number(one(sp.page)) || 1 };
  const [res, services] = await Promise.all([hiringCompanies(f), workspaceServices(c.workspaceId)]);
  const keys = res.rows.map((r) => r.key);
  const [posts, existing] = await Promise.all([
    postsForCompanies(keys),
    keys.length ? db.select({ k: sql<string>`lower(${schema.lead.company})`, id: schema.lead.id }).from(schema.lead)
      .where(and(eq(schema.lead.workspaceId, c.workspaceId), eq(schema.lead.kind, "client"), inArray(sql`lower(${schema.lead.company})`, keys))) : [],
  ]);
  const have = new Map(existing.map((e) => [e.k, e.id]));
  const now = requestNow();
  const scored = res.rows.map((r) => {
    const ps = posts.get(r.key) ?? [];
    const domain = ps.map((p) => companyDomainFrom(p.url)).find(Boolean) ?? null;
    return { ...r, domain, s: scoreCompany({ company: r.company, domain, services, posts: ps.map((p) => ({ ...p, postedAt: p.postedAt ?? p.firstSeenAt })) }, now) };
  });
  const params = { q: f.q, sector: f.sector, days: f.days !== 30 ? String(f.days) : undefined, min: f.minRoles > 1 ? String(f.minRoles) : undefined };

  return (
    <>
      <header className="top">
        <div><h1>Discover</h1><p className="title-tip">{res.total.toLocaleString("en-US")} companies hiring · last {f.days} days <Tip>Hiring is a sign a company is growing and buying.</Tip></p></div>
        <RefreshFeedButton />
      </header>
      <DiscoverTabs on="hiring" />

      {services.length === 0 && (
        <p className="note-warn">Tell Pursuit what you sell in <Link href="/settings">Settings</Link> (for example: community management, design, recruiting) so scores include how well each company fits.</p>
      )}

      <section className="panel glass">
        <form className="jobfilters" action="/discover" role="search">
          <label className="field grow"><span>Company or role</span><input type="search" name="q" defaultValue={f.q} placeholder="Coinbase, marketing, solidity" /></label>
          <label className="field"><span>Field</span>
            <select name="sector" defaultValue={f.sector}><option value="">Any</option>{SECTORS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select>
          </label>
          <label className="field"><span>Open roles</span>
            <select name="min" defaultValue={String(f.minRoles)}><option value="1">Any</option><option value="2">2 or more</option><option value="5">5 or more</option><option value="10">10 or more</option></select>
          </label>
          <label className="field"><span>Posted within</span>
            <select name="days" defaultValue={String(f.days)}><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select>
          </label>
          <button className="btn">Search</button>
        </form>
      </section>

      {scored.length === 0 ? (
        <section className="panel glass empty">No companies match. <Link href="/discover">Clear filters</Link></section>
      ) : (
        <ul className="cogrid">
          {scored.map((r) => (
            <li key={r.key} className="glass co">
              <div className="co-head">
                <div>
                  <b className="co-name">{r.company}</b>
                  <span className="sub">{r.roles} open role{r.roles === 1 ? "" : "s"}{r.fresh7 ? `, ${r.fresh7} this week` : ""} · newest {ago(new Date(r.newest).toISOString(), now)}</span>
                </div>
                <span className={`score tier-${r.s.tier.replace(/\W/g, "")}`} title={`Score ${r.s.score} of 100`}><b className="num">{r.s.score}</b><small>{r.s.tier}</small></span>
              </div>
              <ul className="co-roles">{r.titles.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</ul>
              <p className="co-why">{r.s.breakdown.slice(0, 3).map((b) => b.label).join(" · ") || "Few signals yet"}</p>
              <div className="co-acts">
                <SaveButton action={addCompanyLeadAction.bind(null, r.company)} label="Add as lead" doneLabel="In your leads" saved={have.has(r.key)} savedHref={have.get(r.key) ? `/leads/${have.get(r.key)}` : "/leads"} quiet />
                <Link className="chip" href={`/jobs?q=${encodeURIComponent(r.company)}`}>See roles</Link>
                {r.domain && <a className="chip" href={`https://${r.domain}`} target="_blank" rel="noopener noreferrer nofollow">{r.domain}</a>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager page={res.page} pages={res.pages} base="/discover" params={params} />
    </>
  );
}
