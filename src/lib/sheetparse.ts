import { normalizePhone } from "@/lib/phone";

/** Pure helpers for reading a worksheet. No database or network access, so they are unit tested. */

export type ColumnMap = {
  externalId: string; // persistent lead id column (never a row number)
  name: string;
  acquiredAt?: string;
  campaign?: string;
  source?: string;
  owner?: string; // free-text name resolved through identity aliases
  sheetStatus?: string; // kept for display only; the CRM owns status
  contact: string[]; // every column that may hold a phone or an email
  // Progress the team already tracks in the sheet. All optional: a tab without them still imports.
  followUp?: string; // stage: Contact Started, 24H, 48H, Final, Not Interested, No Response
  notes?: string;
  /** Where Pursuit writes its summary. Not set: a column headed "Pursuit summary", added when missing. May be the Notes column. */
  summary?: string;
  cardStatus?: string; // 1.Downloaded ... 4.Spending
  salesQualified?: string; // checkbox columns
  /** Unticked = the team does not work this lead: it gets no follow-ups (sheetprogress.notQualified). */
  marketingQualified?: string;
  completedMeeting?: string;
  onboarded?: string;
  referralCode?: string;
  /** Optional. When not set, a column whose header looks like a company or website question is used (see guessColumn). */
  company?: string;
  website?: string;
};

export const DEFAULT_COLUMN_MAP: ColumnMap = {
  externalId: "id",
  name: "full_name",
  acquiredAt: "created_time",
  campaign: "campaign_name",
  source: "platform",
  owner: "Contacted y",
  sheetStatus: "Status",
  contact: ["whatsapp_number", "phone_number", "email"],
  followUp: "Lead Follow Up",
  notes: "Notes",
  cardStatus: "Card Status",
  salesQualified: "sales qualified",
  marketingQualified: "marketing qualified",
  completedMeeting: "completed meeting",
  onboarded: "onboarded",
  referralCode: "referral code",
};

export function parseSheetUrl(input: string): { spreadsheetId: string; gid: string | null } | null {
  const m = input.trim().match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (!m) return null;
  const gid = input.match(/[#?&]gid=(\d+)/)?.[1] ?? null;
  return { spreadsheetId: m[1], gid };
}

/** Reads the tab names and ids out of a link-shared sheet's public "htmlview" page. Returns [] when the page lists none (for example a private sheet). */
export function parseTabList(html: string): { gid: string; title: string }[] {
  const unescape = (s: string) =>
    s.replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\(.)/g, "$1");
  const out: { gid: string; title: string }[] = [];
  const seen = new Set<string>();
  const re = /items\.push\(\{name:\s*"((?:[^"\\]|\\.)*)",\s*pageUrl:\s*"(?:[^"\\]|\\.)*",\s*gid:\s*"(\d+)"/g;
  for (const m of html.matchAll(re)) {
    if (seen.has(m[2])) continue;
    seen.add(m[2]);
    out.push({ gid: m[2], title: unescape(m[1]).trim() || `Worksheet ${m[2]}` });
  }
  return out;
}

/** RFC 4180 CSV: quoted fields, escaped quotes, and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(f); f = ""; rows.push(row); row = [];
    } else f += ch;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}

const norm = (h: string) => h.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Column indexes for a header name. Duplicate headers (e.g. two "whatsapp_number") all match.
 * "Status#2" means the second column called "Status", for tabs where two columns share a name but hold different things.
 */
export function indexesOf(headers: string[], name: string | undefined): number[] {
  if (!name) return [];
  const all = (n: string) => headers.flatMap((h, i) => (norm(h) === n ? [i] : []));
  const exact = all(norm(name));
  if (exact.length) return exact;
  const nth = name.match(/^(.*)#(\d+)$/);
  if (!nth) return [];
  const i = all(norm(nth[1]))[Number(nth[2]) - 1];
  return i === undefined ? [] : [i];
}

/**
 * Some tabs have two "Status" columns and no owner column: the first holds the owner's name, the second the real status.
 * Reading both as one would show the owner as the status, and writing back would overwrite the owner.
 */
export function resolveMap(headers: string[], map: ColumnMap): ColumnMap {
  if (!map.sheetStatus || indexesOf(headers, map.sheetStatus).length < 2) return map;
  const base = (n: string) => norm(n.replace(/#\d+$/, ""));
  const statusCols = indexesOf(headers, map.sheetStatus);
  const ownerCols = map.owner ? indexesOf(headers, map.owner) : [];
  // An owner picked as one of the duplicates ("Status#1") leaves the other one as the status, never both.
  if (ownerCols.length === 1 && statusCols.includes(ownerCols[0])) {
    const rest = statusCols.filter((i) => i !== ownerCols[0]);
    return { ...map, sheetStatus: `${map.sheetStatus}#${statusCols.indexOf(rest[0]) + 1}` };
  }
  const ownerHasOwnColumn = !!map.owner && base(map.owner) !== base(map.sheetStatus) && ownerCols.length > 0;
  return ownerHasOwnColumn ? map : { ...map, owner: `${map.sheetStatus}#1`, sheetStatus: `${map.sheetStatus}#2` };
}

/** Strips emoji, digits and punctuation: "📄 Alex" -> "Alex". */
export function cleanAlias(v: string): string {
  return v.replace(/[^\p{L}\p{M}\s'.-]/gu, "").replace(/\s+/g, " ").trim();
}

export function parseSheetDate(v: string, tz: string, toUtc: (local: string, tz: string) => Date): Date | null {
  const t = v.trim();
  if (!t) return null;
  // An ISO time with its own offset ("2026-12-09T01:36:00+08:00", Facebook's created_time) is an exact instant:
  // the workspace zone does not apply.
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}(?::?\d{2})?)$/i);
  if (iso) {
    const [, Y, Mo, D, H, Mi, S = "00", off] = iso;
    const oh = off.toUpperCase() === "Z" ? 0 : +off.slice(1, 3), om = off.length > 3 ? +off.slice(-2) : 0;
    if (om > 59) return null;
    const o = (off[0] === "-" ? -1 : 1) * (oh * 60 + om);
    if (+Mo < 1 || +Mo > 12 || +D < 1 || +D > 31 || +H > 23 || +Mi > 59 || +S > 59 || Math.abs(o) > 14 * 60) return null;
    const ms = Date.UTC(+Y, +Mo - 1, +D, +H, +Mi, +S) - o * 60e3;
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  const time =String.raw`(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?`;
  let y: number, mo: number, d: number, hh = 12, mm = 0, ap: string | undefined;
  // M/D/YYYY or M/D/YY (Google Sheets, US locale). A two-digit year is in this century: "12/11/26" is 11 December 2026.
  // Lead dates are recent, so a two-digit year past next year is not trusted ("1/5/99" is not 2099).
  let m = t.match(new RegExp(String.raw`^(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})(?!\d)` + time));
  if (m && m[3].length === 2 && 2000 + +m[3] > new Date().getUTCFullYear() + 1) return null;
  if (m) { mo = +m[1]; d = +m[2]; y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; if (m[4]) { hh = +m[4]; mm = +m[5]; ap = m[6]; } }
  else if ((m = t.match(new RegExp(String.raw`^(\d{4})-(\d{2})-(\d{2})` + time)))) { y = +m[1]; mo = +m[2]; d = +m[3]; if (m[4]) { hh = +m[4]; mm = +m[5]; ap = m[6]; } }
  else return null;
  if (ap) {
    if (hh < 1 || hh > 12) return null;
    hh = (hh % 12) + (ap.toLowerCase() === "pm" ? 12 : 0);
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  const dt = toUtc(`${y}-${p(mo)}-${p(d)}T${p(hh)}:${p(mm)}:00`, tz);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Lead forms name these questions many ways ("company_name", "What is your business name?", "Website URL", "Facebook page link").
 * Returns the first header that reads like the field, so leads keep their company and website without any setup.
 */
export function guessColumn(headers: string[], field: "company" | "website"): number[] {
  const words = (h: string) => norm(h).replace(/[_?:.-]+/g, " ").replace(/\s+/g, " ").trim();
  const isWeb = (w: string) => /\b(website|web site|site|url|link|domain|page)\b/.test(w);
  const ix = headers.findIndex((h) => {
    const w = words(h);
    if (!w) return false;
    if (field === "website") return isWeb(w) && !/\b(email|phone|whatsapp|platform|campaign|ad|adset|form|id|name)\b/.test(w);
    return /\b(company|business|brand|store|shop|organi[sz]ation|firm|agency)\b/.test(w) && !isWeb(w)
      && !/\b(email|phone|size|type|industry|category|budget|spend|revenue|employees|role|title)\b/.test(w);
  });
  return ix < 0 ? [] : [ix];
}

/** A website cell worth keeping: something with a dot and no spaces, such as "acme.pk" or "https://fb.com/acme". */
export function cleanWebsite(v: string): string | null {
  const t = v.trim();
  if (!t || /\s/.test(t) || !/[a-z0-9-]\.[a-z]{2,}/i.test(t) || t.includes("@")) return null;
  return t.slice(0, 300);
}

/** Company and website read back from a lead's stored sheet row, for leads imported before these were read. */
export function companyFromRow(raw: unknown): { company: string | null; website: string | null } {
  const r = raw && typeof raw === "object" ? (raw as Record<string, string>) : {};
  const heads = Object.keys(r);
  const pick = (f: "company" | "website") => guessColumn(heads, f).map((i) => String(r[heads[i]] ?? "").trim()).find(Boolean) ?? "";
  return { company: pick("company").slice(0, 200) || null, website: cleanWebsite(pick("website")) };
}

export type ParsedRow = {
  externalId: string;
  /** The sheet had no usable id, so the lead is identified by phone ("p:…") or email ("e:…") until it has one. */
  weakId: boolean;
  name: string;
  phoneRaw: string | null;
  phoneNorm: string | null;
  email: string | null;
  emailNorm: string | null;
  campaign: string | null;
  source: string | null;
  ownerAlias: string | null;
  sheetStatus: string | null;
  acquiredAt: Date | null;
  raw: Record<string, string>;
  company: string | null;
  website: string | null;
  /** Raw progress cells; turned into CRM fields by sheetprogress. */
  /** notes: null when the tab has no Notes column, "" when the cell is empty. */
  progress: { stage: string | null; notes: string | null; card: string | null; salesQualified: string | null; marketingQualified: string | null; completedMeeting: string | null; onboarded: string | null; referralCode: string | null };
};

export type ParseResult = {
  rows: ParsedRow[]; skipped: { reason: string; count: number }[];
  /** Every skipped row with its row number in the sheet, so someone can find and fix it. */
  skippedRows: { row: number; reason: string }[];
  missingColumns: string[]; headers: string[];
};

/** Ids a row may have been stored under before the sheet had a usable one. */
export const weakKeys = (r: { phoneNorm: string | null; emailNorm: string | null }): string[] =>
  [r.phoneNorm && `p:${r.phoneNorm}`, r.emailNorm && `e:${r.emailNorm}`].filter((x): x is string => !!x);

export function parseWorksheet(
  table: string[][], rawMap: ColumnMap, tz: string, toUtc: (local: string, tz: string) => Date, headerRow = 0,
): ParseResult {
  const headers = (table[headerRow] ?? []).map((h) => h ?? "");
  const map = resolveMap(headers, rawMap);
  const missing: string[] = [];
  const need = (label: string, name: string | undefined, required: boolean) => {
    const ix = indexesOf(headers, name);
    if (!ix.length && required) missing.push(`${label} (“${name}”)`);
    return ix;
  };
  const idIx = need("Lead ID", map.externalId, true);
  const nameIx = need("Name", map.name, true);
  const dateIx = need("Created", map.acquiredAt, false);
  const campIx = need("Campaign", map.campaign, false);
  const srcIx = need("Source", map.source, false);
  const ownIx = need("Owner", map.owner, false);
  const stIx = need("Status", map.sheetStatus, false);
  const prog = {
    stage: indexesOf(headers, map.followUp), notes: indexesOf(headers, map.notes), card: indexesOf(headers, map.cardStatus),
    salesQualified: indexesOf(headers, map.salesQualified), marketingQualified: indexesOf(headers, map.marketingQualified), completedMeeting: indexesOf(headers, map.completedMeeting),
    onboarded: indexesOf(headers, map.onboarded), referralCode: indexesOf(headers, map.referralCode),
  };
  const contactIx = map.contact.flatMap((c) => indexesOf(headers, c));
  const companyIx = map.company ? indexesOf(headers, map.company) : guessColumn(headers, "company");
  const websiteIx = map.website ? indexesOf(headers, map.website) : guessColumn(headers, "website");
  if (missing.length) return { rows: [], skipped: [], skippedRows: [], missingColumns: missing, headers };

  const skippedRows: { row: number; reason: string }[] = [];
  const out: ParsedRow[] = [];
  const rowOf = new Map<ParsedRow, number>();
  const seenIds = new Set<string>();
  const first = (r: string[], ix: number[]) => { for (const i of ix) { const v = (r[i] ?? "").trim(); if (v) return v; } return ""; };

  for (let n = headerRow + 1; n < table.length; n++) {
    const bump = (reason: string) => skippedRows.push({ row: n + 1, reason });
    const r = table[n];
    if (!r || r.every((c) => !c.trim() || /^false$/i.test(c.trim()))) continue; // blank filler rows, including rows that only hold empty checkboxes
    // A header row pasted again further down (every filled cell repeats its column's header) is not a lead.
    const filled = r.map((c, i) => [c.trim(), i] as const).filter(([c]) => c && !/^false$/i.test(c));
    if (filled.length && filled.every(([c, i]) => norm(c) === norm(headers[i] ?? ""))) { bump("repeated header row"); continue; }
    const sheetId = first(r, idIx);
    const name = first(r, nameIx);
    const cells = contactIx.map((i) => (r[i] ?? "").trim()).filter(Boolean);
    if (!sheetId && !name && !cells.length) continue; // a filler row that only holds a formula or a tick box
    const email = cells.find((c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) ?? null;
    const phoneRaw = cells.find((c) => !c.includes("@") && normalizePhone(c)) ?? null;
    const who = { phoneNorm: normalizePhone(phoneRaw), emailNorm: email ? email.toLowerCase() : null };
    if (!name) { bump("no name"); continue; }
    // A big numeric id shown as 1.23E+17 has lost digits; different leads would collide. Use the phone or email instead.
    const weakId = !sheetId || /^\d+(\.\d+)?e\+?\d+$/i.test(sheetId);
    const externalId = weakId ? weakKeys(who)[0] : sheetId;
    if (!externalId) { bump("no usable lead id, phone or email"); continue; }
    if (seenIds.has(externalId)) { bump(weakId ? "same person as another row" : "repeated lead id"); continue; }
    seenIds.add(externalId);

    const raw: Record<string, string> = {};
    headers.forEach((h, i) => { const v = (r[i] ?? "").trim(); if (h.trim() && v) raw[raw[h.trim()] === undefined ? h.trim() : `${h.trim()}#${i}`] = v.slice(0, 500); });

    const ownerText = first(r, ownIx);
    const parsed: ParsedRow = {
      externalId, weakId, name: name.slice(0, 200), phoneRaw, email, ...who,
      campaign: first(r, campIx) || null, source: first(r, srcIx) || null,
      ownerAlias: ownerText ? cleanAlias(ownerText) || null : null,
      sheetStatus: first(r, stIx) || null,
      acquiredAt: parseSheetDate(first(r, dateIx), tz, toUtc), raw,
      company: first(r, companyIx).slice(0, 200) || null, website: cleanWebsite(first(r, websiteIx)),
      progress: {
        stage: first(r, prog.stage) || null, notes: prog.notes.length ? first(r, prog.notes).slice(0, 2000) : null, card: first(r, prog.card) || null,
        salesQualified: first(r, prog.salesQualified) || null, marketingQualified: prog.marketingQualified.length ? first(r, prog.marketingQualified) : null, completedMeeting: first(r, prog.completedMeeting) || null,
        onboarded: first(r, prog.onboarded) || null, referralCode: first(r, prog.referralCode) || null,
      },
    };
    out.push(parsed); rowOf.set(parsed, n + 1);
  }
  // The same person can appear once with a real id and once without: the row with the real id is the lead.
  const known = new Set(out.filter((r) => !r.weakId).flatMap(weakKeys));
  const rows = out.filter((r) => {
    if (!r.weakId || !weakKeys(r).some((k) => known.has(k))) return true;
    skippedRows.push({ row: rowOf.get(r)!, reason: "same person as another row" });
    return false;
  });
  skippedRows.sort((a, b) => a.row - b.row);
  const counts = new Map<string, number>();
  for (const x of skippedRows) counts.set(x.reason, (counts.get(x.reason) ?? 0) + 1);
  return { rows, skipped: [...counts].map(([reason, count]) => ({ reason, count })), skippedRows, missingColumns: [], headers };
}

const NAMED: Record<string, string> = { quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
/** Decodes HTML character references in one pass, so "&amp;quot;" stays "&quot;". */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    const k = e.toLowerCase();
    return k === "amp" ? "&" : NAMED[k] ?? all;
  });
}
