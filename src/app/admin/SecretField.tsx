"use client";
import { useRef, useState, useTransition } from "react";
import { Eye, EyeOff } from "lucide-react";
import { revealSettingAction } from "./actions";

/**
 * A key field with a show/hide button. Showing an empty field that has a saved value fetches that value from the server
 * (platform admins only); the page itself never contains it.
 * autoComplete="new-password" stops the browser filling a saved login password into an API key field.
 */
export function SecretField({ id, name, label, placeholder, saved, multiline }: {
  id: string; name: string; label: string; placeholder?: string; saved: boolean; multiline?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  const toggle = () => {
    setErr("");
    if (shown) { setShown(false); return; }
    if (saved && ref.current && !ref.current.value) {
      start(async () => {
        const r = await revealSettingAction(name);
        if (r.error) { setErr(r.error); return; }
        if (ref.current && r.value) ref.current.value = r.value;
        setShown(true);
      });
      return;
    }
    setShown(true);
  };

  const common = {
    id, name, ref, placeholder, spellCheck: false, autoComplete: "new-password",
    "data-1p-ignore": true, "data-lpignore": "true", "data-bwignore": true,
  } as const;
  return (
    <>
      <div className={`secret${multiline ? " multi" : ""}`}>
        {multiline
          ? <textarea {...common} rows={3} className={shown ? "" : "masked"} />
          : <input {...common} type={shown ? "text" : "password"} />}
        <button type="button" className="eye" onClick={toggle} disabled={pending} aria-pressed={shown}
          aria-label={shown ? `Hide ${label}` : `Show ${label}`} title={shown ? "Hide" : saved ? "Show the saved value" : "Show"}>
          {shown ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
        </button>
      </div>
      {err && <span className="err" role="alert">{err}</span>}
    </>
  );
}
