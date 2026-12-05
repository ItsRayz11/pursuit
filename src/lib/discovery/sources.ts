/**
 * Search-the-web sources for Clients mode (ported from Leads-Gen workers/connectors: generic/hackernews, local-business/serper-maps
 * and decodo-maps, community/quora-signals). Each takes the user's keywords and returns companies, places or discussions that
 * might become leads. Nothing here writes to the database. The queries for one search go out in parallel, so a whole search
 * fits in one short server request.
 */
import { domainOf, isSharedHost } from "./enrich";

export type SearchQuery = { keywords: string[]; location: string; exclude: string[] };
export type Found = {
  source: string; name: string; text: string; url: string | null; website: string | null;
  phone?: string | null; address?: string | null; meta?: Record<string, string | number | boolean | null>;
};

/** Each request ends at 20s, or sooner when the whole source is cancelled. */
const T = (signal?: AbortSignal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000));
const MAX_QUERIES = 5;
type Rec = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const http = (v: string) => (/^https?:\/\//i.test(v) ? v : null);
/** True when any "leave out" term appears in the given text. Applied by every source. */
const excluded = (q: SearchQuery, ...texts: string[]) => {
  const t = texts.join(" ").toLowerCase();
  return q.exclude.some((x) => x.trim() && t.includes(x.trim().toLowerCase()));
};

/** Runs one request per query in parallel and returns each query with its JSON body, in query order. */
async function each(queries: string[], label: string, req: (q: string) => Promise<Response>): Promise<[string, Rec][]> {
  return Promise.all(queries.map(async (q) => {
    const res = await req(q);
    if (!res.ok) throw new Error(`${label} answered ${res.status}`);
    return [q, ((await res.json()) ?? {}) as Rec] as [string, Rec];
  }));
}

/** "Show HN: Acme – fast search" -> "Acme". Only a spaced dash or pipe separates name and description, so "on-device" stays whole. */
export function hnProjectName(title: string): string {
  const rest = title.replace(/^(?:show|launch)\s+hn:\s*/i, "");
  const [name] = rest.split(/\s[–—|]\s|\s-\s/);
  return (name || rest).trim();
}

/**
 * Hacker News stories from the last 30 days through the free Algolia API. Keywords are exact phrases with typo tolerance off:
 * fuzzy matching turns "web3" into WebGPU and webcams. Location is not used, since stories carry none.
 */
export async function searchHackerNews(q: SearchQuery, signal?: AbortSignal): Promise<Found[]> {
  const since = Math.floor(Date.now() / 1000) - 30 * 86400;
  const pages = await each(q.keywords.slice(0, MAX_QUERIES), "Hacker News search", (kw) => fetch(`https://hn.algolia.com/api/v1/search?${new URLSearchParams({
    query: `"${kw.replace(/"/g, " ").trim()}"`, tags: "story", numericFilters: `created_at_i>${since}`, hitsPerPage: "40", advancedSyntax: "true", typoTolerance: "false",
  })}`, { signal: T(signal) }));
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const [kw, data] of pages) {
    for (const h of (data.hits ?? []) as Rec[]) {
      const title = s(h.title), id = s(h.objectID);
      if (!title || !id || seen.has(id)) continue;
      if (excluded(q, title)) continue;
      seen.add(id);
      // A story often links to GitHub, Medium or a news site: that is not the company's own site, so it is not kept as one.
      const link = http(s(h.url));
      const website = link && !isSharedHost(domainOf(link)) ? link : null;
      out.push({
        source: "Hacker News", name: hnProjectName(title), text: title, url: `https://news.ycombinator.com/item?id=${id}`, website,
        meta: { points: n(h.points), comments: n(h.num_comments), launch: /^(show|launch)\s+hn/i.test(title), posted: s(h.created_at) || null, keyword: kw },
      });
    }
  }
  return out;
}

const mapQueries = (q: SearchQuery) => q.keywords.slice(0, MAX_QUERIES).map((k) => (q.location ? `${k} in ${q.location}` : k));

/** Local businesses with no website, through Serper's Google Maps endpoint: the direct pitch for web and marketing services. */
export async function searchSerperMaps(q: SearchQuery, key: string, signal?: AbortSignal): Promise<Found[]> {
  const pages = await each(mapQueries(q), "Serper", (query) => fetch("https://google.serper.dev/maps", {
    method: "POST", headers: { "X-API-KEY": key, "Content-Type": "application/json" }, body: JSON.stringify({ q: query }), signal: T(signal),
  }));
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const [query, data] of pages) {
    for (const p of (data.places ?? []) as Rec[]) {
      const name = s(p.title);
      if (!name || s(p.website) || seen.has(name.toLowerCase())) continue; // businesses that already have a site are not the pitch
      if (excluded(q, name, s(p.category), s(p.address))) continue;
      seen.add(name.toLowerCase());
      out.push({
        source: "Google Maps (Serper)", name, text: [s(p.category), s(p.address)].filter(Boolean).join(", ") || name,
        url: s(p.cid) ? `https://www.google.com/maps?cid=${encodeURIComponent(s(p.cid))}` : null, website: null,
        phone: s(p.phoneNumber) || null, address: s(p.address) || null,
        meta: { category: s(p.category) || null, rating: n(p.rating), reviews: n(p.ratingCount), noWebsite: true, query },
      });
    }
  }
  return out;
}

/**
 * Google Maps through Decodo's scraper API ("username:password" key). Unlike Serper it keeps businesses that have a website:
 * pointed at "marketing agency" it finds agencies, not only the no-website pitch. Field names are read with fallbacks.
 */
export async function searchDecodoMaps(q: SearchQuery, key: string, signal?: AbortSignal): Promise<Found[]> {
  const i = key.indexOf(":");
  if (i < 1) throw new Error("Decodo needs username:password");
  const auth = `Basic ${Buffer.from(`${key.slice(0, i)}:${key.slice(i + 1)}`).toString("base64")}`;
  const pages = await each(q.keywords.slice(0, MAX_QUERIES), "Decodo", (kw) => fetch("https://scraper-api.decodo.com/v2/scrape", {
    method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify({ target: "google_maps_search", query: kw, geo: q.location || undefined, parse: true }), signal: T(signal),
  }));
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const [kw, data] of pages) {
    const first = ((data.results ?? []) as Rec[])[0]?.content as Rec | Rec[] | undefined;
    const rows = Array.isArray(first) ? first : ((first?.results ?? []) as Rec[]);
    for (const r of rows) {
      const name = s(r.name) || s(r.title);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const website = http(s(r.website) || s(r.site));
      const category = s(r.category) || s((r.categories as unknown[] | undefined)?.[0]);
      if (excluded(q, name, category, s(r.address))) continue;
      out.push({
        source: "Google Maps (Decodo)", name, text: [category, s(r.address)].filter(Boolean).join(", ") || name, url: http(s(r.url)), website,
        phone: s(r.phone) || s(r.phoneNumber) || null, address: s(r.address) || null,
        meta: { category: category || null, rating: n(r.rating), reviews: n(r.reviews_count) ?? n(r.ratingCount), noWebsite: !website, query: kw },
      });
    }
  }
  return out;
}

/**
 * Quora questions about the keywords, found with Firecrawl search. A question's author is not necessarily a buyer, so these
 * are intent signals for a person to read, never auto-contacted.
 */
export async function searchQuora(q: SearchQuery, key: string, signal?: AbortSignal): Promise<Found[]> {
  const pages = await each(q.keywords.slice(0, MAX_QUERIES), "Firecrawl", (kw) => fetch("https://api.firecrawl.dev/v1/search", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: `site:quora.com ${kw}${q.location ? ` ${q.location}` : ""}`, limit: 10 }), signal: T(signal),
  }));
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const [kw, data] of pages) {
    for (const r of (data.data ?? []) as Rec[]) {
      const url = http(s(r.url));
      if (!url || seen.has(url) || excluded(q, s(r.title), s(r.description))) continue;
      seen.add(url);
      out.push({ source: "Quora", name: s(r.title) || kw, text: s(r.description) || s(r.title) || kw, url, website: null, meta: { keyword: kw, needsReview: true } });
    }
  }
  return out;
}
