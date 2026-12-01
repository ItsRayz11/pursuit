import { requireCtx } from "@/lib/session";
import { listPath } from "@/lib/labels";
import { listOwners } from "../actions";
import { NewLeadForm } from "./NewLeadForm";

export default async function NewLeadPage() {
  const c = await requireCtx();
  const owners = await listOwners();
  return (
    <>
      <header className="top"><div><h1>{c.kind === "application" ? "New application" : "New lead"}</h1></div></header>
      <NewLeadForm owners={owners} me={c.memberId} kind={c.kind} back={listPath(c.kind)} />
    </>
  );
}
