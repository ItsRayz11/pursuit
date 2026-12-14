"use client";
import { useRef, useState } from "react";
import { Columns3 } from "lucide-react";
import { MultiSelect } from "@/components/MultiSelect";
import { ActionForm, Submit } from "@/components/ActionForm";
import { bulkAction } from "@/app/(app)/actions";
import { LEAD_COLUMNS, LEAD_COLUMNS_COOKIE, defaultColumns, type LeadColumn } from "@/lib/lead-columns";

/**
 * Wraps the server-rendered leads table: hides the columns the person turned off (cells carry data-col; the choice is kept in a
 * cookie, so the server draws the right columns first time), and, for managers, tracks the row checkboxes (data-sel) for
 * "Assign selected". LeadsList keys it on the filters, so moving to another list starts with nothing selected.
 */
export function LeadsTable({ available, initial, owners, canManage, toolbar, segs, children }: {
  available: LeadColumn[]; initial: LeadColumn[]; owners: { id: string; name: string }[]; canManage: boolean; children: React.ReactNode;
  /** Search and tab filter, drawn on one row with the columns picker. */ toolbar?: React.ReactNode;
  /** The list tabs, drawn under that row. */ segs?: React.ReactNode;
}) {
  const [shown, setShown] = useState<Set<string>>(() => new Set(initial));
  const [sel, setSel] = useState<string[]>([]);
  // After an assignment the bar stays open to show the result, until the person closes it or selects again.
  const [kept, setKept] = useState(false);
  // A new selection gets a fresh form, so the last result message does not show under it.
  const [round, setRound] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  const choose = (next: Set<string>) => {
    setShown(next);
    // Every known column's on/off is saved, so a column added later still gets its default.
    const map = Object.fromEntries(LEAD_COLUMNS.map((c) => [c.key, next.has(c.key) ? 1 : 0]));
    document.cookie = `${LEAD_COLUMNS_COOKIE}=${encodeURIComponent(JSON.stringify(map))}; path=/; max-age=31536000; samesite=lax`;
  };

  const boxes = () => [...(root.current?.querySelectorAll<HTMLInputElement>("input[data-sel]") ?? [])];
  const allBox = () => root.current?.querySelector<HTMLInputElement>("input[data-selall]") ?? null;
  const read = () => {
    const b = boxes(), on = b.filter((x) => x.checked), all = allBox();
    if (all) { all.checked = b.length > 0 && on.length === b.length; all.indeterminate = on.length > 0 && on.length < b.length; }
    setSel(on.map((x) => x.value));
  };
  const clear = () => { boxes().forEach((b) => { b.checked = false; }); read(); };
  const onChange = (e: React.ChangeEvent<HTMLDivElement>) => {
    const t = e.target as unknown as HTMLInputElement;
    if (t.dataset.selall !== undefined) boxes().forEach((b) => { b.checked = t.checked; });
    if (t.dataset.selall === undefined && t.dataset.sel === undefined) return;
    if (kept) { setKept(false); setRound((r) => r + 1); }
    read();
  };

  const hidden = available.filter((k) => !shown.has(k));
  const options = LEAD_COLUMNS.filter((c) => available.includes(c.key)).map((c) => ({ value: c.key, label: c.label }));

  return (
    <>
      <div className="fbar fbar-lt">
        {toolbar}
        <div className="lt-cols"><MultiSelect
          label="Columns" options={options} selected={shown} onChange={choose} noun="column"
          summary={`${available.length - hidden.length} of ${available.length} columns`}
          footer={(close) => <>
            <button type="button" className="btn ghost" onClick={() => choose(new Set(defaultColumns()))}>Reset</button>
            <button type="button" className="btn" onClick={close}><Columns3 size={16} aria-hidden />Done</button>
          </>}
        /></div>
      </div>
      {segs}
      <div ref={root} className="lt" data-hide={hidden.join(" ")} onChange={onChange}>{children}</div>
      {canManage && (sel.length > 0 || kept) && (
        <div className="bulkbar glass" role="region" aria-label="Bulk actions">
          <b>{sel.length ? `${sel.length} selected` : "Done"}</b>
          <ActionForm key={round} action={bulkAction} className="acts" onOk={() => { clear(); setKept(true); }}>
            <input type="hidden" name="kind" value="assign" /><input type="hidden" name="ids" value={sel.join(",")} />
            {sel.length > 0 && <>
              <select name="ownerId" aria-label="Assign selected to"><option value="">Unassigned</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
              <Submit className="chip primary" pendingText="Assigning">Assign</Submit>
            </>}
          </ActionForm>
          <button type="button" className="chip" onClick={() => { clear(); setKept(false); }}>{sel.length ? "Clear" : "Close"}</button>
        </div>
      )}
    </>
  );
}
