import type { Metadata } from "next";
import { requireCtx } from "@/lib/session";
import { listOwners } from "../../leads/actions";
import { NewLeadForm } from "../../leads/new/NewLeadForm";

export const metadata: Metadata = { title: "New application" };

export default async function NewApplicationPage() {
  const c = await requireCtx();
  return (
    <>
      <header className="top"><div><h1>New application</h1><p>Track a job you found or applied to outside Pursuit.</p></div></header>
      <NewLeadForm owners={await listOwners()} me={c.memberId} kind="application" back="/applications" />
    </>
  );
}
