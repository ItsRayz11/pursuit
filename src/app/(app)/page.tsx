import { requireCtx } from "@/lib/session";
import { ClientsToday } from "@/components/today/ClientsToday";
import { WorkToday } from "@/components/today/WorkToday";

export const dynamic = "force-dynamic";

/** "Today" for the active mode. Signed-out visitors never reach this: proxy.ts shows them /welcome. */
export default async function Today({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  if (c.mode === "work") return <WorkToday c={c} />;
  return <ClientsToday c={c} raw={(await searchParams).tab} />;
}
