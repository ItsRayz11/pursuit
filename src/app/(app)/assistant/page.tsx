import type { Metadata } from "next";
import Link from "next/link";
import { requireCtx } from "@/lib/session";
import { aiAllowanceText } from "@/lib/ai";
import { Assistant } from "@/components/Assistant";
import { Tip } from "@/components/Tip";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Assistant" };

export default async function AssistantPage() {
  const c = await requireCtx();
  const ai = await aiAllowanceText(c.workspaceId);
  return (
    <>
      <header className="top">
        <div><h1>Assistant</h1><p className="title-tip">Ask about jobs, CVs, outreach or interviews. {ai} <Tip>The conversation is kept only in this browser tab.</Tip></p></div>
        <Link className="chip" href="/profile">Career profile</Link>
      </header>
      <Assistant />
    </>
  );
}
