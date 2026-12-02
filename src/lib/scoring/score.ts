/**
 * Lead scoring for companies found through hiring posts. Ported in spirit from Leads-Gen workers/scoring:
 * points are split across dimensions so the reason for a rank is legible ("intent 80, contactability 0"),
 * each dimension is scored 0–100 against the points it can earn, and the overall score is their mean
 * over the dimensions that apply. Pure: no database, no clock except the `now` you pass.
 */
export type Dimension = "intent" | "fit" | "evidence" | "freshness" | "contactability" | "companyQuality";
export const DIMENSION_LABELS: Record<Dimension, string> = {
  intent: "Intent", fit: "Fit", evidence: "Evidence", freshness: "Freshness", contactability: "Contactability", companyQuality: "Company quality",
};
export const DIMENSION_HINTS: Record<Dimension, string> = {
  intent: "Budget disclosed or urgent wording",
  fit: "Roles match the services you sell",
  evidence: "A source link, seen by more than one source",
  freshness: "How recent the newest post is",
  contactability: "A company website to find a contact",
  companyQuality: "Several roles open: a team being built",
};
export type Tier = "A+" | "A" | "B" | "C" | "Low Priority";

export type CompanyEvidence = {
  company: string;
  domain: string | null;
  /** Keywords for what the workspace sells (workspace settings). Empty = fit not scored. */
  services: string[];
  posts: { title: string; description: string | null; salary: string | null; url: string | null; source: string; postedAt: Date | null }[];
};
export type BreakdownItem = { id: string; label: string; dimension: Dimension; points: number };
export type ScoreResult = { score: number; tier: Tier; dimensions: Record<Dimension, number | null>; breakdown: BreakdownItem[] };

const MAX: Record<Dimension, number> = { intent: 35, fit: 20, evidence: 15, freshness: 20, contactability: 10, companyQuality: 30 };

export function tierFor(score: number): Tier {
  if (score >= 80) return "A+";
  if (score >= 65) return "A";
  if (score >= 45) return "B";
  if (score >= 25) return "C";
  return "Low Priority";
}

const DAY = 86400e3;

/**
 * The lower bound of a pay text as US dollars per year, or null. Only "$" or "USD" amounts count: a rupee or
 * dirham figure must not read as dollars. Monthly pay is multiplied by 12, hourly by 2,000 (a full-time year).
 */
export function annualUsd(salary: string | null | undefined): number | null {
  if (!salary || !/\$|\busd\b/i.test(salary) || /₹|pkr|inr|aed|eur|€|£|gbp/i.test(salary)) return null;
  const m = salary.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k)?/i);
  if (!m) return null;
  let n = Number(m[1]) * (m[2] ? 1000 : 1);
  if (/\b(hour|hr|h)\b|\/\s*h/i.test(salary)) n *= 2000;
  else if (/\b(month|mo)\b|\/\s*m(o|onth)?\b/i.test(salary)) n *= 12;
  return n >= 1000 ? Math.round(n) : null;
}

export function scoreCompany(e: CompanyEvidence, now = Date.now()): ScoreResult {
  const items: BreakdownItem[] = [];
  const add = (id: string, label: string, dimension: Dimension, points: number) => { if (points > 0) items.push({ id, label, dimension, points: Math.round(points) }); };
  const text = e.posts.map((p) => `${p.title} ${p.description ?? ""}`).join("\n");

  // intent
  const salaried = e.posts.some((p) => p.salary && /\d/.test(p.salary));
  if (salaried) add("salary-disclosed", "Pay is disclosed in a post", "intent", 15);
  const bigPay = e.posts.some((p) => (annualUsd(p.salary) ?? 0) >= 80_000);
  if (bigPay) add("salary-high", "Pay is $80k a year or more", "intent", 10);
  if (/\b(immediate(ly)?|asap|urgent(ly)?|start now)\b/i.test(text)) add("urgency", "Urgent wording (immediately, ASAP)", "intent", 10);

  // fit
  const services = e.services.map((s) => s.trim().toLowerCase()).filter(Boolean);
  let fit: number | null = null;
  if (services.length) {
    const matched = e.posts.filter((p) => services.some((s) => p.title.toLowerCase().includes(s))).length;
    fit = matched ? MAX.fit * Math.min(1, 0.5 + matched / 2) : 0;
    add("fit", `${matched} role${matched === 1 ? "" : "s"} match what you sell`, "fit", fit);
  }

  // evidence
  if (e.posts.some((p) => p.url)) add("link", "Source link on record", "evidence", 10);
  const sources = new Set(e.posts.map((p) => p.source));
  if (sources.size > 1) add("corroborated", `Seen on ${sources.size} sources`, "evidence", 5);

  // freshness: full credit within 14 days, linear to zero at 60
  const newest = e.posts.reduce<number | null>((m, p) => (p.postedAt ? Math.max(m ?? 0, p.postedAt.getTime()) : m), null);
  if (newest) {
    const days = (now - newest) / DAY;
    const credit = days <= 14 ? 1 : days >= 60 ? 0 : 1 - (days - 14) / 46;
    add("fresh", days <= 14 ? "Posted in the last 2 weeks" : "Posted in the last 2 months", "freshness", MAX.freshness * credit);
  }

  // contactability
  if (e.domain) add("website", "Company website known", "contactability", 10);

  // company quality: roles beyond the first, 10 points each, capped
  const extra = Math.min(3, e.posts.length - 1);
  if (extra > 0) add("role-cluster", `${e.posts.length} open roles`, "companyQuality", extra * 10);

  const sum = (d: Dimension) => items.filter((i) => i.dimension === d).reduce((s, i) => s + i.points, 0);
  const dims = Object.fromEntries((Object.keys(MAX) as Dimension[]).map((d) => [d, d === "fit" && fit === null ? null : Math.round((Math.min(MAX[d], sum(d)) / MAX[d]) * 100)])) as Record<Dimension, number | null>;
  const applicable = Object.values(dims).filter((v): v is number => v !== null);
  // Weighted toward intent and freshness: those decide whether to reach out this week.
  const weights: Record<Dimension, number> = { intent: 1.3, fit: 1.2, evidence: 0.6, freshness: 1.2, contactability: 0.7, companyQuality: 1 };
  let num = 0, den = 0;
  for (const d of Object.keys(dims) as Dimension[]) if (dims[d] !== null) { num += dims[d]! * weights[d]; den += weights[d]; }
  const score = applicable.length ? Math.round(num / den) : 0;
  return { score, tier: tierFor(score), dimensions: dims, breakdown: items };
}
