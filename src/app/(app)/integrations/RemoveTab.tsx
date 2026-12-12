"use client";
import { useActionState, useState } from "react";
import { Trash2 } from "lucide-react";
import { useFormStatus } from "react-dom";
import type { R } from "../actions";
import { stopTabAction } from "./actions";
import { flash } from "@/components/Flash";

function Yes() {
  const { pending } = useFormStatus();
  return <button className="gs-danger" disabled={pending} aria-busy={pending}>{pending ? "Removing" : "Remove"}</button>;
}

/** A small trash icon that asks once, inline. Removing stops syncing the tab; leads already imported stay. */
export function RemoveTab({ mappingId, title }: { mappingId: string; title: string }) {
  const [ask, setAsk] = useState(false);
  const [state, run] = useActionState<R, FormData>(async (p, fd) => { const r = await stopTabAction(p, fd); if (r?.ok) flash(r); return r; }, undefined);
  if (!ask) {
    return (
      <button type="button" className="gs-icon" aria-label={`Remove ${title}`} title="Stop syncing this tab" onClick={() => setAsk(true)}>
        <Trash2 size={16} aria-hidden="true" />
      </button>
    );
  }
  return (
    <form action={run} className="gs-confirm">
      <input type="hidden" name="mappingId" value={mappingId} />
      <span className="sub">Stop syncing? Leads stay.</span>
      <Yes />
      <button type="button" className="gs-link" onClick={() => setAsk(false)}>Cancel</button>
      {state?.error && <span className="err" role="alert">{state.error}</span>}
    </form>
  );
}
