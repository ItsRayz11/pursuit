import type { Metadata } from "next";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { BookOpen, FileText, Plus, ScanSearch, ScanText } from "lucide-react";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { ago } from "@/lib/publicstats";
import { requestNow } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Documents" };

const KIND: Record<string, string> = { cv: "CV", cover_letter: "Cover letter", ats_report: "ATS check", outreach: "Outreach", apply_kit: "Apply kit" };

export default async function DocumentsPage() {
  const c = await requireCtx();
  const docs = await db.select({ id: schema.document.id, kind: schema.document.kind, title: schema.document.title, at: schema.document.createdAt })
    .from(schema.document).where(and(eq(schema.document.userId, c.userId), eq(schema.document.workspaceId, c.workspaceId)))
    .orderBy(desc(schema.document.createdAt)).limit(200);
  const now = requestNow();
  return (
    <>
      <header className="top">
        <div><h1>Documents</h1><p>CVs, cover letters, ATS checks and outreach drafts you generated. Only you can see them.</p></div>
        <div className="acts">
          <Link className="chip" href="/documents/ats"><ScanSearch size={16} aria-hidden />ATS check</Link>
          <Link className="chip" href="/documents/ai-check"><ScanText size={16} aria-hidden />AI writing check</Link>
          <Link className="chip" href="/documents/prompts"><BookOpen size={16} aria-hidden />Prompt library</Link>
          <Link className="btn add" href="/documents/new"><Plus size={18} aria-hidden />New document</Link>
        </div>
      </header>
      <section className="panel glass">
        {docs.length === 0 ? (
          <div className="empty">Nothing here yet. Open a job and use <b>Apply kit</b>, or <Link href="/documents/new">write a CV or cover letter</Link>.</div>
        ) : (
          <ul className="list">{docs.map((d) => (
            <li key={d.id}>
              <div><Link href={`/documents/${d.id}`}><FileText size={15} aria-hidden style={{ verticalAlign: "-2px", marginRight: 6 }} />{d.title}</Link><span className="sub">{KIND[d.kind] ?? d.kind}</span></div>
              <span className="sub num">{ago(d.at.toISOString(), now)}</span>
            </li>
          ))}</ul>
        )}
      </section>
    </>
  );
}
