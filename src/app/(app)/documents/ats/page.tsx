import type { Metadata } from "next";
import Link from "next/link";
import { requireCtx } from "@/lib/session";
import { AtsChecker } from "@/components/docs/AtsChecker";

export const metadata: Metadata = { title: "ATS check" };

export default async function AtsPage() {
  await requireCtx();
  return (
    <>
      <header className="top">
        <div><h1>ATS check</h1><p>Paste a resume and a job description to see how well they match and what is missing.</p></div>
        <Link className="chip" href="/documents">All documents</Link>
      </header>
      <AtsChecker />
    </>
  );
}
