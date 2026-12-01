"use server";
import { refreshSignals } from "@/lib/signals/refresh";
import { requireCtx } from "@/lib/session";

/**
 * A signed-in user asks for fresh posts. Not forced: when a refresh finished in the last 30 minutes the feed is already current,
 * and only one refresh runs at a time, so many users pressing the button cannot hammer the sources.
 */
export async function refreshFeedAction(): Promise<{ message: string }> {
  await requireCtx();
  const r = await refreshSignals({ trigger: "manual" });
  if (r.skipped) return { message: "The feed was refreshed in the last 30 minutes, or a refresh is running now." };
  const ok = r.results.filter((x) => !x.error && !x.skipped).length;
  return { message: `Done: ${r.stored.toLocaleString("en-US")} posts checked from ${ok} sources.` };
}
