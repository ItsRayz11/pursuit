"use server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { claimPlatformAdmin } from "@/lib/ownerclaim";

export type ClaimState = { error?: string } | undefined;

/** Makes the signed-in user the first platform admin when they know OWNER_CLAIM_SECRET (see lib/ownerclaim.ts). */
export async function claimAdminAction(_p: ClaimState, fd: FormData): Promise<ClaimState> {
  const s = await getSession();
  if (!s) return { error: "Sign in first." };
  const code = String(fd.get("code") ?? "").slice(0, 500);
  const r = await claimPlatformAdmin(s.user.id, code);
  if (!r.ok) {
    // A wrong code costs a second, which makes guessing even a short secret hopeless.
    if (r.error.includes("wrong")) await new Promise((res) => setTimeout(res, 1000));
    return { error: r.error };
  }
  console.info("platform admin claimed", { userId: s.user.id, at: new Date().toISOString() });
  redirect("/admin");
}
