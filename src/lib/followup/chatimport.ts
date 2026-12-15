import { normalizePhone } from "@/lib/phone";
import { datedSenders } from "./chat";
import { callName } from "./redact";

/** Matching a chat someone exported from WhatsApp to one of the workspace's leads. Pure rules: it never guesses between leads. */
export type LeadLite = { id: string; name: string; phoneNorm: string | null };
export type Match = { leadId: string | null; how: "phone" | "name" | null; candidates: { id: string; name: string }[]; group: boolean };

const BIDI = /[‎‏‪-‮⁦-⁩]/g;
const words = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 3);

/** "WhatsApp Chat with +92 300 1234567.txt" (Android) and "WhatsApp Chat - Ali Khan.zip" (iPhone) name the contact; "_chat.txt" does not. */
export function contactFromFileName(fileName: string): { phone: string | null; name: string | null } {
  const base = fileName.replace(BIDI, "").replace(/^.*[\\/]/, "").replace(/\.(txt|zip)$/i, "").replace(/\.with-voice$/i, "").replace(/\s*\(\d+\)$/, "").trim();
  const m = base.match(/^WhatsApp Chat(?: with|\s*-)\s+(.+)$/i);
  if (!m) return { phone: null, name: null };
  const x = m[1].trim();
  const digits = x.replace(/\D/g, "");
  if (digits.length >= 7 && digits.length >= x.replace(/\s/g, "").length - 4) return { phone: normalizePhone(x), name: null };
  return { phone: null, name: x };
}

/** Two dated lines with a sender: what every export has, and a random text file does not. */
export const isExport = (raw: string) => datedSenders(raw).length >= 2;

const ownSide = (team: string[]) => {
  const mine = new Set(team.flatMap(words));
  return (sender: string) => /^(you|me)$/i.test(sender.trim()) || (words(sender).length > 0 && words(sender).every((w) => mine.has(w)));
};

export function matchLead(i: { fileName: string; text: string }, leads: LeadLite[], team: string[]): Match {
  const mine = ownSide(team);
  const outside = [...new Set(datedSenders(i.text))].filter((s) => !mine(s));
  const group = outside.length > 2;
  const contact = contactFromFileName(i.fileName);
  const lite = (l: LeadLite) => ({ id: l.id, name: l.name });

  const phones = new Set([contact.phone, ...outside.map((s) => (/\d{7}/.test(s.replace(/\D/g, "")) ? normalizePhone(s) : null))].filter((p): p is string => !!p));
  const byPhone = leads.filter((l) => l.phoneNorm && phones.has(l.phoneNorm));
  if (byPhone.length === 1) return { leadId: byPhone[0].id, how: "phone", candidates: [], group };

  const names = [...new Set([contact.name, ...outside].filter((n): n is string => !!n && words(n).length > 0))];
  const fits = (n: string, l: LeadLite) => {
    const a = words(n), b = words(l.name), call = words(callName(l.name));
    const within = (x: string[], y: string[]) => x.every((w) => y.includes(w));
    return within(a, b) || (b.length >= 2 && within(b, a)) || (a.length === call.length && within(a, call));
  };
  const byName = [...new Set(names.flatMap((n) => leads.filter((l) => fits(n, l))))];
  if (byName.length === 1) return { leadId: byName[0].id, how: "name", candidates: [], group };

  const asked = new Set(names.flatMap(words));
  const near = byName.length ? byName : leads.filter((l) => words(l.name).some((w) => asked.has(w)));
  return { leadId: null, how: null, candidates: [...byPhone, ...near].slice(0, 5).map(lite), group };
}

/** The newest whole lines that fit in `max` characters. */
export function newestPart(text: string, max = 40_000): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  const tail = text.slice(-max);
  const nl = tail.indexOf("\n");
  return { text: nl >= 0 ? tail.slice(nl + 1) : tail, cut: true };
}
