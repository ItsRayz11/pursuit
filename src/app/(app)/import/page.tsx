import type { Metadata } from "next";
import { requireCtx } from "@/lib/session";
import { ImportWizard } from "@/components/ImportWizard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Import" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const c = await requireCtx();
  const k = (await searchParams).kind;
  const kind = k === "application" || k === "client" ? k : c.kind;
  return (
    <>
      <header className="top">
        <div><h1>Import</h1><p>Bring a CSV or Excel file, from a spreadsheet, another CRM or your own job tracker. Nothing to connect.</p></div>
      </header>
      <ImportWizard defaultKind={kind} />
    </>
  );
}
