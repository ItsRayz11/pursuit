"use server";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canWrite, requireCtx } from "@/lib/session";
import { insertLead } from "@/lib/leadcreate";
import { workspaceServices } from "@/lib/workspace-settings";
import { DAILY_RUNS, DailyLimitError, WEB_SOURCE_IDS, getRun, runWebSearch, type WebSource } from "@/lib/discovery/run";
import type { SaveResult } from "../../jobs/actions";

const list = (v: string | undefined) => (v ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 8).map((x) => x.slice(0, 80));

export type SearchResult = { ok: true; runId: string } | { ok: false; error: string };

/** Starts a web search for client leads. Viewers cannot run it: it spends the workspace's AI allowance and paid keys. */
export async function runSearchAction(fd: FormData): Promise<SearchResult> {
  const c = await requireCtx();
  if (!canWrite(c)) return { ok: false, error: "Your role is read-only. Ask an admin for access to search." };
  const p = z.object({ keywords: z.string().max(600).optional(), location: z.string().trim().max(120).optional(), exclude: z.string().max(300).optional() })
    .safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, error: "Check the form and try again." };
  const sources = fd.getAll("source").map(String).filter((s): s is WebSource => (WEB_SOURCE_IDS as string[]).includes(s));
  if (!sources.length) return { ok: false, error: "Pick at least one source." };
  const query = { keywords: list(p.data.keywords), location: p.data.location ?? "", exclude: list(p.data.exclude) };
  const services = await workspaceServices(c.workspaceId);
  if (!query.keywords.length && !(sources.length === 1 && sources[0] === "ai" && services.length)) {
    return { ok: false, error: "Add at least one keyword, for example: crypto exchange, dental clinic, DAO tooling." };
  }
  let r: Awaited<ReturnType<typeof runWebSearch>>;
  try {
    r = await runWebSearch({ workspaceId: c.workspaceId, userId: c.userId, query, sources, services });
  } catch (e) {
    if (e instanceof DailyLimitError) return { ok: false, error: `This workspace ran ${DAILY_RUNS} searches in the last 24 hours. Try again later.` };
    throw e;
  }
  revalidatePath("/discover/search");
  return { ok: true, runId: r.runId };
}

/** Adds one search result as a client lead. Its source page and the reason it was found go into the notes. */
export async function addFoundLeadAction(runId: string, index: number): Promise<SaveResult> {
  const c = await requireCtx();
  if (!canWrite(c)) return { error: "Your role is read-only." };
  const run = await getRun(c.workspaceId, runId);
  const it = run?.results[index];
  if (!run || !it) return { error: "That result is no longer available." };
  const [dup] = await db.select({ id: schema.lead.id }).from(schema.lead)
    .where(and(eq(schema.lead.workspaceId, c.workspaceId), eq(schema.lead.kind, "client"), sql`lower(${schema.lead.company}) = ${it.name.toLowerCase()}`)).limit(1);
  if (dup) return { ok: true, leadId: dup.id, already: true };
  const m = it.meta ?? {};
  const extra = [
    m.contact ? `Named on the page: ${m.contact}` : null,
    it.address ? `Address: ${it.address}` : null,
    typeof m.rating === "number" ? `Rating ${m.rating}${typeof m.reviews === "number" ? ` from ${m.reviews} reviews` : ""}` : null,
    m.noWebsite ? "No website listed." : null,
    m.needsReview ? "Found from a public question; check who asked before reaching out." : null,
  ].filter(Boolean).join("\n");
  const { id } = await insertLead(c, {
    kind: "client", name: it.name, company: it.name, website: it.website, phone: it.phone ?? null, source: it.source, vertical: "web_search",
    location: it.address ?? (run.params.location || null), sourceUrl: it.url,
    notes: `${it.text}${it.url ? `\nSource: ${it.url}` : ""}${extra ? `\n${extra}` : ""}`, activitySummary: `Added from web search (${it.source})`,
  });
  await db.update(schema.discoveryRun).set({ leadsAdded: sql`${schema.discoveryRun.leadsAdded} + 1` }).where(eq(schema.discoveryRun.id, run.id));
  revalidatePath("/leads");
  return { ok: true, leadId: id };
}
