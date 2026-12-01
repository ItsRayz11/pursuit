"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canWrite, requireCtx } from "@/lib/session";
import { withKind } from "@/lib/leads";
import { importRows, type ImportReport } from "@/lib/import/run";

const cell = z.string().max(4000).optional();
const Row = z.object({ name: cell, email: cell, phone: cell, company: cell, title: cell, website: cell, location: cell, source: cell, status: cell, notes: cell });
const Input = z.object({ kind: z.enum(["client", "application"]), source: z.string().trim().min(1).max(100), rows: z.array(Row).min(1).max(5000) });

/** Imports rows the browser already parsed and mapped. Up to 5,000 per run. */
export async function importAction(input: unknown): Promise<{ ok: true; report: ImportReport } | { ok: false; error: string }> {
  const base = await requireCtx();
  if (!canWrite(base)) return { ok: false, error: "Your role is read-only." };
  const p = Input.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.path.includes("rows") && p.error.issues[0].code === "too_big" ? "Import at most 5,000 rows at a time. Split the file and run it again." : "The file could not be read. Check the column mapping." };
  const report = await importRows(withKind(base, p.data.kind), p.data.kind, p.data.rows, p.data.source);
  revalidatePath(p.data.kind === "application" ? "/applications" : "/leads");
  revalidatePath("/");
  return { ok: true, report };
}
