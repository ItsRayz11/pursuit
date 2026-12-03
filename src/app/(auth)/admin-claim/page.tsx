import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { claimOpen } from "@/lib/ownerclaim";
import { ClaimForm } from "./ClaimForm";

export const metadata: Metadata = { title: "Admin setup", robots: { index: false } };

/** Exists only until the first platform admin is set, and only when OWNER_CLAIM_SECRET is configured. */
export default async function AdminClaimPage() {
  if (!(await claimOpen())) notFound();
  const s = await getSession();
  if (!s) redirect("/login?next=/admin-claim");
  return <ClaimForm email={s.user.email} />;
}
