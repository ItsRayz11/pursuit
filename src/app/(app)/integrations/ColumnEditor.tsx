"use client";
import { useMemo, useState, useTransition } from "react";
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { flash } from "@/components/Flash";
import type { R } from "../actions";
import { confirmMappingAction, headerRowAction, saveMappingAction } from "./actions";

/** Fields a sheet column can feed. "contact" may repeat (one row per phone or email column); every other field appears once. */
const FIELDS = [
  { key: "externalId", label: "Lead ID" },
  { key: "name", label: "Name" },
  { key: "contact", label: "Phone or email" },
  { key: "acquiredAt", label: "Date added" },
  { key: "campaign", label: "Campaign" },
  { key: "source", label: "Source" },
  { key: "owner", label: "Owner" },
  { key: "sheetStatus", label: "Status" },
  { key: "followUp", label: "Follow-up stage" },
  { key: "notes", label: "Notes" },
  { key: "summary", label: "Pursuit summary" },
] as const;
type FieldKey = (typeof FIELDS)[number]["key"];
type Row = { id: number; field: FieldKey; column: string };

export type EditableMap = {
  externalId: string; name: string; acquiredAt: string; campaign: string; source: string; owner: string; sheetStatus: string;
  followUp: string; notes: string; summary: string; contact: string[];
};

const label = (k: FieldKey) => FIELDS.find((f) => f.key === k)!.label;
const isFixed = (k: FieldKey) => k === "externalId" || k === "name";

function toRows(map: EditableMap, headers: string[]): Row[] {
  // Saved names match the sheet's headers without caring about case. Lead ID, Name and one phone/email row are always shown.
  const fit = (v: string) => headers.find((h) => h.toLowerCase() === v.toLowerCase()) ?? "";
  let id = 0;
  const rows: Row[] = [];
  for (const f of FIELDS) {
    if (f.key === "contact") {
      const cols = [...new Set(map.contact.map(fit).filter(Boolean))];
      for (const col of cols.length ? cols : [""]) rows.push({ id: id++, field: "contact", column: col });
    } else {
      const col = fit(map[f.key]);
      if (col || isFixed(f.key)) rows.push({ id: id++, field: f.key, column: col });
    }
  }
  return rows;
}

const ordinal = (n: number) => {
  const t = n % 100, o = n % 10;
  return `${n}${t >= 11 && t <= 13 ? "th" : o === 1 ? "st" : o === 2 ? "nd" : o === 3 ? "rd" : "th"}`;
};
/**
 * "Status#2" → "Status · 2nd column"; a name shared by several columns, offered plain, means all of them.
 * Only the choices the preview generates are relabelled (they always come with the plain name), never a real header like "Phone #2".
 */
function columnLabel(h: string, headers: string[], sample?: string) {
  const nth = h.match(/^(.*)#(\d+)$/);
  const generated = nth && headers.includes(nth[1]) && headers.includes(`${nth[1]}#1`);
  const base = generated ? `${nth[1]} · ${ordinal(Number(nth[2]))} column` : headers.includes(`${h}#1`) && headers.includes(`${h}#2`) ? `${h} · all columns` : h;
  return sample ? `${base}  (e.g. ${sample})` : base;
}

const serialize = (rows: Row[], headerRow: number) => JSON.stringify([rows.map((r) => [r.field, r.column]), headerRow]);

/**
 * One row per field: "Name ← full_name". "Add column" adds a row for another field or another phone/email column; × removes it.
 * Saving is sent by hand (not as a form action) so React never resets the dropdowns behind the person's back.
 */
export function ColumnEditor({ mappingId, headers, samples = {}, map, headerRow, confirmed, importable }: {
  mappingId: string; headers: string[]; samples?: Record<string, string>; map: EditableMap; headerRow: number; confirmed: boolean; importable: number | null;
}) {
  const start = useMemo(() => toRows(map, headers), [map, headers]);
  const [rows, setRows] = useState<Row[]>(start);
  const [hr, setHr] = useState(headerRow);
  const [next, setNext] = useState(start.length);
  const [error, setError] = useState<string | null>(null);
  const [pending, startRun] = useTransition();
  const [busy, setBusy] = useState<"save" | "import" | null>(null);
  const router = useRouter();
  // Results go to the page toast: after an import this editor's Import button is gone, so it could not show them itself.
  const run = (kind: "save" | "import", action: (p: R, fd: FormData) => Promise<R>, fd: FormData) => {
    setBusy(kind);
    startRun(async () => {
      const r = await action(undefined, fd);
      setError(r?.error ?? null);
      if (r?.ok) flash(r); // errors already show under the editor
      // Called outside a form, the action does not refresh the page by itself: reload it so the preview and headers follow.
      if (r?.ok) router.refresh();
      setBusy(null);
    });
  };
  const rowMoved = hr !== headerRow;
  const dirty = serialize(rows, hr) !== serialize(start, headerRow);

  const used = new Set(rows.filter((r) => r.field !== "contact").map((r) => r.field));
  const contacts = rows.filter((r) => r.field === "contact");
  const ready = rows.every((r) => !isFixed(r.field) || r.column) && contacts.some((r) => r.column);
  // The last phone/email row stays: the server needs at least one.
  const removable = (r: Row) => !isFixed(r.field) && !(r.field === "contact" && contacts.length === 1);

  const add = () => {
    const field = FIELDS.find((f) => f.key !== "contact" && !used.has(f.key))?.key ?? "contact";
    setRows([...rows, { id: next, field, column: "" }]);
    setNext(next + 1);
  };
  const set = (id: number, patch: Partial<Row>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const submit = () => {
    const fd = new FormData();
    fd.set("mappingId", mappingId);
    fd.set("headerRow", String(hr));
    // A new header row means new column names: save just the row, and the page reloads that row's headers to pick from.
    if (rowMoved) { run("save", headerRowAction, fd); return; }
    for (const f of FIELDS) if (f.key !== "contact") fd.set(f.key, rows.find((r) => r.field === f.key)?.column ?? "");
    for (const r of contacts) if (r.column) fd.append("contact", r.column);
    run("save", saveMappingAction, fd);
  };

  return (
    <div className="gs-cols">
      <div className="gs-cols-head" aria-hidden="true"><span>Field</span><span>Sheet column</span><span /></div>
      <ul className="gs-cols-list">
        {rows.map((r) => (
          <li key={r.id} className="gs-col-row">
            {isFixed(r.field)
              ? <span className="gs-col-fixed">{label(r.field)} <span className="gs-req" aria-label="required">*</span></span>
              : (
                <select aria-label="CRM field" value={r.field} onChange={(e) => set(r.id, { field: e.target.value as FieldKey })}>
                  {FIELDS.filter((f) => !isFixed(f.key) && (f.key === r.field || f.key === "contact" || !used.has(f.key))).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              )}
            <select aria-label={`Sheet column for ${label(r.field)}`} value={r.column} onChange={(e) => set(r.id, { column: e.target.value })}>
              <option value="" disabled>Choose a column</option>
              {headers.map((h) => <option key={h} value={h}>{columnLabel(h, headers, samples[h])}</option>)}
            </select>
            {removable(r)
              ? <button type="button" className="gs-icon" aria-label={`Remove ${label(r.field)}`} title="Remove" onClick={() => setRows(rows.filter((x) => x.id !== r.id))}><X size={16} aria-hidden="true" /></button>
              : <span />}
          </li>
        ))}
      </ul>
      <div className="gs-cols-foot">
        <button type="button" className="gs-link" onClick={add}><Plus size={15} aria-hidden="true" /> Add column</button>
        <label className="gs-hr">Header row <input type="number" min={1} max={20} value={hr} onChange={(e) => setHr(Math.min(20, Math.max(1, Number(e.target.value) || 1)))} /></label>
        {dirty && (
          <span className="gs-save">
            <button type="button" className="btn ghost sm" disabled={pending} onClick={() => { setRows(start); setHr(headerRow); }}>Undo</button>
            {rowMoved
              ? <button type="button" className="btn sm" disabled={pending} aria-busy={pending} onClick={submit}>{busy === "save" ? "Loading" : `Use row ${hr}`}</button>
              : ready
                ? <button type="button" className="btn sm" disabled={pending} aria-busy={pending} onClick={submit}>{busy === "save" ? "Saving" : "Save columns"}</button>
                : <span className="sub">Lead ID, Name and a phone/email are needed</span>}
          </span>
        )}
      </div>
      {error && <p className="err" role="alert">{error}</p>}
      {!dirty && !confirmed && importable !== null && (
        <div className="gs-import">
          <button type="button" className="btn" disabled={pending} aria-busy={busy === "import"}
            onClick={() => { const fd = new FormData(); fd.set("mappingId", mappingId); run("import", confirmMappingAction, fd); }}>
            {busy === "import" ? "Importing" : `Import ${importable} lead${importable === 1 ? "" : "s"}`}
          </button>
        </div>
      )}
    </div>
  );
}
