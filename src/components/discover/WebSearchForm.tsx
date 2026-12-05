"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Search } from "lucide-react";
import { runSearchAction } from "@/app/(app)/discover/search/actions";

export type SourceOption = { id: string; label: string; what: string; ready: boolean; why?: string };

/** Keywords, location and sources for one web search. Sources that need a key the workspace has not added are disabled. */
export function WebSearchForm({ sources, defaults }: { sources: SourceOption[]; defaults: { keywords: string; location: string } }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <form className="panel glass" aria-busy={pending} style={{ display: "grid", gap: 12 }} onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      setErr(null);
      start(async () => {
        const r = await runSearchAction(fd);
        if (r.ok) router.push(`/discover/search?run=${r.runId}`); else setErr(r.error);
      });
    }}>
      <div className="grid2" style={{ gap: 10 }}>
        <label className="field"><span>Keywords, comma separated</span>
          <input type="text" name="keywords" defaultValue={defaults.keywords} maxLength={600} placeholder="crypto exchange, dental clinic, DAO tooling" />
        </label>
        <label className="field"><span>Location (optional)</span>
          <input type="text" name="location" defaultValue={defaults.location} maxLength={120} placeholder="Dubai, Karachi, remote" />
        </label>
      </div>
      <label className="field"><span>Leave out results mentioning (optional)</span><input type="text" name="exclude" maxLength={300} placeholder="hiring, job" /></label>
      <fieldset className="opt" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="sub" style={{ marginBottom: 6 }}>Sources</legend>
        {sources.map((s) => (
          <label key={s.id} title={s.ready ? s.what : s.why}>
            <input type="checkbox" name="source" value={s.id} defaultChecked={s.ready && (s.id === "hn" || s.id === "ai")} disabled={!s.ready} />
            <span style={s.ready ? undefined : { opacity: 0.55, borderStyle: "dashed" }}>{s.label}{s.ready ? "" : " · needs key"}</span>
          </label>
        ))}
      </fieldset>
      {sources.some((s) => !s.ready) && <p className="sub">Greyed-out sources need a key. Add one in <Link href="/settings#data-keys">Settings</Link>.</p>}
      <div><button className="btn" disabled={pending}><Search size={16} aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }} />{pending ? "Searching. This can take a minute." : "Search"}</button></div>
      {err && <p className="err" role="alert">{err}</p>}
    </form>
  );
}
