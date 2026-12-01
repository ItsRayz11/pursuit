import "server-only";
import { refreshSignals } from "./refresh";

/** Background refresh after a page render. refreshSignals itself skips when a run finished in the last 30 minutes or one is running. */
export async function refreshSignalsIfStale() {
  try {
    await refreshSignals({ trigger: "visit" });
  } catch (e) {
    console.error("signal refresh failed", e);
  }
}
