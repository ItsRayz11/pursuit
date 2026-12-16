import { outreachChannelOf } from "@/lib/workspace-settings-shared";
import Link from "next/link";
import { Tip } from "@/components/Tip";
import { MessageCircle, Search, Upload } from "lucide-react";
import { AutoSubmitSelect } from "@/components/AutoSubmitSelect";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { canManage, canWrite, requireCtx } from "@/lib/session";
import { VIEWS, listCompleted, listFollowUps, ownerStats, viewCounts, type View } from "@/lib/followups";
import { sweepSoon } from "@/lib/sweep";
import { newPeopleToday } from "@/lib/followup/service";
import { isCardFlow } from "@/lib/journey-db";
import { workspaceSettings } from "@/lib/workspace-settings";
import { DoneList, TaskList, type DoneRowDTO, type TaskRowDTO } from "@/components/TaskList";
import { Warn } from "@/components/Warn";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function FollowUps({ searchParams }: { searchParams: Promise<SP> }) {
  const c = await requireCtx();
  sweepSoon(c.workspaceId);
  const sp = await searchParams;
  const mgr = canManage(c);
  const views = VIEWS.filter((v) => !v.manager || mgr).filter((v) => !(c.role === "bd" && v.key === "unassigned"));
  const view = (views.find((v) => v.key === one(sp.view))?.key ?? (mgr ? "overdue" : "mine")) as View;
  const q = one(sp.q), sort = one(sp.sort), ownerId = mgr ? one(sp.owner) : "";

  const [counts, ws, owners] = await Promise.all([
    viewCounts(c),
    workspaceSettings(c.workspaceId),
    db.select({ id: schema.workspaceMember.id, name: schema.workspaceMember.displayName }).from(schema.workspaceMember)
      .where(and(eq(schema.workspaceMember.workspaceId, c.workspaceId), eq(schema.workspaceMember.active, true))),
  ]);
  const card = isCardFlow(ws);
  const ownerOpts = owners;

  let body: React.ReactNode;
  if (view === "completed") {
    const rows = await listCompleted(c, { q, ownerId: ownerId || undefined });
    const dto: DoneRowDTO[] = rows.map((r) => ({ ...r, step: r.step, completedAt: r.completedAt?.toISOString() ?? null }));
    body = <DoneList rows={dto} kind={c.kind} card={card} />;
  } else {
    const rows = await listFollowUps(c, { view, q, sort, ownerId: ownerId || undefined });
    const dto: TaskRowDTO[] = rows.map((r) => ({
      leadId: r.leadId, name: r.name, phone: r.phone, email: r.email, source: r.source, ownerId: r.ownerId, owner: r.owner, step: r.step, leadStep: r.leadStep,
      dueAt: r.dueAt?.toISOString() ?? null, attempts: r.attempts, taskAttempts: r.taskAttempts, missedAt: r.missedAt?.toISOString() ?? null,
      escalatedAt: r.escalatedAt?.toISOString() ?? null, priority: r.priority, lastResult: r.lastResult, why: r.why,
    }));
    body = <TaskList rows={dto} owners={ownerOpts} canManage={mgr} canWrite={canWrite(c)} selfId={c.memberId} kind={c.kind} card={card} draftChannel={card ? "whatsapp" : outreachChannelOf(ws)} />;
  }

  const href = (v: string, owner = ownerId) => `/followups?view=${v}${q ? `&q=${encodeURIComponent(q)}` : ""}${owner ? `&owner=${owner}` : ""}${sort ? `&sort=${sort}` : ""}`;
  const today = card && c.kind === "client" && canWrite(c) ? await newPeopleToday(c) : null;
  const stats = view === "team" && mgr ? await ownerStats(c) : [];

  return (
    <>
      <header className="top fu-top"><div><div className="top-title"><h1>Follow-ups</h1><Tip>Overdue tasks stay here until someone resolves them.</Tip></div>
        {today && (today.count >= today.limit
          ? <Warn why="Messaging many new people in one day can get your WhatsApp number reported.">Daily limit reached ({today.count} of {today.limit}). Continue tomorrow.</Warn>
          : <p className="sub">New people messaged today: {today.count} of {today.limit}</p>)}</div>
        {today && <div className="acts"><Link className="chip icon-btn" href="/followups/import" aria-label="Import WhatsApp chats" title="Import chats"><Upload size={16} aria-hidden /></Link><Link className="chip primary" href="/followups/send"><MessageCircle size={16} aria-hidden="true" />Send queue</Link></div>}</header>
      <section className="panel glass fu-panel">
        <div className="seg seg-wrap fu-tabs" role="tablist" aria-label="Follow-up views">
          {views.map((v) => (
            <Link key={v.key} href={href(v.key)} className={view === v.key ? "on" : ""} role="tab" aria-selected={view === v.key}>
              {v.label} <span className="c">{counts[v.key]}</span>
            </Link>
          ))}
        </div>
        {/* Keyed on the current view, so a tab or owner link remounts the selects with fresh values. */}
        <form key={`${view}|${ownerId}|${sort}|${q}`} className="fu-filter" action="/followups" role="search">
          <AutoSubmitSelect name="view" defaultValue={view} aria-label="View" className="fu-view">
            {views.map((v) => <option key={v.key} value={v.key}>{v.label} ({counts[v.key]})</option>)}
          </AutoSubmitSelect>
          <label className="fu-q"><Search size={15} aria-hidden /><input type="search" name="q" defaultValue={q} placeholder="Search name or phone" aria-label="Search name or phone" /></label>
          {mgr && <AutoSubmitSelect name="owner" defaultValue={ownerId} aria-label="Owner"><option value="">Everyone</option>{ownerOpts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</AutoSubmitSelect>}
          <AutoSubmitSelect name="sort" defaultValue={sort} aria-label="Sort"><option value="">Due soonest</option><option value="-due">Due latest</option><option value="name">Name</option>{mgr && <option value="owner">Owner</option>}</AutoSubmitSelect>
          <button className="sr-only">Apply</button>
        </form>

        {stats.length > 0 && (
          <div className="stat-grid">{stats.filter((s) => s.active).map((s) => (
            <Link key={s.memberId} href={href("overdue", s.memberId)} className="stat" style={{ textDecoration: "none", color: "inherit" }}>
              <span className="label">{s.name}</span><span className="v num" style={{ color: s.overdue ? "var(--crit)" : undefined }}>{s.overdue}</span><span className="d">overdue · {s.pending} open</span>
            </Link>))}</div>
        )}
        {body}
      </section>
    </>
  );
}
