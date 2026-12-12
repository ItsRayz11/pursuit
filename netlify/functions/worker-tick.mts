/**
 * Runs the worker every 2 minutes (reminders, sheet sync, job feed). GitHub's schedule (.github/workflows/worker-tick.yml) only fires
 * a few times a day on a quiet repo, so imports and reminders stalled; Netlify's scheduler is on time.
 * Scheduled functions may run for 30 s, so this only starts the worker request and stops waiting after 25 s: the worker carries on
 * by itself, and a sync that is still running when the next tick arrives is skipped, never run twice.
 */
const tick = async () => {
  const base = process.env.URL, secret = process.env.CRON_SECRET;
  if (!base || !secret) { console.warn("worker-tick: URL or CRON_SECRET is not set"); return; }
  try {
    const res = await fetch(`${base}/api/worker/tick`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(25_000) });
    console.log("worker-tick", res.status);
  } catch (e) {
    // A timeout only means the worker is still busy; it finishes on its own.
    if (!(e instanceof Error && e.name === "TimeoutError")) console.error("worker-tick failed", e);
  }
};
export default tick;

export const config = { schedule: "*/2 * * * *" };
