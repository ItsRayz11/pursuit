"use client";
import { useActionState, useState } from "react";
import { Submit } from "@/components/ActionForm";
import type { R } from "../actions";
import { connectPickedAction } from "./actions";
import { flash } from "@/components/Flash";

/** A plain checklist of the spreadsheet's tabs that are not tracked yet. Ticked tabs are checked for lead columns, then added as "Ready to import". */
export function AddTabs({ spreadsheetId, tabs, preselect }: { spreadsheetId: string; tabs: { gid: string; title: string }[]; preselect?: string | null }) {
  // Success goes to the toast (with the skipped tabs): this panel can close or empty itself once the tabs are added.
  const [state, run] = useActionState<R, FormData>(async (p, fd) => { const r = await connectPickedAction(p, fd); if (r?.ok) flash(r); return r; }, undefined);
  const [sel, setSel] = useState<Set<string>>(() => new Set(preselect && tabs.some((t) => t.gid === preselect) ? [preselect] : []));
  const toggle = (g: string) => setSel((cur) => { const n = new Set(cur); if (n.has(g)) n.delete(g); else n.add(g); return n; });

  // Tabs added a moment ago leave the list on refresh; never keep counting or sending them.
  const picked = [...sel].filter((g) => tabs.some((t) => t.gid === g));

  if (!tabs.length) return (
    <div className="gs-add">
      <p className="sub">Every tab is already tracked.</p>
    </div>
  );
  return (
    <form action={run} className="gs-add">
      <input type="hidden" name="spreadsheetId" value={spreadsheetId} />
      {picked.map((g) => <input key={g} type="hidden" name="gid" value={g} />)}
      <div className="gs-add-bar">
        <span className="sub">{picked.length ? `${picked.length} of ${tabs.length} selected` : `${tabs.length} tab${tabs.length === 1 ? "" : "s"}`}</span>
        {tabs.length > 1 && <button type="button" className="gs-link" onClick={() => setSel(picked.length === tabs.length ? new Set() : new Set(tabs.map((t) => t.gid)))}>
          {picked.length === tabs.length ? "Clear" : "Select all"}
        </button>}
      </div>
      <ul className="gs-checks">
        {tabs.map((t) => (
          <li key={t.gid}><label><input type="checkbox" checked={sel.has(t.gid)} onChange={() => toggle(t.gid)} /> <span>{t.title}</span></label></li>
        ))}
      </ul>
      <div>{picked.length > 0 && <Submit pendingText="Checking tabs" className="btn sm">{`Add ${picked.length} tab${picked.length === 1 ? "" : "s"}`}</Submit>}</div>
      {state?.error && <p className="err" role="alert">{state.error}</p>}
    </form>
  );
}
