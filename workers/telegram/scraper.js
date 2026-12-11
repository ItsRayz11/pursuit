import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { createInterface } from "readline";
import { writeFileSync, existsSync, readFileSync, chmodSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";
import { sendToPursuit } from "./ingest.js";

// ── Load .env ───────────────────────────────────────────────────────────────
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf-8").split("\n")) {
    const [key, ...val] = line.trim().split("=");
    if (key && !key.startsWith("#") && val.length) {
      process.env[key] = val.join("=");
    }
  }
}

// ── Config ──────────────────────────────────────────────────────────────────
const API_ID      = parseInt(process.env.TG_API_ID   || "");
const API_HASH    = process.env.TG_API_HASH           || "";
const PHONE       = process.env.TG_PHONE              || "";
const DAYS_BACK   = parseInt(process.env.DAYS_BACK    || "7");
const TG_SESSION  = process.env.TG_SESSION            || "";   // for GitHub Actions
const SESSION_FILE = path.join(__dirname, ".session");
const PROXY_HOST  = process.env.PROXY_HOST            || "";
const PROXY_PORT  = parseInt(process.env.PROXY_PORT   || "1080");

const EXPORT_SESSION = process.argv.includes("--export-session");
// Logs of a public repository can be read by anyone: there, print totals only, never channel names or posts.
const IN_CI = !!process.env.GITHUB_ACTIONS || !!process.env.CI;

// ── Strict Job Keywords ──────────────────────────────────────────────────────
// Only match posts that are clearly job listings, not general crypto content
const STRICT_JOB_PATTERNS = [
  // Direct hiring signals
  /\bhiring\b/i,
  /\bwe('re| are) hiring\b/i,
  /\bjob opening/i,
  /\bopen position/i,
  /\bopen role/i,
  /\bjob opportunity/i,
  /\bwork opportunity/i,
  /\bvacancy\b/i,
  /\bvacancies\b/i,
  /\bjoin our team/i,
  /\bwe('re| are) looking for\b/i,
  /\bseeking (a |an )?(senior|junior|mid|full.?stack|frontend|backend|solidity|rust|blockchain|web3|remote)/i,
  /\b(apply|application) (now|here|below|link|form)\b/i,
  /\bsend (your )?(cv|resume|portfolio)\b/i,
  /\bdm (me|us|your) (cv|resume|for details)\b/i,
  /\bjob (post|listing|offer)\b/i,

  // Role + compensation signals
  /\b(full.?time|part.?time|freelance|contract) (position|role|job|developer|engineer|designer)\b/i,
  /\b(remote|onsite|hybrid) (position|role|job|work)\b/i,
  /\bsalary[:\s]/i,
  /\bcompensation[:\s]/i,
  /\b\$\d{2,5}(k|\/mo|\/month| per month| usd)\b/i,
  /\b\d{2,5}k?\s*usd\s*(\/mo|\/month|per month)?\b/i,
  /\bequity\b.*\b(position|role|job)\b/i,

  // Specific tech roles
  /\b(solidity|smart contract|blockchain) (developer|engineer|dev)\b/i,
  /\b(frontend|backend|full.?stack|web3) (developer|engineer|dev)\b/i,
  /\b(product manager|community manager|growth manager|devrel|developer relations)\b.*\b(role|position|needed|wanted|hiring)\b/i,
  /\b(developer|engineer|designer|manager) (needed|wanted|required|position|role)\b/i,
];

function isJobPost(text) {
  if (!text || text.length < 30) return false;
  return STRICT_JOB_PATTERNS.some(pattern => pattern.test(text));
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function ask(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(prompt, answer => { rl.close(); resolve(answer.trim()); });
  });
}

function formatDate(ts) {
  return new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function truncate(text, len = 400) {
  if (!text) return "";
  const clean = text.replace(/\n+/g, " ").trim();
  return clean.length > len ? clean.slice(0, len) + "…" : clean;
}

function buildTelegramSummary(results) {
  if (results.length === 0) {
    return `🤖 *Web3 Job Scraper* — No new job posts found today.`;
  }
  const lines = [
    `🤖 *Web3 Job Scraper* — Found *${results.length}* job post(s) in the last ${DAYS_BACK} day(s)\n`,
  ];
  for (const r of results.slice(0, 15)) {  // max 15 in one message
    lines.push(`📅 ${r.date}`);
    lines.push(`📡 ${r.channel}${r.username ? ` (${r.username})` : ""}`);
    if (r.url) lines.push(`🔗 ${r.url}`);
    lines.push(`📝 ${truncate(r.text, 200)}`);
    lines.push("─".repeat(30));
  }
  if (results.length > 15) {
    lines.push(`\n…and ${results.length - 15} more in job_posts.json`);
  }
  return lines.join("\n");
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  if (!API_ID || !API_HASH) {
    console.error("❌  Set TG_API_ID and TG_API_HASH in .env");
    process.exit(1);
  }

  // Session priority: env var (GitHub Actions) > local file > fresh login
  let sessionString = TG_SESSION;
  if (!sessionString && existsSync(SESSION_FILE)) {
    sessionString = readFileSync(SESSION_FILE, "utf-8").trim();
    console.log("✅  Loaded saved session.");
  }

  const clientOpts = {
    connectionRetries: 5,
    useWSS: true,
  };
  if (PROXY_HOST) {
    clientOpts.proxy = { socksType: 5, ip: PROXY_HOST, port: PROXY_PORT };
    console.log(`🔀  Using SOCKS5 proxy: ${PROXY_HOST}:${PROXY_PORT}`);
  }

  const client = new TelegramClient(new StringSession(sessionString), API_ID, API_HASH, clientOpts);

  await client.start({
    phoneNumber: async () => PHONE || ask("📱  Phone number (e.g. +15551234567): "),
    password:    async () => ask("🔐  2FA password (Enter to skip): "),
    phoneCode:   async () => ask("📩  Enter the Telegram code sent to your phone: "),
    onError:     err => console.error("Login error:", err),
  });

  // Save session locally
  const savedSession = client.session.save();
  if (!TG_SESSION) {
    writeFileSync(SESSION_FILE, savedSession, { encoding: "utf-8", mode: 0o600 });
    try { chmodSync(SESSION_FILE, 0o600); } catch { /* not supported on this filesystem */ }
  }

  // --export-session: print session string for GitHub Secrets setup
  if (EXPORT_SESSION) {
    console.log("\n" + "=".repeat(60));
    console.log("COPY THIS SESSION STRING → add as GitHub Secret TG_SESSION:");
    console.log("=".repeat(60));
    console.log(savedSession);
    console.log("=".repeat(60) + "\n");
    await client.disconnect();
    return;
  }

  const cutoff = Math.floor(Date.now() / 1000) - DAYS_BACK * 86400;
  const results = [];

  console.log(`\n🔍  Scanning channels for REAL job posts (last ${DAYS_BACK} day(s))…\n`);

  const dialogs = await client.getDialogs({ limit: 500 });
  let channelCount = 0;

  for (const dialog of dialogs) {
    const entity = dialog.entity;
    if (entity.className !== "Channel") continue;

    channelCount++;
    const title = entity.title || "Unknown";
    if (!IN_CI) process.stdout.write(`  📡  ${title} … `);

    try {
      const messages = await client.getMessages(entity, { limit: 100 });
      const jobPosts = messages.filter(m => m.date >= cutoff && isJobPost(m.message));

      if (jobPosts.length > 0) {
        if (!IN_CI) process.stdout.write(`✅  ${jobPosts.length} job(s)\n`);
        for (const msg of jobPosts) {
          results.push({
            channel:    title,
            username:   entity.username ? `@${entity.username}` : null,
            message_id: msg.id,
            date:       formatDate(msg.date),
            url:        entity.username ? `https://t.me/${entity.username}/${msg.id}` : null,
            text:       msg.message,
            preview:    truncate(msg.message),
          });
        }
      } else {
        if (!IN_CI) process.stdout.write(`— none\n`);
      }
    } catch {
      if (!IN_CI) process.stdout.write(`⚠️  skipped\n`);
    }

    await new Promise(r => setTimeout(r, 300));
  }

  results.sort((a, b) => (a.date < b.date ? 1 : -1));

  // ── Print results ──────────────────────────────────────────────────────────
  console.log(`\n${"─".repeat(60)}`);
  console.log(`📊  Scanned ${channelCount} channels  |  Found ${results.length} job post(s)`);
  console.log(`${"─".repeat(60)}\n`);

  if (results.length === 0) {
    console.log("No strict job posts found. Try increasing DAYS_BACK or joining more job channels.");
  } else if (!IN_CI) {
    for (const r of results) {
      console.log(`[${r.date}]  ${r.channel}${r.username ? ` (${r.username})` : ""}`);
      if (r.url) console.log(`🔗  ${r.url}`);
      console.log(`📝  ${r.preview}\n`);
    }
  }

  // ── Send summary to Telegram Saved Messages ────────────────────────────────
  try {
    const summary = buildTelegramSummary(results);
    await client.sendMessage("me", { message: summary, parseMode: "markdown" });
    console.log("📲  Results sent to your Telegram Saved Messages!");
  } catch (e) {
    console.log("⚠️  Could not send Telegram notification:", e.message);
  }

  // ── Save JSON ──────────────────────────────────────────────────────────────
  const outFile = path.join(__dirname, "job_posts.json");
  writeFileSync(outFile, JSON.stringify(results, null, 2), "utf-8");
  console.log(`✅  Saved → job_posts.json`);

  // Send to the Pursuit feed
  await sendToPursuit(results);

  await client.disconnect();
}

main().catch(err => {
  console.error("Fatal error:", err.message || err);
  process.exit(1);
});
