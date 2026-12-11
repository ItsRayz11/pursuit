import Link from "next/link";
import { Download, Plus, Upload } from "lucide-react";
import { LeadLink } from "@/components/LeadLink";
import { LeadViewToggle } from "@/components/LeadViewToggle";
import { TabFilter } from "@/components/TabFilter";
import { canWrite, type Ctx } from "@/lib/session";
import { JOURNEY_SEGS, SEGS, TODAY_SEGS, listLeads, parseSeg, relTime, segCounts, trackedTabs, type Seg } from "@/lib/leads";
import { parseTabKeys, visibleTabTitle } from "@/lib/tabs";
import { Noun, listPath, outcomeLabel, statusLabel } from "@/lib/labels";
import { requestNow } from "@/lib/time";
import { JourneyPills } from "@/components/Journey";
import { workspaceSettings } from "@/lib/workspace-settings";
import { isCardFlow } from "@/lib/journey-db";
import { NOW_LABEL, STAGE_LABEL, type Now, type Stage } from "@/lib/journey";

const APP_SEG_LABEL: Partial<Record<Seg, string>> = {
  new_today: "Saved today", interested: "Interviewing", converted: "Offers", lost_interested: "Rejected after interview", lost: "Closed without offer",
};

/** The list page for one kind: client leads at /leads, job applications at /applications. Same data model, different words. */
export async function LeadsList({ c, sp }: { c: Ctx; sp: Record<string, string | string[] | undefined> }) {
  const kind = c.kind;
  const app = kind === "application";
  const base = listPath(kind);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const seg = parseSeg(one(sp.seg));
  const q = one(sp.q);
  const tabs = app ? [] : await trackedTabs(c);
  const known = new Set(tabs.map((t) => t.key));
  const tab = app ? [] : parseTabKeys(sp.tab).filter((k) => known.has(k) || !k.includes(":"));
  const [rows, counts, settings] = await Promise.all([listLeads(c, seg, q, tab), segCounts(c, tab), app ? null : workspaceSettings(c.workspaceId)]);
  const card = isCardFlow(settings);
  const stageText = (r: (typeof rows)[number]) => (card ? `${STAGE_LABEL[r.stage as Stage] ?? r.stage} · ${NOW_LABEL[r.nowState as Now] ?? r.nowState}` : statusLabel(kind, r.status));
  const tabQ = tab.length ? `&tab=${tab.join(",")}` : "";
  const now = requestNow();
  const common = SEGS.filter(([k]) => (app ? k !== "unassigned" : k !== "applied"));
  const segs = [...common.slice(0, 1), ...(card ? JOURNEY_SEGS : []), ...common.slice(1), ...TODAY_SEGS.filter(([k]) => k === seg)];

  const due = (r: (typeof rows)[number]) =>
    r.closedAt ? <span className="pill ok">{r.outcome ? outcomeLabel(kind, r.outcome) : "Closed"}</span>
    : r.nextFollowUpAt ? <span className={`pill ${r.nextFollowUpAt.getTime() < now ? "crit" : "acc"}`}>{relTime(r.nextFollowUpAt, now)}</span>
    : <span className="pill">No follow-up</span>;
  const label = (r: (typeof rows)[number]) => (app ? r.title || r.name : r.name);
  const subline = (r: (typeof rows)[number]) => (app ? [r.company, r.location].filter(Boolean).join(", ") : [r.company, r.phone ?? r.email].filter(Boolean).join(" · "));

  return (
    <>
      <header className="top">
        <div><h1>{Noun(kind, true)}</h1><p>{rows.length} shown{rows.length === 200 ? " (first 200; narrow with search)" : ""}</p></div>
        <div className="acts">
          <a className="chip" href={`/leads/export?kind=${kind}&seg=${seg}${q ? `&q=${encodeURIComponent(q)}` : ""}${tab.length ? `&tab=${tab.join(",")}` : ""}`}><Download size={16} aria-hidden />Export CSV</a>
          {canWrite(c) && <Link className="chip" href={`/import?kind=${kind}`}><Upload size={16} aria-hidden />Import</Link>}
          {canWrite(c) && <Link className="btn add" href={`${base}/new`}><Plus size={18} aria-hidden />{app ? "Add application" : "Add lead"}</Link>}
        </div>
      </header>
      <LeadViewToggle noun={app ? "applications" : "leads"} />

      <section className="panel glass">
        <div className="fbar">
          <form className="filters" action={base} role="search">
            <input type="hidden" name="seg" value={seg} />
            {tab.length > 0 && <input type="hidden" name="tab" value={tab.join(",")} />}
            <label className="field"><span>{app ? "Search company or role" : "Search name, company, email or phone"}</span><input type="search" name="q" defaultValue={q} placeholder="Search" /></label>
          </form>
          {tabs.length > 0 && <TabFilter tabs={tabs} applied={tab.filter((k) => known.has(k))} seg={seg} q={q} />}
        </div>
        <div className="seg">
          {segs.map(([k, l]) => (
            <Link key={k} href={`${base}?seg=${k}${tabQ}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={seg === k ? "on" : ""}>{(app && APP_SEG_LABEL[k]) || l} <span className="c">{counts[k]}</span></Link>
          ))}
        </div>

        {rows.length === 0 ? (
          <div className="empty">
            {q || seg !== "all" || tab.length ? `No ${app ? "applications" : "leads"} match these filters.`
              : app ? <>No applications yet. <Link href="/jobs">Find a job to save</Link>, or add one you applied to elsewhere.</>
              : <>No leads yet. <Link href="/discover">Find companies that are hiring</Link>, <Link href="/import?kind=client">import a file</Link>, or add one by hand.</>}
          </div>
        ) : (
          <>
            <div className="tbl"><div className="tblwrap"><table>
              <thead><tr>
                <th>{app ? "Role" : "Name"}</th>{!app && <th>Owner</th>}<th>Stage</th><th>Next follow-up</th>{!app && <th>Score</th>}<th>Source</th>{tabs.length > 0 && <th>Sheet tab</th>}
              </tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><LeadLink id={r.id} style={{ color: "inherit", textDecoration: "none" }}><b>{label(r)}</b><div className="sub">{subline(r)}</div></LeadLink></td>
                  {!app && <td>{r.owner ?? <span className="pill crit">Unassigned</span>}</td>}
                  <td>{card ? <JourneyPills stage={r.stage} now={r.nowState} /> : <span className="pill acc">{statusLabel(kind, r.status)}</span>}{r.reviewNote && <div className="sub" title={r.reviewNote}>Needs a check</div>}</td>
                  <td>{due(r)}</td>
                  {!app && <td>{r.score != null ? <span className={`pill tier-${(r.tier ?? "").replace(/\W/g, "")}`}>{r.tier} <span className="num">{r.score}</span></span> : <span className="sub">–</span>}</td>}
                  <td>{r.source}</td>
                  {tabs.length > 0 && <td className="tabcell" title={r.tabTitle ? visibleTabTitle(r.tabTitle) : undefined}>{r.tabTitle ? visibleTabTitle(r.tabTitle) : "–"}</td>}
                </tr>))}</tbody>
            </table></div></div>
            <div className="cards m">{rows.map((r) => (
              <LeadLink key={r.id} id={r.id} className="lead" style={{ color: "inherit", textDecoration: "none" }}>
                <div className="lead-top"><div><b>{label(r)}</b><div className="sub">{[subline(r), stageText(r), app ? null : r.owner ?? "Unassigned"].filter(Boolean).join(" · ")}</div></div>{due(r)}</div>
              </LeadLink>))}</div>
          </>
        )}
      </section>
    </>
  );
}
