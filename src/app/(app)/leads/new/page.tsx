import type { Metadata } from "next";
import { requireCtx } from "@/lib/session";
import { listOwners } from "../actions";
import { NewLeadForm } from "./NewLeadForm";

export const metadata: Metadata = { title: "New lead" };

export default async function NewLeadPage() {
  const c = await requireCtx();
  return (
    <>
      <header className="top"><div><h1>New lead</h1></div></header>
      <NewLeadForm owners={await listOwners()} me={c.memberId} kind="client" back="/leads" />
    </>
  );
}
