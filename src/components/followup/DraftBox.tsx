"use client";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { MessageCircle, Mic, RefreshCw, Send } from "lucide-react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { CopyButton } from "@/components/CopyButton";
import { nearlySame } from "@/lib/followup/similar";
import { draftAction, sendNowAction, sentAction } from "@/app/(app)/leads/followup-actions";
import type { SendInfo } from "@/lib/whatsapp/send";
import { TemplateSend } from "./TemplateSend";
import { Warn } from "@/components/Warn";

/** The message that was opened in WhatsApp and not answered for yet. Kept for this tab, because a phone may reload the page on return. */
function useOpened(leadId: string) {
  const key = `wa-open:${leadId}`;
  const value = useSyncExternalStore(
    (cb) => { window.addEventListener("wa-open", cb); return () => window.removeEventListener("wa-open", cb); },
    () => { try { return sessionStorage.getItem(key); } catch { return null; } },
    () => null,
  );
  const set = (v: string | null) => {
    try { if (v === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, v); } catch { /* storage blocked: the question is simply not asked */ }
    window.dispatchEvent(new Event("wa-open"));
  };
  return [value, set] as const;
}

/** One message to check, change and send. Opening WhatsApp proves nothing, so the person is asked afterwards whether it went out. */
export function DraftBox({ leadId, name, recent, digits, draft, canDraft, autoDraft = false, send = null }: {
  /** Set when this person's WhatsApp number is connected: one-click sending through Meta. */
  send?: SendInfo | null;
  /** Write the first draft as soon as this shows (the send queue), so the person only has to read and send. */
  autoDraft?: boolean;
  /** What this person sent to other leads lately. */
  recent: { text: string; name: string }[];
  leadId: string; name: string; digits: string | null; canDraft: boolean;
  draft: { id: string; text: string; angle: string | null; voice: string | null; needsAnswer: string | null } | null;
}) {
  const [text, setText] = useState(draft?.text ?? "");
  const [own, setOwn] = useState(false);
  const [opened, setOpened] = useOpened(leadId);
  const [notice, setNotice] = useState<string | null>(null);
  const hid = <input type="hidden" name="leadId" value={leadId} />;
  const ready = text.trim();
  const [drafting, startDraft] = useTransition();
  const [autoErr, setAutoErr] = useState<string | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!autoDraft || draft || !canDraft || asked.current) return;
    asked.current = true;
    const fd = new FormData(); fd.set("leadId", leadId);
    startDraft(async () => { const r = await draftAction({}, fd); if (r?.error) setAutoErr(r.error); });
  }, [autoDraft, draft, canDraft, leadId]);

  if (opened !== null) return (
    <ActionForm action={sentAction} className="panel-in" onOk={() => { setOpened(null); setOwn(false); }}>
      {hid}<input type="hidden" name="draftId" value={draft?.id ?? ""} />
      <label className="field"><span>Did you send this? If you changed it in WhatsApp, change it here too.</span>
        <textarea name="text" rows={3} defaultValue={opened} maxLength={2000} required /></label>
      <div className="acts">
        <Submit className="chip primary">Yes, sent</Submit>
        <button type="button" className="chip" onClick={() => { setText(opened); setOwn(true); setOpened(null); }}>Not sent</button>
      </div>
    </ActionForm>
  );

  const writing = Boolean(draft) || own;
  // Sending from Pursuit: only inside the 24 hours, with a message written and today's limit not reached.
  const direct = Boolean(send?.window && send.left > 0 && ready);
  const twin = writing && ready ? recent.find((r) => nearlySame({ text: ready, name }, r)) : undefined;
  return (
    <div className="panel-in">
      {notice && <p className="ok-msg" role="status">{notice}</p>}
      {drafting && <p className="sub" role="status">Writing a message…</p>}
      {autoErr && <p className="err" role="alert">{autoErr}</p>}
      {draft?.needsAnswer && <p className="jreview" role="note"><b>They asked something the offer facts do not cover:</b> {draft.needsAnswer} Add the answer yourself.</p>}
      {writing && (
        <label className="field"><span>{draft?.angle ? `Message: ${draft.angle}` : "Message"}</span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} /></label>
      )}
      {twin && <Warn why="Sending the same text to many people can get your number reported.">Almost the same as your message to {twin.name}. Reword it.</Warn>}
      <div className="acts">
        {writing && digits && direct && (
          <ActionForm action={sendNowAction} onOk={(r) => { setOwn(false); setText(""); setNotice(r.message ?? "Sent from your WhatsApp number."); }}>
            {hid}<input type="hidden" name="draftId" value={draft?.id ?? ""} /><input type="hidden" name="text" value={ready} />
            <Submit className="chip primary" pendingText="Sending"><Send size={16} aria-hidden />Send now</Submit>
          </ActionForm>
        )}
        {writing && digits && (
          <a className={direct ? "chip" : "chip primary"} aria-disabled={!ready} href={ready ? `https://wa.me/${digits}?text=${encodeURIComponent(ready)}` : undefined} target="_blank" rel="noopener noreferrer" onClick={() => { if (ready) setOpened(ready); }}>
            <MessageCircle size={16} aria-hidden />{direct ? "Open in WhatsApp" : "Send in WhatsApp"}
          </a>
        )}
        {writing && !digits && <><CopyButton text={text} /><button type="button" className="chip" disabled={!ready} onClick={() => setOpened(ready)}>I sent it</button></>}
        {canDraft && (
          <ActionForm action={draftAction}>{hid}
            <Submit className={draft ? "chip" : "chip primary"} pendingText="Writing">{draft ? <><RefreshCw size={16} aria-hidden />Another angle</> : "Write a message"}</Submit>
          </ActionForm>
        )}
        {!writing && <button type="button" className="chip" onClick={() => setOwn(true)}>Write it myself</button>}
      </div>
      {writing && !digits && <p className="sub">No phone number. Add one under Details.</p>}
      {send && digits && send.left <= 0 && <p className="sub">You used all {send.cap} of today’s messages from Pursuit. Open in WhatsApp still works.</p>}
      {send?.window && digits && send.left > 0 && <p className="sub">Send now goes from your number through Meta, which bills each message. {send.left} of {send.cap} left today.</p>}
      {send && !send.window && digits && send.left > 0 && <TemplateSend key={send.templates.map((x) => `${x.name}:${x.language}:${x.params}`).join("|")} leadId={leadId} send={send} />}
      {draft?.voice && (
        <details className="reveal"><summary><Mic size={16} aria-hidden />Record it yourself</summary>
          <p>{draft.voice}</p>
          <div className="acts"><button type="button" className="chip" onClick={() => setOpened(draft.voice!)}>I sent the voice note</button></div>
        </details>
      )}
    </div>
  );
}
