/**
 * Takes personal details out of text before it goes to an AI provider: names we know, phones, emails, links, wallet
 * addresses, card, bank and ID numbers. A third person's name written inside a sentence cannot be recognised here.
 */
export type People = { lead?: string | null; me?: (string | null | undefined)[]; company?: string | null; others?: string[] };

const asciiDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function hide(text: string, names: (string | null | undefined)[], tag: string): string {
  const parts = new Set<string>();
  for (const n of names) {
    const full = n?.trim();
    if (!full) continue;
    if (full.length >= 2) parts.add(full);
    for (const w of full.split(/[^\p{L}\p{M}]+/u)) if (w.length >= 3) parts.add(w);
  }
  // Whole words only, so "Ali" never touches "quality". Longest first, so a full name becomes one tag.
  for (const p of [...parts].sort((a, b) => b.length - a.length)) text = text.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${esc(p)}(?![\\p{L}\\p{M}\\p{N}])`, "giu"), tag);
  return text;
}

export function redact(input: string, who: People = {}): string {
  let t = asciiDigits(input);
  t = t.replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>(),;]+/g, "[EMAIL]");
  t = t.replace(/\b(?:https?:\/\/|www\.)\S+|\b(?:wa\.me|t\.me|fb\.com|facebook\.com|instagram\.com)\/\S+/gi, "[LINK]");
  t = t.replace(/(?<![\w@])@[\w.]{3,}/g, "[HANDLE]");
  t = t.replace(/\b[A-Z]{2}\d{2}[ -]?(?:[A-Z0-9]{4}[ -]?){3,7}[A-Z0-9]{0,4}\b/g, "[BANK ACCOUNT]");
  t = t.replace(/\b0x[0-9a-f]{16,}\b|\b(?:bc1|T)[a-zA-Z0-9]{25,}\b/gi, "[WALLET]");
  t = t.replace(/\b(?=[a-zA-Z0-9]*\d)(?=[a-zA-Z0-9]*[a-zA-Z])[a-zA-Z0-9]{20,}\b/g, "[ID]");
  // Nine or more digits written together or in groups: a phone, card, bank or ID number. Dates are left alone.
  t = t.replace(/\+?\(?\d(?:[\s().-]{0,2}\d){8,}/g, (m) => (/^\d{4}-\d{2}-\d{2}(?:\s\d{2})?$/.test(m) ? m : "[NUMBER]"));
  t = hide(t, [who.lead], "[NAME]");
  t = hide(t, who.me ?? [], "[ME]");
  t = hide(t, [who.company], "[COMPANY]");
  return hide(t, who.others ?? [], "[PERSON]");
}

const TITLE = /^(mr|mrs|ms|miss|dr|engr|prof|sir|haji|hafiz|syed|syeda|muhammad|mohammad|mohammed|muhammed|mohd|md|m)\.?$/i;
/** The name to use in a message: "Muhammad Bilal Khan" is called Bilal. */
export function callName(full: string): string {
  const w = full.trim().split(/\s+/).filter((x) => /\p{L}/u.test(x));
  const n = (w.find((x) => !TITLE.test(x)) ?? w[0] ?? "").replace(/[^\p{L}\p{M}'-]/gu, "");
  return n === n.toUpperCase() || n === n.toLowerCase() ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : n;
}
