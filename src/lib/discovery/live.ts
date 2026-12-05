/**
 * AI live web search: the prompt and the parser (ported from Leads-Gen workers/connectors/live-search/shared.ts).
 * The provider call itself is in lib/ai/websearch.ts. Every result must carry the page it came from; anything without a real
 * http(s) source is dropped, because a result the model cannot cite is the invented case the prompt forbids.
 */
import type { Found, SearchQuery } from "./sources";

export const MAX_LIVE_RESULTS = 8;

export function liveSearchPrompt(q: SearchQuery, services: string[]): string {
  const lines = [
    "You are helping with a B2B lead search. Use your live web search now to find real, currently active companies or",
    "organizations that match this request. Do not answer from memory alone.",
    "",
    services.length ? `What the requester sells: ${services.join(", ")}.` : "The requester sells services to businesses.",
    "",
    "Request:",
  ];
  const before = lines.length;
  if (q.keywords.length) lines.push(`- Keywords: ${q.keywords.join(", ")}`);
  if (q.location) lines.push(`- Location: ${q.location}`);
  if (q.exclude.length) lines.push(`- Exclude: ${q.exclude.join(", ")}`);
  if (lines.length === before) lines.push("- No keywords: use what the requester sells.");
  lines.push(
    "",
    `Find up to ${MAX_LIVE_RESULTS} distinct companies. For each you must have found a real, specific web page about it during this search.`,
    "Never invent a company, a URL or a person. Skip anything you cannot back with a page you found.",
    "",
    "Answer with ONLY a JSON array, no markdown and no prose. Each item:",
    '{"companyName": string, "website": string|null, "signalText": string (one sentence: what you found and why it matters),',
    ' "sourceUrl": string (the exact page), "industry": string|null, "country": string|null, "relevance": "high"|"medium"|"low",',
    ' "hasExplicitSignal": boolean (true only if the page shows an active need: hiring, an RFP, a budget, a launch),',
    ' "contactName": string|null (only a person named on that page), "contactTitle": string|null}',
  );
  return lines.join("\n");
}

/** End index of the "]" that closes the "[" at start, ignoring brackets inside strings; -1 if it never closes. */
function closeOf(text: string, start: number): number {
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) return i;
  }
  return -1;
}

/** Finds the first JSON array of objects. A citation marker like "[1]" before the answer is skipped. */
function findArray(text: string): unknown[] | null {
  for (let from = 0; ;) {
    const start = text.indexOf("[", from);
    if (start === -1) return null;
    const end = closeOf(text, start);
    if (end !== -1) {
      try {
        const v = JSON.parse(text.slice(start, end + 1));
        if (Array.isArray(v) && v.some((x) => x && typeof x === "object")) return v;
      } catch { /* not JSON from this bracket */ }
    }
    from = start + 1;
  }
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function parseLiveResults(text: string, sourceLabel: string): Found[] {
  const clean = text.replace(/```(?:json)?/gi, "").trim();
  let arr: unknown[] | null = null;
  try { const whole = JSON.parse(clean); arr = Array.isArray(whole) ? whole : null; } catch { /* fall back to scanning */ }
  arr ??= findArray(clean);
  if (!arr) return [];
  const out: Found[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const name = str(r.companyName), text = str(r.signalText), url = str(r.sourceUrl);
    if (!name || !text || !url || !/^https?:\/\//i.test(url)) continue;
    const site = str(r.website);
    const relevance = r.relevance === "high" || r.relevance === "medium" ? r.relevance : "low";
    const contact = str(r.contactName);
    out.push({
      source: sourceLabel, name: name.slice(0, 200), text: text.slice(0, 600), url,
      website: site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null,
      meta: {
        relevance, explicit: Boolean(r.hasExplicitSignal), industry: str(r.industry), country: str(r.country),
        contact: contact ? `${contact}${str(r.contactTitle) ? `, ${str(r.contactTitle)}` : ""}` : null,
      },
    });
    if (out.length >= MAX_LIVE_RESULTS) break;
  }
  return out;
}
