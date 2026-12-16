"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type { R } from "@/app/(app)/actions";

export function Submit({ children, className = "btn", pendingText = "Saving", "aria-label": label, title }: {
  children: React.ReactNode; className?: string; pendingText?: string; "aria-label"?: string; title?: string;
}) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending} aria-busy={pending} aria-label={label} title={title ?? label}>{pending ? pendingText : children}</button>;
}

/** A form wired to a server action, with an inline result message. `resetOnOk` clears inputs after success. */
export function ActionForm({
  action, children, className, resetOnOk = false, onOk,
}: {
  action: (prev: R, fd: FormData) => Promise<R>;
  children: React.ReactNode; className?: string; resetOnOk?: boolean; onOk?: (r: NonNullable<R>) => void;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const sent = useRef<FormData | null>(null);
  // One request id per logical submission: a retry after a failure reuses it (the server dedupes), a success rotates it.
  // Added at submit time (not rendered) so the server and the browser render the same markup.
  const reqId = useRef("");
  const [state, run] = useActionState(async (prev: R, fd: FormData) => {
    reqId.current ||= rid();
    fd.set("requestId", reqId.current);
    sent.current = fd;
    const r = await action(prev, fd);
    if (r?.ok) {
      reqId.current = rid();
      if (resetOnOk) ref.current?.reset();
      onOk?.(r);
    }
    return r;
  }, undefined);
  // React resets a form after every action, even a failed one. Put back what the person typed so they can fix it.
  useEffect(() => {
    if (state?.error && ref.current && sent.current) restore(ref.current, sent.current);
  }, [state]);
  // A success message is read once and then gets out of the way.
  const [faded, setFaded] = useState<R>(undefined);
  useEffect(() => {
    if (!state?.ok || !state.message || state.link) return;
    const t = setTimeout(() => setFaded(state), 8000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <form ref={ref} action={run} className={className}>
      {children}
      {state?.error && <p className="err" role="alert">{state.error}</p>}
      {state?.ok && state.message && faded !== state && <p className="ok-msg" role="status">{state.message}</p>}
      {state?.ok && state.link && (
        <label className="field"><span>Invitation link (shown once)</span>
          <input type="text" readOnly value={state.link} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" /></label>
      )}
    </form>
  );
}

function restore(form: HTMLFormElement, fd: FormData) {
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || !el.name) continue;
    if (el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "file" || el.type === "password")) continue;
    const vals = fd.getAll(el.name).map(String);
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.checked = vals.includes(el.value);
    else if (el instanceof HTMLSelectElement && el.multiple) for (const o of Array.from(el.options)) o.selected = vals.includes(o.value);
    else if (vals.length) el.value = vals[0];
  }
}

export function rid() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now();
}
