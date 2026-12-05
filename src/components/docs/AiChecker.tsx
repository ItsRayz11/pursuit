"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { ScanText } from "lucide-react";
import { aiCheckAction } from "@/app/(app)/documents/extra-actions";
import type { AiCheck } from "@/lib/career/extras";

const tone = (s: number) => (s >= 60 ? "crit" : s >= 40 ? "warn" : "ok");

/** Paste text, get a 0-100 "reads as AI" score, the phrases behind it and specific fixes. */
export function AiChecker({ initial }: { initial: string }) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<AiCheck | null>(null);
  const [err, setErr] = useState<{ text: string; key?: boolean } | null>(null);
  return (
    <div className="docgrid">
      <form className="panel glass" aria-busy={pending} onSubmit={(e) => {
        e.preventDefault();
        const text = String(new FormData(e.currentTarget).get("text") ?? "");
        setErr(null);
        start(async () => {
          const r = await aiCheckAction(text);
          if (r.ok) setRes(r.result); else { setRes(null); setErr({ text: r.error, key: r.needsKey }); }
        });
      }}>
        <h2>Text to check</h2>
        <label className="field"><span className="sr">Text</span><textarea name="text" rows={14} maxLength={12000} defaultValue={initial} placeholder="Paste a cover letter, CV section, proposal or message" required /></label>
        <button className="btn" disabled={pending}><ScanText size={16} aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }} />{pending ? "Checking" : "Check"}</button>
        {err && <p className="err" role="alert">{err.text} {err.key && <Link href="/settings#keys">Add a key</Link>}</p>}
      </form>
      <section className="panel glass" aria-live="polite">
        {!res ? <p className="sub">{pending ? "Reading the text." : "The result appears here. It judges style only: it cannot prove who wrote something."}</p> : (
          <div style={{ display: "grid", gap: 12 }}>
            <div className="panel-head"><h2>{res.verdict}</h2><span className={`pill ${tone(res.score)}`}><b className="num">{res.score}</b> / 100 reads as AI</span></div>
            {res.summary && <p style={{ margin: 0 }}>{res.summary}</p>}
            {res.flagged.length > 0 && (<div><h3 className="sub">Phrases that give it away</h3><div className="chips">{res.flagged.map((p) => <span key={p} className="pill warn">{p}</span>)}</div></div>)}
            {res.suggestions.length > 0 && (<div><h3 className="sub">How to make it sound like you</h3><ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>{res.suggestions.map((s) => <li key={s}>{s}</li>)}</ul></div>)}
          </div>
        )}
      </section>
    </div>
  );
}
