"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCtx } from "@/lib/session";
import { EngineError } from "@/lib/engine";
import { MAX_IMPORT, previewImport, saveImport, type ImportRow } from "@/lib/followup/service";
import { errLine } from "@/lib/log-error";

type Out<T> = { ok: true; data: T } | { ok: false; error: string };
const file = z.object({ fileName: z.string().trim().min(1).max(200), text: z.string().max(5_000_000) });
const fail = (e: unknown): { ok: false; error: string } => {
  if (e instanceof EngineError) return { ok: false, error: e.message };
  console.error("chat import", errLine(e)); // never log the chats themselves
  return { ok: false, error: "Something went wrong. Nothing was saved. Try again." };
};

export async function previewImportAction(files: unknown): Promise<Out<ImportRow[]>> {
  const p = z.array(file).max(MAX_IMPORT).safeParse(files);
  if (!p.success) return { ok: false, error: `Import at most ${MAX_IMPORT} chats at a time.` };
  try { return { ok: true, data: await previewImport(await requireCtx(), p.data) }; } catch (e) { return fail(e); }
}

export async function saveImportAction(items: unknown): Promise<Out<Awaited<ReturnType<typeof saveImport>>>> {
  const p = z.array(file.extend({ leadId: z.string().uuid() })).max(MAX_IMPORT).safeParse(items);
  if (!p.success) return { ok: false, error: "Pick a lead for every chat you save." };
  try {
    const r = await saveImport(await requireCtx(), p.data);
    if (r.saved) revalidatePath("/", "layout");
    return { ok: true, data: r };
  } catch (e) { return fail(e); }
}
