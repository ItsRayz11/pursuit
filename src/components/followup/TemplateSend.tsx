"use client";
import { useState } from "react";
import { ActionForm, Submit } from "@/components/ActionForm";
import { sendNowAction } from "@/app/(app)/leads/followup-actions";
import type { SendInfo } from "@/lib/whatsapp/send";

/** Outside the 24 hours Meta only delivers approved templates: pick one, fill its blanks, check the preview, send. */
export function TemplateSend({ leadId, send }: { leadId: string; send: SendInfo }) {
  const [pick, setPick] = useState(0);
  const t = send.templates[pick] ?? send.templates[0];
  const [vals, setVals] = useState<string[]>(() => Array.from({ length: t?.params ?? 0 }, (_, k) => (k === 0 ? send.firstName : "")));
  if (!send.templates.length) return <p className="sub">More than 24 hours since they wrote. To send from Pursuit, an admin adds an approved template under Settings, WhatsApp.</p>;
  const choose = (k: number) => { setPick(k); setVals(Array.from({ length: send.templates[k].params }, (_, j) => (j === 0 ? send.firstName : ""))); };
  if (vals.length !== t.params) return null; // the list changed under us; DraftBox remounts this with a fresh key
  const preview = t.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, k) => vals[Number(k) - 1] || `{{${k}}}`);
  return (
    <ActionForm action={sendNowAction} className="panel-in">
      <input type="hidden" name="leadId" value={leadId} />
      <input type="hidden" name="tname" value={t.name} /><input type="hidden" name="tlang" value={t.language} />
      <div className="fbar fbar-lt">
        <label className="field"><span>Template</span>
          <select value={pick} onChange={(e) => choose(Number(e.target.value))}>{send.templates.map((x, k) => <option key={`${x.name}-${x.language}`} value={k}>{x.name} ({x.language})</option>)}</select></label>
        {vals.map((v, k) => (
          <label key={k} className="field"><span>Blank {k + 1}</span>
            <input type="text" name={`p${k + 1}`} value={v} maxLength={200} required onChange={(e) => setVals(vals.map((x, j) => (j === k ? e.target.value : x)))} /></label>
        ))}
      </div>
      <p className="prose chat">{preview}</p>
      <div className="acts"><Submit className="chip primary" pendingText="Sending">Send template</Submit>
        <span className="sub">{send.left} of {send.cap} left today · Meta bills each one</span></div>
    </ActionForm>
  );
}
