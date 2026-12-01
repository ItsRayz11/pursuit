import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { parseAts } from "@/lib/career/prompts";
import { DocTools } from "@/components/docs/DocTools";
import { AtsView } from "@/components/docs/AtsView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Document" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const c = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [d] = await db.select().from(schema.document).where(and(eq(schema.document.id, id), eq(schema.document.userId, c.userId), eq(schema.document.workspaceId, c.workspaceId)));
  if (!d) notFound();
  const ats = d.kind === "ats_report" ? parseAts(d.content) : null;
  return (
    <>
      <header className="top">
        <div><h1>{d.title}</h1><p>{d.createdAt.toLocaleString([], { timeZone: c.tz, dateStyle: "medium", timeStyle: "short" })}</p></div>
        <div className="acts">
          {d.leadId && <Link className="chip" href={`/leads/${d.leadId}`}>Open record</Link>}
          <Link className="chip" href="/documents">All documents</Link>
        </div>
      </header>
      <section className="panel glass">
        {ats ? <AtsView ats={ats} /> : <>
          <DocTools id={d.id} title={d.title} content={d.content} />
          <div className="docout">{d.content}</div>
        </>}
      </section>
    </>
  );
}
