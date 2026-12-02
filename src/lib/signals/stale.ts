import "server-only";
import { refreshSignals } from "./refresh";

/**
 * Background refresh after a page render. refreshSignals itself skips when a run finished in the last 30 minutes or one is running.
 * PURSUIT_DISABLE_FEED_REFRESH=1 turns it off (end-to-end tests use a fixed, seeded feed).
 */
export async function refreshSignalsIfStale() {
  if (process.env.PURSUIT_DISABLE_FEED_REFRESH === "1") return;
  try {
    await refreshSignals({ trigger: "visit" });
  } catch (e) {
    console.error("signal refresh failed", e);
  }
}
