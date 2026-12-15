import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { scopeAny } from "@/lib/leads";
import { getSignal } from "@/lib/signals/query";
import { aiAllowanceText } from "@/lib/ai";
import { Generator } from "@/components/docs/Generator";
import { loadCareer, workspaceSettings } from "@/lib/workspace-settings";
import { OUTREACH_CHANNELS, type OutreachChannel } from "@/lib/workspace-settings-shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New document" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function NewDocumentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const jobId = one(sp.job), leadId = one(sp.lead), kindParam = one(sp.kind), template = one(sp.template).slice(0, 60);
  const [job, lead, career, ai, ws] = await Promise.all([
    jobId ? getSignal(jobId) : null,
    /^[0-9a-f-]{36}$/i.test(leadId) ? db.select().from(schema.lead).where(and(scopeAny(c), eq(schema.lead.id, leadId))).limit(1).then((r) => r[0] ?? null) : null,
    loadCareer(c.userId),
    aiAllowanceText(c.workspaceId),
    workspaceSettings(c.workspaceId),
  ]);
  const channel = (OUTREACH_CHANNELS as readonly string[]).includes(String(ws.outreachChannel)) ? (ws.outreachChannel as OutreachChannel) : undefined;
  const outreach = kindParam === "outreach" || (lead?.kind === "client");
  const target = job ? { title: job.title, company: job.company, hasDescription: Boolean(job.description) }
    : lead ? { title: lead.title ?? "", company: lead.company ?? lead.name, hasDescription: Boolean(lead.notes) } : null;
  return (
    <>
      <header className="top">
        <div><h1>{outreach ? "Draft outreach" : "Apply kit"}</h1><p>{ai} <Link href="/settings#keys">Manage keys</Link></p></div>
        <Link className="chip" href="/documents">All documents</Link>
      </header>
      {!outreach && !career.profile.full_name && (
        <p className="note-warn">Your career profile is empty. The writing tools only use facts from it, so <Link href="/profile">fill it in first</Link>.</p>
      )}
      <Generator mode={outreach ? "outreach" : "career"} jobId={job?.id ?? ""} leadId={lead?.id ?? ""} target={target} template={template} defaultChannel={channel} />
    </>
  );
}
