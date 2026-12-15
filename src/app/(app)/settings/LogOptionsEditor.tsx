"use client";
import { useState, useTransition } from "react";
import { Plus, RotateCcw, X } from "lucide-react";
import { BASES, BASE_LABEL, mergeOptions, resultsFor, type Base, type LogOptions } from "@/lib/log-options";
import { forgetLogOptions } from "@/components/FollowUpActions";
import { addLogChannelAction, addLogResultAction, removeLogOptionAction, resetLogOptionsAction } from "../log-options-actions";

/** Settings > Log results: the channels and, per channel, the results that Log result offers. Also editable from the sheet itself. */
export function LogOptionsEditor({ initial, canEdit }: { initial: LogOptions; canEdit: boolean }) {
  const [o, setO] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [newCh, setNewCh] = useState("");
  const [res, setRes] = useState<{ label: string; base: Base; channel: string }>({ label: "", base: "reached", channel: "" });
  const m = mergeOptions(o);
  const run = (f: () => Promise<{ ok: true; options: LogOptions } | { ok: false; error: string }>, after?: () => void) => start(async () => {
    const r = await f();
    if (!r.ok) { setErr(r.error); return; }
    setErr(null); setO(r.options); forgetLogOptions(); after?.();
  });
  const chip = (id: string, label: string, title?: string) => (
    <span key={id} className="pill lo-chip" title={title}>{label}
      {canEdit && <button type="button" className="lo-x" disabled={pending} aria-label={`Remove ${label}`} onClick={() => run(() => removeLogOptionAction(id))}><X size={12} aria-hidden /></button>}
    </span>
  );
  return (
    <div className="lo">
      <div className="lo-block">
        <h3>Channels</h3>
        <div className="lo-chips">{m.channels.map((c) => chip(c.id, c.label))}</div>
        {canEdit && (
          <div className="lo-add">
            <input type="text" value={newCh} onChange={(e) => setNewCh(e.target.value)} maxLength={30} placeholder="New channel, e.g. LinkedIn, Visit, Telegram" aria-label="New channel" />
            <button type="button" className="chip sm primary" disabled={pending || !newCh.trim()} onClick={() => run(() => addLogChannelAction(newCh), () => setNewCh(""))}><Plus size={14} aria-hidden />Add channel</button>
          </div>
        )}
      </div>
      <div className="lo-block">
        <h3>Results per channel</h3>
        <div className="tblwrap"><table>
          <thead><tr><th>Channel</th><th>Results offered</th></tr></thead>
          <tbody>{m.channels.map((c) => (
            <tr key={c.id}><td><b>{c.label}</b></td><td><div className="lo-chips">{resultsFor(m.results, c.id).map((x) => chip(x.id, x.label, `Counts as: ${BASE_LABEL[x.base]}`))}</div></td></tr>
          ))}</tbody>
        </table></div>
        {canEdit && (
          <div className="lo-add">
            <input type="text" value={res.label} onChange={(e) => setRes({ ...res, label: e.target.value })} maxLength={40} placeholder="New result, e.g. Asked for price list" aria-label="New result" />
            <select value={res.base} onChange={(e) => setRes({ ...res, base: e.target.value as Base })} aria-label="Counts as">{BASES.map((b) => <option key={b} value={b}>Counts as: {BASE_LABEL[b]}</option>)}</select>
            <select value={res.channel} onChange={(e) => setRes({ ...res, channel: e.target.value })} aria-label="For channel"><option value="">Every channel</option>{m.channels.map((c) => <option key={c.id} value={c.id}>{c.label} only</option>)}</select>
            <button type="button" className="chip sm primary" disabled={pending || !res.label.trim()} onClick={() => run(() => addLogResultAction({ label: res.label, base: res.base, channel: res.channel || null }), () => setRes({ ...res, label: "" }))}><Plus size={14} aria-hidden />Add result</button>
          </div>
        )}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {canEdit && <button type="button" className="chip sm lo-reset" disabled={pending} onClick={() => run(() => resetLogOptionsAction())}><RotateCcw size={14} aria-hidden />Restore the defaults</button>}
    </div>
  );
}
