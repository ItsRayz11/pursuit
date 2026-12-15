/**
 * Contact lookup for a company domain (ported from Leads-Gen workers/connectors/optional-paid).
 * Hunter, Prospeo and Apollo results are kept only when the provider itself verified the mailbox: "accept all", "unknown" or
 * "guessed" means it was not confirmed. People Data Labs reports no deliverability status, so its emails are kept but marked
 * unverified, and the user decides. Each provider reads its fields defensively, so a changed response
 * shape gives "nothing found" instead of an exception.
 */
import type { DataProvider } from "@/lib/datakeys";

export type Contact = { name: string; title: string; email: string; provider: DataProvider; verified: boolean };
export type ProviderOutcome = { provider: DataProvider; contacts: Contact[]; error?: string };

/** Titles that usually buy services: whoever a provider finds at the domain still has to look like a decision maker. */
const DECISION_MAKER = ["marketing", "community", "growth", "founder", "ceo", "partnership", "business development", "ecosystem", "head of", "director", "vp"];
export const isDecisionMaker = (title: string | null | undefined) => {
  const t = (title ?? "").toLowerCase();
  return !t || DECISION_MAKER.some((k) => t.includes(k));
};

/** Shared inboxes such as info@ or support@. With no title they say nothing about who decides, so they are left out. */
const ROLE_MAILBOX = /^(info|hello|hi|contact|support|help|admin|office|sales|team|careers|jobs|hr|recruiting|press|media|marketing|billing|accounts|noreply|no-reply|enquiries|inquiries)@/i;
export const isRoleMailbox = (email: string) => ROLE_MAILBOX.test(email.trim());

/**
 * Sites that host many companies' pages (code hosts, blogs, social, app stores, job boards). A link there is not the company's
 * own site, and a contact lookup on it would return that platform's staff.
 */
const SHARED_HOST = /(^|\.)(github\.com|github\.io|gitlab\.com|gitlab\.io|bitbucket\.org|medium\.com|substack\.com|mirror\.xyz|dev\.to|hashnode\.dev|blogspot\.com|wordpress\.com|notion\.site|notion\.so|vercel\.app|netlify\.app|pages\.dev|herokuapp\.com|itch\.io|youtube\.com|youtu\.be|reddit\.com|ycombinator\.com|producthunt\.com|google\.com|apple\.com|microsoft\.com|wikipedia\.org|arxiv\.org|npmjs\.com|pypi\.org|huggingface\.co|discord\.com|discord\.gg|bsky\.app|facebook\.com|instagram\.com|tiktok\.com|t\.me|telegram\.me|twitter\.com|x\.com|linkedin\.com|greenhouse\.io|lever\.co|ashbyhq\.com|indeed\.com|wellfound\.com)$/i;
export const isSharedHost = (domain: string | null | undefined) => !!domain && SHARED_HOST.test(domain);

/** "https://www.acme.io/careers" -> "acme.io". Returns null for anything that is not a plain public domain. */
export function domainOf(v: string | null | undefined): string | null {
  if (!v) return null;
  let host = v.trim().toLowerCase();
  try { host = new URL(/^https?:\/\//.test(host) ? host : `https://${host}`).hostname; } catch { return null; }
  host = host.replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  return host;
}

/** Personal mailbox providers: an address there says nothing about the person's company. */
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|zoho|yandex|qq|163|126|hey|fastmail|tutanota|inbox)\.[a-z.]+$/i;
export const isFreeMail = (domain: string | null | undefined) => !!domain && FREE_MAIL.test(domain);

/**
 * The company's own domain for a lead: its website when that is the company's own site, else its email's domain when that
 * is not a personal mailbox (gmail, yahoo...). Null when neither says which company it is.
 */
export function leadDomain(website: string | null | undefined, email?: string | null): string | null {
  const w = domainOf(website);
  if (w && !isSharedHost(w)) return w;
  const e = domainOf(email?.split("@")[1] ?? null);
  return e && !isFreeMail(e) && !isSharedHost(e) ? e : null;
}

/** The company's own site from a Google search on its name (Serper). Null when the top results are only social or directory pages. */
export async function websiteFromSearch(company: string, key: string, place?: string | null): Promise<string | null> {
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST", headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    body: JSON.stringify({ q: [company, place].filter(Boolean).join(" "), num: 10 }), signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Serper answered ${res.status}`);
  const data = (await res.json().catch(() => null)) as { knowledgeGraph?: { website?: string }; organic?: { link?: string }[] } | null;
  const links = [data?.knowledgeGraph?.website, ...(data?.organic ?? []).map((o) => o.link)];
  for (const l of links) {
    const d = domainOf(l);
    if (d && !isSharedHost(d) && !/(^|\.)(yelp|yellowpages|crunchbase|zoominfo|bloomberg|olx|daraz|amazon|wikipedia|glassdoor|rocketreach)\./i.test(d)) return d;
  }
  return null;
}

const json = async (res: Response) => (res.headers.get("content-type") ?? "").includes("json") ? res.json() : null;
const T = () => AbortSignal.timeout(20_000);
type Rec = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const fullName = (o: Rec) => s(o.full_name) || [s(o.first_name), s(o.last_name)].filter(Boolean).join(" ");

async function hunter(domain: string, key: string): Promise<Contact[]> {
  const res = await fetch(`https://api.hunter.io/v2/domain-search?${new URLSearchParams({ domain, api_key: key, limit: "20" })}`, { signal: T() });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Hunter answered ${res.status}`);
  const emails = ((await json(res))?.data?.emails ?? []) as Rec[];
  return emails
    .filter((e) => (e.verification as Rec | undefined)?.status === "valid" && isDecisionMaker(s(e.position)))
    .map((e) => ({ name: fullName(e) || s(e.value), title: s(e.position), email: s(e.value), provider: "hunter" as const, verified: true }));
}

async function prospeo(domain: string, key: string): Promise<Contact[]> {
  const res = await fetch("https://api.prospeo.io/domain-search", {
    method: "POST", headers: { "Content-Type": "application/json", "X-KEY": key }, body: JSON.stringify({ company: domain, limit: 20 }), signal: T(),
  });
  if (res.status === 404 || res.status === 402) return [];
  if (!res.ok) throw new Error(`Prospeo answered ${res.status}`);
  const data = (await json(res)) as Rec | null;
  if (!data || data.error) return [];
  const r = (data.response ?? {}) as Rec;
  const list = ((r.email_list ?? r.emails ?? []) as Rec[]);
  return list
    .filter((e) => s(e.email).includes("@"))
    .filter((e) => (s(e.email_status) || s((e.verification as Rec | undefined)?.status)).toLowerCase() === "valid")
    .filter((e) => isDecisionMaker(s(e.job_title) || s(e.position)))
    .map((e) => ({ name: fullName(e) || s(e.email), title: s(e.job_title) || s(e.position), email: s(e.email), provider: "prospeo" as const, verified: true }));
}

async function pdl(domain: string, key: string): Promise<Contact[]> {
  const res = await fetch("https://api.peopledatalabs.com/v5/person/search", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Api-Key": key },
    body: JSON.stringify({ query: { bool: { must: [{ term: { job_company_website: domain } }] } }, size: 10, pretty: false }), signal: T(),
  });
  if (res.status === 404 || res.status === 402) return [];
  if (!res.ok) throw new Error(`People Data Labs answered ${res.status}`);
  const people = (((await json(res)) as Rec | null)?.data ?? []) as Rec[];
  const out: Contact[] = [];
  for (const p of people) {
    const emails = (Array.isArray(p.emails) ? p.emails : []) as Rec[];
    const email = s(p.work_email) || s(emails.find((e) => e.type === "professional" || e.type === "work")?.address) || s(emails[0]?.address);
    if (!email.includes("@") || !isDecisionMaker(s(p.job_title))) continue;
    out.push({ name: fullName(p) || email, title: s(p.job_title), email, provider: "pdl", verified: false });
  }
  return out;
}

/** Two calls: search, then reveal. Reveal spends a credit, so only the best-titled person is revealed. */
async function apollo(domain: string, key: string): Promise<Contact[]> {
  const call = async (url: string, body: Rec) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "Cache-Control": "no-cache", "X-Api-Key": key }, body: JSON.stringify(body), signal: T() });
    if (!res.ok) throw new Error(`Apollo answered ${res.status}`);
    return ((await json(res)) ?? {}) as Rec;
  };
  const found = await call("https://api.apollo.io/api/v1/mixed_people/api_search", {
    q_organization_domains_list: [domain], include_similar_titles: true, per_page: 5,
    person_titles: ["Founder", "Co-Founder", "CEO", "Head of Marketing", "Head of Community", "Head of Growth", "VP Marketing", "Business Development"],
  });
  const first = ((found.people ?? []) as Rec[])[0];
  if (!first?.id) return [];
  const person = (await call("https://api.apollo.io/api/v1/people/match", { id: first.id })).person as Rec | null;
  const email = s(person?.email);
  // Locked or guessed addresses come back as placeholders ("email_not_unlocked@...") or with another status: not kept.
  if (!person || !email.includes("@") || /not_unlocked/i.test(email) || s(person.email_status) !== "verified") return [];
  return [{ name: fullName(person) || email, title: s(person.title) || s(first.title), email, provider: "apollo", verified: true }];
}

const RUN: Record<string, (domain: string, key: string) => Promise<Contact[]>> = { hunter, prospeo, pdl, apollo };

/**
 * Asks every connected contact provider about one domain, in parallel. A failing provider reports its error and never hides
 * the others' results. Contacts with the same email are merged (first provider wins).
 */
export async function findContacts(domain: string, keys: Partial<Record<DataProvider, string>>): Promise<{ contacts: Contact[]; outcomes: ProviderOutcome[] }> {
  const providers = (Object.keys(RUN) as DataProvider[]).filter((p) => keys[p]);
  const outcomes = await Promise.all(providers.map(async (provider): Promise<ProviderOutcome> => {
    try { return { provider, contacts: await RUN[provider](domain, keys[provider]!) }; }
    catch (e) { return { provider, contacts: [], error: e instanceof Error ? e.message.slice(0, 160) : "Lookup failed" }; }
  }));
  const seen = new Set<string>();
  const contacts: Contact[] = [];
  for (const o of outcomes) for (const c of o.contacts) {
    const k = c.email.toLowerCase();
    if (seen.has(k) || (!c.title.trim() && isRoleMailbox(k))) continue;
    seen.add(k);
    contacts.push(c);
  }
  return { contacts: contacts.slice(0, 25), outcomes };
}
