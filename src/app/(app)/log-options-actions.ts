"use server";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, requireCtx } from "@/lib/session";
import { BASES, BUILTIN_CHANNELS, BUILTIN_RESULTS, type LogOptions } from "@/lib/log-options";

const MAX = 40;
const clean = (v: unknown): LogOptions => {
  const o = (v && typeof v === "object" ? v : {}) as Partial<LogOptions>;
  return {
    channels: Array.isArray(o.channels) ? o.channels.filter((c) => c && typeof c.id === "string" && typeof c.label === "string").slice(0, MAX) : [],
    results: Array.isArray(o.results) ? o.results.filter((x) => x && typeof x.id === "string" && typeof x.label === "string" && BASES.includes(x.base)).slice(0, MAX) : [],
    hidden: Array.isArray(o.hidden) ? o.hidden.filter((x): x is string => typeof x === "string").slice(0, 200) : [],
  };
};

async function load(workspaceId: string) {
  const [w] = await db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, workspaceId));
  return clean((w?.s as { logOptions?: unknown } | null)?.logOptions);
}
async function store(workspaceId: string, o: LogOptions) {
  await db.update(schema.workspace).set({ settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ logOptions: o })}::jsonb` })
    .where(eq(schema.workspace.id, workspaceId));
  revalidatePath("/settings");
}

/** What the Log result sheet offers in this workspace, and whether this person may change it. */
export async function getLogOptionsAction(): Promise<{ options: LogOptions; canEdit: boolean }> {
  const c = await requireCtx();
  return { options: await load(c.workspaceId), canEdit: canManage(c) };
}

type Out = { ok: true; options: LogOptions } | { ok: false; error: string };
const rid = () => `c_${crypto.randomUUID().slice(0, 8)}`;

export async function addLogChannelAction(label: string): Promise<Out> {
  const c = await requireCtx();
  if (!canManage(c)) return { ok: false, error: "Only admins and managers can change these." };
  const l = z.string().trim().min(1).max(30).safeParse(label);
  if (!l.success) return { ok: false, error: "Name the channel (up to 30 characters)." };
  const o = await load(c.workspaceId);
  if (o.channels.length >= MAX) return { ok: false, error: "That is the most channels a workspace can add." };
  const builtin = BUILTIN_CHANNELS.find((x) => x.label.toLowerCase() === l.data.toLowerCase());
  if (builtin) { o.hidden = o.hidden.filter((h) => h !== builtin.id); await store(c.workspaceId, o); return { ok: true, options: o }; }
  if (o.channels.some((x) => x.label.toLowerCase() === l.data.toLowerCase())) return { ok: false, error: "That channel is already there." };
  o.channels.push({ id: rid(), label: l.data });
  await store(c.workspaceId, o);
  return { ok: true, options: o };
}

export async function addLogResultAction(input: { label: string; base: string; channel: string | null }): Promise<Out> {
  const c = await requireCtx();
  if (!canManage(c)) return { ok: false, error: "Only admins and managers can change these." };
  const p = z.object({ label: z.string().trim().min(1).max(40), base: z.enum(BASES as [string, ...string[]]), channel: z.string().max(40).nullable() }).safeParse(input);
  if (!p.success) return { ok: false, error: "Name the result and pick what it counts as." };
  const o = await load(c.workspaceId);
  if (o.results.length >= MAX) return { ok: false, error: "That is the most results a workspace can add." };
  o.results.push({ id: rid(), label: p.data.label, base: p.data.base as LogOptions["results"][number]["base"], channels: p.data.channel ? [p.data.channel] : [] });
  await store(c.workspaceId, o);
  return { ok: true, options: o };
}

/** Deletes a channel or result the workspace added, or hides a built-in one. */
export async function removeLogOptionAction(id: string): Promise<Out> {
  const c = await requireCtx();
  if (!canManage(c)) return { ok: false, error: "Only admins and managers can change these." };
  const o = await load(c.workspaceId);
  const builtin = BUILTIN_CHANNELS.some((x) => x.id === id) || BUILTIN_RESULTS.some((x) => x.id === id);
  if (builtin) { if (!o.hidden.includes(id)) o.hidden.push(id); }
  else { o.channels = o.channels.filter((x) => x.id !== id); o.results = o.results.filter((x) => x.id !== id && !(x.channels.length === 1 && x.channels[0] === id)); }
  await store(c.workspaceId, o);
  return { ok: true, options: o };
}

export async function resetLogOptionsAction(): Promise<Out> {
  const c = await requireCtx();
  if (!canManage(c)) return { ok: false, error: "Only admins and managers can change these." };
  const o: LogOptions = { channels: [], results: [], hidden: [] };
  await store(c.workspaceId, o);
  return { ok: true, options: o };
}
