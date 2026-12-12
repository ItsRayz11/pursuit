import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { inQuietHours, localMinutes, type Settings } from "@/lib/schedule";

/** When to write to a card lead next, and why. What the lead said comes first; the fixed spacing is only for silence. */
const DAY = 86_400_000, MIN = 60_000;
/** Days from each unanswered message to the next: about days 2, 5, 10 and 21 after the first one, then monthly. */
const GAPS = [2, 3, 5, 11];
const MONTH = 30;
/** The first message, four follow-ups, then three monthly ones. */
export const ASK_STOP_AT = 8;
/** Someone who never answered at all gets two messages. More of them is what gets a number reported and banned. */
export const COLD_STOP_AT = 2;
export const COLD_WHY = `Never answered ${COLD_STOP_AT} messages. Call them, or close the lead`;
/** Never heard from: no reply on record, and no stage that only a reply can reach. */
export const neverReplied = (l: { lastReplyAt: Date | null; stage: string }) => !l.lastReplyAt && l.stage === "new";

export type Plan = { at: Date; why: string };
export type PlanInput = {
  now: Date; tz: string; quiet: Settings["quiet"];
  /** Messages sent since the lead last replied, counting the one just sent. */
  unanswered: number;
  lastFrom: "lead" | "me" | null;
  /** They have never answered (neverReplied). */
  cold?: boolean;
  /** When we last wrote, or else last spoke. The days are counted from here; now when left out. */
  since?: Date | null;
  /** A day ("2026-12-15") or a moment the lead gave ("2026-12-15T18:00"), workspace time. */
  promised?: string | null;
  wait?: { days: number; reason: string } | null;
  replyMin?: number | null;
  /** Spreads leads over the afternoon, so they do not all come due in the same minute. */
  seed?: string;
};

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Moves a time out of quiet hours and Friday prayers. */
export function fit(at: Date, tz: string, quiet: Settings["quiet"]): Date {
  let d = at;
  for (let i = 0; i < 3; i++) {
    const m = localMinutes(d, tz);
    if (inQuietHours(d, tz, quiet)) {
      const [h, mm] = quiet.end.split(":").map(Number);
      const end = h * 60 + mm;
      d = new Date(d.getTime() + ((end - m + 1440) % 1440 || 1440) * MIN);
    } else if (formatInTimeZone(d, tz, "i") === "5" && m >= 750 && m < 870) d = new Date(d.getTime() + (870 - m) * MIN);
    else break;
  }
  return d;
}

/** The minute of the day to write: when this lead usually answers, otherwise somewhere from 15:00 to 20:00. */
function preferred(i: PlanInput): number {
  if (i.replyMin != null) return i.replyMin;
  let h = 0;
  for (const ch of i.seed ?? "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 900 + (h % 21) * 15;
}
const onDay = (day: string, i: PlanInput) => fit(fromZonedTime(`${day}T${hhmm(preferred(i))}:00`, i.tz), i.tz, i.quiet);
const inDays = (n: number, i: PlanInput, from = i.now) => onDay(formatInTimeZone(new Date(from.getTime() + n * DAY), i.tz, "yyyy-MM-dd"), i);
const soon = (i: PlanInput) => fit(new Date(i.now.getTime() + 30 * MIN), i.tz, i.quiet);

/** The usual writing hour, `n` days from today. Null when that has passed or is less than half an hour away. */
export function slotOn(n: number, i: Pick<PlanInput, "now" | "tz" | "quiet" | "replyMin" | "seed">): Date | null {
  const at = inDays(n, i as PlanInput);
  return at.getTime() >= i.now.getTime() + 30 * MIN ? at : null;
}

/** The moment the lead gave, or null when there is none or it has passed. */
export function promisedAt(i: Pick<PlanInput, "promised" | "now" | "tz" | "quiet" | "replyMin" | "seed">): Date | null {
  const p = i.promised?.trim();
  if (!p || !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(p) || Number.isNaN(Date.parse(p))) return null;
  const at = p.length > 10 ? fromZonedTime(`${p}:00`, i.tz) : onDay(p, i as PlanInput);
  if (Number.isNaN(at.getTime())) return null;
  if (at.getTime() > i.now.getTime()) return at;
  // They said "today" and the usual hour has passed: soon, not tomorrow.
  return p.length === 10 && p === formatInTimeZone(i.now, i.tz, "yyyy-MM-dd") ? fit(new Date(i.now.getTime() + 30 * MIN), i.tz, i.quiet) : null;
}

export function planNext(i: PlanInput): Plan {
  const p = promisedAt(i);
  if (p) return { at: p, why: "They asked for this time" };
  if (i.wait && i.wait.days >= 1) return { at: inDays(Math.min(90, Math.round(i.wait.days)), i), why: i.wait.reason.trim().slice(0, 200) || "What they told us" };
  if (i.lastFrom === "lead") return { at: soon(i), why: "They wrote last and are waiting for an answer" };
  const n = Math.max(1, i.unanswered);
  const days = GAPS[n - 1] ?? MONTH;
  // An old chat added today: the next message may be due already.
  const at = inDays(days, i, i.since && i.since < i.now ? i.since : i.now);
  const why = i.cold && i.unanswered >= COLD_STOP_AT ? COLD_WHY : n >= ASK_STOP_AT ? "Three monthly messages without an answer. Decide whether to stop"
    : n > GAPS.length ? "Monthly check-in" : i.unanswered < 1 ? "To keep the conversation going" : n === 1 ? "No answer to the last message yet" : `No answer to the last ${n} messages`;
  return { at: at > i.now ? at : soon(i), why };
}
