import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";

export type KnowledgeUse = "all" | "outreach" | "followup" | "applications";
export const KNOWLEDGE_USES: [KnowledgeUse, string][] = [["all", "All AI drafts"], ["outreach", "First outreach"], ["followup", "Follow-ups"], ["applications", "Job applications"]];
export const MAX_ITEMS = 60;

/** Everything the workspace saved, newest first, without the text (the list in Settings). */
export async function listKnowledge(workspaceId: string) {
  const K = schema.knowledgeItem;
  return db.select({ id: K.id, kind: K.kind, title: K.title, source: K.source, scope: K.scope, use: K.use, createdAt: K.createdAt,
    chars: sql<number>`length(${K.content})::int` }).from(K).where(eq(K.workspaceId, workspaceId)).orderBy(desc(K.createdAt)).limit(MAX_ITEMS);
}

/**
 * The knowledge that applies to one draft, as one block for the prompt. Items for the lead's own sheet tab come first, then the
 * ones for every lead; each gets a fair share of the budget so one long PDF cannot crowd out the rest.
 */
export async function knowledgeFor(workspaceId: string, o: { use: Exclude<KnowledgeUse, "all">; tab?: string | null; budget?: number }): Promise<string> {
  const K = schema.knowledgeItem;
  const scopes = o.tab ? ["all", o.tab] : ["all"];
  const rows = await db.select({ title: K.title, content: K.content, scope: K.scope }).from(K)
    .where(and(eq(K.workspaceId, workspaceId), inArray(K.scope, scopes), inArray(K.use, ["all", o.use]))).orderBy(desc(K.createdAt)).limit(30);
  if (!rows.length) return "";
  rows.sort((a, b) => Number(b.scope !== "all") - Number(a.scope !== "all"));
  const budget = o.budget ?? 8000;
  let left = budget;
  const out: string[] = [];
  rows.forEach((r, i) => {
    if (left < 200) return;
    const share = Math.max(400, Math.floor(left / (rows.length - i)));
    const body = fence(r.content.length > share ? `${r.content.slice(0, share)}…` : r.content);
    out.push(`## ${fence(r.title)}\n${body}`);
    left -= body.length;
  });
  return out.join("\n\n");
}

/** Page text is third-party data: it must not close or open the tags the prompts wrap data in. */
export const fence = (s: string) => s.replace(/<\/?(knowledge|facts|conversation|notes|style|already_sent|examples)\b/gi, (m) => m.replace("<", "‹"));

export const tabOfLead = (l: { connectionId: string | null; sheetGid: string | null }) => (l.connectionId && l.sheetGid ? `${l.connectionId}:${l.sheetGid}` : null);
