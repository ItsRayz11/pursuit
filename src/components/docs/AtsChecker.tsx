"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { atsAction } from "@/app/(app)/documents/actions";
import type { AtsResult } from "@/lib/career/prompts";
import { AtsView } from "./AtsView";

export function AtsChecker() {
  const [pending, start] = useTransition();
  const [ats, setAts] = useState<AtsResult | null>(null);
  const [err, setErr] = useState<{ msg: string; key?: boolean } | null>(null);
  return (
    <div className="docgrid">
      <form className="panel glass" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setErr(null);
        start(async () => {
          const r = await atsAction(String(f.get("resume")), String(f.get("jd")));
          if (r.ok) setAts(r.ats); else setErr({ msg: r.error, key: r.needsKey });
        });
      }}>
        <label className="field"><span>Resume text</span><textarea name="resume" rows={10} required maxLength={12000} /></label>
        <label className="field"><span>Job description</span><textarea name="jd" rows={8} required maxLength={8000} /></label>
        <button className="btn" disabled={pending}>{pending ? "Checking" : "Check match"}</button>
        {err && <p className="err" role="alert">{err.msg} {err.key && <Link href="/settings#keys">Add a key</Link>}</p>}
      </form>
      <section className="panel glass" aria-live="polite">{ats ? <AtsView ats={ats} /> : <p className="sub">{pending ? "Reading both texts." : "The score and the missing keywords appear here."}</p>}</section>
    </div>
  );
}
