"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { ClipboardPaste, Download, Plus, Trash2, Upload } from "lucide-react";
import { saveProfileAction } from "@/app/(app)/documents/actions";
import { importLinkedInAction } from "@/app/(app)/documents/extra-actions";
import { normalizeCareer, type CareerData, type Profile } from "@/lib/career/types";
import { mergeCareer, mergeSummary } from "@/lib/career/extras";

type ListKey = "experiences" | "education" | "skills" | "certifications" | "projects";
const rid = () => Math.random().toString(36).slice(2, 10);
const BLANK: Record<ListKey, () => Record<string, unknown>> = {
  experiences: () => ({ id: rid(), company_name: "", role_title: "", location: "", start_date: "", end_date: "", is_current: false, responsibilities: "", achievements: "", tools_used: "" }),
  education: () => ({ id: rid(), degree: "", institution: "", start_date: "", end_date: "", grade: "" }),
  skills: () => ({ id: rid(), name: "", category: "", level: "" }),
  certifications: () => ({ id: rid(), name: "", issuer: "", issue_date: "", credential_url: "" }),
  projects: () => ({ id: rid(), name: "", role: "", description: "", technologies: "", impact: "", project_url: "" }),
};
const FIELDS: Record<ListKey, [string, string, "text" | "area" | "check"][]> = {
  experiences: [["role_title", "Role", "text"], ["company_name", "Company", "text"], ["location", "Location", "text"], ["start_date", "Start (e.g. 2022-03)", "text"], ["end_date", "End", "text"], ["is_current", "I work here now", "check"], ["responsibilities", "What you did", "area"], ["achievements", "Results, with numbers if you have them", "area"], ["tools_used", "Tools", "text"]],
  education: [["degree", "Degree", "text"], ["institution", "School", "text"], ["start_date", "Start", "text"], ["end_date", "End", "text"], ["grade", "Grade", "text"]],
  skills: [["name", "Skill", "text"], ["level", "Level", "text"]],
  certifications: [["name", "Certification", "text"], ["issuer", "Issued by", "text"], ["issue_date", "Date", "text"], ["credential_url", "Link", "text"]],
  projects: [["name", "Project", "text"], ["role", "Your role", "text"], ["description", "What it is", "area"], ["impact", "Impact", "area"], ["technologies", "Technologies", "text"], ["project_url", "Link", "text"]],
};
const TITLES: Record<ListKey, [string, string]> = {
  experiences: ["Experience", "Add a role"], education: ["Education", "Add education"], skills: ["Skills", "Add a skill"],
  certifications: ["Certifications", "Add a certification"], projects: ["Projects", "Add a project"],
};
const PROFILE_FIELDS: [keyof Profile, string, "text" | "area" | "number"][] = [
  ["full_name", "Full name", "text"], ["professional_title", "Current title", "text"], ["target_role", "Role you want next", "text"],
  ["email", "Email", "text"], ["phone", "Phone", "text"], ["city", "City", "text"], ["country", "Country", "text"],
  ["years_experience", "Years of experience", "number"], ["work_type", "Preferred work type", "text"],
  ["linkedin_url", "LinkedIn", "text"], ["portfolio_url", "Portfolio", "text"], ["github_url", "GitHub", "text"],
  ["professional_summary", "Summary in your own words", "area"],
];

export function ProfileEditor({ initial }: { initial: CareerData }) {
  const [d, setD] = useState<CareerData>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);
  const [li, setLi] = useState(false);
  const [liText, setLiText] = useState("");
  const [liPending, startLi] = useTransition();
  // The import takes up to a minute; its result is merged into the form as it is then, not as it was at the click.
  const latest = useRef(d);
  useEffect(() => { latest.current = d; }, [d]);
  const setP = (k: keyof Profile, v: string) => setD({ ...d, profile: { ...d.profile, [k]: k === "years_experience" ? Number(v) || 0 : v } });
  const setItem = (key: ListKey, i: number, k: string, v: unknown) => setD({ ...d, [key]: (d[key] as Record<string, unknown>[]).map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  const save = (data = d) => start(async () => {
    const r = await saveProfileAction(JSON.stringify(data));
    setMsg(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error ?? "Could not save." });
  });

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} style={{ display: "grid", gap: 16 }}>
      <section className="panel glass">
        <div className="panel-head"><h2>About you</h2>
          <div className="chips">
            <button type="button" className="chip" aria-expanded={li} onClick={() => setLi(!li)}><ClipboardPaste size={16} aria-hidden />Import from LinkedIn</button>
            <button type="button" className="chip" onClick={() => file.current?.click()}><Upload size={16} aria-hidden />Import JSON</button>
            <button type="button" className="chip" onClick={() => {
              const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }));
              const a = document.createElement("a"); a.href = url; a.download = "pursuit-career-profile.json"; a.click(); URL.revokeObjectURL(url);
            }}><Download size={16} aria-hidden />Export</button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              try { const next = normalizeCareer(JSON.parse(await f.text())); setD(next); setMsg({ ok: true, text: "Imported. Review it, then save." }); }
              catch { setMsg({ ok: false, text: "That file is not a valid profile export." }); }
              e.target.value = "";
            }} />
          </div>
        </div>
        {li && (
          <div className="repeat-item" style={{ display: "grid", gap: 8 }} aria-busy={liPending}>
            <label className="field"><span>Your LinkedIn profile text</span>
              <textarea rows={8} maxLength={20000} value={liText} onChange={(e) => setLiText(e.target.value)} placeholder="Open your LinkedIn profile, select everything from your name to the end of the page, copy it, and paste it here." />
            </label>
            <small className="sub">AI reads the text and adds roles, education, skills and certifications to the form. Fields you already filled are kept. Nothing is saved until you press Save.</small>
            <div className="chips">
              <button type="button" className="chip primary" disabled={liPending || liText.trim().length < 100} onClick={() => startLi(async () => {
                const r = await importLinkedInAction(liText);
                if (r.ok) {
                  const base = latest.current, merged = mergeCareer(base, r.data);
                  latest.current = merged;
                  setD(merged); setLi(false); setLiText("");
                  setMsg({ ok: true, text: `Imported from LinkedIn: ${mergeSummary(base, merged)}. Review it, then save.` });
                }
                else setMsg({ ok: false, text: r.error });
              })}>{liPending ? "Reading. This takes up to a minute." : "Import"}</button>
              <button type="button" className="chip" onClick={() => setLi(false)}>Cancel</button>
            </div>
          </div>
        )}
        <div className="grid2" style={{ gap: 10 }}>
          {PROFILE_FIELDS.filter(([, , t]) => t !== "area").map(([k, l, t]) => (
            <label key={k} className="field"><span>{l}</span>
              <input type={t === "number" ? "number" : k.endsWith("_url") ? "url" : k === "email" ? "email" : "text"} min={0} max={60} value={String(d.profile[k] ?? "")} onChange={(e) => setP(k, e.target.value)} />
            </label>
          ))}
        </div>
        <label className="field"><span>Summary in your own words</span><textarea rows={4} value={d.profile.professional_summary} onChange={(e) => setP("professional_summary", e.target.value)} /></label>
      </section>

      {(Object.keys(FIELDS) as ListKey[]).map((key) => (
        <section key={key} className="panel glass">
          <div className="panel-head"><h2>{TITLES[key][0]}</h2>
            <button type="button" className="chip" onClick={() => setD({ ...d, [key]: [...(d[key] as unknown[]), BLANK[key]()] })}><Plus size={16} aria-hidden />{TITLES[key][1]}</button>
          </div>
          {(d[key] as Record<string, unknown>[]).length === 0 ? <p className="sub">None added yet.</p> : (
            <div className={key === "skills" ? "grid2" : "repeat"} style={{ gap: 10 }}>
              {(d[key] as Record<string, unknown>[]).map((item, i) => (
                <div key={String(item.id)} className="repeat-item">
                  <div className="repeat-head">
                    <b>{String(item[FIELDS[key][0][0]] || "New")}</b>
                    <button type="button" className="iconbtn" aria-label={`Remove ${TITLES[key][0].toLowerCase()} item`} onClick={() => setD({ ...d, [key]: (d[key] as unknown[]).filter((_, j) => j !== i) })}><Trash2 size={16} /></button>
                  </div>
                  <div className={key === "skills" ? "grid2" : "grid2"} style={{ gap: 10 }}>
                    {FIELDS[key].filter(([, , t]) => t !== "area").map(([k, l, t]) => t === "check" ? (
                      <label key={k} className="check"><input type="checkbox" checked={Boolean(item[k])} onChange={(e) => setItem(key, i, k, e.target.checked)} /> {l}</label>
                    ) : (
                      <label key={k} className="field"><span>{l}</span><input type="text" value={String(item[k] ?? "")} onChange={(e) => setItem(key, i, k, e.target.value)} /></label>
                    ))}
                  </div>
                  {FIELDS[key].filter(([, , t]) => t === "area").map(([k, l]) => (
                    <label key={k} className="field"><span>{l}</span><textarea rows={3} value={String(item[k] ?? "")} onChange={(e) => setItem(key, i, k, e.target.value)} /></label>
                  ))}
                </div>
              ))}
            </div>
          )}
        </section>
      ))}

      <div className="bulkbar glass">
        <button className="btn" disabled={pending}>{pending ? "Saving" : "Save profile"}</button>
        {msg && <span className={msg.ok ? "ok-msg" : "err"} role="status">{msg.text}</span>}
      </div>
    </form>
  );
}
