/** Reads the message a lead-form sends on WhatsApp ("Full name: …, Phone number: …"), in any order. Nothing is guessed. */
export type FormFields = { name: string; phone: string; email: string; company: string; campaign: string; source: string; notes: string };

const KEYS: [keyof FormFields, RegExp][] = [
  ["email", /e-?mail/i],
  ["phone", /phone|whats\s?app|mobile|contact (no|number)|^number$/i],
  ["company", /company|business name|brand name|agency name/i],
  ["campaign", /campaign|ad name|ad set|^ad$/i],
  ["source", /^(source|platform)$/i],
  ["name", /^(full |your |first |last )?name$|^naa?m$/i],
];
const EMAIL = /[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/i;
const PHONE = /\+?\d[\d\s().-]{7,}\d/;

export function parseForm(text: string): FormFields {
  const f: FormFields = { name: "", phone: "", email: "", company: "", campaign: "", source: "", notes: "" };
  const rest: string[] = [];
  const lines = text.replace(/[‎‏*_]/g, (c) => (c === "_" ? " " : "")).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(.{1,120}?)\s*[:=]\s*(.*)$/);
    const label = (m ? m[1] : lines[i]).trim();
    const key = KEYS.find(([, re]) => re.test(label.replace(/\?$/, "")))?.[0];
    // "Full name:" with the answer on the next line.
    const value = m ? m[2] || (key && lines[i + 1] && !/[:=]/.test(lines[i + 1]) ? lines[++i] : "") : "";
    if (!m || !key || !value) { rest.push(m && !m[2] && value ? `${label}: ${value}` : lines[i]); continue; }
    if (key === "name" && f.name && /last/i.test(label)) f.name += ` ${value}`;
    else if (f[key]) rest.push(lines[i]);
    else f[key] = value.slice(0, 200);
  }
  const all = lines.join("\n");
  f.email = f.email.match(EMAIL)?.[0] ?? all.match(EMAIL)?.[0] ?? "";
  if (f.phone.replace(/\D/g, "").length < 7) f.phone = "";
  f.phone ||= all.replace(/\d{4}-\d{2}-\d{2}/g, " ").match(PHONE)?.[0].trim() ?? "";
  f.phone = f.phone.slice(0, 60);
  f.notes = rest.join("\n").slice(0, 4000);
  return f;
}
