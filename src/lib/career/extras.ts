/**
 * Prompts and parsers for the AI-writing check, LinkedIn import and the career assistant (ported from web3-career-hub
 * /api/detect-ai, /api/parse-linkedin and /api/chat). Pure functions, so they are unit tested without a provider.
 */
import { normalizeCareer, type CareerData } from "./types";

/* ---------- AI-writing check ---------- */
export type AiCheck = { score: number; verdict: string; flagged: string[]; suggestions: string[]; summary: string };
const VERDICTS = ["Human", "Likely human", "Mixed", "Likely AI", "AI-generated"];

export function aiCheckPrompt(text: string) {
  return {
    system: "You review writing for signs that it was machine-generated. You answer with JSON only.",
    prompt: `Judge how likely this text reads as AI-written rather than written by a person. Look for: generic phrasing ("passionate about",
"results-driven", "leverage", "dynamic team", "fast-paced"), repetitive sentence shapes, a stiff or uniform tone, no concrete personal detail,
cliches, skill lists without examples, formula openings ("I am writing to"), and heavy transition words.

This is a style judgement, not proof of authorship: say so in the summary when the signals are weak.

Answer with one JSON object, nothing else:
{"ai_score": 0-100 (100 = reads fully machine-written), "verdict": "Human|Likely human|Mixed|Likely AI|AI-generated",
 "flagged_phrases": [exact phrases copied from the text], "suggestions": [specific rewrites or fixes], "summary": "1-2 sentences"}

TEXT
${text.slice(0, 12000)}`,
  };
}

/** Reads the model's JSON. Flagged phrases that do not occur in the text are dropped, so nothing is attributed to the user that they did not write. */
export function parseAiCheck(raw: string, original: string): AiCheck | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(m[0]); } catch { return null; }
  const n = Number(o.ai_score);
  if (!Number.isFinite(n)) return null;
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim().slice(0, 300)).filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, max) : []);
  const lower = original.toLowerCase();
  const verdict = typeof o.verdict === "string" ? VERDICTS.find((v) => v.toLowerCase() === String(o.verdict).trim().toLowerCase()) : undefined;
  const score = Math.max(0, Math.min(100, Math.round(n)));
  return {
    score,
    verdict: verdict ?? (score >= 80 ? "AI-generated" : score >= 60 ? "Likely AI" : score >= 40 ? "Mixed" : score >= 20 ? "Likely human" : "Human"),
    flagged: list(o.flagged_phrases, 15).filter((p) => lower.includes(p.toLowerCase())),
    suggestions: list(o.suggestions, 8),
    summary: typeof o.summary === "string" ? o.summary.trim().slice(0, 600) : "",
  };
}

/* ---------- LinkedIn import ---------- */
export function linkedinPrompt(text: string) {
  return {
    system: "You extract structured profile data from pasted text. You answer with JSON only and never add facts that are not in the text.",
    prompt: `Extract the professional profile from this LinkedIn text. Use only what the text says; leave a field as "" when it is not there.
Answer with one JSON object, nothing else:
{"profile": {"full_name": "", "professional_title": "", "city": "", "country": "", "professional_summary": "", "linkedin_url": "", "years_experience": 0},
 "experiences": [{"company_name": "", "role_title": "", "location": "", "start_date": "YYYY-MM or YYYY", "end_date": "", "is_current": false,
   "responsibilities": "", "achievements": "", "tools_used": ""}],
 "education": [{"degree": "", "institution": "", "start_date": "", "end_date": "", "grade": ""}],
 "skills": [{"name": "", "category": "", "level": ""}],
 "certifications": [{"name": "", "issuer": "", "issue_date": "", "credential_url": ""}]}

LINKEDIN TEXT
${text.slice(0, 12000)}`,
  };
}

export function parseLinkedIn(raw: string): CareerData | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return normalizeCareer(JSON.parse(m[0])); } catch { return null; }
}

const key = (...parts: string[]) => parts.map((p) => p.trim().toLowerCase()).join("|");

/**
 * Adds imported data to the existing profile without overwriting anything the user already wrote: empty profile fields are
 * filled, and roles, schools, skills and certifications are appended unless the same one is already there.
 */
export function mergeCareer(base: CareerData, add: CareerData): CareerData {
  const profile = { ...base.profile };
  for (const [k, v] of Object.entries(add.profile) as [keyof typeof profile, string | number][]) {
    const cur = profile[k];
    if ((cur === "" || cur === 0) && v !== "" && v !== 0) (profile as Record<string, string | number>)[k] = v;
  }
  const extend = <T,>(a: T[], b: T[], k: (x: T) => string) => {
    const seen = new Set(a.map(k));
    return [...a, ...b.filter((x) => { const kk = k(x); if (!kk.replace(/\|/g, "") || seen.has(kk)) return false; seen.add(kk); return true; })];
  };
  return {
    profile,
    experiences: extend(base.experiences, add.experiences, (e) => key(e.company_name, e.role_title)),
    education: extend(base.education, add.education, (e) => key(e.institution, e.degree)),
    skills: extend(base.skills, add.skills, (s) => key(s.name)),
    certifications: extend(base.certifications, add.certifications, (c) => key(c.name, c.issuer)),
    projects: base.projects,
  };
}

/** "2 roles, 5 skills": what mergeCareer added, for the confirmation message. */
export function mergeSummary(before: CareerData, after: CareerData): string {
  const n = (k: "experiences" | "education" | "skills" | "certifications") => after[k].length - before[k].length;
  const added = [n("experiences") && `${n("experiences")} roles`, n("education") && `${n("education")} education entries`, n("skills") && `${n("skills")} skills`, n("certifications") && `${n("certifications")} certifications`]
    .filter(Boolean).join(", ");
  return added || "no new entries; empty fields were filled where the text had them";
}

/* ---------- Career assistant ---------- */
export type ChatMessage = { role: "user" | "assistant"; content: string };

export function chatPrompt(messages: ChatMessage[], profile: string | null) {
  const recent = messages.slice(-20).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  return {
    system: `You are a career assistant inside Pursuit, an app for finding work and clients. You help with job searches, CVs and cover letters,
cold outreach, interview preparation, freelancing and remote work, and Web3 roles. Be direct, practical and specific. Keep answers short unless
the person asks for detail, and use short lists where they help. Do not invent facts about the person; ask when you need something.
${profile ? `\nWhat the person's career profile says:\n${profile.slice(0, 6000)}` : "\nThe person has not filled in a career profile yet."}`,
    prompt: `${recent.slice(0, -1).length ? `Conversation so far:\n${recent.slice(0, -1).map((m) => `${m.role === "user" ? "Person" : "You"}: ${m.content}`).join("\n\n")}\n\n` : ""}Person: ${recent.at(-1)?.content ?? ""}

Reply to the person's last message.`,
  };
}
