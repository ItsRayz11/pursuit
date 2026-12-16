"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal, useFormStatus } from "react-dom";
import { Phone, ClipboardCheck, Clock, Mail, Plus, Settings2, X } from "lucide-react";
import { OpenInWhatsApp } from "@/components/followup/OpenInWhatsApp";
import { ActionForm, Submit } from "@/components/ActionForm";
import { ChipPick } from "@/components/ChipPick";
import { assignAction, logOutcomeAction, scheduleAction } from "@/app/(app)/actions";
import { normalizePhone, telHref } from "@/lib/phone";
import { noun, resultOptions, type Kind } from "@/lib/labels";
import { BASES, BASE_LABEL, guessBase, mergeOptions, resultsFor, type Base, type LogOptions } from "@/lib/log-options";
import { addLogChannelAction, addLogResultAction, getLogOptionsAction, removeLogOptionAction } from "@/app/(app)/log-options-actions";

/**
 * A bottom sheet on phones, a centred dialog on wider screens. Drawn into <body>: inside a glass card (blur makes it the
 * containing block for fixed elements) it would otherwise be clipped to that card and show only a dark scrim.
 */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      <div className="sheet-scrim top-sheet" onClick={onClose} />
      <div className="sheet top-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="drawer-head"><h2 style={{ fontSize: 18 }}>{title}</h2><button type="button" className="x" onClick={onClose} aria-label="Close">×</button></div>
        {children}
      </div>
    </>,
    document.body,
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
 * Logs what happened with a lead. Pick the channel, optionally type what they said, then tap a result: that saves at once
 * (a call-back first asks for the time). Managers can add and remove channels and results for the workspace.
 * Opening a link is never treated as proof of contact. In lists (`compact`) only the Log result button shows.
 */
export function QuickActions({ leadId, name, phone, email, disabled, compact, kind = "client", inline, children }: {
  leadId: string; name: string; phone: string | null; email?: string | null; disabled?: boolean; compact?: boolean; kind?: Kind; inline?: boolean; children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<string>("whatsapp");
  const [resultId, setResultId] = useState<string>("");
  const [when, setWhen] = useState("");
  const [cb, setCb] = useState({ min: "", def: "" });
  const [editing, setEditing] = useState(false);
  const [saveTick, setSaveTick] = useState(0);
  const anchor = useRef<HTMLInputElement>(null);
  const [state, update] = useLogOptions(open);
  const digits = normalizePhone(phone), tel = telHref(phone);
  const launch = (c: string) => {
    const now = Date.now();
    setCb({ min: localInput(new Date(now)), def: localInput(new Date(now + 86400000)) });
    setChannel(c); setResultId(""); setWhen(""); setEditing(false); setOpen(true);
  };
  // A tapped result saves straight away, once its hidden fields are on the page.
  useEffect(() => { if (saveTick) anchor.current?.form?.requestSubmit(); }, [saveTick]);

  const merged = mergeOptions(state?.options);
  const ch = merged.channels.find((x) => x.id === channel) ?? merged.channels[0];
  // Job applications keep their own wording; leads get the per-channel results.
  const results = kind === "application"
    ? resultOptions(kind).map(([v, l]) => ({ id: v, label: l, base: v as Base, channels: [] as string[], custom: false }))
    : resultsFor(merged.results, ch.id);
  const picked = results.find((x) => x.id === resultId);
  const base = picked?.base ?? "";
  const pick = (id: string) => {
    if (editing) return; // while editing, a tap near the × must never log a result
    const x = results.find((r) => r.id === id);
    if (x?.base === "callback_requested" && resultId !== id) setWhen(""); // a fresh call-back starts from the shown default
    setResultId(id);
    if (x && x.base !== "callback_requested") setSaveTick((n) => n + 1);
  };
  const canEdit = Boolean(state?.canEdit) && kind !== "application";

  const form = (
    <ActionForm action={logOutcomeAction} className={inline ? "log-form" : "log-form"} onOk={() => { setOpen(false); setResultId(""); setWhen(""); setEditing(false); }}>
      <input ref={anchor} type="hidden" name="leadId" value={leadId} />
      <input type="hidden" name="channel" value={ch.base} />
      {ch.custom && <input type="hidden" name="channelLabel" value={ch.label} />}
      {picked && <input type="hidden" name="outcome" value={picked.base} />}
      {picked && kind !== "application" && <input type="hidden" name="resultLabel" value={picked.label} />}
      {picked?.id === "wa_replied" && <input type="hidden" name="reply" value="1" />}
      {!inline && (tel || digits || email) && (
        <div className="log-contact" aria-label="Contact now">
          {tel && <a className="chip sm" href={tel} onClick={() => { setChannel("call"); setResultId(""); }}><Phone size={15} aria-hidden />Call</a>}
          {digits && <OpenInWhatsApp digits={digits} className="chip sm" onOpen={() => { setChannel("whatsapp"); setResultId(""); }} label="WhatsApp" />}
          {email && <a className="chip sm" href={`mailto:${encodeURIComponent(email)}`} onClick={() => { setChannel("email"); setResultId(""); }}><Mail size={15} aria-hidden />Email</a>}
        </div>
      )}
      <ChipPick label="Channel" name="ch-pick" value={ch.id} max={editing ? 99 : 2} wrap={editing} onChange={(v) => { setChannel(v); setResultId(""); }}
        options={merged.channels.map((c) => ({ value: c.id, label: c.label }))}
        extra={editing ? (o) => <RemoveOpt id={o.value} label={o.label} onDone={update} /> : undefined} />
      {editing && <AddOpt kind="channel" onDone={update} />}
      <textarea name="notes" className="log-notes" maxLength={2000} rows={2} aria-label="What they said (optional)"
        placeholder={ch.base === "call" ? "What they said (optional)" : ch.base === "whatsapp" ? "Their reply (optional)" : "Their response (optional)"} />
      <ResultChips results={results} value={resultId} onPick={pick} editing={editing} onRemoved={update} />
      {editing && <AddOpt kind="result" channel={ch.id} onDone={update} />}
      {base === "callback_requested" && (
        <div className="log-cb">
          <label className="field"><span>Call back at</span>
            <input type="datetime-local" required min={cb.min} defaultValue={cb.def} onChange={(e) => setWhen(toIso(e.target.value))} /></label>
          <input type="hidden" name="nextAt" value={when || toIso(cb.def)} />
          <Submit className="chip primary">Save call-back</Submit>
        </div>
      )}
      <div className="log-foot">
        <span className="sub">{base === "callback_requested" ? "Pick the time, then save." : `Tap a result to save it. ${base === "converted" || base === "not_interested" || base === "dropped" ? `This closes the ${noun(kind)}.` : "The next follow-up is planned for you."}`}</span>
        {canEdit && (
          <button type="button" className="linkish log-edit" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>
            <Settings2 size={14} aria-hidden />{editing ? "Done" : "Edit options"}</button>
        )}
        {inline && <button type="button" className="chip sm" onClick={() => setOpen(false)}>Cancel</button>}
      </div>
    </ActionForm>
  );

  return (
    <>
      <div className={compact ? "acts row-acts" : "acts act-row"}>
        {!compact && tel && !disabled && <a className="chip" href={tel} onClick={() => launch("call")} aria-label={`Call ${name}`} title="Call"><Phone size={16} aria-hidden /><span className="lbl">Call</span></a>}
        {!compact && digits && !disabled && <OpenInWhatsApp digits={digits} onOpen={() => launch("whatsapp")} ariaLabel={`WhatsApp ${name}`} label="WhatsApp" />}
        {!disabled && <button type="button" className={`chip log-btn ${open && inline ? "" : "primary"}`} aria-expanded={inline ? open : undefined} onClick={() => (inline && open ? setOpen(false) : launch(channel))}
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

/** The results as small chips. Disabled while a tapped one is saving, so a second tap cannot log twice. */
function ResultChips({ results, value, onPick, editing, onRemoved }: {
  results: { id: string; label: string; base: Base }[]; value: string; onPick: (id: string) => void; editing: boolean; onRemoved: (o: LogOptions) => void;
}) {
  const { pending } = useFormStatus();
  return (
    <div className="opt xs" role="radiogroup" aria-label="Result">{results.map((x) => (
      <label key={x.id} className={editing ? "opt-edit" : undefined}>
        {/* onClick, not onChange: tapping the same result again after a failed save must try again. */}
        <input type="radio" name="result-pick" value={x.id} required checked={value === x.id} disabled={pending || editing} onChange={() => {}} onClick={() => onPick(x.id)} /><span>{x.label}</span>
        {editing && <RemoveOpt id={x.id} label={x.label} onDone={onRemoved} />}
      </label>
    ))}</div>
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

/** "+ Add": a new channel, or a new result for the current channel. What happens next is guessed from its name and can be changed. */
function AddOpt({ kind, channel, onDone }: { kind: "channel" | "result"; channel?: string; onDone: (o: LogOptions) => void }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [base, setBase] = useState<Base | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button type="button" className="chip sm add-opt" onClick={() => setOpen(true)}><Plus size={14} aria-hidden />Add {kind}</button>;
  const next = base ?? guessBase(label);
  const save = () => start(async () => {
    const r = kind === "channel" ? await addLogChannelAction(label) : await addLogResultAction({ label, base: next, channel: channel ?? null });
    if (!r.ok) { setErr(r.error); return; }
    onDone(r.options); setOpen(false); setLabel(""); setBase(null); setErr(null);
  });
  return (
    <div className="opt-add">
      <input type="text" value={label} autoFocus onChange={(e) => setLabel(e.target.value)} maxLength={kind === "channel" ? 30 : 40}
        placeholder={kind === "channel" ? "New channel, e.g. Instagram" : "New result, e.g. Sent price list"} aria-label={kind === "channel" ? "New channel name" : "New result name"}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (label.trim()) save(); } }} />
      {kind === "result" && (
        <select value={next} onChange={(e) => setBase(e.target.value as Base)} aria-label="Then">{BASES.map((b) => <option key={b} value={b}>Then: {BASE_LABEL[b]}</option>)}</select>
      )}
      <button type="button" className="chip sm primary" disabled={pending || !label.trim()} onClick={save}>{pending ? "Adding" : "Add"}</button>
      <button type="button" className="chip sm" onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
      {err && <span className="err" role="alert">{err}</span>}
    </div>
  );
}

const PRESETS = [["+4 h", 4], ["Tomorrow", 24], ["+48 h", 48]] as const;

export function RescheduleButton({ leadId, name, disabled, label = "Reschedule", iconOnly }: { leadId: string; name: string; disabled?: boolean; label?: string; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [iso, setIso] = useState("");
  if (disabled) return null;
  return (
    <>
      <button type="button" className="chip" onClick={() => setOpen(true)} aria-label={`${label} ${name}`} title={label}><Clock size={16} aria-hidden />{iconOnly ? null : <span className="lbl">{label}</span>}</button>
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
