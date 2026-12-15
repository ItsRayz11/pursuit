"use server";
import { revalidatePath } from "next/cache";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, requireCtx } from "@/lib/session";
import { MAX_CHARS, MAX_FILE_BYTES, textFromFile, textFromHtml, tidy } from "@/lib/knowledge/extract";
import { safeFetchText } from "@/lib/knowledge/safe-fetch";
import { MAX_ITEMS } from "@/lib/knowledge/index";
import { parseTabKeys } from "@/lib/tabs";
import type { Res } from "./actions";

const Common = z.object({
  title: z.string().trim().max(120).optional(),
  scope: z.string().trim().max(120).default("all"),
  use: z.enum(["all", "outreach", "followup", "applications"]).default("all"),
});

const msg = (e: unknown) => (e instanceof Error ? e.message : "That could not be read.");

async function guard(c: Awaited<ReturnType<typeof requireCtx>>) {
  if (!canManage(c)) return { c, error: "Only admins and managers can change the knowledge base." };
  const [{ n }] = await db.select({ n: count() }).from(schema.knowledgeItem).where(eq(schema.knowledgeItem.workspaceId, c.workspaceId));
  if (n >= MAX_ITEMS) return { c, error: `The knowledge base holds up to ${MAX_ITEMS} sources. Delete one first.` };
  return { c, error: null };
}

/** "all", or one sheet tab key the workspace really has. Anything else falls back to all leads. */
async function cleanScope(workspaceId: string, scope: string) {
  if (scope === "all") return "all";
  const [key] = parseTabKeys(scope);
  if (!key || !key.includes(":")) return "all";
  const [connId, gid] = key.split(":");
  const [m] = await db.select({ id: schema.worksheetMapping.id }).from(schema.worksheetMapping)
    .innerJoin(schema.spreadsheetConnection, eq(schema.spreadsheetConnection.id, schema.worksheetMapping.connectionId))
    .where(and(eq(schema.spreadsheetConnection.workspaceId, workspaceId), eq(schema.worksheetMapping.connectionId, connId), eq(schema.worksheetMapping.sheetGid, gid))).limit(1);
  return m ? key : "all";
}

async function save(c: { workspaceId: string; userId: string }, v: { kind: string; title: string; source: string | null; content: string; note?: string | null; scope: string; use: string }) {
  await db.insert(schema.knowledgeItem).values({ workspaceId: c.workspaceId, createdBy: c.userId, ...v, scope: await cleanScope(c.workspaceId, v.scope) });
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "knowledge.add", entity: "knowledge_item", data: { kind: v.kind, title: v.title } });
  revalidatePath("/settings");
}

/** An uploaded PDF, Word or text file. Only its text is kept; the file itself is not stored. */
export async function addKnowledgeFileAction(_p: Res, fd: FormData): Promise<Res> {
  const { c, error } = await guard(await requireCtx());
  if (error) return { error };
  const f = fd.get("file");
  if (!(f instanceof File) || !f.size) return { error: "Choose a file." };
  if (f.size > MAX_FILE_BYTES) return { error: "That file is over 4 MB. Split it or paste the important part as text." };
  const p = Common.safeParse(Object.fromEntries([...fd.entries()].filter(([k]) => k !== "file")));
  if (!p.success) return { error: "Check the form and try again." };
  let content: string;
  try { content = await textFromFile(f.name, new Uint8Array(await f.arrayBuffer())); } catch (e) { return { error: msg(e) }; }
  if (!content) return { error: "No text was found in that file." };
  await save(c, { kind: "file", title: p.data.title || f.name.replace(/\.[^.]+$/, "").slice(0, 120), source: f.name.slice(0, 200), content, scope: p.data.scope, use: p.data.use });
  return { ok: true, message: `Added (${content.length.toLocaleString("en-US")} characters read).` };
}

/** A website, a social profile or any public page: its text is read once now. Use Refresh later to read it again. */
export async function addKnowledgeLinkAction(_p: Res, fd: FormData): Promise<Res> {
  const { c, error } = await guard(await requireCtx());
  if (error) return { error };
  const p = Common.extend({ url: z.string().trim().min(4).max(2000), note: z.string().trim().max(4000).optional() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Paste a web address." };
  let start: URL;
  try { start = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(p.data.url) ? p.data.url : `https://${p.data.url}`); } catch { return { error: "That is not a web address." }; }
  if (start.protocol !== "https:" && start.protocol !== "http:") return { error: "Use an http or https address." };
  const note = p.data.note || null;
  let title = "", text = "", url = start.toString();
  try {
    const r = await safeFetchText(url);
    url = r.url;
    if (/html|xml/i.test(r.type)) ({ title, text } = textFromHtml(r.body)); else text = tidy(r.body);
  } catch (e) {
    if (!note) return { error: `${msg(e)} Add a short description to save the link anyway.` };
  }
  if (text.length < 40 && !note) return { error: "That page shows almost no text to a server (many social sites load with JavaScript). Add a short description of it and save again." };
  const content = tidy([note, text].filter(Boolean).join("\n\n"));
  await save(c, { kind: "link", title: p.data.title || title || new URL(url).hostname, source: url, content, note, scope: p.data.scope, use: p.data.use });
  return { ok: true, message: text.length >= 40 ? `Added (${content.length.toLocaleString("en-US")} characters read).` : "Added with your description." };
}

/** Text typed or pasted: an about-us, a pitch, prices, an FAQ, how you answer common questions. */
export async function addKnowledgeTextAction(_p: Res, fd: FormData): Promise<Res> {
  const { c, error } = await guard(await requireCtx());
  if (error) return { error };
  const p = Common.extend({ title: z.string().trim().min(1, "Give it a title").max(120), text: z.string().trim().min(10, "Write a little more").max(MAX_CHARS) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  await save(c, { kind: "text", title: p.data.title, source: null, content: tidy(p.data.text), scope: p.data.scope, use: p.data.use });
  return { ok: true, message: "Added." };
}

export async function deleteKnowledgeAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can change the knowledge base." };
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { error: "Invalid request." };
  await db.delete(schema.knowledgeItem).where(and(eq(schema.knowledgeItem.id, id.data), eq(schema.knowledgeItem.workspaceId, c.workspaceId)));
  revalidatePath("/settings");
  return { ok: true, message: "Deleted." };
}

/** Reads a saved link again (the page may have changed). Keeps the description typed with it. */
export async function refreshKnowledgeAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can change the knowledge base." };
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { error: "Invalid request." };
  const K = schema.knowledgeItem;
  const [k] = await db.select().from(K).where(and(eq(K.id, id.data), eq(K.workspaceId, c.workspaceId), eq(K.kind, "link")));
  if (!k?.source) return { error: "Only saved links can be read again." };
  try {
    const r = await safeFetchText(k.source);
    const { text } = /html|xml/i.test(r.type) ? textFromHtml(r.body) : { text: tidy(r.body) };
    if (text.length < 40) return { error: "The page shows almost no text to a server now. The saved text is kept." };
    await db.update(K).set({ content: tidy([k.note, text].filter(Boolean).join("\n\n")) }).where(eq(K.id, k.id));
  } catch (e) { return { error: msg(e) }; }
  revalidatePath("/settings");
  return { ok: true, message: "Read again." };
}

/** Changes which tab and which drafts a source is for. */
export async function updateKnowledgeAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can change the knowledge base." };
  const p = Common.extend({ id: z.string().uuid() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  const K = schema.knowledgeItem;
  await db.update(K).set({ scope: await cleanScope(c.workspaceId, p.data.scope), use: p.data.use, ...(p.data.title ? { title: p.data.title } : {}) })
    .where(and(eq(K.id, p.data.id), eq(K.workspaceId, c.workspaceId)));
  revalidatePath("/settings");
  return { ok: true, message: "Saved." };
}
