import Link from "next/link";
import { AlertTriangle, X } from "lucide-react";
import { Tip } from "@/components/Tip";
import { previewWorksheet } from "@/lib/sheetops";
import { DEFAULT_COLUMN_MAP, type ColumnMap } from "@/lib/sheetparse";
import { NOW_LABEL, STAGE_LABEL, journeyFromSheet } from "@/lib/journey";
import { visibleTabTitle } from "@/lib/tabs";
import { ColumnEditor } from "./ColumnEditor";

type Mapping = { id: string; sheetGid: string; sheetTitle: string; headerRow: number; columnMap: unknown; confirmedAt: Date | null };

/**
 * The panel under the tab tiles for the one tab that was clicked (?tab=id): preview, counts and the column editor.
 * Only this tab's sheet is read, so the page stays fast however many tabs are tracked.
 */
export async function TabDetail({ spreadsheetId, m, tz, leads, card = false }: {
  spreadsheetId: string; m: Mapping; tz: string; leads: number; card?: boolean;
}) {
  const map = { ...DEFAULT_COLUMN_MAP, ...(m.columnMap as Partial<ColumnMap>) } as ColumnMap;
  const title = visibleTabTitle(m.sheetTitle);
  const live = !!m.confirmedAt;
  let pv: Awaited<ReturnType<typeof previewWorksheet>> | null = null;
  let err: string | null = null;
  try { pv = await previewWorksheet(spreadsheetId, m.sheetGid, map, m.headerRow, tz); } catch (e) { err = e instanceof Error ? e.message : "Could not read the sheet."; }
  const broken = !!err || (pv?.missing.length ?? 0) > 0;
  const status = live ? <span className="pill ok">Live</span> : broken ? <span className="pill crit">Fix columns</span> : <span className="pill warn">Ready to import</span>;
  const count = live ? `${leads} lead${leads === 1 ? "" : "s"}` : pv && !broken ? `${pv.valid} row${pv.valid === 1 ? "" : "s"}` : "";

  const tally = new Map<string, number>();
  let review = 0;
  if (card) for (const r of pv?.rows ?? []) {
    const j = journeyFromSheet({ status: r.sheetStatus, stage: r.progress.stage, card: r.progress.card, onboarded: r.progress.onboarded });
    const k = `${STAGE_LABEL[j.stage ?? "new"]} · ${NOW_LABEL[j.now ?? "your_turn"]}`;
    tally.set(k, (tally.get(k) ?? 0) + 1);
    if (j.review) review++;
  }
  const skippedN = pv?.skipped.reduce((n, s) => n + s.count, 0) ?? 0;

  return (
    <section className="gs-detail" id="tab-detail" aria-label={`Tab ${title}`}>
      <div className="gs-detail-head">
        <h3>{title}</h3>
        {status}
        <Tip>Each lead is matched by its “{map.externalId}” value, never by row number, so moving rows in the sheet is safe.</Tip>
        {count && <span className="gs-count num">{count}</span>}
        <span className="gs-detail-act">
          <Link href="/integrations" scroll={false} className="gs-icon gs-close" aria-label="Close" title="Close"><X size={16} aria-hidden="true" /></Link>
        </span>
      </div>
      <div className="gs-tab-body">
          {err && <p className="gs-alert" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>{err}</span></p>}
          {pv && (
            <>
              {pv.missing.length > 0 && <p className="gs-alert" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>Pick columns for {pv.missing.map((x) => x.replace(/\s*\(.*\)$/, "")).join(", ")}</span></p>}
              {pv.missing.length === 0 && <p className="gs-stats">
                <span><strong className="num">{pv.valid}</strong> {live ? "rows in the sheet" : "to import"}</span>
                {skippedN > 0 && <span><strong className="num">{skippedN}</strong> skipped</span>}
                {review > 0 && <span><strong className="num">{review}</strong> need a check</span>}
              </p>}
              {(pv.skippedRows.length > 0 || tally.size > 0) && (
                <div className="gs-more">
                  {pv.skippedRows.length > 0 && (
                    <details><summary>Why rows are skipped</summary>
                      <p className="sub">{pv.skipped.map((s) => `${s.count} × ${s.reason}`).join(" · ")}</p>
                      <ul className="reasons">{pv.skippedRows.slice(0, 100).map((s) => <li key={s.row}>Row {s.row}: {s.reason}</li>)}</ul>
                      {pv.skippedRows.length > 100 && <p className="sub">And {pv.skippedRows.length - 100} more.</p>}
                    </details>
                  )}
                  {tally.size > 0 && (
                    <details><summary>How leads will be sorted</summary>
                      <dl className="kv" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>{[...tally].sort((a, b) => b[1] - a[1]).map(([k, n]) => [<dt key={k}>{k}</dt>, <dd key={`${k}n`} className="num">{n}</dd>])}</dl>
                    </details>
                  )}
                </div>
              )}
              {pv.sample.length > 0 && (
                <div className="gs-sample">
                  <table>
                    <thead><tr><th>Lead ID</th><th>Name</th><th>Phone</th><th>Email</th><th>Source</th><th>Owner</th><th>Added</th></tr></thead>
                    <tbody>
                      {pv.sample.map((r) => (
                        <tr key={r.externalId}><td>{r.externalId}</td><td>{r.name}</td><td>{r.phoneRaw ?? "–"}</td><td>{r.email ?? "–"}</td><td>{r.source ?? "–"}</td><td>{r.ownerAlias ?? "–"}</td>
                          <td>{r.acquiredAt ? r.acquiredAt.toLocaleDateString([], { timeZone: tz }) : "–"}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <ColumnEditor
                key={JSON.stringify([map, m.headerRow, pv.headers])}
                mappingId={m.id} headers={pv.headers} samples={pv.samples} headerRow={m.headerRow} confirmed={live}
                importable={pv.missing.length === 0 ? pv.valid : null}
                map={{ externalId: map.externalId, name: map.name, acquiredAt: map.acquiredAt ?? "", campaign: map.campaign ?? "", source: map.source ?? "", owner: pv.resolved.owner ?? "", sheetStatus: pv.resolved.sheetStatus ?? "", followUp: map.followUp ?? "", notes: map.notes ?? "", summary: map.summary ?? "", contact: map.contact ?? [] }}
              />
            </>
          )}
      </div>
    </section>
  );
}
