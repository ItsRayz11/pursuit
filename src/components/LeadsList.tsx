import Link from "next/link";
import { Download, Plus, Upload } from "lucide-react";
import { LeadLink } from "@/components/LeadLink";
import { LeadViewToggle } from "@/components/LeadViewToggle";
import { TabFilter } from "@/components/TabFilter";
import { and, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { canManage, canWrite, type Ctx } from "@/lib/session";
import { AssignControl, QuickActions } from "@/components/FollowUpActions";
import { AiDraftButton } from "@/components/AiDraft";
import { outreachChannelOf } from "@/lib/workspace-settings-shared";
import { cookies } from "next/headers";
import { LeadsTable } from "@/components/LeadsTable";
import { LEAD_COLUMNS_COOKIE, shownColumns, type LeadColumn } from "@/lib/lead-columns";
import { JOURNEY_SEGS, SEGS, TODAY_SEGS, listLeads, parseSeg, relTime, segCounts, trackedTabs, type Seg } from "@/lib/leads";
import { parseTabKeys, visibleTabTitle } from "@/lib/tabs";
import { Noun, listPath, outcomeLabel, statusLabel } from "@/lib/labels";
import { requestNow } from "@/lib/time";
import { JourneyPills } from "@/components/Journey";
import { workspaceSettings } from "@/lib/workspace-settings";
import { isCardFlow } from "@/lib/journey-db";
import { NOW_LABEL, STAGE_LABEL, type Now, type Stage } from "@/lib/journey";
import { Tip } from "@/components/Tip";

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
  const mgr = !app && canManage(c);
  const M = schema.workspaceMember;
  const [rows, counts, settings, owners] = await Promise.all([
    listLeads(c, seg, q, tab), segCounts(c, tab), app ? null : workspaceSettings(c.workspaceId),
    mgr ? db.select({ id: M.id, name: M.displayName }).from(M).where(and(eq(M.workspaceId, c.workspaceId), eq(M.active, true), ne(M.role, "viewer"))).orderBy(M.displayName) : [],
  ]);
  const cols: LeadColumn[] = app ? ["stage", "due", "source", "added"]
    : ["owner", "stage", "due", "score", "source", ...(tabs.length ? (["tab"] as const) : []), "phone", "email", "company", "added"];
  const initialCols = shownColumns((await cookies()).get(LEAD_COLUMNS_COOKIE)?.value);
  // An owner who was deactivated or made read-only is not in the list; show them by name rather than as "Unassigned".
  const ownersFor = (r: (typeof rows)[number]) =>
    r.ownerId && !owners.some((o) => o.id === r.ownerId) ? [...owners, { id: r.ownerId, name: `${r.owner ?? "Former member"} (inactive)` }] : owners;
  const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: c.tz });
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
  const draftChannel = card ? "whatsapp" : outreachChannelOf(settings);
  const act = (r: (typeof rows)[number]) => !r.closedAt && canWrite(c) && (canManage(c) || r.ownerId === c.memberId);
  const label = (r: (typeof rows)[number]) => (app ? r.title || r.name : r.name);
  const subline = (r: (typeof rows)[number]) => (app ? [r.company, r.location].filter(Boolean).join(", ") : [r.company, r.phone ?? r.email].filter(Boolean).join(" · "));

  return (
    <>
      <header className="top">
        <div className="top-title"><h1>{Noun(kind, true)}</h1><span className="sub title-tip">{rows.length} shown{rows.length === 200 && <Tip>Only the first 200 are shown. Use search to narrow the list.</Tip>}</span></div>
        <div className="acts">
          <LeadViewToggle noun={app ? "applications" : "leads"} />
          <a className="chip" href={`/leads/export?kind=${kind}&seg=${seg}${q ? `&q=${encodeURIComponent(q)}` : ""}${tab.length ? `&tab=${tab.join(",")}` : ""}`}><Download size={16} aria-hidden />Export CSV</a>
          {canWrite(c) && <Link className="chip" href={`/import?kind=${kind}`}><Upload size={16} aria-hidden />Import</Link>}
          {canWrite(c) && <Link className="btn add" href={`${base}/new`}><Plus size={18} aria-hidden />{app ? "Add application" : "Add lead"}</Link>}
        </div>
      </header>

      <section className="panel glass">
        <LeadsTable key={`${seg}|${q}|${tab.join(",")}`} available={cols} initial={initialCols} owners={owners} canManage={mgr}
          toolbar={<>
          <form className="filters" action={base} role="search">
            <input type="hidden" name="seg" value={seg} />
            {tab.length > 0 && <input type="hidden" name="tab" value={tab.join(",")} />}
            <label className="field"><span>Search</span><input type="search" name="q" defaultValue={q} placeholder={app ? "Company or role" : "Name, company, email or phone"} /></label>
          </form>
          {tabs.length > 0 && <TabFilter tabs={tabs} applied={tab.filter((k) => known.has(k))} seg={seg} q={q} addHref={mgr ? "/integrations" : undefined} />}
          </>}
          segs={<>
        {/* Not prefetched: each tab is a full server render, redone after every save, and a prefetch landing after a click
            draws the list twice, which clears any boxes ticked in between. */}
        <div className="seg">
          {segs.map(([k, l]) => (
            <Link key={k} prefetch={false} href={`${base}?seg=${k}${tabQ}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={seg === k ? "on" : ""}>{(app && APP_SEG_LABEL[k]) || l} <span className="c">{counts[k]}</span></Link>
          ))}
        </div>
          </>}>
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
                {mgr && <th style={{ width: 36 }}><input className="chk" type="checkbox" aria-label="Select all shown" data-selall /></th>}
                <th>{app ? "Role" : "Name"}</th>{!app && <th data-col="owner">Owner</th>}<th data-col="stage">Stage</th><th data-col="due">Next follow-up</th>{!app && <th data-col="score">Score</th>}<th data-col="source">Source</th>{!app && tabs.length > 0 && <th data-col="tab">Sheet tab</th>}
                {!app && <><th data-col="phone">Phone</th><th data-col="email">Email</th><th data-col="company">Company</th></>}<th data-col="added">Date added</th>{!app && <th>Actions</th>}
              </tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  {mgr && <td><input className="chk" type="checkbox" aria-label={`Select ${label(r)}`} value={r.id} data-sel /></td>}
                  <td><LeadLink id={r.id} style={{ color: "inherit", textDecoration: "none" }}><b>{label(r)}</b><div className="sub">{subline(r)}</div></LeadLink></td>
                  {!app && <td data-col="owner">{mgr ? <AssignControl leadId={r.id} ownerId={r.ownerId} owners={ownersFor(r)} /> : r.owner ?? <span className="pill crit">Unassigned</span>}</td>}
                  <td data-col="stage">{card ? <JourneyPills stage={r.stage} now={r.nowState} /> : <span className="pill acc">{statusLabel(kind, r.status)}</span>}{r.reviewNote && <div className="sub" title={r.reviewNote}>Needs a check</div>}{r.notQualified && <div className="sub" title="“marketing qualified” is unticked in the sheet and no status is written, so this lead gets no follow-ups. Tick the box or write a status to bring it back.">Not qualified</div>}</td>
                  <td data-col="due">{due(r)}</td>
                  {!app && <td data-col="score">{r.score != null ? <span className={`pill tier-${(r.tier ?? "").replace(/\W/g, "")}`}>{r.tier} <span className="num">{r.score}</span></span> : <span className="sub">–</span>}</td>}
                  <td data-col="source">{r.source}</td>
                  {!app && tabs.length > 0 && <td data-col="tab" className="tabcell" title={r.tabTitle ? visibleTabTitle(r.tabTitle) : undefined}>{r.tabTitle ? visibleTabTitle(r.tabTitle) : "–"}</td>}
                  {!app && <><td data-col="phone" className="num">{r.phone ?? "–"}</td><td data-col="email">{r.email ?? "–"}</td><td data-col="company">{r.company ?? "–"}</td></>}
                  <td data-col="added" className="num">{day(r.acquiredAt)}</td>
                  {!app && <td>{act(r) ? (
                    <QuickActions leadId={r.id} name={r.name} phone={r.phone} email={r.email} kind={kind} compact>
                      <AiDraftButton leadId={r.id} name={r.name} phone={r.phone} email={r.email} channel={draftChannel} card={card} iconOnly />
                    </QuickActions>) : <span className="sub">{r.closedAt ? "Closed" : "View only"}</span>}</td>}
                </tr>))}</tbody>
            </table></div></div>
            <div className="cards m">{rows.map((r) => (
              <LeadLink key={r.id} id={r.id} className="lead" style={{ color: "inherit", textDecoration: "none" }}>
                <div className="lead-top"><div><b>{label(r)}</b><div className="sub">{[subline(r), stageText(r), app ? null : r.owner ?? "Unassigned"].filter(Boolean).join(" · ")}</div></div>{due(r)}</div>
              </LeadLink>))}</div>
          </>
        )}
        </LeadsTable>
      </section>
    </>
  );
}
