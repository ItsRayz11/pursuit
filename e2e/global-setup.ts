import { createServer } from "node:http";
import { q } from "./db";

/**
 * Stands in for Meta's Graph API (WHATSAPP_GRAPH_URL in playwright.config): a number is confirmed only for the test token.
 * Returned as teardown so the port is freed after the run.
 */
function fakeMeta() {
  const srv = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0].split("/").filter(Boolean).slice(1); // drop the API version
    const authed = req.headers.authorization === "Bearer e2e-wa-token";
    const send = (code: number, body: object) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (!authed) return send(400, { error: { message: "Invalid OAuth access token" } });
    if (path.length === 1 && /^\d+$/.test(path[0])) return send(200, { id: path[0], display_phone_number: "+92 300 0000000" });
    if (path[1] === "messages" && req.method === "POST") return send(200, { messages: [{ id: `wamid.fake.${Date.now()}.${Math.random().toString(36).slice(2)}` }] });
    if (path[1] === "message_templates") return send(200, { data: [
      { name: "check_in", language: "en", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Salam {{1}}, card ke baare mein koi sawal ho to batayen." }] },
      { name: "draft_one", language: "en", status: "REJECTED", category: "MARKETING", components: [{ type: "BODY", text: "x" }] },
    ] });
    if (path[1] === "subscribed_apps" || path[1] === "smb_app_data") return send(200, { success: true });
    return send(404, { error: { message: "Unknown path" } });
  });
  srv.listen(3199);
  return () => new Promise<void>((r) => srv.close(() => r()));
}

/** Fresh accounts and a fixed job feed for every run. */
export default async function setup() {
  const stop = fakeMeta();
  await q(`TRUNCATE "user","session","account","verification","workspace","audit_log","ai_insight","notification","signal","ingest_run","rate_limit" RESTART IDENTITY CASCADE`);
  const now = Date.now();
  const day = 86400e3;
  const posts: [string, string, string, string, string, number, string][] = [
    ["Community Manager", "Nebula Labs", "Remote", "marketing", "$90k - $110k", 1, "Start immediately. Grow our Discord and Telegram."],
    ["Social Media Lead", "Nebula Labs", "Remote", "marketing", "", 2, "Own our X and LinkedIn presence."],
    ["Growth Marketing Manager", "Nebula Labs", "Dubai", "marketing", "", 3, "Paid and organic growth."],
    ["Senior Solidity Engineer", "Orbit Finance", "Remote", "blockchain", "$150k", 1, "Write and audit smart contracts."],
    ["Product Designer", "Kite Studio", "Lisbon, Portugal", "design", "", 10, "Design our mobile app."],
    ["Backend Engineer (Go)", "Orbit Finance", "Remote", "engineering", "", 4, "APIs and indexers."],
  ];
  for (const [i, [title, company, location, sector, salary, ago, desc]] of posts.entries()) {
    await q(
      `insert into signal (source, external_id, title, company, location, work_type, sector, salary, skills, description, url, posted_at)
       values ('E2E Board', $1, $2, $3, $4, $5, $6, nullif($7, ''), $8, $9, $10, $11)`,
      [`e2e-${i}`, title, company, location, location === "Remote" ? "remote" : "onsite", sector, salary, sector === "blockchain" ? ["Solidity"] : ["Discord"], desc,
        `https://example.com/jobs/${i}`, new Date(now - ago * day)],
    );
  }
  return stop;
}
