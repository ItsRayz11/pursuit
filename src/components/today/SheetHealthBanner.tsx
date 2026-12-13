import Link from "next/link";
import { AlertTriangle, ChevronRight, Loader, PauseCircle, UserX } from "lucide-react";
import { sheetHealth, type SheetState } from "@/lib/sheethealth";

const LABEL: Record<Exclude<SheetState, "ok">, { text: string; tone: "crit" | "warn" | "acc" }> = {
  error: { text: "Needs attention", tone: "crit" },
  stalled: { text: "Not syncing", tone: "warn" },
  importing: { text: "Importing", tone: "acc" },
};

/** Shown on Today to people who manage the workspace, only when a connected Google Sheet needs a look. */
export async function SheetHealthBanner({ workspaceId }: { workspaceId: string }) {
  // An extra on Today: if it cannot be worked out, Today still loads without it.
  const sheets = await sheetHealth([workspaceId]).catch((e) => { console.error("sheet health", e); return []; });
  const rows = sheets.filter((s) => s.state !== "ok" || s.unmatchedOwners > 0);
  if (!rows.length) return null;
  const bad = rows.some((s) => s.state === "error" || s.state === "stalled");
  return (
    <section className={`panel glass sheet-health${bad ? " bad" : ""}`} aria-label="Google Sheets status">
      <ul>
        {rows.map((s) => {
          const l = s.state === "ok" ? null : LABEL[s.state];
          return (
            <li key={s.id}>
              <span className="sh-ic" aria-hidden="true">
                {s.state === "error" ? <AlertTriangle size={16} /> : s.state === "stalled" ? <PauseCircle size={16} /> : s.state === "importing" ? <Loader size={16} /> : <UserX size={16} />}
              </span>
              <div className="sh-body">
                <p className="sh-title"><b>{s.title}</b>{l && <span className={`pill ${l.tone}`}>{l.text}</span>}</p>
                {s.state === "importing" && <p className="sub">Leads are still coming in. Each run adds more until the whole sheet is in.</p>}
                {s.reason && <p className="sub">{s.reason}</p>}
                {s.unmatchedOwners > 0 && (
                  <p className="sub">
                    {s.unmatchedOwners === 1 ? "1 owner name" : `${s.unmatchedOwners} owner names`} in the sheet {s.unmatchedOwners === 1 ? "isn't" : "aren't"} matched to a teammate, so those leads have no owner and get no follow-ups.
                  </p>
                )}
              </div>
              <Link className="chip" href={s.state === "ok" ? "/integrations#owners" : `/integrations#sheet-${s.id}`}>{s.state === "ok" ? "Match names" : "Open Sheets"} <ChevronRight size={14} aria-hidden="true" /></Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
