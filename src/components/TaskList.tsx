"use client";
import { LeadLink } from "@/components/LeadLink";
import { useState } from "react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { AssignControl, QuickActions, RescheduleButton } from "@/components/FollowUpActions";
import { bulkAction } from "@/app/(app)/actions";
import { AiDraftButton } from "@/components/AiDraft";
import { Noun, resultLabel, stepLabel, type Kind } from "@/lib/labels";

export type TaskRowDTO = {
  leadId: string; name: string; phone: string | null; email?: string | null; source: string | null; ownerId: string | null; owner: string | null;
  step: string | null; leadStep: string; dueAt: string | null; attempts: number; taskAttempts: number | null;
  missedAt: string | null; escalatedAt: string | null; priority: string; lastResult: string | null;
  /** Why the follow-up is due, when someone or something said so. */
  why?: string | null;
};
export type DoneRowDTO = { leadId: string; name: string; owner: string | null; step: string; outcome: string | null; channel: string | null; completedAt: string | null; notes: string | null };


function rel(iso: string | null, now: number) {
  if (!iso) return "No follow-up";
  const diff = new Date(iso).getTime() - now, a = Math.abs(diff) / 36e5;
  const s = a < 1 ? `${Math.max(1, Math.round(a * 60))} min` : a < 48 ? `${Math.round(a)} h` : `${Math.round(a / 24)} d`;
  return diff < 0 ? `${s} overdue` : `in ${s}`;
}
const tone = (iso: string | null, now: number) => (!iso ? "" : new Date(iso).getTime() < now ? "crit" : new Date(iso).getTime() - now < 30 * 60000 ? "warn" : "acc");

function Due({ r, now }: { r: TaskRowDTO; now: number }) {
  return (
    <span suppressHydrationWarning>
      <span className={`pill ${tone(r.dueAt, now) || (r.leadStep === "completed" ? "warn" : "")}`}>{r.dueAt ? rel(r.dueAt, now) : r.leadStep === "completed" ? "Decide outcome" : "No follow-up"}</span>
      {r.missedAt && <span className="pill mute" title="A deadline was missed" style={{ marginLeft: 4 }}>missed</span>}
      {r.escalatedAt && <span className="pill crit" title="Escalated to managers" style={{ marginLeft: 4 }}>escalated</span>}
    </span>
  );
}

export function TaskList({ rows, owners, canManage, canWrite, selfId, kind = "client", card = false, draftChannel = "email" }: {
  rows: TaskRowDTO[]; owners: { id: string; name: string }[]; canManage: boolean; canWrite: boolean; selfId: string; kind?: Kind; card?: boolean; draftChannel?: string;
}) {
  const [sel, setSel] = useState<string[]>([]);
  const [now] = useState(() => Date.now());
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const all = sel.length === rows.length && rows.length > 0;
  const canAct = (r: TaskRowDTO) => canWrite && (canManage || r.ownerId === selfId);

  if (!rows.length) return <div className="empty">Nothing here. New tasks appear when follow-ups come due.</div>;

  return (
    <>
      <div className="tbl"><div className="tblwrap"><table>
        <thead><tr>
          {canManage && <th style={{ width: 36 }}><input className="chk" type="checkbox" aria-label="Select all" checked={all} onChange={() => setSel(all ? [] : rows.map((r) => r.leadId))} /></th>}
          <th>{Noun(kind)}</th><th>Owner</th><th>Step</th><th>Due</th><th>Tries</th><th>Actions</th>
        </tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.leadId} style={{ cursor: "default" }}>
            {canManage && <td><input className="chk" type="checkbox" aria-label={`Select ${r.name}`} checked={sel.includes(r.leadId)} onChange={() => toggle(r.leadId)} /></td>}
            <td className="lead-cell"><LeadLink id={r.leadId} style={{ color: "inherit", textDecoration: "none" }}><b>{r.name}</b><div className="sub num">{r.phone}</div></LeadLink></td>
            <td>{canManage ? <AssignControl leadId={r.leadId} ownerId={r.ownerId} owners={owners} /> : r.owner ?? <span className="pill crit">Unassigned</span>}</td>
            <td>{stepLabel(kind, r.step ?? r.leadStep, card)}{r.why && <div className="sub why-cell">{r.why}</div>}</td>
            <td><Due r={r} now={now} /></td>
            <td className="num">{r.attempts}</td>
            <td>{canAct(r) ? <QuickActions leadId={r.leadId} name={r.name} phone={r.phone} email={r.email} kind={kind} compact>{kind === "client" && <AiDraftButton leadId={r.leadId} name={r.name} phone={r.phone} email={r.email} channel={draftChannel} card={card} iconOnly />}<RescheduleButton leadId={r.leadId} name={r.name} iconOnly /></QuickActions> : <span className="sub">View only</span>}</td>
          </tr>))}</tbody>
      </table></div></div>

      <div className="cards m">{rows.map((r) => (
        <article key={r.leadId} className={`lead fu-card ${r.dueAt && new Date(r.dueAt).getTime() < now ? "overdue" : ""}`}>
          <div className="lead-top">
            <LeadLink id={r.leadId} style={{ color: "inherit", textDecoration: "none", minWidth: 0 }}><b>{r.name}</b>
              <div className="sub fu-sub">{stepLabel(kind, r.step ?? r.leadStep, card)}{!canManage && ` · ${r.owner ?? "Unassigned"}`}{r.escalatedAt ? " · escalated" : r.missedAt ? " · missed" : ""}</div></LeadLink>
            <span suppressHydrationWarning className={`pill ${tone(r.dueAt, now) || (r.leadStep === "completed" ? "warn" : "")}`}>{r.dueAt ? rel(r.dueAt, now) : r.leadStep === "completed" ? "Decide" : "No follow-up"}</span>
          </div>
          {r.why && <div className="sub fu-why">{r.why}</div>}
          <div className="fu-acts">
            {canAct(r) && <QuickActions leadId={r.leadId} name={r.name} phone={r.phone} email={r.email} kind={kind}>{kind === "client" && <AiDraftButton leadId={r.leadId} name={r.name} phone={r.phone} email={r.email} channel={draftChannel} card={card} iconOnly />}<RescheduleButton leadId={r.leadId} name={r.name} iconOnly /></QuickActions>}
            {canManage && <AssignControl leadId={r.leadId} ownerId={r.ownerId} owners={owners} />}
          </div>
        </article>))}
      </div>

      {canManage && sel.length > 0 && (
        <div className="bulkbar glass" role="region" aria-label="Bulk actions">
          <b>{sel.length} selected</b>
          <ActionForm action={bulkAction} className="acts" onOk={() => setSel([])}>
            <input type="hidden" name="kind" value="assign" /><input type="hidden" name="ids" value={sel.join(",")} />
            <select name="ownerId" aria-label="Assign selected to"><option value="">Unassigned</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
            <Submit className="chip primary" pendingText="Assigning">Assign</Submit>
          </ActionForm>
          <ActionForm action={bulkAction} className="acts" onOk={() => setSel([])}>
            <input type="hidden" name="kind" value="reschedule" /><input type="hidden" name="ids" value={sel.join(",")} />
            <select name="hours" aria-label="Reschedule selected by" defaultValue="24"><option value="4">+4 h</option><option value="24">+24 h</option><option value="48">+48 h</option></select>
            <Submit className="chip" pendingText="Rescheduling">Reschedule</Submit>
          </ActionForm>
          <button type="button" className="chip" onClick={() => setSel([])}>Clear</button>
        </div>
      )}
    </>
  );
}

export function DoneList({ rows, kind = "client", card = false }: { rows: DoneRowDTO[]; kind?: Kind; card?: boolean }) {
  if (!rows.length) return <div className="empty">Nothing completed yet. Log a result and it appears here.</div>;
  return (
    <div className="queue">{rows.map((r, i) => (
      <article key={i} className="lead">
        <div className="lead-top">
          <LeadLink id={r.leadId} style={{ color: "inherit", textDecoration: "none" }}><b>{r.name}</b><div className="sub">{stepLabel(kind, r.step, card)} · {r.owner ?? "Unassigned"} · {r.channel ?? "n/a"}</div></LeadLink>
          <span className="pill ok">{r.outcome ? resultLabel(kind, r.outcome) : "Done"}</span>
        </div>
        {r.notes && <p className="sub" style={{ margin: 0 }}>{r.notes}</p>}
        <div className="sub" suppressHydrationWarning>{r.completedAt ? new Date(r.completedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""}</div>
      </article>))}
    </div>
  );
}
