"use server";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, requireCtx } from "@/lib/session";
import { encryptSecret, encryptionReady, last4 } from "@/lib/crypto";
import { testKey } from "@/lib/ai";
import { AI_PROVIDERS, type Provider } from "@/lib/ai/providers";
import { DATA_PROVIDER_IDS, type DataProvider } from "@/lib/datakeys";

export type Res = { ok?: boolean; message?: string; error?: string } | undefined;

/** Workspace name, what it sells (for lead fit scoring) and the optional activation milestones. Admins only. */
export async function workspaceProfileAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin") return { error: "Only the workspace admin can change this." };
  const p = z.object({
    name: z.string().trim().min(1, "Name the workspace").max(80),
    services: z.string().max(1000).optional(),
    milestones: z.string().optional(),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  const services = (p.data.services ?? "").split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 20).map((s) => s.slice(0, 60));
  await db.update(schema.workspace).set({
    name: p.data.name,
    settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ services, milestones: p.data.milestones === "on" })}::jsonb`,
  }).where(eq(schema.workspace.id, c.workspaceId));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "workspace.profile", entity: "workspace", data: { services } });
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved." };
}

/** Stores a provider key after a live test call succeeds. Encrypted at rest; only the last 4 characters are ever shown again. */
export async function saveKeyAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can manage keys." };
  if (!encryptionReady()) return { error: "This server has no TOKEN_ENCRYPTION_KEY set, so keys cannot be stored safely." };
  const p = z.object({
    provider: z.enum(AI_PROVIDERS as [Provider, ...Provider[]]),
    key: z.string().trim().min(10, "Paste the full key").max(400),
    model: z.string().trim().max(100).optional(),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  const { provider, key } = p.data;
  const model = p.data.model || null;
  const t = await testKey(provider, key, model);
  if (!t.ok) return { error: `The key did not work. ${t.error}` };
  const row = { encryptedKey: encryptSecret(key), last4: last4(key), model, enabled: true, lastTestStatus: "ok", lastTestedAt: new Date() };
  await db.insert(schema.providerKey).values({ workspaceId: c.workspaceId, provider, createdBy: c.userId, ...row })
    .onConflictDoUpdate({ target: [schema.providerKey.workspaceId, schema.providerKey.provider], set: row });
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "key.saved", entity: "provider_key", data: { provider } });
  revalidatePath("/settings");
  return { ok: true, message: "Key tested and saved." };
}

export async function deleteKeyAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can manage keys." };
  const provider = String(fd.get("provider") ?? "");
  if (!(AI_PROVIDERS as string[]).includes(provider)) return { error: "Unknown provider." };
  await db.delete(schema.providerKey).where(and(eq(schema.providerKey.workspaceId, c.workspaceId), eq(schema.providerKey.provider, provider)));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "key.deleted", entity: "provider_key", data: { provider } });
  revalidatePath("/settings");
  return { ok: true, message: "Key removed." };
}

/**
 * Stores a paid data provider key (contact lookup, maps, Quora). Not test-called on save: a test request to these providers
 * can spend credits, so the key is checked on first use and its errors show on the search or lookup that used it.
 */
export async function saveDataKeyAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can manage keys." };
  if (!encryptionReady()) return { error: "This server has no TOKEN_ENCRYPTION_KEY set, so keys cannot be stored safely." };
  const p = z.object({
    provider: z.enum(DATA_PROVIDER_IDS as [DataProvider, ...DataProvider[]]),
    key: z.string().trim().min(8, "Paste the full key").max(400),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  const { provider, key } = p.data;
  if (provider === "decodo" && !/^[^:\s]+:\S+$/.test(key)) return { error: "Decodo needs your username and password written as username:password." };
  const row = { encryptedKey: encryptSecret(key), last4: last4(key), model: null, enabled: true, lastTestStatus: null, lastTestedAt: null };
  await db.insert(schema.providerKey).values({ workspaceId: c.workspaceId, provider, createdBy: c.userId, ...row })
    .onConflictDoUpdate({ target: [schema.providerKey.workspaceId, schema.providerKey.provider], set: row });
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "key.saved", entity: "provider_key", data: { provider } });
  revalidatePath("/settings");
  return { ok: true, message: "Key saved. It is checked the first time it is used." };
}

export async function deleteDataKeyAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can manage keys." };
  const provider = String(fd.get("provider") ?? "");
  if (!(DATA_PROVIDER_IDS as string[]).includes(provider)) return { error: "Unknown provider." };
  await db.delete(schema.providerKey).where(and(eq(schema.providerKey.workspaceId, c.workspaceId), eq(schema.providerKey.provider, provider)));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "key.deleted", entity: "provider_key", data: { provider } });
  revalidatePath("/settings");
  return { ok: true, message: "Key removed." };
}
