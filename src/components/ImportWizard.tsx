"use client";
import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { FIELDS, applyMapping, autoMap, parseDelimited, rowsToRecords, type Field, type Mapping } from "@/lib/import/parse";
import { importAction } from "@/app/(app)/import/actions";
import type { ImportReport } from "@/lib/import/run";
import { Tip } from "@/components/Tip";
import { Warn } from "@/components/Warn";

type Kind = "client" | "application";
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 5000;

/** Reads the file in the browser (CSV, TSV or Excel), lets the person check the column mapping, then sends only the mapped rows. */
export function ImportWizard({ defaultKind }: { defaultKind: Kind }) {
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [file, setFile] = useState<{ name: string; headers: string[]; records: string[][] } | null>(null);
  const [map, setMap] = useState<Mapping>({});
  const [err, setErr] = useState("");
  const [over, setOver] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  async function read(f: File) {
    setErr(""); setReport(null);
    if (f.size > MAX_BYTES) return setErr("The file is larger than 8 MB. Split it and import each part.");
    try {
      let rows: (string | number | boolean | Date | null)[][];
      if (/\.xlsx$/i.test(f.name)) {
        // First worksheet only; people export the tab they mean to import.
        const { readSheet } = await import("read-excel-file/browser");
        rows = (await readSheet(f, 1)) as unknown as typeof rows;
      } else if (/\.(csv|tsv|txt)$/i.test(f.name)) {
        rows = parseDelimited(await f.text());
      } else return setErr("Use a .csv, .tsv or .xlsx file. From Google Sheets: File, Download, CSV.");
      const { headers, records } = rowsToRecords(rows);
      if (!headers.length || !records.length) return setErr("The file has no rows under the header.");
      setFile({ name: f.name, headers, records });
      setMap(autoMap(headers, kind));
    } catch {
      setErr("The file could not be read. If it is an old .xls file, save it as .xlsx or CSV first.");
    }
  }

  const mapped = useMemo(() => (file ? applyMapping(file.records, map) : []), [file, map]);
  const usable = mapped.filter((r) => r.name || r.company).length;
  const needs = kind === "application" ? "company" : "name";
  const ready = file && (map.name != null || map.company != null);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="panel glass">
        <h2>1. What are you importing?</h2>
        <div className="opt" role="radiogroup" aria-label="Import as">
          <label><input type="radio" name="kind" checked={kind === "client"} onChange={() => { setKind("client"); if (file) setMap(autoMap(file.headers, "client")); }} /><span>Client leads</span></label>
          <label><input type="radio" name="kind" checked={kind === "application"} onChange={() => { setKind("application"); if (file) setMap(autoMap(file.headers, "application")); }} /><span>Job applications</span></label>
        </div>
      </section>

      <section className="panel glass">
        <h2>2. Choose the file</h2>
        <div className={`drop ${over ? "over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) read(f); }}>
          <FileSpreadsheet size={28} aria-hidden />
          <p style={{ margin: 0 }}>{file ? <><b>{file.name}</b>: {file.records.length.toLocaleString("en-US")} rows, {file.headers.length} columns</> : "Drop a CSV or Excel file here"}</p>
          <button type="button" className="chip" onClick={() => input.current?.click()}><Upload size={16} aria-hidden />{file ? "Choose another file" : "Choose file"}</button>
          <input ref={input} type="file" accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        {file && file.records.length > MAX_ROWS && <Warn why="Import the rest as a second file.">Only the first {MAX_ROWS.toLocaleString("en-US")} of {file.records.length.toLocaleString("en-US")} rows will import.</Warn>}
      </section>

      {file && (
        <section className="panel glass">
          <h2>3. Check the columns</h2>
          <p className="sub title-tip">Guessed from your headers <Tip>Each record needs a {needs === "company" ? "company or a name" : "name or a company"}. Everything else is optional.</Tip></p>
          <div className="tblwrap"><table className="maptbl">
            <thead><tr><th>Pursuit field</th><th>Column in your file</th><th>First value</th></tr></thead>
            <tbody>{FIELDS.map(({ key, label }) => (
              <tr key={key}>
                <td>{label}</td>
                <td>
                  <select aria-label={`Column for ${label}`} value={map[key] ?? -1} onChange={(e) => { const v = Number(e.target.value); setMap({ ...map, [key]: v < 0 ? undefined : v }); }}>
                    <option value={-1}>Not in this file</option>
                    {file.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                  </select>
                </td>
                <td className="sub">{map[key] != null ? (file.records.find((r) => r[map[key]!])?.[map[key]!] ?? "").slice(0, 60) : ""}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <h3 style={{ marginTop: 8 }}>Preview</h3>
          <div className="preview"><table>
            <thead><tr>{FIELDS.filter((f) => map[f.key] != null).map((f) => <th key={f.key}>{f.label}</th>)}</tr></thead>
            <tbody>{mapped.slice(0, 8).map((r, i) => <tr key={i}>{FIELDS.filter((f) => map[f.key] != null).map((f) => <td key={f.key}>{(r[f.key as Field] ?? "").slice(0, 50)}</td>)}</tr>)}</tbody>
          </table></div>
          <div className="chips" style={{ alignItems: "center", marginTop: 10 }}>
            <button type="button" className="btn" disabled={!ready || pending || usable === 0} onClick={() => start(async () => {
              setErr("");
              const r = await importAction({ kind, source: file.name.slice(0, 100), rows: mapped.slice(0, MAX_ROWS) });
              if (r.ok) setReport(r.report); else setErr(r.error);
            })}>{pending ? "Importing" : `Import ${Math.min(usable, MAX_ROWS).toLocaleString("en-US")} ${kind === "application" ? "applications" : "leads"}`}</button>
            {!ready && <span className="sub">Choose which column holds the {needs}.</span>}
          </div>
        </section>
      )}

      {report && (
        <section className="panel glass" role="status">
          <h2>Import finished</h2>
          <div className="stat-grid">
            <div className="stat"><span className="d">Added</span><span className="v num">{report.created}</span></div>
            <div className="stat"><span className="d">Already there</span><span className="v num">{report.duplicates}</span></div>
            <div className="stat"><span className="d">Skipped (no name)</span><span className="v num">{report.skipped}</span></div>
          </div>
          {report.errors.length > 0 && <ul className="reasons">{report.errors.map((e) => <li key={e} className="err">{e}</li>)}</ul>}
          <p className="sub">Open records got a first follow-up for you. <Link href={kind === "application" ? "/applications" : "/leads"}>Open the list</Link></p>
        </section>
      )}
    </div>
  );
}
