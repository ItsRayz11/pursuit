"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import { generateAction, type GenResult } from "@/app/(app)/documents/actions";
import { TONES } from "@/lib/career/prompts";
import { PROMPT_TEMPLATES, usableInWriter } from "@/lib/career/templates";
import { AtsView } from "./AtsView";
import { DocTools } from "./DocTools";

type Target = { title: string; company: string; hasDescription: boolean } | null;

/** Apply kit (CV, cover letter, ATS check) for Work mode, or an outreach draft for a client lead. */
export function Generator({ mode, jobId, leadId, target, template = "" }: { mode: "career" | "outreach"; jobId: string; leadId: string; target: Target; template?: string }) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<GenResult | null>(null);
  const [tab, setTab] = useState(0);
  const tpl = PROMPT_TEMPLATES.find((x) => x.id === template && usableInWriter(x));
  const tplTone = tpl?.tone;
  const startTone = TONES.some(([v]) => v === tplTone) ? tplTone : "professional";
  const [kind, setKind] = useState("apply_kit");
  const [style, setStyle] = useState(tpl?.id ?? "");
  const styleCat = PROMPT_TEMPLATES.find((x) => x.id === style)?.category;
  const styleUnused = (styleCat === "resume" && kind === "cover_letter") || (styleCat === "cover_letter" && kind === "cv");

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setRes(null);
    start(async () => { const r = await generateAction(fd); setRes(r); setTab(0); });
  }

  return (
    <div className="docgrid">
      <form className="panel glass" onSubmit={submit} aria-busy={pending}>
        <input type="hidden" name="jobId" value={jobId} />
        <input type="hidden" name="leadId" value={leadId} />
        {mode === "outreach" ? (
          <>
            <h2>Message</h2>
            <input type="hidden" name="kind" value="outreach" />
            {target && <p className="sub">To {target.company}{target.title ? `, about: ${target.title}` : ""}</p>}
            <label className="field"><span>Channel</span>
              <select name="channel" defaultValue="email"><option value="email">Email</option><option value="linkedin">LinkedIn</option><option value="telegram">Telegram</option><option value="x">X (Twitter)</option></select>
            </label>
          </>
        ) : (
          <>
            <h2>What to write</h2>
            <fieldset className="opt" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="sr">Document</legend>
              {[["apply_kit", "Apply kit (CV + cover letter + ATS)"], ["cv", "CV only"], ["cover_letter", "Cover letter only"]].map(([v, l], i) => (
                <label key={v}><input type="radio" name="kind" value={v} defaultChecked={i === 0} onChange={() => setKind(v)} /><span>{l}</span></label>
              ))}
            </fieldset>
            <label className="field"><span>Tone</span>
              <select name="tone" defaultValue={startTone}>{TONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </label>
            <label className="field"><span>Style (optional)</span>
              <select name="template" defaultValue={tpl?.id ?? ""} onChange={(e) => setStyle(e.target.value)}>
                <option value="">None</option>
                {PROMPT_TEMPLATES.filter(usableInWriter).map((x) => <option key={x.id} value={x.id}>{x.name}: {x.description}</option>)}
              </select>
              <small className="sub">From the <Link href="/documents/prompts">prompt library</Link>. Resume styles shape the CV, cover-letter styles the letter.</small>
              {styleUnused && <small className="err" role="status">This style is for {styleCat === "resume" ? "a CV" : "a cover letter"}, so it will not change the {kind === "cv" ? "CV" : "cover letter"}. Pick a matching style or Apply kit.</small>}
            </label>
            {target ? (
              <p className="sub">Tailored to <b>{target.title || "this role"}</b>{target.company ? ` at ${target.company}` : ""}.{!target.hasDescription && " The post has no full description; paste it below for a better match and the ATS check."}</p>
            ) : <p className="sub">No job selected. Add the target role below, or open a job and use Apply kit from there.</p>}
            {(!target || !target.hasDescription) && (
              <>
                {!target && <div className="grid2" style={{ gap: 10 }}>
                  <label className="field"><span>Job title</span><input type="text" name="title" maxLength={200} /></label>
                  <label className="field"><span>Company</span><input type="text" name="company" maxLength={200} /></label>
                </div>}
                <label className="field"><span>Job description (optional)</span><textarea name="description" rows={6} maxLength={8000} placeholder="Paste the job description" /></label>
              </>
            )}
          </>
        )}
        <button className="btn" disabled={pending}><Sparkles size={16} aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }} />{pending ? "Writing. This takes up to a minute." : "Generate"}</button>
        {res && !res.ok && <p className="err" role="alert">{res.error} {res.needsKey && <Link href="/settings#keys">Add a key</Link>}</p>}
      </form>

      <section className="panel glass" aria-live="polite">
        {!res?.ok ? <p className="sub">{pending ? "Writing your documents." : "The result appears here. Everything is saved to Documents, where you can copy or download it."}</p> : (
          <>
            {res.docs.length > 1 && (
              <div className="seg" role="tablist">{res.docs.map((d, i) => (
                <button key={d.id} type="button" role="tab" aria-selected={tab === i} className={tab === i ? "on" : ""} onClick={() => setTab(i)}>{d.kind === "cv" ? "CV" : d.kind === "cover_letter" ? "Cover letter" : d.kind === "ats_report" ? "ATS check" : "Draft"}</button>
              ))}</div>
            )}
            {res.note && <p className="note-warn">{res.note}</p>}
            {res.docs[tab]?.kind === "ats_report" && res.ats ? <AtsView ats={res.ats} /> : res.docs[tab] && (
              <>
                <DocTools id={res.docs[tab].id} title={res.docs[tab].title} content={res.docs[tab].content} />
                <div className="docout">{res.docs[tab].content}</div>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
