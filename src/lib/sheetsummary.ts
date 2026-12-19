import { formatInTimeZone } from "date-fns-tz";
import { NOW_LABEL, STAGE_LABEL, type Now, type Stage } from "@/lib/journey";

/** The column Pursuit adds for its record when the tab has not chosen one (ColumnMap.summary). */
export const SUMMARY_HEADER = "Pursuit summary";
/** Raise when the record's format changes: every row is written again once. 2 = status line plus dated actions. */
export const SUMMARY_VERSION = 2;
/** The most actions listed in the cell, newest first. Older ones stay in Pursuit's Activity. */
export const SUMMARY_ACTIONS = 8;
const MAX = 900;
const LINE_MAX = 90;
const REPLY_MAX = 100;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const CLOSED_LABEL: Record<string, string> = {
  converted: "Won", not_interested: "Not interested", dropped: "Dropped", invalid: "Invalid", no_response: "No response",
};
const STATUS_LABEL: Record<string, string> = {
  new: "New", contacted: "Contacted", interested: "Interested", proposal_sent: "Proposal sent", converted: "Won",
  no_response: "No response", not_interested: "Not interested", cold: "Cold",
};

/** One result a person logged, as the timeline shows it, e.g. "Message sent (WhatsApp). Retry scheduled", with their reply if typed. */
export type SummaryTouch = { text: string; at: Date; note: string | null };

export type SummaryInput = {
  card: boolean;
  status: string;
  stage: string;
  nowState: string;
  attempts: number;
  nextAt: Date | null;
  closedAt: Date | null;
  outcome: string | null;
  /** Logged results, any order; the newest SUMMARY_ACTIONS are listed. */
  touches: SummaryTouch[];
  /** The lead's own notes, shown under the status line when the summary lives in the team's Notes column. */
  notes?: string | null;
};
const NOTES_MAX = 300;

/**
 * "No answer (Call). Retry scheduled (attempt 1 of 3)" reads as "Call · No answer": the channel, then the result, without
 * Pursuit's own scheduling remarks. Text in another shape ("They replied on WhatsApp: …") is kept as it is, shortened.
 */
export function actionLine(text: string): string {
  const t = flat(text);
  const m = /^(.+?) \(([^()]+)\)(?:\.|$)/.exec(t);
  return m ? `${m[2].charAt(0).toUpperCase()}${m[2].slice(1)} · ${m[1]}` : cut(t, LINE_MAX);
}

/**
 * The record for the sheet: where the lead stands on the first line, then one dated line per call or message, newest first.
 *   Interested, waiting for reply · Next 18 Dec · 3 tries
 *   16 Dec · WhatsApp · Interested: "will apply tonight"
 *   15 Dec · Call · No answer
 */
export function summaryText(i: SummaryInput, tz: string): string {
  const day = (d: Date) => formatInTimeZone(d, tz, "d MMM");
  const head: string[] = [];
  if (i.closedAt) head.push(`Closed ${day(i.closedAt)}: ${CLOSED_LABEL[i.outcome ?? ""] ?? "closed"}`);
  else {
    const where = i.card
      ? [STAGE_LABEL[i.stage as Stage], NOW_LABEL[i.nowState as Now]?.toLowerCase()].filter(Boolean).join(", ")
      : STATUS_LABEL[i.status] ?? i.status;
    if (where) head.push(where);
    if (i.nextAt) head.push(`Next ${day(i.nextAt)}`);
  }
  if (i.attempts > 0) head.push(`${i.attempts} ${i.attempts === 1 ? "try" : "tries"}`);

  const lines = [head.join(" · ")];
  const own = i.notes ? flat(i.notes) : "";
  if (own) lines.push(`Notes: ${cut(own, NOTES_MAX)}`);
  const newest = [...i.touches].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, SUMMARY_ACTIONS);
  for (const t of newest) {
    const reply = t.note ? flat(t.note) : "";
    const line = `${day(t.at)} · ${actionLine(t.text)}${reply ? `: “${cut(reply, REPLY_MAX)}”` : ""}`;
    // Never cut a line in half: the record ends at the last action that fits.
    if ([...lines, line].join("\n").length > MAX) break;
    lines.push(line);
  }
  return cut(lines.filter(Boolean).join("\n"), MAX);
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
