"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, X } from "lucide-react";

type FlashMsg = { id: number; ok: boolean; text: string; details?: string[] };
const EVENT = "pursuit:flash";

/**
 * Shows a server action's result as a toast. A form that disappears once its action succeeds (an Import button on a tab that is now live)
 * cannot show its own message, so the result is handed to the page-level <Flasher/> instead.
 */
export function flash(r: { ok?: boolean; error?: string; message?: string; details?: string[] } | undefined) {
  if (!r || typeof window === "undefined") return;
  const text = r.error ?? r.message;
  if (!text) return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { ok: !r.error, text, details: r.details } }));
}

export function Flasher() {
  const [items, setItems] = useState<FlashMsg[]>([]);
  useEffect(() => {
    let n = 0;
    const on = (e: Event) => {
      const d = (e as CustomEvent<Omit<FlashMsg, "id">>).detail;
      const id = ++n;
      setItems((cur) => [...cur.slice(-2), { ...d, id }]);
      // Errors and lists stay until closed; a plain success goes away by itself.
      if (d.ok && !d.details?.length) setTimeout(() => setItems((cur) => cur.filter((x) => x.id !== id)), 6000);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (!items.length) return null;
  return (
    <div className="flash-stack" role="status" aria-live="polite">
      {items.map((m) => (
        <div key={m.id} className={`flash ${m.ok ? "ok" : "err"}`}>
          {m.ok ? <CheckCircle2 size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
          <div className="flash-body">
            <span>{m.text}</span>
            {m.details && m.details.length > 0 && (
              <details><summary>{m.details.length} skipped</summary><ul>{m.details.map((d) => <li key={d}>{d}</li>)}</ul></details>
            )}
          </div>
          <button type="button" className="flash-x" aria-label="Dismiss" onClick={() => setItems((cur) => cur.filter((x) => x.id !== m.id))}><X size={14} aria-hidden="true" /></button>
        </div>
      ))}
    </div>
  );
}
