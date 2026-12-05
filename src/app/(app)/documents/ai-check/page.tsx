import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { aiAllowanceText } from "@/lib/ai";
import { AiChecker } from "@/components/docs/AiChecker";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "AI writing check" };

export default async function AiCheckPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const sp = await searchParams;
  const docId = typeof sp.doc === "string" && /^[0-9a-f-]{36}$/i.test(sp.doc) ? sp.doc : null;
  const [doc, ai] = await Promise.all([
    docId ? db.select({ content: schema.document.content, kind: schema.document.kind }).from(schema.document)
      .where(and(eq(schema.document.id, docId), eq(schema.document.userId, c.userId), eq(schema.document.workspaceId, c.workspaceId))).limit(1).then((r) => r[0]) : undefined,
    aiAllowanceText(c.workspaceId),
  ]);
  return (
    <>
      <header className="top">
        <div><h1>AI writing check</h1><p>See whether a text reads as machine-written before you send it, and what to change. {ai}</p></div>
        <Link className="chip" href="/documents">All documents</Link>
      </header>
      <AiChecker initial={doc && doc.kind !== "ats_report" ? doc.content.slice(0, 12000) : ""} />
    </>
  );
}
