"use server";
import { getCtx } from "@/lib/session";
import { syncIfStale } from "@/lib/syncstale";

/** Called by the browser timer every 2 minutes. Only signed-in members; skips if a sync finished in the last 100 seconds. */
export async function autoSyncAction(): Promise<boolean> {
  if (!(await getCtx())) return false;
  return syncIfStale(100_000);
}
