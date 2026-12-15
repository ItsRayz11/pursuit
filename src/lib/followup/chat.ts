import { fromZonedTime } from "date-fns-tz";
import { normalizePhone } from "@/lib/phone";
import { localMinutes } from "@/lib/schedule";

/** Reads pasted WhatsApp text: who wrote what and when. Pure rules, no AI. Text in any other shape is kept as it is. */
export type Who = "lead" | "me" | "other";
export type ChatMsg = { at: Date | null; who: Who; sender: string; text: string };
export type ParsedChat = {
  messages: ChatMsg[];
  /** Who wrote last, when that is clear. */
  lastFrom: "lead" | "me" | null;
  lastLeadAt: Date | null;
  /** The usual minute of the day this lead writes, in the workspace time zone. Null until there are three dated messages. */
  replyMin: number | null;
  /** What we wrote after the lead's last message, one entry per sitting (messages within 12 hours are one attempt). Dated messages only. */
  sent: { at: Date; text: string }[];
  /** Our side already calls this lead "bhai". */
  bhai: boolean;
};

const TIME = String.raw`(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?\s?(?:m\b\.?)?`;
const DATE = String.raw`(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})`;
const EXPORT = new RegExp(`^\\[?${DATE},?\\s+${TIME}\\]?\\s*(?:-\\s*)?(.*)$`, "i"); // 11/12/2026, 3:45 PM - Name: text   [11/12/2026, 15:45:10] Name: text
const COPIED = new RegExp(`^\\[${TIME},\\s*${DATE}\\]\\s*(.*)$`, "i"); // [3:45 PM, 12/11/2026] Name: text
const SENDER = /^([^:]{1,60}):\s?([\s\S]*)$/;
/** Lines WhatsApp writes itself. iPhone exports credit some of them to the contact, so they would read as the lead writing. */
/** Lines WhatsApp writes itself. iPhone exports credit some of them to the contact, so they would read as the lead writing.
 *  Matched on WhatsApp's own wording, so a lead who writes "my security code changed" is still heard. */
const NOTICE = new RegExp(`^(?:${[
  String.raw`messages and calls are end-to-end encrypted`, String.raw`messages to this chat and calls are now secured`,
  String.raw`this business (?:uses|is using) a secure service`, String.raw`this business works with other companies`, String.raw`this chat is with a business account`,
  String.raw`.{1,80} is a contact\.?$`, String.raw`missed (?:group )?(?:voice|video) call\.?$`,
  String.raw`your security code with .{1,80} changed`, String.raw`.{1,80}'s security code changed`,
  String.raw`.{1,80} changed their phone number to a new number`, String.raw`.{1,80} changed to \+?[\d\s()-]{7,}\.?$`,
  String.raw`disappearing messages (?:were|are) (?:turned|now)`, String.raw`.{1,80} turned (?:on|off) disappearing messages`,
  String.raw`you (?:blocked|unblocked) this contact\.?$`,
].join("|")})`, "i");
const MEDIA = /^<?(media|audio|image|video|sticker|document) omitted>?$|^\S+\.(opus|ogg|m4a|mp3|jpg|jpeg|png|mp4|pdf)\s*\(file attached\)$|^<attached: [^>]+>$/i;

type Opts = { leadName: string; leadPhone: string | null; myNames: string[]; tz: string; now: Date };
type Head = { a: number; b: number; y: number; h: number; m: number; rest: string };

const words = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 3);

function head(line: string): Head | null {
  let d: RegExpMatchArray | null = line.match(EXPORT);
  let date: string[], time: (string | undefined)[], rest: string;
  if (d) { date = d.slice(1, 4); time = d.slice(4, 7); rest = d[7]; }
  else if ((d = line.match(COPIED))) { time = d.slice(1, 4); date = d.slice(4, 7); rest = d[7]; }
  else return null;
  let h = Number(time[0]);
  const ap = time[2]?.toLowerCase();
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  const n = date.map(Number);
  // 2026-12-11 is written year first; everything else ends with the year.
  const [a, b, y] = date[0].length === 4 ? [n[2], n[1], n[0]] : [n[0], n[1], n[2] < 100 ? 2000 + n[2] : n[2]];
  return { a, b, y, h, m: Number(time[1]), rest };
}

/** 11/12 is 11 December or November 12 depending on the phone. A part above 12 settles it; otherwise the reading closest to today that is not in the future. */
function dayFirst(heads: Head[], o: Opts): boolean {
  if (heads.some((x) => x.a > 12)) return true;
  if (heads.some((x) => x.b > 12)) return false;
  const last = heads.at(-1);
  if (!last) return true;
  const ago = (dmy: boolean) => { const d = o.now.getTime() - toDate(last, dmy, o.tz).getTime(); return d < -86_400_000 ? Infinity : Math.abs(d); };
  return ago(true) <= ago(false);
}
function toDate(x: Head, dmy: boolean, tz: string): Date {
  const p = (n: number) => String(n).padStart(2, "0");
  return fromZonedTime(`${x.y}-${p(dmy ? x.b : x.a)}-${p(dmy ? x.a : x.b)}T${p(x.h)}:${p(x.m)}:00`, tz);
}

/** The sender of every dated line, in order. Lines without a date or a sender are left out. */
export function datedSenders(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").split(/\r?\n/)) {
    const h = head(line);
    const s = h?.rest.match(SENDER);
    if (s && !NOTICE.test(s[2].trim())) out.push(s[1].trim());
  }
  return out;
}

export function parseChat(raw: string, o: Opts): ParsedChat {
  const text = raw.replace(/[‎‏‪-‮⁦-⁩]/g, "").replace(/[  ]/g, " ");
  const rows: { head: Head | null; sender: string; text: string; notice?: boolean }[] = [];
  const mine = new Set(o.myNames.flatMap(words));
  const theirs = words(o.leadName);
  const phone = normalizePhone(o.leadPhone);
  const isMe = (s: string) => /^(you|me|main|mein)$/i.test(s.trim()) || words(s).some((w) => mine.has(w) && !theirs.includes(w));
  const isLead = (s: string) => /^(lead|customer|client)$/i.test(s.trim()) || words(s).some((w) => theirs.includes(w) && !mine.has(w)) || (!!phone && normalizePhone(s) === phone);

  for (const line of text.split(/\r?\n/)) {
    const h = head(line);
    const s = (h ? h.rest : line).match(SENDER);
    // No sender = a WhatsApp notice. A notice credited to someone stays as a row, so the lines under it are not added to the message before.
    if (h) { if (s) rows.push({ head: h, sender: s[1].trim(), text: s[2].trim(), notice: NOTICE.test(s[2].trim()) }); }
    else if (s && (isMe(s[1]) || isLead(s[1]))) rows.push({ head: null, sender: s[1].trim(), text: s[2].trim() });
    else if (rows.length && line.trim()) rows.at(-1)!.text += `\n${line.trim()}`;
  }

  const senders = [...new Set(rows.flatMap((r) => (r.notice ? [] : [r.sender])))];
  const who = new Map<string, Who>(senders.map((s) => [s, isLead(s) ? "lead" : isMe(s) ? "me" : "other"]));
  // Two people talking and one of them is known: the other one is known too.
  if (senders.length === 2) {
    const [a, b] = senders;
    for (const [x, y] of [[a, b], [b, a]]) if (who.get(x) !== "other" && who.get(y) === "other") who.set(y, who.get(x) === "lead" ? "me" : "lead");
  }
  const dmy = dayFirst(rows.flatMap((r) => (r.head ? [r.head] : [])), o);
  const messages = rows.filter((r) => r.text && !r.notice).map((r): ChatMsg => {
    const at = r.head ? toDate(r.head, dmy, o.tz) : null;
    return { at: at && !Number.isNaN(at.getTime()) ? at : null, who: who.get(r.sender)!, sender: r.sender, text: MEDIA.test(r.text) ? "(voice note or file)" : r.text };
  });
  const last = messages.at(-1);
  const leadAt = messages.filter((m) => m.who === "lead" && m.at).map((m) => m.at!);
  const sent: ParsedChat["sent"] = [];
  for (const m of messages.slice(messages.findLastIndex((x) => x.who === "lead") + 1)) {
    if (m.who !== "me" || !m.at) continue;
    const open = sent.at(-1);
    if (open && m.at.getTime() - open.at.getTime() < 12 * 3_600_000) { open.text += `\n${m.text}`; open.at = m.at; }
    else sent.push({ at: m.at, text: m.text });
  }
  const mins = leadAt.map((d) => localMinutes(d, o.tz)).sort((a, b) => a - b);
  return {
    messages,
    lastFrom: last && last.who !== "other" ? last.who : null,
    lastLeadAt: leadAt.at(-1) ?? null,
    replyMin: mins.length >= 3 ? mins[Math.floor(mins.length / 2)] : null,
    sent,
    bhai: messages.some((m) => m.who === "me" && /\bbha+i+\b|بھائی/i.test(m.text)),
  };
}

/** The conversation with names replaced by roles, newest part kept when it is long. */
export function transcript(p: ParsedChat, raw: string, tz: string, max = 8000): string {
  const t = p.messages.length
    ? p.messages.map((m) => `${m.at ? `[${m.at.toLocaleString("sv-SE", { timeZone: tz }).slice(0, 16)}] ` : ""}${m.who === "lead" ? "LEAD" : m.who === "me" ? "US" : "UNKNOWN"}: ${m.text}`).join("\n")
    : raw.trim();
  if (t.length <= max) return t;
  // Start at a whole line (or word), so half a phone number is never left where the privacy step cannot see it.
  const cut = t.slice(-max);
  return `…${cut.includes("\n") ? cut.slice(cut.indexOf("\n") + 1) : cut.replace(/^[^\p{L}]*\S*\s/u, "")}`;
}
