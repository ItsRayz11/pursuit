/**
 * Roles a person can pick on Discover and save in Settings, so they see the jobs that matter to them instead of every post.
 * Each role matches job titles containing any of its words (case does not matter). Pure data: shared by server and client.
 */
export const ROLE_GROUPS = [
  { group: "Marketing", roles: [
    { id: "community", label: "Community manager", words: ["community", "moderator", "discord"] },
    { id: "kol", label: "KOL and influencer", words: ["kol", "influencer", "creator partnership", "ambassador"] },
    { id: "social", label: "Social media", words: ["social media", "twitter", "tiktok", "instagram"] },
    { id: "content", label: "Content and copywriting", words: ["content", "copywriter", "copy writer", "writer", "editor"] },
    { id: "growth", label: "Growth marketing", words: ["growth", "acquisition", "retention", "lifecycle"] },
    { id: "performance", label: "Paid ads and performance", words: ["performance marketing", "paid", "media buyer", "ppc", "ads "] },
    { id: "seo", label: "SEO", words: ["seo", "search engine"] },
    { id: "brand", label: "Brand and PR", words: ["brand", "pr ", "public relations", "communications"] },
    { id: "marketing", label: "Marketing (any)", words: ["marketing", "marketer", "cmo"] },
  ] },
  { group: "Sales and partnerships", roles: [
    { id: "bd", label: "Business development", words: ["business development", "bd ", "bdr", "biz dev"] },
    { id: "partnerships", label: "Partnerships", words: ["partnership", "alliances", "ecosystem"] },
    { id: "sales", label: "Sales", words: ["sales", "account executive", "sdr"] },
    { id: "account", label: "Account and customer success", words: ["account manager", "customer success", "client success"] },
  ] },
  { group: "Design", roles: [
    { id: "graphic", label: "Graphic design", words: ["graphic", "visual designer", "illustrator"] },
    { id: "uiux", label: "UI and UX design", words: ["ui", "ux", "product designer", "interaction designer"] },
    { id: "motion", label: "Motion and video", words: ["motion", "video", "animator", "3d"] },
  ] },
  { group: "Engineering", roles: [
    { id: "frontend", label: "Frontend", words: ["frontend", "front-end", "front end", "react", "web developer"] },
    { id: "backend", label: "Backend", words: ["backend", "back-end", "back end", "api", "golang", "rust"] },
    { id: "fullstack", label: "Full stack", words: ["full stack", "fullstack", "full-stack"] },
    { id: "smartcontract", label: "Smart contracts and protocol", words: ["solidity", "smart contract", "protocol", "blockchain engineer", "web3 developer"] },
    { id: "mobile", label: "Mobile", words: ["mobile", "ios", "android", "flutter", "react native"] },
    { id: "devops", label: "DevOps and infrastructure", words: ["devops", "sre", "infrastructure", "platform engineer", "cloud"] },
    { id: "data", label: "Data", words: ["data engineer", "data analyst", "data scientist", "analytics"] },
    { id: "ai", label: "AI and machine learning", words: ["machine learning", "ml ", "ai ", "llm"] },
    { id: "security", label: "Security", words: ["security", "auditor", "pentest"] },
    { id: "qa", label: "QA and testing", words: ["qa", "test", "quality assurance"] },
  ] },
  { group: "Product and operations", roles: [
    { id: "product", label: "Product manager", words: ["product manager", "product owner", "head of product"] },
    { id: "project", label: "Project and program", words: ["project manager", "program manager", "scrum", "delivery"] },
    { id: "ops", label: "Operations", words: ["operations", "ops ", "chief of staff"] },
    { id: "support", label: "Customer support", words: ["support", "customer service", "helpdesk"] },
    { id: "research", label: "Research and analyst", words: ["research", "analyst"] },
    { id: "hr", label: "HR and recruiting", words: ["recruit", "talent", "hr ", "people"] },
    { id: "finance", label: "Finance and legal", words: ["finance", "financial", "accountant", "accounting", "legal", "compliance", "tax"] },
  ] },
] as const;

export type RoleId = (typeof ROLE_GROUPS)[number]["roles"][number]["id"];
export const ROLES = ROLE_GROUPS.flatMap((g) => g.roles.map((r) => ({ ...r, group: g.group })));
const BY_ID = new Map<string, (typeof ROLES)[number]>(ROLES.map((r) => [r.id, r]));
export const isRoleId = (v: string): v is RoleId => BY_ID.has(v);
export const roleLabel = (id: string) => BY_ID.get(id)?.label ?? id;

/** A person's saved roles: picked from the list, plus their own words. */
export type RolePrefs = { roles: RoleId[]; custom: string[] };

/** Cleans what arrives from a form or storage: known role ids, up to 15 own words of 2-40 characters. */
export function cleanRolePrefs(v: unknown): RolePrefs {
  const o = (v && typeof v === "object" ? v : {}) as { roles?: unknown; custom?: unknown };
  const roles = (Array.isArray(o.roles) ? o.roles : []).filter((x): x is RoleId => typeof x === "string" && isRoleId(x));
  const custom = (Array.isArray(o.custom) ? o.custom : typeof o.custom === "string" ? o.custom.split(",") : [])
    .map((x) => String(x).trim().toLowerCase()).filter((x) => x.length >= 2 && x.length <= 40);
  return { roles: [...new Set(roles)], custom: [...new Set(custom)].slice(0, 15) };
}

/** Title words to match for a set of roles and own words. They match whole words only, so "ai" does not match "maintain". */
export function roleWords(p: RolePrefs): string[] {
  return [...new Set([...p.roles.flatMap((id) => BY_ID.get(id)?.words ?? []), ...p.custom].map((w) => w.trim().toLowerCase()).filter(Boolean))].slice(0, 60);
}

/**
 * One Postgres regex (for ~*) matching any of the words as whole words plus common endings, so "recruit" matches "Recruiter"
 * and "partnership" matches "Partnerships", while "ai" still does not match "maintain". Null when there are none.
 */
export function roleRegex(words: string[]): string | null {
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
  return esc.length ? `\\m(${esc.join("|")})(s|es|er|ers|ing|ings)?\\M` : null;
}
