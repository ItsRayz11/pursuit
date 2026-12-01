import type { AtsResult } from "@/lib/career/prompts";

export function AtsView({ ats }: { ats: AtsResult }) {
  const tone = ats.score >= 75 ? "ok" : ats.score >= 50 ? "warn" : "crit";
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="atsbar">
        <span className="big num">{ats.score}</span>
        <div><span className={`pill ${tone}`}>{ats.verdict}</span><div className="sub">Keywords {ats.keyword_score} · Format {ats.format_score}</div></div>
      </div>
      {ats.summary && <p style={{ margin: 0, lineHeight: 1.55 }}>{ats.summary}</p>}
      <div className="grid2" style={{ gap: 14 }}>
        <div><h3>Matched keywords</h3><div className="skills">{ats.matched_keywords.length ? ats.matched_keywords.map((k) => <span key={k}>{k}</span>) : <span>None</span>}</div></div>
        <div><h3>Missing keywords</h3><div className="skills">{ats.missing_keywords.length ? ats.missing_keywords.map((k) => <span key={k}>{k}</span>) : <span>None</span>}</div></div>
      </div>
      {ats.improvements.length > 0 && <div><h3>What to change</h3><ul className="reasons">{ats.improvements.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      {ats.strengths.length > 0 && <div><h3>Strengths</h3><ul className="reasons">{ats.strengths.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
    </div>
  );
}
