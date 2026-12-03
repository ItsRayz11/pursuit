/**
 * Regenerates docs/ENV_CHECKLIST.md with a live SET / MISSING status for every variable.
 *   npm run env:status                       -> reads .env.local
 *   npm run env:status -- .env.production    -> any other file (e.g. `vercel env pull .env.production`)
 * Only names and SET/MISSING are written. Values are never printed or saved.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parse } from "dotenv";

type Where = "Vercel" | "GitHub secret" | "Both";
type V = {
  name: string;
  need: "required" | "recommended" | "optional";
  where: Where;
  from: string; // where the value exists today in the old projects ("-" = brand new)
  how: string; // how to get / generate it
  why: string;
};

const VARS: V[] = [
  // ---- Required ----
  { name: "DATABASE_URL", need: "required", where: "Vercel", from: "New (Neon project `pursuit`, Singapore)", how: "Neon console > Connection details > pooled URL. Reset the DB password first (it was printed in a session).", why: "Everything: users, jobs, leads, workspaces." },
  { name: "BETTER_AUTH_SECRET", need: "required", where: "Vercel", from: "LeadFlow had one, do NOT reuse", how: "`openssl rand -base64 32` (or PowerShell: [Convert]::ToBase64String((1..32|%{Get-Random -Max 256})))", why: "Signs login sessions." },
  { name: "BETTER_AUTH_URL", need: "required", where: "Vercel", from: "LeadFlow had one (old address)", how: "Your live Pursuit address, e.g. https://pursuit.vercel.app (no trailing slash).", why: "Auth callbacks, invite and reset links." },
  { name: "TOKEN_ENCRYPTION_KEY", need: "required", where: "Vercel", from: "LeadFlow had one / Leads-Gen used SECRETS_ENCRYPTION_KEY (different format, do not reuse)", how: "Generate fresh 32+ random chars. Never change later: saved user API keys become unreadable.", why: "Encrypts API keys people save in Settings." },
  { name: "CRON_SECRET", need: "required", where: "Both", from: "LeadFlow had one, generate new", how: "Long random string. Same value in Vercel and as GitHub secret.", why: "Protects /api/worker/tick (reminders, sheet sync, feed refresh)." },
  { name: "INGEST_SECRET", need: "required", where: "Both", from: "New", how: "Long random string. Same value in Vercel and as GitHub secret.", why: "Protects /api/ingest/signals (Telegram job posts)." },
  { name: "OWNER_EMAIL", need: "required", where: "Vercel", from: "LeadFlow had one", how: "The email you will sign up with. That account becomes admin once the address is verified (email link or Google sign-in).", why: "Grants /admin access." },
  { name: "OWNER_CLAIM_SECRET", need: "recommended", where: "Vercel", from: "New", how: "32+ random characters. Needed when no email provider is set: sign in, open /admin-claim, enter it. Delete it after.", why: "Makes the first platform admin without email verification." },
  // ---- AI ----
  { name: "ANTHROPIC_API_KEY", need: "recommended", where: "Vercel", from: "Leads-Gen (env or Integrations page, stored in Supabase) / Career Hub", how: "console.anthropic.com > API keys. If it was only saved in Leads-Gen's Integrations page, create a new key.", why: "Shared free AI allowance (CV, cover letter, ATS, outreach)." },
  { name: "OPENAI_API_KEY", need: "optional", where: "Vercel", from: "Leads-Gen", how: "platform.openai.com > API keys.", why: "Alternate AI provider." },
  { name: "GOOGLE_AI_API_KEY", need: "optional", where: "Vercel", from: "Leads-Gen", how: "aistudio.google.com > Get API key.", why: "Alternate AI provider (free tier)." },
  { name: "OPENROUTER_API_KEY", need: "optional", where: "Vercel", from: "Leads-Gen", how: "openrouter.ai > Keys.", why: "Alternate AI provider." },
  { name: "PLATFORM_AI_DAILY_LIMIT", need: "optional", where: "Vercel", from: "New", how: "Number, default 20 calls per workspace per day.", why: "Caps the shared free allowance." },
  // ---- Email ----
  { name: "RESEND_API_KEY", need: "recommended", where: "Vercel", from: "New", how: "resend.com > create account > API Keys.", why: "Verification and password-reset emails. Without it reset cannot work." },
  { name: "EMAIL_FROM", need: "recommended", where: "Vercel", from: "New", how: 'Verified domain in Resend, e.g. "Pursuit <hello@yourdomain.com>".', why: "Sender address." },
  // ---- Google ----
  { name: "GOOGLE_CLIENT_ID", need: "optional", where: "Vercel", from: "LeadFlow (if Google login was set up)", how: "Google Cloud Console > Credentials > OAuth client. Redirect URI: <BETTER_AUTH_URL>/api/auth/callback/google", why: "Sign in with Google." },
  { name: "GOOGLE_CLIENT_SECRET", need: "optional", where: "Vercel", from: "LeadFlow", how: "Same OAuth client as above.", why: "Sign in with Google." },
  { name: "GOOGLE_SERVICE_ACCOUNT_EMAIL", need: "optional", where: "Vercel", from: "LeadFlow", how: "Copy from LeadFlow's Vercel settings (or create a new service account and share the sheet with it).", why: "Team Google Sheet sync." },
  { name: "GOOGLE_PRIVATE_KEY", need: "optional", where: "Vercel", from: "LeadFlow", how: "From the service account JSON key. Keep the \\n line breaks.", why: "Team Google Sheet sync." },
  { name: "SHEET_WEBHOOK_SECRET", need: "optional", where: "Vercel", from: "LeadFlow", how: "Copy from LeadFlow. Same value goes into the sheet's Apps Script.", why: "Authenticates sheet edits sent to Pursuit." },
  // ---- Job sources ----
  { name: "TWITTERAPI_IO_KEY", need: "optional", where: "Vercel", from: "Leads-Gen", how: "twitterapi.io dashboard.", why: "X/Twitter hiring posts feed." },
  { name: "JOOBLE_API_KEY", need: "optional", where: "Vercel", from: "New", how: "jooble.org/api/about (free).", why: "Extra job feed." },
  // ---- Reminders ----
  { name: "WEBHOOK_URL", need: "optional", where: "Vercel", from: "LeadFlow", how: "Your own WhatsApp / email / push bridge URL.", why: "Forwards reminders." },
  { name: "WEBHOOK_SECRET", need: "optional", where: "Vercel", from: "LeadFlow", how: "Shared secret with that bridge.", why: "Signs forwarded reminders." },
  // ---- GitHub-only ----
  { name: "APP_URL", need: "required", where: "GitHub secret", from: "New", how: "Same as BETTER_AUTH_URL. Repo > Settings > Secrets > Actions.", why: "5-minute reminder worker and Telegram scanner call your app." },
  { name: "TG_API_ID", need: "optional", where: "GitHub secret", from: "web3-job-scraper", how: "my.telegram.org > API development tools.", why: "Telegram scanner." },
  { name: "TG_API_HASH", need: "optional", where: "GitHub secret", from: "web3-job-scraper", how: "Same page as above.", why: "Telegram scanner." },
  { name: "TG_PHONE", need: "optional", where: "GitHub secret", from: "web3-job-scraper", how: "Your phone with country code.", why: "Telegram scanner." },
  { name: "TG_SESSION", need: "optional", where: "GitHub secret", from: "web3-job-scraper (old session may still work)", how: "Run `node scraper.js --export-session` in workers/telegram once.", why: "Telegram scanner login." },
];

// Old variables that are NOT used by Pursuit (features not carried over yet).
const NOT_CARRIED = [
  ["HUNTER_API_KEY, PROSPEO_API_KEY, PDL_API_KEY, APOLLO_API_KEY", "Leads-Gen contact enrichment", "Keep the keys; wire up when enrichment is ported."],
  ["SERPER_API_KEY, DECODO_USERNAME/PASSWORD, PROXY_HOST/PORT, FIRECRAWL_API_KEY", "Leads-Gen map and web search", "Keep the keys; wire up when ported."],
  ["AGENTROUTER_API_KEY, WEB3_CAREER_API_TOKEN", "Leads-Gen connectors", "Keep; not used yet."],
  ["NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY", "Leads-Gen and Career Hub database", "Not needed. Pursuit uses Neon. Do not delete the Supabase projects until data is exported."],
  ["SECRETS_ENCRYPTION_KEY", "Leads-Gen stored keys", "Needed only to read keys saved in the old Integrations page. Replaced by TOKEN_ENCRYPTION_KEY."],
  ["SETUP_TOKEN", "LeadFlow first-admin bootstrap", "Replaced by OWNER_CLAIM_SECRET and /admin-claim."],
];

const file = process.argv[2] ?? ".env.local";
const fromFile = existsSync(file) ? parse(readFileSync(file)) : {};
const isSet = (n: string) => Boolean((fromFile as Record<string, string>)[n]?.trim());

const rows = VARS.map((v) => ({ ...v, set: isSet(v.name) }));
const count = (need: V["need"]) => {
  const r = rows.filter((x) => x.need === need && x.where !== "GitHub secret");
  return `${r.filter((x) => x.set).length}/${r.length}`;
};
const mark = (v: { set: boolean; where: Where }) => (v.where === "GitHub secret" ? "⚪ check on GitHub" : v.set ? "✅ set" : "❌ missing");
const table = (list: typeof rows) =>
  [
    "| Status | Variable | Where | Copy from | How to get it | Used for |",
    "|---|---|---|---|---|---|",
    ...list.map((v) => `| ${mark(v)} | \`${v.name}\` | ${v.where} | ${v.from} | ${v.how} | ${v.why} |`),
  ].join("\n");

const missingRequired = rows.filter((v) => v.need === "required" && v.where !== "GitHub secret" && !v.set).map((v) => v.name);

const md = `# Pursuit: environment variable checklist

_Generated by \`npm run env:status\` from \`${file}\` on ${new Date().toISOString().slice(0, 10)}. Values are never stored here, only SET or MISSING._
_GitHub-only secrets (APP_URL, TG_*) cannot be read from here: check them at Repo > Settings > Secrets > Actions._
_Production values live in Vercel and GitHub, which this script cannot see. Run \`vercel env pull .env.production\` then \`npm run env:status -- .env.production\` to check production._

## Scoreboard

| Group | Set |
|---|---|
| Required | **${count("required")}** |
| Recommended | ${count("recommended")} |
| Optional | ${count("optional")} |

${missingRequired.length ? `**Still missing (required):** ${missingRequired.map((n) => `\`${n}\``).join(", ")}` : "All required variables are set."}

## Required (the app cannot run without these)

${table(rows.filter((v) => v.need === "required"))}

## Recommended (turn on before a public launch)

${table(rows.filter((v) => v.need === "recommended"))}

## Optional (features switch on when present)

${table(rows.filter((v) => v.need === "optional"))}

## Old variables Pursuit does not use yet

| Old variable | Old project | Note |
|---|---|---|
${NOT_CARRIED.map((r) => `| ${r[0]} | ${r[1]} | ${r[2]} |`).join("\n")}

## Order of work

1. Reset the Neon password, set \`DATABASE_URL\`.
2. Generate \`BETTER_AUTH_SECRET\`, \`TOKEN_ENCRYPTION_KEY\`, \`CRON_SECRET\`, \`INGEST_SECRET\`. Set \`BETTER_AUTH_URL\`, \`OWNER_EMAIL\`.
3. Deploy on Vercel, sign up with \`OWNER_EMAIL\`. Without an email provider, open /admin-claim and enter \`OWNER_CLAIM_SECRET\`.
4. Add \`ANTHROPIC_API_KEY\` (copy from old projects).
5. Add \`APP_URL\` + \`CRON_SECRET\` as GitHub secrets (reminder worker).
6. Resend (\`RESEND_API_KEY\`, \`EMAIL_FROM\`) for password reset.
7. Google Sheet keys, then Telegram secrets.
`;

writeFileSync("docs/ENV_CHECKLIST.md", md);
const req = rows.filter((v) => v.need === "required" && v.where !== "GitHub secret");
console.log(`Required ${req.filter((v) => v.set).length}/${req.length} set. Missing: ${missingRequired.join(", ") || "none"}`);
console.log("Wrote docs/ENV_CHECKLIST.md");
