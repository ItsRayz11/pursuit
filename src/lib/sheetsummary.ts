import { formatInTimeZone } from "date-fns-tz";
import { NOW_LABEL, STAGE_LABEL, type Now, type Stage } from "@/lib/journey";

/** The one column Pursuit writes its own line into. The team's Notes column is never touched. */
export const SUMMARY_HEADER = "Pursuit summary";
const MAX = 300;
const NOTE_MAX = 140;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const CLOSED_LABEL: Record<string, string> = {
  converted: "Won", not_interested: "Not interested", dropped: "Dropped",
};
const STATUS_LABEL: Record<string, string> = {
  new: "New", contacted: "Contacted", interested: "Interested", proposal_sent: "Proposal sent", converted: "Won",
  no_response: "No response", not_interested: "Not interested", cold: "Cold",
};

export type SummaryInput = {
  card: boolean;
  status: string;
  stage: string;
  nowState: string;
  attempts: number;
  nextAt: Date | null;
  closedAt: Date | null;
  outcome: string | null;
  /** The last result a person logged, as the timeline shows it, e.g. "Seen and replied (WhatsApp)". */
  touch: { text: string; at: Date; note: string | null } | null;
  /** The latest note entry on the lead. */
  note: { text: string; at: Date } | null;
};

/** One short line for the sheet: last result, where the lead stands, what is next, and the newest note. */
export function summaryText(i: SummaryInput, tz: string): string {
  const day = (d: Date) => formatInTimeZone(d, tz, "d MMM");
  const parts: string[] = [];
  if (i.closedAt) parts.push(`Closed ${day(i.closedAt)}: ${CLOSED_LABEL[i.outcome ?? ""] ?? "closed"}`);
  if (i.touch) parts.push(`${day(i.touch.at)}: ${cut(flat(i.touch.text), 80)}`);
  if (!i.closedAt) {
    const where = i.card
      ? [STAGE_LABEL[i.stage as Stage], NOW_LABEL[i.nowState as Now]?.toLowerCase()].filter(Boolean).join(", ")
      : STATUS_LABEL[i.status] ?? i.status;
    if (where) parts.push(where);
    if (i.nextAt) parts.push(`Next ${day(i.nextAt)}`);
  }
  if (i.attempts > 0) parts.push(`${i.attempts} ${i.attempts === 1 ? "try" : "tries"}`);
  const notes = [i.touch?.note ? { text: i.touch.note, at: i.touch.at } : null, i.note].filter((n): n is { text: string; at: Date } => !!n && !!flat(n.text));
  const newest = notes.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (newest) parts.push(`Note: ${cut(flat(newest.text), NOTE_MAX)}`);
  return cut(parts.join(" · "), MAX);
}

/**
 * Where the summary goes: the existing "Pursuit summary" column (0-based), or a new one right after the last used column.
 * `add` says the header still has to be written.
 */
export function summaryColumn(table: string[][], headerRow: number): { col: number; add: boolean } {
  const headers = table[headerRow] ?? [];
  const at = headers.findIndex((h) => flat(h ?? "").toLowerCase() === SUMMARY_HEADER.toLowerCase());
  if (at >= 0) return { col: at, add: false };
  return { col: table.reduce((n, r) => Math.max(n, r.length), 0), add: true };
}
