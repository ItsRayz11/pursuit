"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Mail, RefreshCw, Sparkles } from "lucide-react";
import { aiDraftAction } from "@/app/(app)/documents/actions";
import { Sheet } from "@/components/FollowUpActions";
import { CopyButton } from "@/components/CopyButton";
import { OpenInWhatsApp } from "@/components/followup/OpenInWhatsApp";
import { normalizePhone } from "@/lib/phone";
import { OUTREACH_CHANNELS, OUTREACH_LABEL, type OutreachChannel } from "@/lib/workspace-settings-shared";

/**
 * "AI draft" in place: writes a first message or a follow-up for this lead (using the workspace knowledge base), and lets the
 * person edit, copy, or open it in WhatsApp or their email app, without going to Documents.
 */
export function AiDraftButton({ leadId, name, phone, email, channel = "whatsapp", iconOnly = false, className = "chip" }: {
  leadId: string; name: string; phone?: string | null; email?: string | null; channel?: string; iconOnly?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-label={iconOnly ? `AI draft for ${name}` : undefined} title={iconOnly ? "AI draft" : undefined}>
        <Sparkles size={16} aria-hidden />{iconOnly ? null : "AI draft"}
      </button>
      {open && <AiDraftSheet leadId={leadId} name={name} phone={phone ?? null} email={email ?? null} first={OUTREACH_CHANNELS.includes(channel as OutreachChannel) ? (channel as OutreachChannel) : "whatsapp"} onClose={() => setOpen(false)} />}
    </>
  );
}

function AiDraftSheet({ leadId, name, phone, email, first, onClose }: { leadId: string; name: string; phone: string | null; email: string | null; first: OutreachChannel; onClose: () => void }) {
  const [channel, setChannel] = useState<OutreachChannel>(first);
  const [mode, setMode] = useState<"auto" | "first" | "followup">("auto");
  const [text, setText] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [kindNote, setKindNote] = useState<string | null>(null);
  const [err, setErr] = useState<{ text: string; key?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const digits = normalizePhone(phone);
  const write = () => start(async () => {
    setErr(null);
    const r = await aiDraftAction(leadId, channel, mode);
    if (!r.ok) { setErr({ text: r.error, key: r.needsKey }); return; }
    setText(r.text); setSubject(r.subject); setKindNote(r.followUp ? "Follow-up (they were contacted before)" : "First message");
  });
  const mail = email ? `mailto:${encodeURIComponent(email)}?${new URLSearchParams({ ...(subject ? { subject } : {}), body: text }).toString().replace(/\+/g, "%20")}` : null;
  return (
    <Sheet title={`AI draft: ${name}`} onClose={onClose}>
      <div className="ai-draft">
        <div className="log-row"><span className="label">Channel</span>
          <div className="opt sm" role="radiogroup" aria-label="Channel">{OUTREACH_CHANNELS.map((v) => (
            <label key={v}><input type="radio" name="ai-ch" value={v} checked={channel === v} onChange={() => setChannel(v)} /><span>{OUTREACH_LABEL[v]}</span></label>
          ))}</div></div>
        <div className="log-row"><span className="label">Message</span>
          <div className="opt sm" role="radiogroup" aria-label="Message type">{([["auto", "Pick for me"], ["first", "First message"], ["followup", "Follow-up"]] as const).map(([v, l]) => (
            <label key={v}><input type="radio" name="ai-mode" value={v} checked={mode === v} onChange={() => setMode(v)} /><span>{l}</span></label>
          ))}</div></div>
        <div className="acts">
          <button type="button" className="chip primary" onClick={write} disabled={pending} aria-busy={pending}>
            {text ? <RefreshCw size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}{pending ? "Writing" : text ? "Write again" : "Write draft"}
          </button>
          {kindNote && !pending && <span className="sub">{kindNote}</span>}
        </div>
        {err && <p className="err" role="alert">{err.text}{err.key && <> <Link href="/settings#keys">Add an AI key</Link>.</>}</p>}
        {text && (
          <>
            {subject && <label className="field"><span>Subject</span><input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>}
            <label className="field"><span>Draft (edit before sending)</span><textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} maxLength={4000} /></label>
            <div className="acts">
              <CopyButton text={subject ? `Subject: ${subject}\n\n${text}` : text} className="primary" />
              {digits && <OpenInWhatsApp digits={digits} text={text} label="Open in WhatsApp" />}
              {mail && <a className="chip" href={mail}><Mail size={16} aria-hidden />Open in email</a>}
            </div>
            <p className="sub">Saved in Documents too. Log the result after you send it.</p>
          </>
        )}
      </div>
    </Sheet>
  );
}
