import Link from "next/link";
import { CollapseButton } from "@/components/CollapseButton";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { Activity, BadgeCheck, ClipboardList, ExternalLink, Gauge, Sparkles, UserSearch, XCircle } from "lucide-react";
import { Tiles, type TileItem } from "@/components/Tiles";
import { companyFromRow } from "@/lib/sheetparse";
import { domainOf } from "@/lib/discovery/enrich";
import { db, schema } from "@/db";
import { canManage, canWrite, requireCtx } from "@/lib/session";
import { relTime, scopeAny } from "@/lib/leads";
import { ActionForm, Submit } from "@/components/ActionForm";
import { AssignControl, QuickActions, RescheduleButton } from "@/components/FollowUpActions";
import { closeAction, milestoneAction, noteAction, reopenAction, updateLeadAction } from "@/app/(app)/actions";
import { safeHref } from "@/lib/url";
import { listPath, outcomeLabel, outcomeOptions, statusLabel, statusOptions, stepLabel } from "@/lib/labels";
import { DIMENSION_HINTS, DIMENSION_LABELS, type Dimension, type ScoreResult } from "@/lib/scoring/score";
import { requestNow } from "@/lib/time";
import { FindContacts } from "@/components/FindContacts";
import { JourneyPanel, JourneyPills } from "@/components/Journey";
import { Conversations, NextMessage } from "@/components/followup/FollowUpPanels";
import { TheyReplied } from "@/components/followup/TheyReplied";
import { followUpPanel } from "@/lib/followup/service";
import { WaThread } from "@/components/followup/WaThread";
import { sendInfo } from "@/lib/whatsapp/send";
import { AiDraftButton } from "@/components/AiDraft";
import { outreachChannelOf } from "@/lib/workspace-settings-shared";

const MS = [
  ["appDownloadedAt", "App downloaded"], ["referralSharedAt", "Referral shared"], ["cardPurchasedAt", "Card purchased"], ["spendingStartedAt", "Spending started"],
] as const;
const EDITABLE = ["new", "contacted", "interested", "proposal_sent", "cold"];
const STEP: Record<"client" | "application", Record<string, string>> = {
  client: { contact_started: "First contact", h24: "24H follow-up", h48: "48H follow-up", final: "Final follow-up", completed: "Sequence complete" },
  application: { contact_started: "Apply / first contact", h24: "First nudge", h48: "Second nudge", final: "Final check-in", completed: "Sequence complete" },
};

/** The lead or application detail, shared by the full page and the pop-up. The pop-up has its own close button, so it hides "Back". */
export async function LeadView({ id, modal = false }: { id: string; modal?: boolean }) {
  const c = await requireCtx();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [l] = await db.select().from(schema.lead).where(and(scopeAny(c), eq(schema.lead.id, id))).limit(1);
  if (!l) notFound();
  const kind = l.kind;
  const app = kind === "application";

  const [owner, acts, tasks, owners, ws, history] = await Promise.all([
    l.ownerId ? db.select({ n: schema.workspaceMember.displayName }).from(schema.workspaceMember).where(eq(schema.workspaceMember.id, l.ownerId)).then((r) => r[0]) : undefined,
    db.select().from(schema.leadActivity).where(eq(schema.leadActivity.leadId, l.id)).orderBy(desc(schema.leadActivity.occurredAt)).limit(100),
    db.select().from(schema.followUpTask).where(eq(schema.followUpTask.leadId, l.id)).orderBy(desc(schema.followUpTask.createdAt)).limit(30),
    db.select({ id: schema.workspaceMember.id, name: schema.workspaceMember.displayName }).from(schema.workspaceMember)
      .where(and(eq(schema.workspaceMember.workspaceId, c.workspaceId), eq(schema.workspaceMember.active, true))),
    db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, c.workspaceId)).then((r) => r[0]),
    app ? [] : db.select().from(schema.leadJourney).where(eq(schema.leadJourney.leadId, l.id)).orderBy(schema.leadJourney.seq).limit(200),
  ]);
  const showMilestones = !app && Boolean((ws?.s as { milestones?: boolean } | undefined)?.milestones);
  const write = canWrite(c) && (canManage(c) || l.ownerId === c.memberId);
  const followUp = showMilestones ? await followUpPanel(c, l) : null;
  const wa = app ? [] : await db.select({ id: schema.waMessage.id, direction: schema.waMessage.direction, type: schema.waMessage.type, text: schema.waMessage.text,
    status: schema.waMessage.status, error: schema.waMessage.error, at: schema.waMessage.at })
    .from(schema.waMessage).where(eq(schema.waMessage.leadId, l.id)).orderBy(desc(schema.waMessage.at)).limit(50);
  const mgr = canManage(c);
  const fmt = (d: Date) => d.toLocaleString([], { timeZone: c.tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const pending = tasks.find((t) => t.status === "pending");
  const hid = <input type="hidden" name="leadId" value={l.id} />;
  const sc = l.scoreBreakdown as ScoreResult | null;
  const link = app ? safeHref(l.sourceUrl) ?? safeHref(l.website) : null;
  const heading = app ? (l.title || l.name) : l.name;
  // Company and website saved on the lead, else read from its sheet row (leads imported before these were read).
  const row = companyFromRow(l.sourceRaw);
  const company = l.company || (app ? null : row.company);
  const website = l.website || (app ? null : row.website);
  const subhead = app ? [l.company, l.location].filter(Boolean).join(", ") : [l.company, l.phoneRaw, l.email].filter(Boolean).join(" · ");
  const siteHref = !app && website ? safeHref(/^https?:\/\//i.test(website) ? website : `https://${website}`) : null;
  const msDone = MS.filter(([k]) => Boolean(l[k])).length;
  const ic = (I: typeof Activity) => <I size={17} />;
  const sections: TileItem[] = [];
  if (!app && write) sections.push({ id: "lead-contacts", title: "Contacts", icon: ic(UserSearch),
    meta: [l.phoneRaw, l.email].filter(Boolean).join(" · ") || "Find emails at the company",
    content: <FindContacts leadId={l.id} current={l.email} bare /> });
  if (write) sections.push({ id: "lead-details", title: "Details", icon: ic(ClipboardList),
    meta: [company, domainOf(website) ?? website].filter(Boolean).join(" · ") || (app ? "Role, company, links" : "No company or website yet"),
    tone: !app && !company && !website ? "warn" : undefined,
    content: (
      <ActionForm action={updateLeadAction} className="panel">
        {hid}
        <div className="grid2" style={{ gap: 10 }}>
          {app ? (
            <>
              <label className="field"><span>Role</span><input type="text" name="title" defaultValue={l.title ?? ""} /></label>
              <label className="field"><span>Company</span><input type="text" name="company" defaultValue={l.company ?? ""} /></label>
              <label className="field"><span>Contact or recruiter</span><input type="text" name="name" defaultValue={l.name} /></label>
              <label className="field"><span>Recruiter email</span><input type="email" name="email" defaultValue={l.email ?? ""} /></label>
              <label className="field"><span>Location</span><input type="text" name="location" defaultValue={l.location ?? ""} /></label>
              <label className="field"><span>Job post link</span><input type="text" name="website" defaultValue={l.website ?? ""} /></label>
            </>
          ) : (
            <>
              <label className="field"><span>Name</span><input type="text" name="name" defaultValue={l.name} /></label>
              <label className="field"><span>Company{!l.company && company ? <small className="from-sheet"> · from the sheet</small> : null}</span><input type="text" name="company" defaultValue={company ?? ""} /></label>
              <label className="field"><span>Phone</span><input type="tel" name="phone" defaultValue={l.phoneRaw ?? ""} /></label>
              <label className="field"><span>Email</span><input type="email" name="email" defaultValue={l.email ?? ""} /></label>
              <label className="field"><span>Website{!l.website && website ? <small className="from-sheet"> · from the sheet</small> : null}</span><input type="text" name="website" defaultValue={website ?? ""} /></label>
              <label className="field"><span>Source</span><input type="text" name="source" defaultValue={l.source ?? ""} /></label>
            </>
          )}
          <label className="field"><span>Priority</span><select name="priority" defaultValue={l.priority}>{["low", "normal", "high", "urgent"].map((p) => <option key={p}>{p}</option>)}</select></label>
          {!l.closedAt && !showMilestones && EDITABLE.includes(l.status) && <label className="field"><span>Stage</span><select name="status" defaultValue={l.status}>{statusOptions(kind, EDITABLE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>}
        </div>
        <label className="field"><span>Notes</span><textarea name="notes" rows={4} defaultValue={l.notes ?? ""} maxLength={4000} /></label>
        <Submit>Save changes</Submit>
      </ActionForm>
    ) });
  if (showMilestones) sections.push({ id: "lead-card-steps", title: "Card steps", icon: ic(BadgeCheck), meta: `${msDone} of ${MS.length} done`, tone: msDone ? "ok" : undefined,
    content: (
      <div className="acts">{MS.map(([k, label]) => {
        const on = Boolean(l[k]);
        return write ? (
          <ActionForm key={k} action={milestoneAction}>
            {hid}<input type="hidden" name="milestone" value={k} /><input type="hidden" name="on" value={on ? "0" : "1"} />
            <button className={`mbtn ${on ? "on" : ""}`} aria-pressed={on}>{label}</button>
          </ActionForm>
        ) : <span key={k} className={`pill ${on ? "ok" : ""}`}>{label}{on ? "" : " (not yet)"}</span>;
      })}</div>
    ) });
  if (sc) sections.push({ id: "lead-score", title: "Why this score", icon: ic(Gauge), meta: `${l.tier ?? ""} · ${l.score ?? ""}`.replace(/^ · | · $/g, ""),
    content: (
      <>
        <div className="dims">
          {(Object.keys(DIMENSION_LABELS) as Dimension[]).map((d) => sc.dimensions[d] === null ? null : (
            <div key={d} className="dim" title={DIMENSION_HINTS[d]}>
              <span>{DIMENSION_LABELS[d]}</span>
              <div className="track"><div style={{ width: `${sc.dimensions[d]}%` }} /></div>
              <b className="num">{sc.dimensions[d]}</b>
            </div>
          ))}
        </div>
        <ul className="reasons">{sc.breakdown.map((b) => <li key={b.id}>{b.label}</li>)}</ul>
        {sc.dimensions.fit === null && <p className="sub">Add what you sell in <Link href="/settings#workspace">Settings</Link> to score fit as well.</p>}
      </>
    ) });
  if (write) sections.push({ id: "lead-close", title: l.closedAt ? "Reopen" : app ? "Close application" : "Close lead", icon: ic(XCircle),
    meta: l.closedAt ? `Closed: ${l.outcome ? outcomeLabel(kind, l.outcome) : ""}` : "Won, lost or not a fit",
    content: l.closedAt ? (
      <ActionForm action={reopenAction}>{hid}<Submit className="chip primary">Reopen</Submit></ActionForm>
    ) : (
      <ActionForm action={closeAction} className="acts">
        {hid}
        <select name="outcome" aria-label="Outcome" required defaultValue=""><option value="" disabled>Outcome</option>{outcomeOptions(kind).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <input type="text" name="reason" placeholder="Reason (optional)" maxLength={500} style={{ flex: 1, minWidth: 160 }} aria-label="Reason" />
        <Submit className="chip" pendingText="Closing">Close</Submit>
      </ActionForm>
    ) });
  sections.push({ id: "lead-activity", title: "Activity", icon: ic(Activity), meta: acts[0] ? `${acts.length}${acts.length === 100 ? "+" : ""} entries · ${relTime(acts[0].occurredAt)}` : "No entries yet",
    content: (
      <>
        {write && (
          <ActionForm action={noteAction} resetOnOk className="panel">
            {hid}
            <label className="field"><span>Add a note</span><textarea name="text" maxLength={2000} required /></label>
            <Submit className="chip primary">Save note</Submit>
          </ActionForm>
        )}
        <ul className="tl">{acts.map((a) => (
          <li key={a.id}><div>{a.summary ?? a.type}<div className="t">{a.actorId ? "" : "System · "}{fmt(a.occurredAt)}{a.channel ? ` · ${a.channel}` : ""}</div></div></li>
        ))}</ul>
      </>
    ) });

  return (
    <>
      <header className="top">
        <div><h1>{heading}</h1><p className="num">{(!app && !l.company && company ? [company, subhead].filter(Boolean).join(" · ") : subhead) || l.source || ""}</p></div>
        <div className="acts">
          {app && <Link className="chip" href={`/documents/new?lead=${l.id}`}><Sparkles size={16} aria-hidden />Apply kit</Link>}
          {!app && write && <AiDraftButton leadId={l.id} name={l.name} phone={l.phoneRaw} email={l.email} channel={showMilestones ? "whatsapp" : outreachChannelOf(ws?.s as Record<string, unknown> | undefined)} />}
          {link && <a className="chip" href={link} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={16} aria-hidden />Job post</a>}
          {siteHref && <a className="chip" href={siteHref} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={16} aria-hidden />Website</a>}
          {!app && safeHref(l.sourceUrl) && <a className="chip" href={safeHref(l.sourceUrl)!} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={16} aria-hidden />Sheet</a>}
          {!modal && <Link className="chip" href={listPath(kind)}>Back</Link>}
        </div>
      </header>

      <section className="panel glass lead-head" data-collapsible>
        <div className="lead-top-row" data-keep>
          <div className="lead-pills">
          {showMilestones ? <JourneyPills stage={l.stage} now={l.nowState} /> : <span className="pill acc">{statusLabel(kind, l.status)}</span>}{" "}
          {l.closedAt ? <span className="pill ok">Closed: {l.outcome ? outcomeLabel(kind, l.outcome) : ""}</span>
            : pending ? <span className={`pill ${pending.dueAt.getTime() < requestNow() ? "crit" : "warn"}`}>{showMilestones ? stepLabel(kind, pending.step, true) : STEP[kind][pending.step]} · {relTime(pending.dueAt)}</span>
            : <span className="pill warn">{l.followUpStep === "completed" ? "Decide outcome" : "No follow-up scheduled"}</span>}
          {pending?.firstMissedAt && <span className="pill mute" style={{ marginLeft: 4 }}>deadline missed</span>}
          {l.tier && <span className={`pill tier-${l.tier.replace(/\W/g, "")}`} style={{ marginLeft: 4 }}>{l.tier} · {l.score}</span>}
          </div>
          <CollapseButton id="lead-top" label="lead facts" />
        </div>
        {write && !l.closedAt && (
          <div data-keep>
            <QuickActions leadId={l.id} name={l.name} phone={l.phoneRaw} email={l.email} kind={kind} inline>
              <RescheduleButton leadId={l.id} name={l.name} />
              {followUp && <TheyReplied leadId={l.id} name={l.name} />}
            </QuickActions>
          </div>
        )}
        {!app && <div className="facts-owner"><span className="label">Owner</span>{mgr ? <AssignControl leadId={l.id} ownerId={l.ownerId} owners={owners} /> : <b>{owner?.n ?? "Unassigned"}</b>}</div>}
        <div className="tblwrap facts-tbl"><table>
          <thead><tr>
            {app && l.name && l.name !== l.company && <th>Contact</th>}
            <th>{app ? "Saved" : "Acquired"}</th><th>Attempts</th><th>First contact</th><th>Last contact</th><th>Last result</th><th>Source</th>
          </tr></thead>
          <tbody><tr>
            {app && l.name && l.name !== l.company && <td>{l.name}</td>}
            <td>{fmt(l.acquiredAt)}</td><td className="num">{l.followUpAttempts}</td>
            <td>{l.firstContactedAt ? fmt(l.firstContactedAt) : <span className="sub">Not yet</span>}</td>
            <td>{l.lastContactedAt ? fmt(l.lastContactedAt) : <span className="sub">Not yet</span>}</td>
            <td>{l.lastResult ? l.lastResult.replace(/_/g, " ") : <span className="sub">None</span>}</td>
            <td>{l.source ?? <span className="sub">None</span>}</td>
          </tr></tbody>
        </table></div>
        {(l.email && !subhead.includes(l.email)) || l.closureReason ? (
          <dl className="facts">
            {l.email && !subhead.includes(l.email) && <div className="wide"><dt>Email</dt><dd>{l.email}</dd></div>}
            {l.closureReason && <div className="wide"><dt>Closure reason</dt><dd>{l.closureReason}</dd></div>}
          </dl>
        ) : null}
        {l.notes && <p className="prose notes">{l.notes}</p>}
      </section>

      {followUp && write && !l.closedAt && <NextMessage lead={l} panel={followUp} tz={c.tz} send={await sendInfo(c, l)} />}
      <WaThread rows={wa} tz={c.tz} />
      {followUp && <Conversations lead={l} panel={followUp} tz={c.tz} write={write} />}

      {showMilestones && (
        <JourneyPanel leadId={l.id} stage={l.stage} now={l.nowState} reviewNote={l.reviewNote} history={history} tz={c.tz} write={write}
          acquiredAt={(l.custom as { acquiredDateMissing?: boolean }).acquiredDateMissing ? null : l.acquiredAt} />
      )}

      <Tiles id="lead" label="Lead sections" items={sections} />
    </>
  );
}
