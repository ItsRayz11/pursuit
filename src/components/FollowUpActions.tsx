"use client";
import { useEffect, useState, useTransition } from "react";
import { Phone, ClipboardCheck, Clock, Mail, Plus, Settings2, X } from "lucide-react";
import { OpenInWhatsApp } from "@/components/followup/OpenInWhatsApp";
import { ActionForm, Submit } from "@/components/ActionForm";
import { assignAction, logOutcomeAction, scheduleAction } from "@/app/(app)/actions";
import { normalizePhone, telHref } from "@/lib/phone";
import { noun, resultOptions, type Kind } from "@/lib/labels";
import { BASES, BASE_LABEL, mergeOptions, resultsFor, type Base, type LogOptions } from "@/lib/log-options";
import { addLogChannelAction, addLogResultAction, getLogOptionsAction, removeLogOptionAction } from "@/app/(app)/log-options-actions";


export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <>
      <div className="sheet-scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="drawer-head"><h2 style={{ fontSize: 20 }}>{title}</h2><button type="button" className="x" onClick={onClose} aria-label="Close">×</button></div>
        {children}
      </div>
    </>
  );
}

const toIso = (local: string) => (local ? new Date(local).toISOString() : "");
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** The workspace's channels and results, loaded once per page when a Log result sheet first opens. */
let optionsCache: Promise<{ options: LogOptions; canEdit: boolean }> | null = null;
/** Settings changed them: the next Log result sheet loads them again. */
export const forgetLogOptions = () => { optionsCache = null; };
function useLogOptions(active: boolean) {
  const [state, setState] = useState<{ options: LogOptions; canEdit: boolean } | null>(null);
  useEffect(() => {
    if (!active || state) return;
    optionsCache ??= getLogOptionsAction().catch(() => { optionsCache = null; return { options: { channels: [], results: [], hidden: [] }, canEdit: false }; });
    let live = true;
    void optionsCache.then((v) => { if (live) setState(v); });
    return () => { live = false; };
  }, [active, state]);
  const update = (options: LogOptions) => { optionsCache = Promise.resolve({ options, canEdit: true }); setState({ options, canEdit: true }); };
  return [state, update] as const;
}

/**
 * Logs what happened with a lead. The sheet starts with direct Call, WhatsApp and Email buttons (number and address filled in), so
 * a person can contact the lead and record the answer in one place. Each channel offers its own results; managers can add and
 * delete channels and results (they are saved for the workspace). Opening a link is never treated as proof of contact.
 * In lists (`compact`) only the Log result button shows; on the lead itself (`inline`) Call and WhatsApp stay visible too.
 */
export function QuickActions({ leadId, name, phone, email, disabled, compact, kind = "client", inline, children }: {
  leadId: string; name: string; phone: string | null; email?: string | null; disabled?: boolean; compact?: boolean; kind?: Kind; inline?: boolean; children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<string>("call");
  const [resultId, setResultId] = useState<string>("");
  const [when, setWhen] = useState("");
  const [cb, setCb] = useState({ min: "", def: "" });
  const [editing, setEditing] = useState(false);
  const [state, update] = useLogOptions(open);
  const digits = normalizePhone(phone), tel = telHref(phone);
  const launch = (c: string) => {
    const now = Date.now();
    setCb({ min: localInput(new Date(now)), def: localInput(new Date(now + 86400000)) });
    setChannel(c); setResultId(""); setOpen(true);
  };

  const merged = mergeOptions(state?.options);
  const ch = merged.channels.find((x) => x.id === channel) ?? merged.channels[0];
  // Job applications keep their own wording; leads get the per-channel results.
  const results = kind === "application"
    ? resultOptions(kind).map(([v, l]) => ({ id: v, label: l, base: v as Base, channels: [] as string[], custom: false }))
    : resultsFor(merged.results, ch.id);
  const picked = results.find((x) => x.id === resultId);
  const base = picked?.base ?? "";

  const form = (
    <ActionForm action={logOutcomeAction} className={inline ? "log-form" : "panel log-form"} onOk={() => { setOpen(false); setResultId(""); setEditing(false); }}>
      <input type="hidden" name="leadId" value={leadId} />
      <input type="hidden" name="channel" value={ch.base} />
      {ch.custom && <input type="hidden" name="channelLabel" value={ch.label} />}
      {picked && <input type="hidden" name="outcome" value={picked.base} />}
      {picked && kind !== "application" && <input type="hidden" name="resultLabel" value={picked.label} />}
      {(tel || digits || email) && (
        <div className="log-contact" aria-label="Contact now">
          {tel && <a className="chip" href={tel} onClick={() => { setChannel("call"); setResultId(""); }}><Phone size={16} aria-hidden />Call {phone}</a>}
          {digits && <OpenInWhatsApp digits={digits} onOpen={() => { setChannel("whatsapp"); setResultId(""); }} label="WhatsApp" />}
          {email && <a className="chip" href={`mailto:${encodeURIComponent(email)}`} onClick={() => { setChannel("email"); setResultId(""); }}><Mail size={16} aria-hidden />Email</a>}
        </div>
      )}
      <div className="log-row"><span className="label">Channel</span>
        <div className="opt sm" role="radiogroup" aria-label="Channel">{merged.channels.map((c) => (
          <label key={c.id} className={editing ? "opt-edit" : undefined}><input type="radio" name="ch-pick" value={c.id} checked={ch.id === c.id} onChange={() => { setChannel(c.id); setResultId(""); }} /><span>{c.label}</span>
            {editing && <RemoveOpt id={c.id} label={c.label} onDone={update} />}</label>
        ))}
          {editing && <AddOpt kind="channel" onDone={update} />}</div></div>
      <div className="log-row"><span className="label">Result</span>
        <div className="opt sm" role="radiogroup" aria-label="Result">{results.map((x) => (
          <label key={x.id} className={editing ? "opt-edit" : undefined}><input type="radio" name="result-pick" value={x.id} required checked={resultId === x.id} onChange={() => setResultId(x.id)} /><span>{x.label}</span>
            {editing && kind !== "application" && <RemoveOpt id={x.id} label={x.label} onDone={update} />}</label>
        ))}
          {editing && kind !== "application" && <AddOpt kind="result" channel={ch.id} onDone={update} />}</div></div>
      {state?.canEdit && kind !== "application" && (
        <button type="button" className="linkish log-edit" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>
          <Settings2 size={14} aria-hidden />{editing ? "Done editing" : "Edit channels and results"}</button>
      )}
      {base === "callback_requested" && (
        <label className="field"><span>Call back at</span>
          <input type="datetime-local" required min={cb.min} defaultValue={cb.def} onChange={(e) => setWhen(toIso(e.target.value))} />
          <input type="hidden" name="nextAt" value={when || toIso(cb.def)} /></label>
      )}
      <label className="log-row"><span className="label">What they said (optional)</span><textarea name="notes" maxLength={2000} rows={2} placeholder={ch.base === "call" ? "Their answer on the call" : ch.base === "whatsapp" ? "Their reply on WhatsApp" : "Their response"} /></label>
      <div className="log-foot">
        <span className="sub">{base === "no_answer" ? `Stays open; a retry is scheduled.` : base === "converted" || base === "not_interested" || base === "dropped" ? `This closes the ${noun(kind)}.` : "The next follow-up is scheduled for you."}</span>
        {inline && <button type="button" className="chip" onClick={() => setOpen(false)}>Cancel</button>}
        <Submit className="chip primary">Save result</Submit>
      </div>
    </ActionForm>
  );

  return (
    <>
      <div className={compact ? "acts row-acts" : "acts"}>
        {!compact && tel && !disabled && <a className="chip" href={tel} onClick={() => launch("call")} aria-label={`Call ${name}`}><Phone size={16} />Call</a>}
        {!compact && digits && !disabled && <OpenInWhatsApp digits={digits} onOpen={() => launch("whatsapp")} ariaLabel={`WhatsApp ${name}`} label="WhatsApp" />}
        {!disabled && <button type="button" className={`chip ${open && inline ? "" : "primary"}`} aria-expanded={inline ? open : undefined} onClick={() => (inline && open ? setOpen(false) : launch(channel))}
          aria-label={compact ? `Contact or log result: ${name}` : undefined} title={compact ? "Call, WhatsApp or log result" : undefined}><ClipboardCheck size={16} aria-hidden />{compact ? null : "Log result"}</button>}
        {children}
      </div>
      {open && inline && (
        <div className="log-inline" role="region" aria-label={`Log result for ${name}`}>
          {form}
        </div>
      )}
      {open && !inline && (
        <Sheet title={`Log result: ${name}`} onClose={() => setOpen(false)}>
          {form}
        </Sheet>
      )}
    </>
  );
}

/** The small × on a channel or result while editing: deletes one the workspace added, hides a built-in one. */
function RemoveOpt({ id, label, onDone }: { id: string; label: string; onDone: (o: LogOptions) => void }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" className="opt-x" disabled={pending} aria-label={`Remove ${label}`} title={`Remove ${label}`}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); start(async () => { const r = await removeLogOptionAction(id); if (r.ok) onDone(r.options); }); }}>
      <X size={12} aria-hidden /></button>
  );
}

/** "+ Add": a new channel, or a new result for the current channel with what it counts as (that decides the next follow-up). */
function AddOpt({ kind, channel, onDone }: { kind: "channel" | "result"; channel?: string; onDone: (o: LogOptions) => void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [base, setBase] = useState<Base>("reached");
  const [all, setAll] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className="chip sm" onClick={() => setOpen(true)}><Plus size={14} aria-hidden />Add {kind}</button>;
  const save = () => start(async () => {
    const r = kind === "channel" ? await addLogChannelAction(label) : await addLogResultAction({ label, base, channel: all ? null : channel ?? null });
    if (!r.ok) { setErr(r.error); return; }
    onDone(r.options); setOpen(false); setLabel(""); setErr(null);
  });
  return (
    <span className="opt-add">
      <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={kind === "channel" ? 30 : 40} placeholder={kind === "channel" ? "Channel name" : "Result name"} aria-label={kind === "channel" ? "New channel name" : "New result name"}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
      {kind === "result" && (
        <>
          <select value={base} onChange={(e) => setBase(e.target.value as Base)} aria-label="Counts as">{BASES.map((b) => <option key={b} value={b}>Counts as: {BASE_LABEL[b]}</option>)}</select>
          <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Every channel</label>
        </>
      )}
      <button type="button" className="chip sm primary" disabled={pending || !label.trim()} onClick={save}>{pending ? "Saving" : "Save"}</button>
      <button type="button" className="chip sm" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      {err && <span className="err" role="alert">{err}</span>}
    </span>
  );
}

const PRESETS = [["+4 h", 4], ["Tomorrow", 24], ["+48 h", 48]] as const;

export function RescheduleButton({ leadId, name, disabled, label = "Reschedule", iconOnly }: { leadId: string; name: string; disabled?: boolean; label?: string; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [iso, setIso] = useState("");
  if (disabled) return null;
  return (
    <>
      <button type="button" className="chip" onClick={() => setOpen(true)} aria-label={`${label} ${name}`} title={iconOnly ? label : undefined}><Clock size={16} />{iconOnly ? null : label}</button>
      {open && (
        <Sheet title={`${label}: ${name}`} onClose={() => setOpen(false)}>
          <ActionForm action={scheduleAction} className="panel" onOk={() => setOpen(false)}>
            <input type="hidden" name="leadId" value={leadId} />
            <div className="opt">{PRESETS.map(([l, h]) => <button key={l} type="button" className="chip" onClick={() => setIso(new Date(Date.now() + h * 3600000).toISOString())}>{l}</button>)}</div>
            <label className="field"><span>Or pick a time</span><input type="datetime-local" min={localInput(new Date())} onChange={(e) => setIso(toIso(e.target.value))} /></label>
            <input type="hidden" name="at" value={iso} />
            <label className="field"><span>Reason (optional)</span><input type="text" name="notes" maxLength={300} /></label>
            <Submit>{iso ? `Reschedule to ${new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Choose a time"}</Submit>
          </ActionForm>
        </Sheet>
      )}
    </>
  );
}

/** Owner picker for managers. Changing it opens a small confirm with an optional reason. */
export function AssignControl({ leadId, ownerId, owners }: { leadId: string; ownerId: string | null; owners: { id: string; name: string }[] }) {
  const [pick, setPick] = useState<string | null>(null);
  return (
    <>
      <label className="field" style={{ minWidth: 140 }}><span className="label" style={{ position: "absolute", left: -9999 }}>Owner</span>
        <select value={ownerId ?? ""} onChange={(e) => setPick(e.target.value)} aria-label="Owner">
          <option value="">Unassigned</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
      {pick !== null && pick !== (ownerId ?? "") && (
        <Sheet title="Reassign" onClose={() => setPick(null)}>
          <ActionForm action={assignAction} className="panel" onOk={() => setPick(null)}>
            <input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="ownerId" value={pick} />
            <p>Assign to <b>{owners.find((o) => o.id === pick)?.name ?? "nobody"}</b>? Their open follow-up moves with the lead.</p>
            <label className="field"><span>Reason (optional)</span><input type="text" name="reason" maxLength={300} /></label>
            <Submit>Confirm</Submit>
          </ActionForm>
        </Sheet>
      )}
    </>
  );
}
