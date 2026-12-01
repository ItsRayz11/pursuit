import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { scopeAny } from "@/lib/leads";
import { getSignal } from "@/lib/signals/query";
import { platformDailyLimit, platformUsedToday } from "@/lib/ai";
import { platformKeys } from "@/lib/ai/providers";
import { Generator } from "@/components/docs/Generator";
import { loadCareer } from "@/lib/workspace-settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New document" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function NewDocumentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const jobId = one(sp.job), leadId = one(sp.lead), kindParam = one(sp.kind);
  const [job, lead, career, own, used] = await Promise.all([
    jobId ? getSignal(jobId) : null,
    /^[0-9a-f-]{36}$/i.test(leadId) ? db.select().from(schema.lead).where(and(scopeAny(c), eq(schema.lead.id, leadId))).limit(1).then((r) => r[0] ?? null) : null,
    loadCareer(c.userId),
    db.select({ p: schema.providerKey.provider }).from(schema.providerKey).where(and(eq(schema.providerKey.workspaceId, c.workspaceId), eq(schema.providerKey.enabled, true))),
    platformUsedToday(c.workspaceId),
  ]);
  const outreach = kindParam === "outreach" || (lead?.kind === "client");
  const target = job ? { title: job.title, company: job.company, hasDescription: Boolean(job.description) }
    : lead ? { title: lead.title ?? "", company: lead.company ?? lead.name, hasDescription: Boolean(lead.notes) } : null;
  const ai = own.length ? "Using your own key: no daily limit." : platformKeys().length ? `${Math.max(0, platformDailyLimit() - used)} of ${platformDailyLimit()} free AI requests left today.` : "No AI key is set up. Add one in Settings.";
  return (
    <>
      <header className="top">
        <div><h1>{outreach ? "Draft outreach" : "Apply kit"}</h1><p>{ai} <Link href="/settings#keys">Manage keys</Link></p></div>
        <Link className="chip" href="/documents">All documents</Link>
      </header>
      {!outreach && !career.profile.full_name && (
        <p className="note-warn">Your career profile is empty. The writing tools only use facts from it, so <Link href="/profile">fill it in first</Link>.</p>
      )}
      <Generator mode={outreach ? "outreach" : "career"} jobId={job?.id ?? ""} leadId={lead?.id ?? ""} target={target} />
    </>
  );
}
