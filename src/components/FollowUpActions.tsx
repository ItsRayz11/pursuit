"use client";
import { useEffect, useState } from "react";
import { Phone, ClipboardCheck, Clock } from "lucide-react";
import { OpenInWhatsApp } from "@/components/followup/OpenInWhatsApp";
import { ActionForm, Submit } from "@/components/ActionForm";
import { assignAction, logOutcomeAction, scheduleAction } from "@/app/(app)/actions";
import { normalizePhone, telHref } from "@/lib/phone";
import { noun, resultOptions, type Kind } from "@/lib/labels";

const CHANNELS = [["call", "Call"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["sms", "SMS"], ["other", "Other"]] as const;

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

/** Call / WhatsApp shortcuts plus the result form. Opening a link is never treated as proof of contact.
 * In lists the form opens as a sheet; on the lead itself (`inline`) it opens in place, under the buttons. */
export function QuickActions({ leadId, name, phone, disabled, compact, kind = "client", inline, children }: {
  leadId: string; name: string; phone: string | null; disabled?: boolean; compact?: boolean; kind?: Kind; inline?: boolean; children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<string>("call");
  const [outcome, setOutcome] = useState<string>("");
  const [when, setWhen] = useState("");
  const [cb, setCb] = useState({ min: "", def: "" });
  const digits = normalizePhone(phone), tel = telHref(phone);
  const launch = (c: string) => {
    const now = Date.now();
    setCb({ min: localInput(new Date(now)), def: localInput(new Date(now + 86400000)) });
    setChannel(c); setOpen(true);
  };

  const form = (
    <ActionForm action={logOutcomeAction} className={inline ? "log-form" : "panel"} onOk={() => { setOpen(false); setOutcome(""); }}>
      <input type="hidden" name="leadId" value={leadId} />
      <div className="log-row"><span className="label">Channel</span>
        <div className="opt sm" role="radiogroup" aria-label="Channel">{CHANNELS.map(([v, l]) => <label key={v}><input type="radio" name="channel" value={v} checked={channel === v} onChange={() => setChannel(v)} /><span>{l}</span></label>)}</div></div>
      <div className="log-row"><span className="label">Result</span>
        <div className="opt sm" role="radiogroup" aria-label="Result">{resultOptions(kind).map(([v, l]) => <label key={v}><input type="radio" name="outcome" value={v} required checked={outcome === v} onChange={() => setOutcome(v)} /><span>{l}</span></label>)}</div></div>
      {outcome === "callback_requested" && (
        <label className="field"><span>Call back at</span>
          <input type="datetime-local" required min={cb.min} defaultValue={cb.def} onChange={(e) => setWhen(toIso(e.target.value))} />
          <input type="hidden" name="nextAt" value={when || toIso(cb.def)} /></label>
      )}
      <label className="log-row"><span className="label">Notes (optional)</span><textarea name="notes" maxLength={2000} rows={2} /></label>
      <div className="log-foot">
        <span className="sub">{outcome === "no_answer" ? `Stays open; a retry is scheduled.` : outcome === "converted" || outcome === "not_interested" || outcome === "dropped" ? `This closes the ${noun(kind)}.` : "The next follow-up is scheduled for you."}</span>
        {inline && <button type="button" className="chip" onClick={() => setOpen(false)}>Cancel</button>}
        <Submit className="chip primary">Save result</Submit>
      </div>
    </ActionForm>
  );

  return (
    <>
      <div className={compact ? "acts row-acts" : "acts"}>
        {tel && !disabled && <a className="chip" href={tel} onClick={() => launch("call")} aria-label={`Call ${name}`}><Phone size={16} />{compact ? "" : "Call"}</a>}
        {digits && !disabled && <OpenInWhatsApp digits={digits} onOpen={() => launch("whatsapp")} ariaLabel={`WhatsApp ${name}`} label="WhatsApp" iconOnly={compact} />}
        {!disabled && <button type="button" className={`chip ${open && inline ? "" : "primary"}`} aria-expanded={inline ? open : undefined} onClick={() => (inline && open ? setOpen(false) : launch(channel))}
          aria-label={compact ? `Log result: ${name}` : undefined} title={compact ? "Log result" : undefined}><ClipboardCheck size={16} aria-hidden />{compact ? null : "Log result"}</button>}
        {children}
      </div>
      {open && inline && (
        <div className="log-inline" role="region" aria-label={`Log result for ${name}`}>
          <p className="sub">Log what actually happened.</p>
          {form}
        </div>
      )}
      {open && !inline && (
        <Sheet title={`Log result: ${name}`} onClose={() => setOpen(false)}>
          <p className="sub">Log what actually happened.</p>
          {form}
        </Sheet>
      )}
    </>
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
