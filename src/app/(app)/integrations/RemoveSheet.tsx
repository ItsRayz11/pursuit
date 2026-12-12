"use client";
import { useActionState, useState } from "react";
import { Trash2 } from "lucide-react";
import { useFormStatus } from "react-dom";
import type { R } from "../actions";
import { removeSheetAction } from "./actions";
import { flash } from "@/components/Flash";

function Yes() {
  const { pending } = useFormStatus();
  return <button className="gs-danger" disabled={pending} aria-busy={pending}>{pending ? "Removing" : "Remove"}</button>;
}

/** Removes a saved spreadsheet that has no leads yet. Asks once, inline. */
export function RemoveSheet({ connectionId, title }: { connectionId: string; title: string }) {
  const [ask, setAsk] = useState(false);
  const [state, run] = useActionState<R, FormData>(async (p, fd) => { const r = await removeSheetAction(p, fd); if (r?.ok) flash(r); return r; }, undefined);
  if (!ask) {
    return (
      <button type="button" className="btn ghost sm" aria-label={`Remove ${title}`} title="Remove this spreadsheet" onClick={() => setAsk(true)}>
        <Trash2 size={14} aria-hidden="true" /> Remove
      </button>
    );
  }
  return (
    <form action={run} className="gs-confirm">
      <input type="hidden" name="connectionId" value={connectionId} />
      <span className="sub">Remove this spreadsheet?</span>
      <Yes />
      <button type="button" className="gs-link" onClick={() => setAsk(false)}>Cancel</button>
      {state?.error && <span className="err" role="alert">{state.error}</span>}
    </form>
  );
}
