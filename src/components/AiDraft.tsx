"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Mail, RefreshCw, Sparkles } from "lucide-react";
import { aiDraftAction } from "@/app/(app)/documents/actions";
import { Sheet } from "@/components/FollowUpActions";
import { CopyButton } from "@/components/CopyButton";
import { OpenInWhatsApp } from "@/components/followup/OpenInWhatsApp";
import { normalizePhone } from "@/lib/phone";
import { ChipPick } from "@/components/ChipPick";
import { OUTREACH_CHANNELS, OUTREACH_LABEL, type OutreachChannel } from "@/lib/workspace-settings-shared";

/**
 * "AI draft" in place: writes a first message or a follow-up for this lead (using the workspace knowledge base), and lets the
 * person edit, copy, or open it in WhatsApp or their email app, without going to Documents.
 */
export function AiDraftButton({ leadId, name, phone, email, channel = "whatsapp", iconOnly = false, className = "chip", card = false }: {
  leadId: string; name: string; phone?: string | null; email?: string | null; channel?: string; iconOnly?: boolean; className?: string;
  /** Card leads: a WhatsApp draft comes from the follow-up writer, which picks first message or follow-up itself. */
  card?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-label={iconOnly ? `AI draft for ${name}` : undefined} title="AI draft">
        <Sparkles size={16} aria-hidden />{iconOnly ? null : <span className="lbl">AI draft</span>}
      </button>
      {open && <AiDraftSheet leadId={leadId} name={name} phone={phone ?? null} email={email ?? null} card={card} first={OUTREACH_CHANNELS.includes(channel as OutreachChannel) ? (channel as OutreachChannel) : "whatsapp"} onClose={() => setOpen(false)} />}
    </>
  );
}

/** WhatsApp first: it is the channel used most. The rest sit in "More" so the row stays one line on a phone. */
const CHANNEL_ORDER: OutreachChannel[] = ["whatsapp", "linkedin", "email", "telegram", "x"];
const MODES = [["auto", "Pick for me"], ["first", "First message"], ["followup", "Follow-up"]] as const;

function AiDraftSheet({ leadId, name, phone, email, first, card, onClose }: { leadId: string; name: string; phone: string | null; email: string | null; first: OutreachChannel; card: boolean; onClose: () => void }) {
  const [channel, setChannel] = useState<OutreachChannel>(first);
  const [mode, setMode] = useState<"auto" | "first" | "followup">("auto");
  const [text, setText] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [kindNote, setKindNote] = useState<string | null>(null);
  const [err, setErr] = useState<{ text: string; key?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const digits = normalizePhone(phone);
  const engine = card && channel === "whatsapp"; // the follow-up writer chooses first message or follow-up by itself
  const write = () => start(async () => {
    setErr(null);
    const r = await aiDraftAction(leadId, channel, engine ? "auto" : mode);
    if (!r.ok) { setErr({ text: r.error, key: r.needsKey }); return; }
    setText(r.text); setSubject(r.subject); setKindNote(engine ? null : r.followUp ? "Follow-up" : "First message");
  });
  const mail = channel === "email" && email ? `mailto:${encodeURIComponent(email)}?${new URLSearchParams({ ...(subject ? { subject } : {}), body: text }).toString().replace(/\+/g, "%20")}` : null;
  const rows = Math.min(12, Math.max(4, text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 40)), 0)));
  return (
    <Sheet title={`AI draft: ${name}`} onClose={onClose}>
      <div className="ai-draft">
        <ChipPick label="Channel" name="ai-ch" value={channel} onChange={(v) => setChannel(v as OutreachChannel)}
          options={CHANNEL_ORDER.map((v) => ({ value: v, label: OUTREACH_LABEL[v] }))} />
        <div className="draft-go">
          {!engine && (
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Message type">
              {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )}
          <button type="button" className="chip primary" onClick={write} disabled={pending} aria-busy={pending}>
            {text ? <RefreshCw size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}{pending ? "Writing" : text ? "Write again" : "Write draft"}
          </button>
          {kindNote && !pending && <span className="sub">{kindNote}</span>}
        </div>
        {err && <p className="err" role="alert">{err.text}{err.key && <> <Link href="/settings#keys">Add an AI key</Link>.</>}</p>}
        {text && (
          <>
            {subject && <label className="field"><span>Subject</span><input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>}
            <label className="field"><span>Draft (edit before sending)</span><textarea value={text} onChange={(e) => setText(e.target.value)} rows={rows} maxLength={4000} /></label>
            <div className="acts">
              <CopyButton text={subject ? `Subject: ${subject}\n\n${text}` : text} className="primary" />
              {channel === "whatsapp" && digits && <OpenInWhatsApp digits={digits} text={text} label="Open in WhatsApp" />}
              {mail && <a className="chip" href={mail}><Mail size={16} aria-hidden />Open in email</a>}
            </div>
            <p className="sub">Log the result after you send it.</p>
          </>
        )}
      </div>
    </Sheet>
  );
}
