import Link from "next/link";
import { CollapseButton } from "@/components/CollapseButton";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { after } from "next/server";
import { db, schema } from "@/db";
import { canManage, isPlatformAdmin, requireCtx } from "@/lib/session";
import { workspaceSettings } from "@/lib/workspace-settings";
import { isCardFlow } from "@/lib/journey-db";
import { ActionForm, Submit } from "@/components/ActionForm";
import { serviceAccountConfigured, serviceAccountEmail } from "@/lib/sheetsapi";
import { parseSheetUrl } from "@/lib/sheetparse";
import { fetchSheetTitle, fetchTabList } from "@/lib/sheetsync";
import { aliasAction, conflictAction, progressWritebackAction, sheetModeAction, summaryWritebackAction, syncNowAction } from "./actions";
import { TabDetail } from "./TabDetail";
import { RemoveTab } from "./RemoveTab";
import { AddTabs } from "./AddTabs";
import { ConnectSheet } from "./ConnectSheet";
import { AddSheetButton } from "./AddSheetButton";
import { RemoveSheet } from "./RemoveSheet";
import { Switch } from "./Switch";
import { ImportAll } from "./ImportAll";
import { Flasher } from "@/components/Flash";
import { Tip } from "@/components/Tip";
import { visibleTabTitle } from "@/lib/tabs";
import { AlertTriangle, ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Check, ChevronRight, Download, History, KeyRound, Link2, NotebookPen, Plus, RefreshCw, Sheet, X } from "lucide-react";

export const dynamic = "force-dynamic";
// Server actions on this page (import, sync) inherit this limit.
export const maxDuration = 60;

// A job left "running" past 3 minutes was cut off by the host (requests end at 60 s); the next sync marks it failed. Show it honestly meanwhile.
const cutOff = (startedAt: Date) => startedAt.getTime() < Date.now() - 3 * 60_000;
const fmtTime = (d: Date, tz: string) => d.toLocaleTimeString([], { timeZone: tz, hour: "numeric", minute: "2-digit" });
const fmt = (d: Date | null, tz: string) => (d ? d.toLocaleString([], { timeZone: tz }) : "Never");
const fmtShort = (d: Date, tz: string) => d.toLocaleString([], { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const wsSettings = await workspaceSettings(c.workspaceId);
  const sheetsAllowed = Boolean(wsSettings.sheetsServiceAccount);
  const sp = await searchParams;
  // The tab whose details are open (?tab=id; ?preview=id from older links still works).
  const openTab = typeof sp.tab === "string" ? sp.tab : typeof sp.preview === "string" ? sp.preview : null;
  const sheetParam = typeof sp.sheet === "string" ? sp.sheet.trim() : "";
  const gidParam = typeof sp.gid === "string" && /^\d+$/.test(sp.gid) ? sp.gid : null; // the tab a pasted link pointed at, ticked in Add tabs
  if (!canManage(c)) notFound();
  const conns = await db.select().from(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.workspaceId, c.workspaceId));
  const members = await db.select({ id: schema.workspaceMember.id, name: schema.workspaceMember.displayName, role: schema.workspaceMember.role })
    .from(schema.workspaceMember).where(and(eq(schema.workspaceMember.workspaceId, c.workspaceId), eq(schema.workspaceMember.active, true)));
  const conflicts = await db.select({ v: schema.syncConflict.sheetValue }).from(schema.syncConflict)
    .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.syncConflict.connectionId))
    .where(and(eq(schema.spreadsheetConnection.workspaceId, c.workspaceId), isNull(schema.syncConflict.resolvedAt), eq(schema.syncConflict.field, "unmapped_owner")));
  const diffs = await db.select({ c: schema.syncConflict, lead: schema.lead.name }).from(schema.syncConflict)
    .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.syncConflict.connectionId))
    .leftJoin(schema.lead, eq(schema.lead.id, schema.syncConflict.leadId))
    .where(and(eq(schema.spreadsheetConnection.workspaceId, c.workspaceId), isNull(schema.syncConflict.resolvedAt), ne(schema.syncConflict.field, "unmapped_owner")))
    .orderBy(desc(schema.syncConflict.createdAt)).limit(50);
  const saEmail = serviceAccountConfigured() ? serviceAccountEmail() : null;
  const assignable = members.filter((m) => m.role !== "viewer");
  const aliases = [...new Set(conflicts.map((x) => x.v ?? "").filter(Boolean))];

  const cards = await Promise.all(conns.map(async (cn) => ({
    cn,
    maps: await db.select().from(schema.worksheetMapping).where(and(eq(schema.worksheetMapping.connectionId, cn.id), eq(schema.worksheetMapping.enabled, true))).orderBy(schema.worksheetMapping.sheetTitle),
    jobs: await db.select().from(schema.syncJob).where(eq(schema.syncJob.connectionId, cn.id)).orderBy(desc(schema.syncJob.startedAt)).limit(20),
  })));

  // A pasted link (?sheet=…, also from older bookmarks) of a spreadsheet that is already saved opens its card instead of a second tab list.
  const pasted = sheetParam ? parseSheetUrl(sheetParam) : null;
  const already = pasted && cards.find((x) => x.cn.spreadsheetId === pasted.spreadsheetId);
  if (already) redirect(`/integrations?add=${already.cn.id}${pasted.gid ? `&gid=${pasted.gid}` : ""}#sheet-${already.cn.id}`);

  // Live list of every tab in each connected spreadsheet, merged with what is saved. Saved names are refreshed from Google so an
  // id-style placeholder ("Worksheet 123") never lingers.
  const tabLists = await Promise.all(cards.map(async ({ cn, maps }) => {
    const all = await db.select().from(schema.worksheetMapping).where(eq(schema.worksheetMapping.connectionId, cn.id));
    // Sheets saved before names were looked up are called "Google Sheet": show their real name instead.
    // Looked up after the response, so a sheet whose name cannot be read (private, not shared yet) never slows the page down.
    if (!cn.title || cn.title === "Google Sheet") {
      after(async () => {
        const t = await fetchSheetTitle(cn.spreadsheetId);
        if (t) await db.update(schema.spreadsheetConnection).set({ title: t }).where(eq(schema.spreadsheetConnection.id, cn.id));
      });
    }
    try {
      const tabs = await fetchTabList(cn.spreadsheetId);
      for (const m of all) {
        const t = tabs.find((x) => x.gid === m.sheetGid);
        if (t && t.title !== m.sheetTitle) { await db.update(schema.worksheetMapping).set({ sheetTitle: t.title }).where(eq(schema.worksheetMapping.id, m.id)); m.sheetTitle = t.title; }
      }
      return { cn, maps, all, tabs, err: null as string | null };
    } catch (e) { return { cn, maps, all, tabs: [] as { gid: string; title: string }[], err: e instanceof Error ? e.message : "Tabs could not be listed." }; }
  }));

  const connIds = conns.map((x) => x.id);
  const [{ imported }] = connIds.length
    ? await db.select({ imported: sql<number>`count(*)::int` }).from(schema.lead).where(inArray(schema.lead.connectionId, connIds))
    : [{ imported: 0 }];
  const perTab = connIds.length
    ? await db.select({ conn: schema.lead.connectionId, gid: schema.lead.sheetGid, n: sql<number>`count(*)::int` }).from(schema.lead).where(inArray(schema.lead.connectionId, connIds)).groupBy(schema.lead.connectionId, schema.lead.sheetGid)
    : [];
  const leadCounts = new Map(perTab.map((x) => [`${x.conn}:${x.gid}`, x.n]));
  const allMaps = cards.flatMap((x) => x.maps);
  const confirmedN = allMaps.filter((m) => m.confirmedAt).length;
  const twoWay = conns.some((x) => x.mode === "two_way");
  // Status write-back is on for two-way sheets unless someone turned it off.
  const writesProgress = twoWay && allMaps.some((m) => (m.valueMaps as { writeProgress?: boolean } | null)?.writeProgress !== false);
  const steps = [
    { done: !!saEmail, short: "Access", title: "Give the app access to your sheet", body: saEmail ? <>Share each sheet with <strong>{saEmail}</strong> as Editor.</> : "The server admin adds a Google service account. Until then only link-shared sheets can be read." },
    { done: allMaps.length > 0, short: "Tabs", title: "Pick your tabs", body: allMaps.length ? `${allMaps.length} tab${allMaps.length === 1 ? "" : "s"} tracked.` : "Paste the sheet link below and tick your tabs." },
    { done: confirmedN > 0, short: "Import", title: "Check columns and import", body: confirmedN ? `${imported} lead${imported === 1 ? "" : "s"} imported.` : "Open a tab, check its columns, press Import." },
    { done: confirmedN > 0 && aliases.length === 0, short: "Owners", title: "Match owner names to your team", body: aliases.length ? `${aliases.length} name${aliases.length === 1 ? "" : "s"} to match.` : confirmedN ? "All matched." : "After the first import." },
    { done: twoWay, short: "Two-way", title: "Turn on two-way sync", body: twoWay ? "On." : "Once the import looks right." },
    { done: writesProgress, short: "Write-back", title: "Write status back to the sheet", body: writesProgress ? "On." : "Optional." },
  ];
  const doneN = steps.filter((x) => x.done).length;
  const nextStep = steps.findIndex((x) => !x.done);
  const jobView = (j: { status: string; startedAt: Date; error: string | null }) => {
    if (j.status === "running" && cutOff(j.startedAt)) return { pill: <span className="pill crit">Failed</span>, why: "The server stopped it before it finished (time limit). The next sync carries on." };
    const why = j.status === "failed" || j.status === "partial" ? (j.error || "No reason was recorded.") : j.error;
    const [cls, text] = j.status === "success" ? ["ok", "Done"] : j.status === "running" ? ["acc", "Running"] : j.status === "partial" ? ["warn", "Partly done"] : ["crit", "Failed"];
    return { pill: <span className={`pill ${cls}`}>{text}</span>, why };
  };
  const TRIGGER: Record<string, string> = { initial: "First import", manual: "Sync now", cron: "Automatic", webhook: "Sheet edit" };
  return (
    <>
      <Flasher />
      <header className="top">
        <div className="gs-title"><h1>Google Sheets</h1><Tip>New rows in your sheet come in as leads. Nothing in the CRM is deleted when a row disappears from the sheet.</Tip></div>
        {conns.length > 0 && <AddSheetButton />}
      </header>
      {!sheetsAllowed && <p className="note-warn">Sheet sync is off for this workspace. Use <Link href="/import?kind=client">Import</Link> with a CSV or Excel file for now.</p>}

      <section className="glass gs-setup" aria-label="Setup progress">
        <div className="gs-setup-head">
          <span className="gs-setup-title">Setup</span>
          <span className={`pill ${nextStep === -1 ? "ok" : "mute"}`}>{doneN}/{steps.length}</span>
          <span className="gs-bar" aria-hidden="true"><span style={{ width: `${(doneN / steps.length) * 100}%` }} /></span>
          <Tip label="About instant updates">The app checks your sheet every 2 minutes while it is open. For instant updates, ask your admin to add the Pursuit sync script to the sheet.</Tip>
        </div>
        <ol className="gs-steps">
          {steps.map((st, i) => (
            <li key={st.title} className={st.done ? "done" : i === nextStep ? "next" : ""}>
              <span className="gs-step-mark" aria-hidden="true">{st.done ? <Check size={12} /> : i + 1}</span>
              <span className="gs-step-name">{st.short}<span className="sr-only">{st.done ? " (done)" : i === nextStep ? " (next)" : ""}</span></span>
              <Tip label={`About: ${st.title}`}><strong>{st.title}.</strong> {st.body}</Tip>
            </li>
          ))}
        </ol>
      </section>

      {tabLists.map(({ cn, maps, tabs, err }) => {
        const jobs = cards.find((x) => x.cn.id === cn.id)?.jobs ?? [];
        const waiting = maps.filter((m) => !m.confirmedAt).length;
        const liveN = maps.length - waiting;
        // Every lead from this spreadsheet, including tabs no longer synced: removing a tab never removes its leads.
        const leadsN = perTab.filter((x) => x.conn === cn.id).reduce((n, x) => n + x.n, 0);
        const tracked = new Set(maps.map((m) => m.sheetGid));
        const untracked = tabs.filter((t) => !tracked.has(t.gid)).map((t) => ({ gid: t.gid, title: visibleTabTitle(t.title) }));
        const writes = cn.mode === "two_way" && maps.some((m) => (m.valueMaps as { writeProgress?: boolean } | null)?.writeProgress !== false);
        const sums = maps.some((m) => (m.valueMaps as { writeSummary?: boolean } | null)?.writeSummary === true);
        const sumErr = sums ? maps.map((m) => (m.valueMaps as { summaryError?: string } | null)?.summaryError).find(Boolean) : undefined;
        const last = jobs[0] ? jobView(jobs[0]) : null;
        // The stored flag misses runs the host cut off; the newest run decides.
        const lastBad = !!jobs[0] && (jobs[0].status === "failed" || (jobs[0].status === "running" && cutOff(jobs[0].startedAt)));
        const healthy = cn.healthy && !lastBad && !err;
        const adding = sp.add === cn.id;
        // Runs in a row that failed the same way collapse into one row with a count.
        const groups: (typeof jobs)[] = [];
        for (const j of jobs) {
          const prev = groups[groups.length - 1]?.[0];
          const same = prev && prev.status !== "success" && prev.status === j.status && jobView(prev).why === jobView(j).why;
          if (same) groups[groups.length - 1].push(j); else groups.push([j]);
        }
        return (
          <section key={cn.id} id={`sheet-${cn.id}`} className="panel glass gs-sheet" data-collapsible>
            <div className="gs-head" data-keep>
              <div className="gs-head-main">
                <span className="gs-sheet-icon" aria-hidden="true"><Sheet size={18} /></span>
                <div>
                  <h2>{cn.title ?? "Google Sheet"} <span className={`gs-dot ${healthy ? "ok" : "crit"}`} role="img" aria-label={healthy ? "Healthy" : "Needs attention"} title={healthy ? "Healthy" : "Needs attention"} /></h2>
                </div>
              </div>
              <div className="gs-head-act">
                {leadsN === 0 && <RemoveSheet connectionId={cn.id} title={cn.title ?? "Google Sheet"} />}
                {liveN > 0
                  ? <ActionForm action={syncNowAction}><input type="hidden" name="connectionId" value={cn.id} /><Submit className="btn ghost sm gs-sync" pendingText="Syncing" aria-label="Sync now" title="Sync now"><RefreshCw size={14} aria-hidden="true" /><span className="gs-sync-lbl"> Sync now</span></Submit></ActionForm>
                  : maps.length > 0 && <span className="btn ghost sm" aria-disabled="true" title="Import a tab first: open it below and press Import"><RefreshCw size={14} aria-hidden="true" /> Sync now</span>}
                <CollapseButton id={`sheet-${cn.id}`} label={cn.title ?? "Google Sheet"} />
              </div>
              <p className="gs-chips">
                <span className="gs-chip">{cn.mode === "two_way" ? <ArrowLeftRight size={13} aria-hidden="true" /> : <ArrowDownToLine size={13} aria-hidden="true" />}{cn.mode === "two_way" ? "Two-way" : "Read-only"}</span>
                <span className="gs-chip"><RefreshCw size={13} aria-hidden="true" />{cn.lastSuccessfulSyncAt ? <span title={fmt(cn.lastSuccessfulSyncAt, c.tz)}>{fmtShort(cn.lastSuccessfulSyncAt, c.tz)}</span> : "Not synced yet"}</span>
                <span className="gs-chip" title={saEmail ? "Service account" : "Link sharing"}>{saEmail ? <KeyRound size={13} aria-hidden="true" /> : <Link2 size={13} aria-hidden="true" />}<span className="gs-chip-lbl">{saEmail ? "Service account" : "Link sharing"}</span></span>
              </p>
            </div>

            <dl className="gs-stats-row">
              <div><dt>Tabs</dt><dd className="num">{maps.length}</dd></div>
              <div><dt>Live</dt><dd className="num">{liveN}</dd></div>
              <div><dt>Leads</dt><dd className="num">{leadsN}</dd></div>
            </dl>

            {/* The connection's last error usually repeats the newest history entry; show it here only when it adds something. */}
            {(err || (cn.lastError && cn.lastError !== jobs[0]?.error)) && (
              <p className="gs-alert" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{err ?? cn.lastError}</span></p>
            )}

            {waiting > 1 && (
              <div className="gs-banner">
                <span className="gs-banner-txt"><Download size={15} aria-hidden="true" /><strong>{waiting} tabs</strong> not imported <Tip>Imports every waiting tab whose columns are found. Tabs that still need columns keep waiting; open one to pick them.</Tip></span>
                <ImportAll connectionId={cn.id} />
              </div>
            )}

            {maps.length === 0 ? <p className="sub">No tabs yet.</p> : (
              <>
                <ul className="gs-tiles" aria-label="Tracked tabs">
                  {maps.map((m) => {
                    const title = visibleTabTitle(m.sheetTitle);
                    const n = leadCounts.get(`${cn.id}:${m.sheetGid}`) ?? 0;
                    const sel = openTab === m.id;
                    return (
                      <li key={m.id} className={`gs-tile${sel ? " on" : ""}${m.confirmedAt ? " live" : " wait"}`}>
                        <Link href={sel ? "/integrations" : `/integrations?tab=${m.id}`} scroll={false} aria-current={sel || undefined} className="gs-tile-link">
                          <span className="gs-tile-name" title={title}>{title}</span>
                          <span className="gs-tile-meta">
                            {m.confirmedAt ? <span className="pill ok">Live</span> : <span className="pill warn">Not imported</span>}
                            {m.confirmedAt && <span className="sub num">{n} lead{n === 1 ? "" : "s"}</span>}
                          </span>
                        </Link>
                        <span className="gs-tile-act"><RemoveTab mappingId={m.id} title={title} /></span>
                      </li>
                    );
                  })}
                  {!err && (
                    <li className={`gs-tile gs-tile-add${adding ? " on" : ""}`}>
                      <Link href={adding ? "/integrations" : `/integrations?add=${cn.id}`} scroll={false} aria-current={adding || undefined} className="gs-tile-link">
                        <Plus size={20} aria-hidden="true" />
                        <span>Add tabs{untracked.length > 0 && <span className="sub num"> · {untracked.length} more</span>}</span>
                      </Link>
                    </li>
                  )}
                </ul>
                {(() => {
                  const m = maps.find((x) => x.id === openTab);
                  return m ? <TabDetail key={m.id} spreadsheetId={cn.spreadsheetId} m={m} tz={c.tz} leads={leadCounts.get(`${cn.id}:${m.sheetGid}`) ?? 0} card={isCardFlow(wsSettings)} /> : null;
                })()}
              </>
            )}

            {!err && (adding || maps.length === 0) && (
              <section className="gs-detail" aria-label="Add tabs">
                <div className="gs-detail-head">
                  <h3>Add tabs</h3>
                  <Tip>Ticked tabs are checked first. A tab whose headers differ from the usual ones is still added; pick its columns before importing.</Tip>
                  {maps.length > 0 && <span className="gs-detail-act"><Link href="/integrations" scroll={false} className="gs-icon gs-close" aria-label="Close" title="Close"><X size={16} aria-hidden="true" /></Link></span>}
                </div>
                <AddTabs spreadsheetId={cn.spreadsheetId} tabs={untracked} preselect={adding ? gidParam : null} />
              </section>
            )}

            <div className="gs-settings">
              <ActionForm action={sheetModeAction} className="gs-setting">
                <input type="hidden" name="connectionId" value={cn.id} />
                <input type="hidden" name="mode" value={cn.mode === "two_way" ? "read_only" : "two_way"} />
                <span className="gs-setting-name"><ArrowLeftRight size={15} aria-hidden="true" />Two-way sync
                  <Tip>{saEmail ? "When on, CRM edits to name, phone, email, campaign and source are written to the sheet. If both sides change the same field, nothing is overwritten until you choose." : "Needs the Google service account, which the server admin adds. Until then the sheet is read only."}</Tip></span>
                {saEmail
                  ? <Switch on={cn.mode === "two_way"} label="Two-way sync" />
                  : isPlatformAdmin(c)
                    ? <Link href="/admin#cfg-h" className="gs-needs"><KeyRound size={14} aria-hidden="true" /> Needs Google access · Set up</Link>
                    : <span className="gs-needs">Needs Google access from your admin</span>}
              </ActionForm>
              {saEmail && cn.mode === "two_way" && (
                <ActionForm action={progressWritebackAction} className="gs-setting">
                  <input type="hidden" name="connectionId" value={cn.id} />
                  <input type="hidden" name="on" value={writes ? "0" : "1"} />
                  <span className="gs-setting-name"><ArrowUpFromLine size={15} aria-hidden="true" />Write status back
                    <Tip>The sheet&apos;s Status and Lead Follow Up cells follow the CRM, in your sheet&apos;s own wording.</Tip></span>
                  <Switch on={writes} label="Write status back" />
                </ActionForm>
              )}
              {saEmail && cn.mode === "two_way" && (
                <ActionForm action={summaryWritebackAction} className="gs-setting">
                  <input type="hidden" name="connectionId" value={cn.id} />
                  <input type="hidden" name="on" value={sums ? "0" : "1"} />
                  <span className="gs-setting-name"><NotebookPen size={15} aria-hidden="true" />Write a summary
                    <Tip>Each lead&apos;s row gets where they stand, the next date and their latest calls and messages. It goes into the column picked as &ldquo;Pursuit summary&rdquo; in the tab&apos;s columns, which can be your Notes column (the lead&apos;s notes are kept in it). With none picked, Pursuit adds a &ldquo;Pursuit summary&rdquo; column.</Tip></span>
                  <Switch on={sums} label="Write a summary" />
                  {sumErr && <p className="err" role="alert">{sumErr}</p>}
                </ActionForm>
              )}
            </div>

            <details className="gs-history" open={(last?.why && jobs[0].status !== "success") || undefined}>
              <summary><ChevronRight className="gs-chev" size={16} aria-hidden="true" /> <History size={15} aria-hidden="true" /> History {last && <>{last.pill}<span className="sub">{fmt(jobs[0].startedAt, c.tz)}</span></>}</summary>
              {jobs.length === 0 ? <p className="sub">No syncs yet.</p> : (
                <ul className="gs-jobs">
                  {groups.map((g, i) => {
                    const j = g[0];
                    const v = jobView(j);
                    // The newest reason gets the full box; older ones repeat in one quiet line.
                    const shown = groups.slice(0, i).some((x) => jobView(x[0]).why && x[0].status !== "success");
                    return (
                      <li key={j.id}>
                        <div className="gs-job-line">
                          {v.pill}
                          {g.length > 1 && <span className="gs-times num" title={`${g.length} runs in a row with the same result`}>×{g.length}</span>}
                          <span className="num">{g.length > 1 ? `${fmt(g[g.length - 1].startedAt, c.tz)} → ${fmtTime(j.startedAt, c.tz)}` : fmt(j.startedAt, c.tz)}</span>
                          <span className="sub">{TRIGGER[j.trigger] ?? j.trigger}</span>
                          <span className="gs-job-n num" title={`${j.rowsCreated} new, ${j.rowsUpdated} updated, ${j.rowsSkipped} skipped`}>
                            <span className="ok">+{j.rowsCreated}</span><span>~{j.rowsUpdated}</span><span className="mute">−{j.rowsSkipped}</span>
                          </span>
                        </div>
                        {v.why && (shown
                          ? <p className="gs-job-again" title={v.why}>{v.why}</p>
                          : <p className="gs-job-why"><AlertTriangle size={14} aria-hidden="true" /><span>{v.why}</span></p>)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </details>
          </section>
        );
      })}

      {diffs.length > 0 && (
        <section className="panel glass">
          <h2 className="gs-title">Sheet and CRM disagree <span className="pill warn">{diffs.length}</span><Tip>Someone changed these in the CRM and the sheet now says something else. Nothing is overwritten on either side until you choose.</Tip></h2>
          {diffs.map(({ c: d, lead }) => (
            <div key={d.id} className="set-row" style={{ alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
              <div><strong>{lead ?? "Lead"}</strong> · {d.field === "progress" ? "status and follow-up stage" : d.field}<small>CRM: “{d.crmValue ?? ""}” · Sheet: “{d.sheetValue ?? ""}”</small></div>
              <div style={{ display: "flex", gap: 8 }}>
                {(["crm", "sheet"] as const).map((choice) => (
                  <ActionForm key={choice} action={conflictAction}>
                    <input type="hidden" name="conflictId" value={d.id} /><input type="hidden" name="choice" value={choice} />
                    <Submit className={choice === "crm" ? "btn ghost sm" : "btn sm"}>{choice === "crm" ? "Keep CRM" : "Use sheet"}</Submit>
                  </ActionForm>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {aliases.length > 0 && (
        <section className="panel glass" id="owners">
          <h2 className="gs-title">Match owner names <span className="pill warn">{aliases.length}</span><Tip>These names in the sheet match nobody, so their leads are unassigned. Link each to a person and future syncs assign them automatically.</Tip></h2>
          {aliases.map((alias) => (
            <ActionForm key={alias} action={aliasAction} className="gs-alias">
              <input type="hidden" name="alias" value={alias} />
              <label className="field"><span>“{alias}” is</span>
                <select name="memberId" required defaultValue="">
                  <option value="" disabled>Choose a person</option>
                  {assignable.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select></label>
              <Submit className="btn sm">Link</Submit>
            </ActionForm>
          ))}
        </section>
      )}

      {/* One stable spot for the connect form, so its result message survives the page refresh after the first connection. */}
      <details id="gs-connect" className={`glass gs-connect${conns.length ? " hide-closed" : ""}`} open={conns.length === 0 || !!sheetParam || undefined}>
        <summary><Plus size={15} aria-hidden="true" /> {conns.length === 0 ? "Connect a Google Sheet" : "Add another spreadsheet"}</summary>
        <ConnectSheet defaultValue={sheetParam} />
      </details>
    </>
  );
}
