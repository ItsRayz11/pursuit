import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { Activity, BadgeCheck, ClipboardList, ExternalLink, FileSpreadsheet, Gauge, Globe, MessageCircle, MessagesSquare, NotebookPen, Sparkles } from "lucide-react";
import { Tiles, type TileItem } from "@/components/Tiles";
import { companyFromRow } from "@/lib/sheetparse";
import { domainOf } from "@/lib/discovery/enrich";
import { db, schema } from "@/db";
import { canManage, canWrite, requireCtx } from "@/lib/session";
import { relTime, scopeAny } from "@/lib/leads";
import { ActionForm, Submit } from "@/components/ActionForm";
import { AssignControl, QuickActions, RescheduleButton } from "@/components/FollowUpActions";
import { milestoneAction, updateLeadAction } from "@/app/(app)/actions";
import { Tip } from "@/components/Tip";
import { safeHref } from "@/lib/url";
import { listPath, outcomeLabel, statusLabel, statusOptions, stepLabel } from "@/lib/labels";
import { DIMENSION_HINTS, DIMENSION_LABELS, type Dimension, type ScoreResult } from "@/lib/scoring/score";
import { requestNow } from "@/lib/time";
import { JourneyPanel, JourneyPills } from "@/components/Journey";
import { Conversations, NextMessage } from "@/components/followup/FollowUpPanels";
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
  const day = (d: Date) => d.toLocaleDateString([], { timeZone: c.tz, month: "short", day: "numeric" });
  const pending = tasks.find((t) => t.status === "pending");
  const hid = <input type="hidden" name="leadId" value={l.id} />;
  const sc = l.scoreBreakdown as ScoreResult | null;
  const link = app ? safeHref(l.sourceUrl) ?? safeHref(l.website) : null;
  const heading = app ? (l.title || l.name) : l.name;
  // Company and website saved on the lead, else read from its sheet row (leads imported before these were read).
  const row = companyFromRow(l.sourceRaw);
  const company = l.company || (app ? null : row.company);
  const website = l.website || (app ? null : row.website);
  const siteHref = !app && website ? safeHref(/^https?:\/\//i.test(website) ? website : `https://${website}`) : null;
  // Anything the sheet form asked that isn't one of our own fields (expected spend, "do you use USDT?", ...): shown
  // read-only so a new form question appears here without any setup — there is no separate admin mapping to maintain.
  const KNOWN_HEADER = /^(id|full[_ ]name|name|created[_ ]time|campaign[_ ]name|platform|contacted y|status|whatsapp[_ ]number|phone[_ ]number|email|lead follow up|notes|card status|sales qualified|marketing qualified|completed meeting|onboarded|referral code)(#\d+)?$/i;
  const knownValues = new Set([l.name, l.phoneRaw, l.email, company, website].filter(Boolean));
  const extraAnswers = !app && l.sourceRaw && typeof l.sourceRaw === "object"
    ? Object.entries(l.sourceRaw as Record<string, string>).filter(([h, v]) => v && !knownValues.has(v) && !KNOWN_HEADER.test(h.trim()))
    : [];
  const msDone = MS.filter(([k]) => Boolean(l[k])).length;
  const ic = (I: typeof Activity) => <I size={17} />;
  const sections: TileItem[] = [];
  if (write) sections.push({ id: "lead-details", title: "Details", icon: ic(ClipboardList),
    meta: [company, domainOf(website) ?? website].filter(Boolean).join(" · ") || (app ? "Role, company, links" : "No company or website yet"),
    tone: !app && !company && !website ? "warn" : undefined,
    content: (
      <>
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
        <Submit>Save changes</Submit>
      </ActionForm>
      {extraAnswers.length > 0 && (
        <dl className="facts-grid" style={{ marginTop: 12 }}>{extraAnswers.map(([h, v]) => <div key={h}><dt>{h}</dt><dd>{v}</dd></div>)}</dl>
      )}
      </>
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
  // One "Activity" box: what happened (tries, dates), the journey, saved conversations, WhatsApp messages, notes and the full log.
  const toCheck = followUp ? followUp.conversations.filter((x) => x.status === "new").length : 0;
  sections.push({ id: "lead-activity", title: "Activity", icon: ic(Activity),
    meta: `${l.followUpAttempts} ${l.followUpAttempts === 1 ? "try" : "tries"} · ${acts[0] ? `last ${day(acts[0].occurredAt)}` : "nothing yet"}${toCheck ? ` · ${toCheck} to check` : ""}`,
    tone: toCheck ? "acc" : l.reviewNote ? "warn" : undefined,
    content: (
      <div className="act-merge">
        <dl className="act-stats">
          {app && l.name && l.name !== l.company && <div><dt>Contact</dt><dd>{l.name}</dd></div>}
          <div><dt>{app ? "Saved" : "Acquired"}</dt><dd>{fmt(l.acquiredAt)}</dd></div>
          <div><dt>Tries</dt><dd className="num">{l.followUpAttempts}</dd></div>
          <div><dt>First contact</dt><dd>{l.firstContactedAt ? fmt(l.firstContactedAt) : <span className="sub">Not yet</span>}</dd></div>
          <div><dt>Last contact</dt><dd>{l.lastContactedAt ? fmt(l.lastContactedAt) : <span className="sub">Not yet</span>}</dd></div>
          <div><dt>Last result</dt><dd>{l.lastResult ? l.lastResult.replace(/_/g, " ") : <span className="sub">None</span>}</dd></div>
          {l.closureReason && <div className="wide"><dt>Closure reason</dt><dd>{l.closureReason}</dd></div>}
        </dl>
        {/* The dated journey only; Stage and Now are changed under Log result > Lead status. */}
        {showMilestones && <JourneyPanel leadId={l.id} stage={l.stage} now={l.nowState} reviewNote={l.reviewNote} history={history} tz={c.tz} write={false} bare
          fixHint={write ? "Fix it under Log result > Lead status." : undefined}
          acquiredAt={(l.custom as { acquiredDateMissing?: boolean }).acquiredDateMissing ? null : l.acquiredAt} />}
        {followUp && (followUp.conversations.length > 0 || write) && (
          <div className="act-part"><h3><MessagesSquare size={15} aria-hidden /> Conversation</h3><Conversations lead={l} panel={followUp} tz={c.tz} write={write} bare /></div>
        )}
        {wa.length > 0 && <div className="act-part"><h3><MessageCircle size={15} aria-hidden /> WhatsApp</h3><WaThread rows={wa} tz={c.tz} bare /></div>}
        {/* One Notes text: the same as the sheet's Notes cell for sheet leads, synced both ways. */}
        {write ? (
          <ActionForm action={updateLeadAction} className="act-part notes-form" key={l.notes ?? ""}>
            {hid}
            <div className="field"><span className="title-tip"><NotebookPen size={15} aria-hidden /> <label htmlFor={`notes-${l.id}`}>Notes</label>{l.connectionId ? <Tip>The same text as the Notes cell in the Google Sheet. A change on either side reaches the other at the next sync; if both changed, both texts are kept.</Tip> : null}</span>
              <textarea id={`notes-${l.id}`} name="notes" rows={2} defaultValue={l.notes ?? ""} maxLength={4000} placeholder="Anything the team should know" className="grow" /></div>
            <div className="log-foot"><Submit className="chip sm primary">Save notes</Submit></div>
          </ActionForm>
        ) : l.notes ? <div className="act-part"><h3><NotebookPen size={15} aria-hidden /> Notes</h3><p className="prose">{l.notes}</p></div> : null}
        <ul className="tl">{acts.map((a) => (
          <li key={a.id}><div>{a.summary ?? a.type}<div className="t">{a.actorId ? "" : "System · "}{fmt(a.occurredAt)}{a.channel ? ` · ${a.channel}` : ""}</div></div></li>
        ))}</ul>
      </div>
    ) });
  const next = followUp && write && !l.closedAt ? <NextMessage lead={l} panel={followUp} tz={c.tz} send={await sendInfo(c, l)} bare /> : null;

  const sheetHref = !app ? safeHref(l.sourceUrl) : null;

  return (
    <>
      <header className="top lead-title">
        <div className="lead-name">
          <h1>{heading}</h1>
          {siteHref && <a className="icon-link" href={siteHref} target="_blank" rel="noopener noreferrer nofollow" aria-label="Open website" title="Website"><Globe size={16} aria-hidden /></a>}
          {sheetHref && <a className="icon-link" href={sheetHref} target="_blank" rel="noopener noreferrer nofollow" aria-label="Open in Google Sheet" title="Google Sheet"><FileSpreadsheet size={16} aria-hidden /></a>}
          {!app && <div className="owner-mini">{mgr ? <AssignControl leadId={l.id} ownerId={l.ownerId} owners={owners} /> : <span className="sub">{owner?.n ?? "Unassigned"}</span>}</div>}
        </div>
        <div className="acts">
          {app && <Link className="chip" href={`/documents/new?lead=${l.id}`}><Sparkles size={16} aria-hidden />Apply kit</Link>}
          {link && <a className="chip" href={link} target="_blank" rel="noopener noreferrer nofollow"><ExternalLink size={16} aria-hidden />Job post</a>}
          {!modal && <Link className="chip" href={listPath(kind)}>Back</Link>}
        </div>
      </header>

      <section className="panel glass lead-head">
        <div className="lead-top-row">
          <div className="lead-pills">
          {showMilestones ? <JourneyPills stage={l.stage} now={l.nowState} /> : <span className="pill acc">{statusLabel(kind, l.status)}</span>}{" "}
          {l.closedAt ? <span className="pill ok">Closed: {l.outcome ? outcomeLabel(kind, l.outcome) : ""}</span>
            : pending ? <span className={`pill ${pending.dueAt.getTime() < requestNow() ? "crit" : "warn"}`}>{showMilestones ? stepLabel(kind, pending.step, true) : STEP[kind][pending.step]} · {relTime(pending.dueAt)}</span>
            : <span className="pill warn">{l.followUpStep === "completed" ? "Decide outcome" : "No follow-up scheduled"}</span>}
          {pending?.firstMissedAt && <span className="pill mute">deadline missed</span>}
          {l.tier && <span className={`pill tier-${l.tier.replace(/\W/g, "")}`}>{l.tier} · {l.score}</span>}
          </div>
        </div>
        {write && (
          <QuickActions leadId={l.id} name={l.name} phone={l.phoneRaw} email={l.email} kind={kind} inline
            closed={!!l.closedAt} closedLabel={l.outcome ? outcomeLabel(kind, l.outcome) : null} next={next}
            journey={showMilestones ? { stage: l.stage, now: l.nowState } : null}>
            {!l.closedAt && <RescheduleButton leadId={l.id} name={l.name} />}
            {!app && !followUp && !l.closedAt && <AiDraftButton leadId={l.id} name={l.name} phone={l.phoneRaw} email={l.email} channel={outreachChannelOf(ws?.s as Record<string, unknown> | undefined)} />}
          </QuickActions>
        )}
      </section>

      <Tiles id="lead" label="Lead sections" items={sections} />
    </>
  );
}
