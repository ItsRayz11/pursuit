"use client";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Submit } from "@/components/ActionForm";
import { flash } from "@/components/Flash";
import type { R } from "../actions";
import { saveSheetAction } from "./actions";

/** Paste a link, press Save: the spreadsheet gets its own card straight away and its tab list opens there. */
export function ConnectSheet({ defaultValue = "" }: { defaultValue?: string }) {
  const router = useRouter();
  const [url, setUrl] = useState(defaultValue); // controlled, so a failed save keeps the pasted link
  const [state, run] = useActionState<R, FormData>(async (p, fd) => {
    const r = await saveSheetAction(p, fd);
    if (r?.ok) { flash(r); if (r.link) router.push(r.link, { scroll: false }); }
    return r;
  }, undefined);
  return (
    <form action={run} className="gs-url">
      <input type="url" name="url" aria-label="Google Sheets link" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste a Google Sheets link" required />
      <Submit className="btn" pendingText="Saving">Save sheet</Submit>
      {state?.error && <p className="err" role="alert">{state.error}</p>}
    </form>
  );
}
