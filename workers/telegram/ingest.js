// Sends Telegram job matches to Pursuit's shared feed: POST <APP_URL>/api/ingest/signals with Bearer INGEST_SECRET.
// Skipped (with a log line) when either variable is unset, so the scraper still works on its own.

export async function sendToPursuit(results) {
  const base = (process.env.APP_URL || "").replace(/\/$/, "");
  const secret = process.env.INGEST_SECRET || "";
  if (!base || !secret) {
    console.log("APP_URL or INGEST_SECRET not set; not sending to Pursuit.");
    return;
  }
  // Only posts from public channels have a link people can open; private-channel posts stay local.
  const items = results.filter((r) => r.url).slice(0, 1000).map((r) => {
    const firstLine = (r.text || "").split("\n").map((l) => l.trim()).find((l) => l.length > 5) || r.channel;
    const when = new Date(String(r.date).replace(" UTC", "Z").replace(" ", "T"));
    return {
      id: `tg_${String(r.username || r.channel).replace(/^@/, "")}_${r.message_id}`,
      title: firstLine.replace(/[*_`#]/g, "").slice(0, 200),
      company: String(r.channel).slice(0, 200),
      description: String(r.text || "").slice(0, 4000),
      posted_date: Number.isNaN(when.getTime()) ? "" : when.toISOString(),
      source: "Telegram",
      apply_url: r.url,
      sector: "blockchain",
    };
  });
  if (!items.length) {
    console.log("No public-channel posts to send to Pursuit.");
    return;
  }
  try {
    const res = await fetch(`${base}/api/ingest/signals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ items }),
    });
    const body = await res.json().catch(() => ({}));
    console.log(res.ok ? `Sent ${body.stored ?? 0} of ${items.length} posts to Pursuit.` : `Pursuit ingest failed: ${res.status} ${body.error ?? ""}`);
  } catch (e) {
    console.log("Could not reach Pursuit:", e.message);
  }
}
