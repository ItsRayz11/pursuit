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
