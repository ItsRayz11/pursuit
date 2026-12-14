"use client";
import { useEffect, useRef, useState } from "react";
import { Columns3 } from "lucide-react";
import { MultiSelect } from "@/components/MultiSelect";
import { ActionForm, Submit } from "@/components/ActionForm";
import { bulkAction } from "@/app/(app)/actions";

/** Columns the person can show or hide. Name always shows. `on` is the default before they choose. */
export const LEAD_COLUMNS = [
  { key: "owner", label: "Owner", on: true },
  { key: "stage", label: "Stage", on: true },
  { key: "due", label: "Next follow-up", on: true },
  { key: "score", label: "Score", on: true },
  { key: "source", label: "Source", on: true },
  { key: "tab", label: "Sheet tab", on: true },
  { key: "phone", label: "Phone", on: false },
  { key: "email", label: "Email", on: false },
  { key: "company", label: "Company", on: false },
  { key: "added", label: "Date added", on: false },
] as const;
export type LeadColumn = (typeof LEAD_COLUMNS)[number]["key"];

const STORE = "pursuit.leadColumns.v1";
const defaults = () => new Set<string>(LEAD_COLUMNS.filter((c) => c.on).map((c) => c.key));

/**
 * Wraps the server-rendered leads table: hides the columns the person turned off (cells carry data-col, saved on this device),
 * and, for managers, tracks the row checkboxes (data-sel) for "Assign selected".
 */
export function LeadsTable({ available, owners, canManage, children }: {
  available: LeadColumn[]; owners: { id: string; name: string }[]; canManage: boolean; children: React.ReactNode;
}) {
  const [shown, setShown] = useState<Set<string>>(defaults);
  const [sel, setSel] = useState<string[]>([]);
  // After an assignment the bar stays open to show the result, until the person closes it or selects again.
  const [kept, setKept] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved choice only exists in the browser
      if (Array.isArray(saved)) setShown(new Set(saved.filter((k): k is string => typeof k === "string")));
    } catch { /* a broken saved value falls back to the defaults */ }
  }, []);
  const choose = (next: Set<string>) => {
    setShown(next);
    try { localStorage.setItem(STORE, JSON.stringify([...next])); } catch { /* private mode: the choice lasts this visit */ }
  };

  const boxes = () => [...(root.current?.querySelectorAll<HTMLInputElement>("input[data-sel]") ?? [])];
  const read = () => setSel(boxes().filter((b) => b.checked).map((b) => b.value));
  const clear = () => { boxes().forEach((b) => { b.checked = false; }); const all = root.current?.querySelector<HTMLInputElement>("input[data-selall]"); if (all) all.checked = false; setSel([]); };
  const onChange = (e: React.ChangeEvent<HTMLDivElement>) => {
    const t = e.target as unknown as HTMLInputElement;
    if (t.dataset.selall !== undefined) boxes().forEach((b) => { b.checked = t.checked; });
    if (t.dataset.selall !== undefined || t.dataset.sel !== undefined) { setKept(false); read(); }
  };

  const hidden = available.filter((k) => !shown.has(k));
  const options = LEAD_COLUMNS.filter((c) => available.includes(c.key)).map((c) => ({ value: c.key, label: c.label }));
  const count = available.length - hidden.length;

  return (
    <>
      <div className="lt-tools">
        <MultiSelect
          label="Columns" options={options} selected={shown} onChange={choose} noun="column"
          summary={`${count} of ${available.length} columns`}
          footer={(close) => <>
            <button type="button" className="btn ghost" onClick={() => choose(defaults())}>Reset</button>
            <button type="button" className="btn" onClick={close}><Columns3 size={16} aria-hidden />Done</button>
          </>}
        />
      </div>
      <div ref={root} className="lt" data-hide={hidden.join(" ")} onChange={onChange}>{children}</div>
      {canManage && (sel.length > 0 || kept) && (
        <div className="bulkbar glass" role="region" aria-label="Bulk actions">
          <b>{sel.length ? `${sel.length} selected` : "Done"}</b>
          <ActionForm action={bulkAction} className="acts" onOk={() => { clear(); setKept(true); }}>
            <input type="hidden" name="kind" value="assign" /><input type="hidden" name="ids" value={sel.join(",")} />
            <select name="ownerId" aria-label="Assign selected to"><option value="">Unassigned</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
            <Submit className="chip primary" pendingText="Assigning">Assign</Submit>
          </ActionForm>
          <button type="button" className="chip" onClick={() => { clear(); setKept(false); }}>{sel.length ? "Clear" : "Close"}</button>
        </div>
      )}
    </>
  );
}
