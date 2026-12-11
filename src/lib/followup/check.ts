/** The last gate before a draft is shown. The AI is asked to follow these rules; this makes sure it did. */
export type CheckInput = {
  /** Live facts, as given to the AI (with their end dates). */
  facts: string[];
  /** What was said so far (already without personal details). Numbers the lead gave may be repeated. */
  said: string;
  /** Amounts the chosen angle may mention. */
  extra?: number[];
  /** The name used for this lead. */
  name: string;
  bhai: boolean;
};

const UNIT: Record<string, number> = { k: 1e3, thousand: 1e3, hazaar: 1e3, hazar: 1e3, lakh: 1e5, lac: 1e5, million: 1e6, m: 1e6, crore: 1e7 };
const NUM = /(\$|usd|rs\.?|pkr)?\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(%|percent\b|feesad\b|fisad\b)|\s?(k|thousand|hazaar|hazar|lakh|lac|million|m|crore)\b)?/gi;
type Num = { value: number; pct: boolean; raw: string; after: string };

function numbers(text: string): Num[] {
  return [...text.matchAll(NUM)].map((m) => ({
    value: Number(m[2].replace(/,/g, "")) * (m[4] ? UNIT[m[4].toLowerCase()] : 1), pct: !!m[3], raw: m[0].trim(), after: text.slice(m.index + m[0].length, m.index + m[0].length + 14),
  }));
}
const TIMEWORD = /^\s?-?\s?(din|dino|days?|minutes?|mins?|ghant\w*|hours?|haft\w*|weeks?|mahin\w*|months?|baje|bajay|pm|am|steps?)\b|^:\d{2}/i;
const MONTH = /^\s?(st|nd|rd|th|tareekh)?\s?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
/** Words that promise something. Each may appear only when a live fact says it too. */
const OFFER: [RegExp, string][] = [
  [/cash\s?back/i, "cashback"], [/refund|wapas mil/i, "a refund"], [/bonus/i, "a bonus"], [/reward/i, "a reward"], [/milestone/i, "a milestone"], [/discount/i, "a discount"], [/\bfree\b|\bmuft\b/i, "something free"],
];
const PRESSURE = /last chance|limited (time|seats|slots|offer)|sirf aaj|aakh?ri m(a|o)u?qa|jaldi (karein|kar lein|karen)|hurry|don'?t miss|act now|urgent/i;
const MONEY = /(usdt|dollars?|crypto)\b.{0,40}\b(sell|buy|khar[ei]+d\w*|bech\w*|rate|arrange|provide)\b|\b(sell|buy|khar[ei]+d\w*|bech\w*|rate|arrange|provide)\b.{0,40}\b(usdt|dollars?|crypto)\b|exchange rate|jazz\s?cash|easy\s?paisa|\biban\b|account number|wallet address/i;

/** Problems in plain words; an empty list means the draft may be shown. */
export function checkDraft(text: string, i: CheckInput): string[] {
  const out: string[] = [];
  const t = text.trim();
  if (!t) return ["It is empty."];
  if (t.split(/\n+/).length > 2 || t.length > 320) out.push("It is longer than two lines.");
  if ((t.match(/[?؟]/g) ?? []).length > 1) out.push("It asks more than one question.");
  if (/\[[A-Z ]+\]/.test(t)) out.push("It has an unfilled placeholder.");
  if (/https?:|www\.|\b[\w-]+\.(com|net|org|io|me|pk|link|app)\b/i.test(t)) out.push("It has a link. Add links yourself.");
  if (i.name) {
    const n = t.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter((w) => w === i.name.toLowerCase()).length;
    if (n > 1) out.push("It uses the name more than once.");
  }
  if (!i.bhai && /\bbha+i+\b|بھائی/i.test(t)) out.push("It says “bhai”, which you have not used with this lead.");
  if (PRESSURE.test(t)) out.push("It pushes with false urgency.");
  if (MONEY.test(t)) out.push("It talks about buying or selling USDT, a rate or a payment. Handle that yourself.");

  const facts = i.facts.join("\n");
  // Dates are kept apart, so the 12 in 2026-12-31 never excuses a "$12".
  const days = [...facts.matchAll(/(\d{4})-\d{2}-(\d{2})/g)].map((m) => Number(m[2]));
  const factNums = numbers(facts.replace(/\d{4}-\d{2}-\d{2}/g, " "));
  const same = (a: Num, b: Num) => a.value === b.value && a.pct === b.pct;
  const promises = OFFER.filter(([re]) => re.test(t));
  for (const [re, what] of promises) if (!re.test(facts)) out.push(`It mentions ${what}, which no confirmed fact covers.`);
  if (/\b(percent|feesad|fisad)\b/i.test(t) && !numbers(t).some((n) => n.pct)) out.push("It gives a percentage in words.");
  const saidNums = numbers(i.said);
  for (const n of numbers(t)) {
    if (factNums.some((f) => same(f, n))) continue;
    if (!n.pct && MONTH.test(n.after) && (!promises.length || days.includes(n.value))) continue;
    if (!n.pct && (TIMEWORD.test(n.after) || i.extra?.includes(n.value))) continue;
    // The minutes in "5:30" are read as their own number.
    if (!n.pct && new RegExp(`\\d:${n.raw}\\b`).test(t)) continue;
    if (!n.pct && !promises.length && saidNums.some((s) => same(s, n))) continue;
    out.push(`It says “${n.raw}”, which is not in the offer facts.`);
  }
  return [...new Set(out)];
}

/** Small clean-ups that need no second try. */
export const tidy = (s: string) => s.trim().replace(/^["“”']+|["“”']+$/g, "").replace(/\s*[—–]\s*/g, ", ").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
