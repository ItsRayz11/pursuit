import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { canWrite, requireCtx } from "@/lib/session";
import { scopeAny } from "@/lib/leads";
import { isCardFlow } from "@/lib/journey-db";
import { workspaceSettings } from "@/lib/workspace-settings";
import { Tip } from "@/components/Tip";
import { ChatImport } from "./ChatImport";

export const dynamic = "force-dynamic";

/** Chats people exported from WhatsApp themselves, matched to leads and kept for drafts. Nothing is sent to an AI here. */
export default async function ImportChats() {
  const c = await requireCtx();
  const head = (
    <header className="top"><div><div className="top-title"><h1>Import WhatsApp chats</h1>
      <Tip>Upload chats you exported from WhatsApp. Each one is saved on its lead, so drafts follow what was already said. Only the text is uploaded; photos and voice notes stay on your device.</Tip></div></div>
      <div className="acts"><Link className="chip" href="/followups">All follow-ups</Link></div></header>
  );
  const settings = await workspaceSettings(c.workspaceId);
  if (c.kind !== "client" || !isCardFlow(settings) || !canWrite(c)) return (<>{head}<section className="panel glass"><p className="empty">
    {!canWrite(c) ? "Your role can view leads but not add chats." : c.kind !== "client" ? "Chat import is for client leads. Switch to Find clients."
      : c.role === "admin" ? <>Turn on <Link href="/settings#workspace">WhatsApp drafts and milestones</Link> in Settings to import chats.</>
      : "Ask an admin to turn on WhatsApp drafts and milestones in Settings to import chats."}
  </p></section></>);

  const L = schema.lead;
  const leads = await db.select({ id: L.id, name: L.name, phone: L.phoneNorm }).from(L).where(and(scopeAny(c), eq(L.kind, "client"))).orderBy(asc(L.name)).limit(5000);
  return (<>{head}<ChatImport leads={leads.map((l) => ({ id: l.id, name: l.name, tail: l.phone ? l.phone.slice(-4) : "" }))} /></>);
}
