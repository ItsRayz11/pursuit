import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { requireCtx } from "@/lib/session";
import { SECTORS, WORK_TYPES, jobSources, savedSignalIds, searchJobs } from "@/lib/signals/query";
import { ago } from "@/lib/publicstats";
import { safeHref } from "@/lib/url";
import { Pager } from "@/components/Pager";
import { SaveButton } from "@/components/SaveButton";
import { saveJobAction } from "./actions";
import { requestNow } from "@/lib/time";
import { jobSnippet, shortLocation } from "@/lib/signals/normalize";
import { rolePrefsOf, workspaceSettings } from "@/lib/workspace-settings";
import { cleanRolePrefs, roleRegex, roleWords } from "@/lib/roles";
import { RoleFilter } from "@/components/RolePicker";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Jobs" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const all = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default async function JobsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const myRoles = rolePrefsOf(await workspaceSettings(c.workspaceId), c.memberId);
  const hasSaved = myRoles.roles.length + myRoles.custom.length > 0;
  // Same rule as Discover: the roles in the address, else this person's saved roles.
  const useSaved = !("role" in sp) && !("words" in sp) && one(sp.all) !== "1";
  const picked = useSaved ? myRoles : cleanRolePrefs({ roles: all(sp.role), custom: one(sp.words) });
  const roleRe = roleRegex(roleWords(picked));
  const f = { q: one(sp.q), sector: one(sp.sector), work: one(sp.work), source: one(sp.source), days: Number(one(sp.days)) || 30, page: Number(one(sp.page)) || 1, roleRe };
  const [res, sources] = await Promise.all([searchJobs(f), jobSources()]);
  const saved = await savedSignalIds(c.workspaceId, "application", res.rows.map((r) => r.id));
  const now = requestNow();
  const params = {
    q: f.q, sector: f.sector, work: f.work, source: f.source, days: f.days !== 30 ? String(f.days) : undefined,
    ...(useSaved ? {} : picked.roles.length + picked.custom.length ? { role: picked.roles, words: picked.custom.join(", ") } : { all: "1" }),
  };

  return (
    <>
      <header className="top">
        <div><h1>Jobs</h1><p>{res.total.toLocaleString("en-US")} posts · last {f.days} days{useSaved && hasSaved ? " · your saved roles" : ""}
          {useSaved && hasSaved && <> · <Link href="/jobs?all=1">show every role</Link></>}</p></div>
        <Link className="chip" href="/applications/new">Track a job from elsewhere</Link>
      </header>

      <section className="panel glass">
        <form className="jobfilters jobs-filters" action="/jobs" role="search">
          <label className="field grow"><span>Role, skill or company</span><input type="search" name="q" defaultValue={f.q} placeholder="Solidity, community manager, Coinbase" /></label>
          <RoleFilter selected={picked.roles} words={picked.custom.join(", ")} saved={hasSaved} />
          <label className="field"><span>Field</span>
            <select name="sector" defaultValue={f.sector}><option value="">Any</option>{SECTORS.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select>
          </label>
          <label className="field"><span>Work type</span>
            <select name="work" defaultValue={f.work}><option value="">Any</option>{WORK_TYPES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select>
          </label>
          <label className="field"><span>Source</span>
            <select name="source" defaultValue={f.source}><option value="">All sources</option>{sources.map((s) => <option key={s}>{s}</option>)}</select>
          </label>
          <label className="field"><span>Posted within</span>
            <select name="days" defaultValue={String(f.days)}><option value="3">3 days</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">6 months</option><option value="365">12 months</option></select>
          </label>
          <button className="btn">Search</button>
        </form>
      </section>

      {res.rows.length === 0 ? (
        <section className="panel glass empty">
          {f.q || f.sector || f.work || f.source || roleRe ? <>No posts match these filters. <Link href="/jobs">Clear filters</Link></> : "No posts yet. Check back soon."}
        </section>
      ) : (
        <ul className="joblist">
          {res.rows.map((j) => (
            <li key={j.id} className="glass job">
              <div className="job-main">
                <Link href={`/jobs/${j.id}`} className="job-title">{j.title}</Link>
                <div className="job-meta">
                  <b>{j.company}</b>
                  {j.location && <span>{shortLocation(j.location)}</span>}
                  {j.workType && !(j.location ?? "").toLowerCase().includes(j.workType) && <span className="pill">{cap(j.workType)}</span>}
                  {j.salary && <span className="pill ok">{j.salary}</span>}
                </div>
                {jobSnippet(j.description) && <p className="job-desc">{jobSnippet(j.description)}</p>}
                <div className="job-foot">
                  <span className="sub">{j.source}{j.postedAt ? `, ${ago(j.postedAt.toISOString(), now)}` : `, seen ${ago(j.firstSeenAt.toISOString(), now)}`}</span>
                  {j.skills.length > 0 && <span className="skills">{j.skills.slice(0, 5).map((s) => <span key={s}>{s}</span>)}</span>}
                </div>
              </div>
              <div className="job-acts">
                <SaveButton action={saveJobAction.bind(null, j.id)} label="Save" doneLabel="Saved" saved={saved.has(j.id)} savedHref="/applications" quiet />
                {safeHref(j.url) && <a className="chip" href={safeHref(j.url)!} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={15} aria-hidden />Open post</a>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager page={res.page} pages={res.pages} base="/jobs" params={params} />
    </>
  );
}
