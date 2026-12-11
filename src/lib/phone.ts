/** Normalizes a phone number for duplicate detection and WhatsApp links. The original text is stored separately and never altered. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // "9.23E+11": the spreadsheet rounded the number, so most digits are gone.
  if (/^\s*\d+(\.\d+)?e\+?\d+\s*$/i.test(raw)) return null;
  let d = raw.replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("00")) d = d.slice(2);
  // Pakistan: 0300... -> 92300...
  if (d.length === 11 && d.startsWith("0")) d = "92" + d.slice(1);
  // Country code typed in front of the full local number: +92 0300... -> 92300... (no Pakistani area code starts with 0)
  else if (/^920\d{9,10}$/.test(d)) d = "92" + d.slice(3);
  // Local mobile without its leading 0: 300... -> 92300...
  else if (/^3[0-5]\d{8}$/.test(d) && !raw.trim().startsWith("+")) d = "92" + d;
  return d.length >= 7 ? d : null;
}

/** The address a "Call" button opens. A number whose country is known is dialled in full; a short local one is dialled as typed. */
export function telHref(raw: string | null | undefined): string | null {
  const n = normalizePhone(raw);
  if (!n || !raw) return null;
  const intl = /^\s*(\+|00)/.test(raw) || /^92\d{9,10}$/.test(n);
  return `tel:${intl ? `+${n}` : raw.replace(/\D/g, "")}`;
}

/** The ways a typed (part of a) number can appear in the stored form: 0300… and +92 0300… are both stored as 92300… */
export function phoneSearch(q: string): string[] {
  const d = q.replace(/\D/g, "");
  if (d.length < 3) return [];
  const bare = d.replace(/^00/, "");
  const out = [d, bare.startsWith("920") ? `92${bare.slice(3)}` : bare.replace(/^0/, "")];
  return [...new Set(out)].filter((x) => x.length >= 2);
}
