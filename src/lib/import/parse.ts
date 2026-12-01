/**
 * Pure, browser-safe helpers for the import wizard: read CSV/TSV text, normalize rows, and guess which column holds which field.
 * No server or database code here, so the file is parsed in the browser and only mapped rows travel to the server.
 */
export type Field = "name" | "email" | "phone" | "company" | "title" | "website" | "location" | "source" | "status" | "notes";
export const FIELDS: { key: Field; label: string }[] = [
  { key: "name", label: "Name / contact" }, { key: "company", label: "Company" }, { key: "title", label: "Role or job title" },
  { key: "email", label: "Email" }, { key: "phone", label: "Phone / WhatsApp" }, { key: "website", label: "Website or job link" },
  { key: "location", label: "Location" }, { key: "source", label: "Source" }, { key: "status", label: "Status / stage" }, { key: "notes", label: "Notes" },
];
export type Mapping = Partial<Record<Field, number>>;

/** Picks the delimiter that splits the first lines most consistently (comma, semicolon or tab). */
export function sniffDelimiter(text: string): "," | ";" | "\t" {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  let best: "," | ";" | "\t" = ",", bestScore = -1;
  for (const d of [",", ";", "\t"] as const) {
    const counts = lines.map((l) => l.split(d).length - 1);
    if (!counts.length || counts[0] === 0) continue;
    const same = counts.filter((c) => c === counts[0]).length;
    const score = same * 10 + counts[0];
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

/** RFC 4180 parsing with a chosen delimiter: quoted fields, escaped quotes, newlines inside quotes. */
export function parseDelimited(text: string, delimiter = sniffDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = "", q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch;
    } else if (ch === '"' && f === "") q = true;
    else if (ch === delimiter) { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(f); f = ""; rows.push(row); row = [];
    } else f += ch;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/** First non-empty row is the header. Headers are made unique, rows padded/trimmed to header width, empty rows dropped. */
export function rowsToRecords(rows: (string | number | boolean | Date | null | undefined)[][]): { headers: string[]; records: string[][] } {
  const str = (v: unknown) => (v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim();
  const clean = rows.map((r) => r.map(str));
  const hi = clean.findIndex((r) => r.some(Boolean));
  if (hi < 0) return { headers: [], records: [] };
  const seen = new Map<string, number>();
  const headers = clean[hi].map((h, i) => {
    const base = h || `Column ${i + 1}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n > 1 ? `${base} (${n})` : base;
  });
  const w = headers.length;
  const records = clean.slice(hi + 1).filter((r) => r.some(Boolean)).map((r) => Array.from({ length: w }, (_, i) => r[i] ?? ""));
  return { headers, records };
}

const SYN: Record<Field, RegExp[]> = {
  email: [/e-?mail/],
  phone: [/phone|mobile|whats ?app|cell|contact number|tel\b/],
  website: [/website|url|link|domain|site/],
  company: [/company|organi[sz]ation|employer|business|brand|project/],
  title: [/title|position|role|job\b|designation|opening/],
  location: [/location|city|country|region|address/],
  source: [/source|channel|where|platform|campaign/],
  status: [/status|stage|state|progress/],
  notes: [/note|comment|remark|description|details/],
  name: [/^name$|full ?name|contact|lead name|person|first ?name|recruiter|hiring manager/],
};
/** Order matters: specific fields claim their column before the broad "name" pattern can. */
const ORDER: Field[] = ["email", "phone", "website", "company", "title", "location", "source", "status", "notes", "name"];

export function autoMap(headers: string[], kind: "client" | "application"): Mapping {
  const m: Mapping = {};
  const used = new Set<number>();
  const norm = headers.map((h) => h.toLowerCase().replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim());
  const order = kind === "application" ? ORDER : ORDER;
  for (const f of order) {
    const idx = norm.findIndex((h, i) => !used.has(i) && SYN[f].some((re) => re.test(h)));
    if (idx >= 0) { m[f] = idx; used.add(idx); }
  }
  return m;
}

/** What one mapped row means, before it reaches the server. */
export type ImportRow = Partial<Record<Field, string>>;
export function applyMapping(records: string[][], m: Mapping): ImportRow[] {
  return records.map((r) => {
    const o: ImportRow = {};
    for (const [f, i] of Object.entries(m) as [Field, number][]) if (i != null && i >= 0 && r[i]) o[f] = r[i].slice(0, f === "notes" ? 4000 : 300);
    return o;
  });
}
