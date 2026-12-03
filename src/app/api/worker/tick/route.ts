import { NextResponse } from "next/server";
import { sweep } from "@/lib/sweep";
import { syncAllConnections } from "@/lib/sheetsync";
import { pushAllTwoWay } from "@/lib/sheetwrite";
import { refreshSignals } from "@/lib/signals/refresh";
import { pruneRateLimits } from "@/lib/ratelimit";
import { safeEqual } from "@/lib/tokens";
import { loadPlatformConfig } from "@/lib/platform-config";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Pluggable worker entry point. Any scheduler can call it (GitHub Actions every 5 minutes, Vercel cron, cron-job.org).
 * Idempotent, so calling it every minute, or twice at once, is safe.
 * Order: reminders first (never blocked by anything else), then sheets, then the job feed when it is older than 30 minutes, then
 * old sign-in rate-limit rows are cleared.
 */
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !given || !safeEqual(given, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await loadPlatformConfig(); // webhook, feed keys and the Sheets service account may be saved on /admin
    const result = await sweep();
    const sheets = await syncAllConnections(30_000).catch(() => ({ connections: 0, created: 0, failed: 1, skipped: 0 }));
    const writeback = await pushAllTwoWay(15_000).catch(() => ({ updated: 0, adopted: 0, conflicts: 0, appended: 0, skipped: 0, errors: ["write-back failed"] }));
    const feed = await refreshSignals({ trigger: "cron" })
      .then((r) => (r.skipped ? { skipped: true } : { status: r.status, stored: r.stored }))
      .catch((e) => ({ error: e instanceof Error ? e.message : "feed refresh failed" }));
    const rateLimitsPruned = await pruneRateLimits().catch(() => 0);
    return NextResponse.json({ ok: true, at: new Date().toISOString(), ...result, sheets, writeback, feed, rateLimitsPruned });
  } catch (e) {
    console.error("worker tick failed", e);
    return NextResponse.json({ ok: false, error: "Worker failed" }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
