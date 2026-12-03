/**
 * Pure helpers shared by the signal feed, discovery and lead creation. Ported from Leads-Gen workers/pipeline/shared.ts.
 */

/**
 * The company dedupe key. Returns null when there is no usable hostname, so callers fall back to the company name.
 * The scheme test is case-insensitive and covers any scheme: prefixing "https://" onto "HTTP://acme.com" would make the
 * scheme parse as the hostname and merge unrelated companies under one bogus domain.
 */
export function normalizeDomain(website: string | undefined | null): string | null {
  const trimmed = website?.trim();
  if (!trimmed) return null;
  // "mailto:x@acme.com", "tel:+1..." and bare emails are not websites.
  if (/^[a-z][a-z0-9+.-]*:(?!\/\/)/i.test(trimmed) || trimmed.includes("@")) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  try {
    const url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

const BOARD_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|remoteok\.com|remotive\.com|jobicy\.com|weworkremotely\.com|cryptojobslist\.com|himalayas\.app|arbeitnow\.com|web3\.career|rozee\.pk|freelancer\.com|reliefweb\.int|jooble\.org|t\.me|telegram\.me|twitter\.com|x\.com|linkedin\.com|indeed\.com|wellfound\.com)$/i;

/** The company's own domain from a link, or null when the link is a job board, ATS or social network. */
export function companyDomainFrom(url: string | null | undefined): string | null {
  const d = normalizeDomain(url);
  return d && !BOARD_HOSTS.test(d) ? d : null;
}

export type Freshness = "fresh" | "recent" | "aging" | "stale" | "unknown";
const FRESHNESS_DAYS = { fresh: 7, recent: 30, aging: 90 } as const;

export function freshnessFromDate(date: Date | string | null | undefined, now = Date.now()): Freshness {
  if (!date) return "unknown";
  const t = new Date(date).getTime();
  if (Number.isNaN(t)) return "unknown";
  const days = (now - t) / 86_400_000;
  if (days <= FRESHNESS_DAYS.fresh) return "fresh";
  if (days <= FRESHNESS_DAYS.recent) return "recent";
  if (days <= FRESHNESS_DAYS.aging) return "aging";
  return "stale";
}

/** Company names as feeds send them ("uniswap", "Uniswap Labs ", "UNISWAP") compared case- and space-insensitively. */
export const companyKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.,]+$/, "");

/** ATS boards report the board token ("aptoslabs") as the company; show something readable. */
const BRAND_NAMES: Record<string, string> = {
  openai: "OpenAI", scaleai: "Scale AI", aptoslabs: "Aptos Labs", mystenlabs: "Mysten Labs", magiceden: "Magic Eden",
  opensea: "OpenSea", elevenlabs: "ElevenLabs", animocabrands: "Animoca Brands", jumpcrypto: "Jump Crypto",
  nearfoundation: "NEAR Foundation", blockworks: "Blockworks", n8n: "n8n",
};

export function prettyCompany(name: string): string {
  const n = name.trim();
  if (!n) return "Unknown company";
  const brand = BRAND_NAMES[n.toLowerCase()];
  if (brand) return brand;
  if (/[A-Z ]/.test(n)) return n;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/** Decodes the few entities feeds use and strips tags; never returns more than `max` characters. */
export function cleanText(html: string | null | undefined, max = 2000): string {
  if (!html) return "";
  // RSS feeds escape their HTML (&lt;p&gt;): strip tags, unescape, then strip and unescape again for the tags that revealed.
  const tags = (t: string) => t.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6])>/gi, "\n").replace(/<[^>]+>/g, " ");
  return decodeEntities(tags(decodeEntities(tags(html))))
    .replace(/<\/?[a-z][^<>]*$|&[a-z#0-9]{0,8}$/i, "") // a source cut the text mid-tag ("...leaves.</p&")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

function decodeEntities(t: string): string {
  const cp = (n: number) => String.fromCodePoint(n > 0 && n < 0x110000 ? n : 0xfffd);
  return t
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => cp(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, h) => cp(parseInt(h, 16)))
    .replace(/&amp;/g, "&"); // last, so "&amp;lt;" stays text "&lt;" after one pass
}

/** Parses a date a feed gave us; null for missing, invalid or future-dated values (a post cannot be from tomorrow). */
export function safeDate(v: unknown, now = Date.now()): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  const t = d.getTime();
  if (Number.isNaN(t)) return null;
  if (t > now + 36e5) return null;
  return d;
}

/** Display-only cleanup for feed descriptions: scrapers often glue tag lists and labels in front of the real text. */
export function jobSnippet(text: string | null | undefined): string {
  if (!text) return "";
  // Rows stored before cleanText handled escaped RSS HTML still hold tags; clean those on the way out too.
  return (/<\/?[a-z][^>]*>|&lt;|&#\d+;/i.test(text) ? cleanText(text) : text)
    .replace(/^Tags:\s[\s\S]*?Jobs(?=[A-Z][a-z])/, "")
    .replace(/^About the job\s*/i, "")
    .replace(/^Job description:\s*/i, "")
    .trim();
}

/** Some feeds list every country a role is open to. Past four places it is noise, so show a count. */
export function shortLocation(location: string | null | undefined): string {
  if (!location) return "";
  const parts = location.split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length > 4 ? `${parts.length} locations` : location;
}

/**
 * Merges the outcome of many parallel fetches (one per board or channel). Partial failure keeps what loaded, but when
 * every fetch failed the source itself failed, so the admin health table must not show it as OK with 0 posts.
 */
export function settledItems<T>(results: PromiseSettledResult<T[]>[]): T[] {
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (results.length > 0 && failed.length === results.length) {
    const reason = failed[0].reason;
    throw reason instanceof Error ? reason : new Error(String(reason));
  }
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}
