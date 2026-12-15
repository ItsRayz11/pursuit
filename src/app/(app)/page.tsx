import { requireCtx } from "@/lib/session";
import { ClientsToday } from "@/components/today/ClientsToday";
import { WorkToday } from "@/components/today/WorkToday";
import { InstallHint } from "@/components/InstallApp";

export const dynamic = "force-dynamic";

/** "Today" for the active mode. Signed-out visitors never reach this: proxy.ts shows them /welcome. */
export default async function Today({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  // The install tip shows once, on phones only, above the day's work.
  if (c.mode === "work") return <><InstallHint /><WorkToday c={c} /></>;
  return <><InstallHint /><ClientsToday c={c} raw={(await searchParams).tab} /></>;
}
