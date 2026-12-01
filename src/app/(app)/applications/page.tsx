import type { Metadata } from "next";
import { requireCtx } from "@/lib/session";
import { withKind } from "@/lib/leads";
import { LeadsList } from "@/components/LeadsList";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Applications" };

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = withKind(await requireCtx(), "application");
  return <LeadsList c={c} sp={await searchParams} />;
}
