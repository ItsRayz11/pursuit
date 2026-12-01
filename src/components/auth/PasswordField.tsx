"use client";
import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/** Rough strength from length and character variety. Guides people, never blocks: the server enforces the 10-character minimum. */
export function strength(p: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!p) return { score: 0, label: "" };
  let s = 0;
  if (p.length >= 10) s++;
  if (p.length >= 14) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++;
  if (p.length < 10) s = Math.min(s, 1);
  const score = Math.min(4, Math.max(1, s)) as 1 | 2 | 3 | 4;
  return { score, label: ["", "Too weak", "Fair", "Good", "Strong"][score] };
}

export function PasswordField({ name = "password", label = "Password", autoComplete, meter = false, hint }: {
  name?: string; label?: string; autoComplete: "current-password" | "new-password"; meter?: boolean; hint?: string;
}) {
  const [show, setShow] = useState(false);
  const [v, setV] = useState("");
  const id = useId();
  const st = strength(v);
  return (
    <div className="field">
      <label htmlFor={id}><span>{label}</span></label>
      <div className="pw">
        <input id={id} type={show ? "text" : "password"} name={name} required minLength={autoComplete === "new-password" ? 10 : undefined}
          maxLength={128} autoComplete={autoComplete} value={v} onChange={(e) => setV(e.target.value)} aria-describedby={meter ? `${id}-m` : undefined} />
        <button type="button" className="pwtoggle" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {meter && (
        <div id={`${id}-m`} className="meter" data-score={st.score} aria-live="polite">
          <i /><i /><i /><i /><span>{v ? `${st.label}${v.length < 10 ? `, ${10 - v.length} more character${10 - v.length === 1 ? "" : "s"}` : ""}` : hint ?? "At least 10 characters."}</span>
        </div>
      )}
    </div>
  );
}
