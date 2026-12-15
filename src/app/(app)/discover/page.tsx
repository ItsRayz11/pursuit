import type { Metadata } from "next";
import Link from "next/link";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { SECTORS, hiringCompanies, jobsAdded, postsForCompanies } from "@/lib/signals/query";
import { companyDomainFrom } from "@/lib/signals/normalize";
import { scoreCompany } from "@/lib/scoring/score";
import { ago } from "@/lib/publicstats";
import { Pager } from "@/components/Pager";
import { SaveButton } from "@/components/SaveButton";
import { RefreshFeedButton } from "@/components/RefreshFeedButton";
import { DiscoverTabs } from "@/components/discover/DiscoverTabs";
import { addCompanyLeadAction } from "../jobs/actions";
import { rolePrefsOf, workspaceSettings } from "@/lib/workspace-settings";
import { cleanRolePrefs, roleRegex, roleWords } from "@/lib/roles";
import { RoleFilter } from "@/components/RolePicker";
import { requestNow } from "@/lib/time";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Discover" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const all = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const DAYS = [[1, "24 hours"], [3, "3 days"], [7, "7 days"], [30, "30 days"], [90, "90 days"], [180, "6 months"], [365, "12 months"]] as const;
const num = (n: number) => n.toLocaleString("en-US");
/** How fresh a company's hiring is, from its newest post. */
const freshness = (newest: Date, now: number): [string, string] => {
  const h = (now - newest.getTime()) / 3_600_000;
  return h <= 48 ? ["ok", "New"] : h <= 24 * 7 ? ["acc", "This week"] : h <= 24 * 30 ? ["warn", "This month"] : ["mute", "Older"];
};

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const ws = await workspaceSettings(c.workspaceId);
  const services = Array.isArray(ws.services) ? ws.services.filter((x): x is string => typeof x === "string") : [];
  const saved = rolePrefsOf(ws, c.memberId);
  const hasSaved = saved.roles.length + saved.custom.length > 0;
  // The roles in the address, else the person's saved roles. A submitted form always sends "words", so an empty pick means every role.
  const useSaved = !("role" in sp) && !("words" in sp) && one(sp.all) !== "1";
  const picked = useSaved ? saved : cleanRolePrefs({ roles: all(sp.role), custom: one(sp.words) });
  const roleRe = roleRegex(roleWords(picked));
  const days = DAYS.some(([d]) => d === Number(one(sp.days))) ? Number(one(sp.days)) : 30;
  const f = { q: one(sp.q), sector: one(sp.sector), days, minRoles: Number(one(sp.min)) || 1, page: Number(one(sp.page)) || 1, roleRe };
  const [res, added] = await Promise.all([hiringCompanies(f), jobsAdded(roleRe)]);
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
  const params = {
    q: f.q, sector: f.sector, days: f.days !== 30 ? String(f.days) : undefined, min: f.minRoles > 1 ? String(f.minRoles) : undefined,
    ...(useSaved ? {} : picked.roles.length + picked.custom.length ? { role: picked.roles, words: picked.custom.join(", ") } : { all: "1" }),
  };
  const roleNote = useSaved && hasSaved ? "your saved roles" : picked.roles.length + picked.custom.length ? "the roles you picked" : null;

  return (
    <>
      <header className="top">
        <div className="top-title"><h1>Discover</h1><DiscoverTabs on="hiring" />
          <span className="sub title-tip">{num(res.total)} companies hiring · {DAYS.find(([d]) => d === f.days)?.[1]}{roleNote ? ` · ${roleNote}` : ""}
            <Tip>Hiring is a sign a company is growing and buying.{services.length === 0 ? " Add what you sell in Settings so scores include how well each company fits you." : ""}</Tip>
          </span>
          {services.length === 0 && <Link className="chip sm" href="/settings#workspace">Add what you sell</Link>}
        </div>
        <RefreshFeedButton />
      </header>

      <section className="panel glass disc-panel">
        <form className="jobfilters disc-filters" action="/discover" role="search">
          <label className="field grow"><span>Company or role</span><input type="search" name="q" defaultValue={f.q} placeholder="Coinbase, marketing, solidity" /></label>
          <RoleFilter selected={picked.roles} words={picked.custom.join(", ")} saved={hasSaved} />
          <label className="field"><span>Field</span>
            <select name="sector" defaultValue={f.sector}><option value="">Any</option>{SECTORS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select>
          </label>
          <label className="field"><span>Open roles</span>
            <select name="min" defaultValue={String(f.minRoles)}><option value="1">Any</option><option value="2">2 or more</option><option value="5">5 or more</option><option value="10">10 or more</option></select>
          </label>
          <label className="field"><span>Posted within</span>
            <select name="days" defaultValue={String(f.days)}>{DAYS.map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select>
          </label>
          <button className="btn">Search</button>
        </form>
        <div className="added" aria-label="Jobs added">
          <span className="added-lbl">Jobs added{roleRe ? " (your roles)" : ""}<Tip label="About jobs added">New posts the feed found in each window, by the time Pursuit first saw them. The feed refreshes about every 15 minutes.</Tip></span>
          {([["24 h", added.d1], ["7 days", added.d7], ["30 days", added.d30], ["6 months", added.d180], ["12 months", added.d365]] as const).map(([l, n]) => (
            <span key={l} className="added-n"><b className="num">{num(n)}</b> {l}</span>
          ))}
          {useSaved && hasSaved && <Link className="chip sm" href="/discover?all=1">Show every role</Link>}
        </div>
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
                  {r.domain ? <a className="co-domain" href={`https://${r.domain}`} target="_blank" rel="noopener noreferrer nofollow">{r.domain}</a> : <span className="sub">No website found</span>}
                </div>
                <span className={`score tier-${r.s.tier.replace(/\W/g, "")}`} title={`Score ${r.s.score} of 100`}><b className="num">{r.s.score}</b><small>{r.s.tier}</small></span>
              </div>
              <dl className="co-stats">
                <div><dt>Open roles</dt><dd className="num">{num(r.roles)}</dd></div>
                <div><dt>This week</dt><dd className="num">{num(r.fresh7)}</dd></div>
                <div><dt>Newest</dt><dd>{(() => { const [tone, label] = freshness(new Date(r.newest), now); return <span className={`pill ${tone}`} title={`Posted ${ago(new Date(r.newest).toISOString(), now)}`}>{label}</span>; })()}</dd></div>
                <div title="The last time a job board still listed this company's roles. Boards remove filled roles, so a recent time means they are still open."><dt>Still listed</dt><dd>{ago(new Date(r.lastSeen).toISOString(), now)}</dd></div>
              </dl>
              <ul className="co-roles">{r.titles.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}{r.roles > 3 && <li className="sub">+{num(r.roles - 3)} more</li>}</ul>
              <div className="co-why">{r.s.breakdown.slice(0, 3).map((x) => <span key={x.id} className="co-tag">{x.label}</span>)}{!r.s.breakdown.length && <span className="sub">Few signals yet</span>}</div>
              <div className="co-acts">
                <SaveButton action={addCompanyLeadAction.bind(null, r.company)} label="Add as lead" doneLabel="In your leads" saved={have.has(r.key)} savedHref={have.get(r.key) ? `/leads/${have.get(r.key)}` : "/leads"} quiet />
                <Link className="chip" href={`/jobs?q=${encodeURIComponent(r.company)}`}>See roles</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager page={res.page} pages={res.pages} base="/discover" params={params} />
    </>
  );
}
