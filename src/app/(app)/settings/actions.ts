"use server";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, requireCtx } from "@/lib/session";
import { decryptSecret, encryptSecret, encryptionReady, last4 } from "@/lib/crypto";
import { testKey } from "@/lib/ai";
import { AI_PROVIDERS, PLATFORM_KEY_ENV, listModels, type Provider } from "@/lib/ai/providers";
import { assertPlatformAdmin } from "@/lib/admin";
import { friendlyAiError } from "@/lib/ai";
import { loadPlatformConfig } from "@/lib/platform-config";
import { DATA_PROVIDER_IDS, type DataProvider } from "@/lib/datakeys";
import { cleanRolePrefs } from "@/lib/roles";
import { OUTREACH_CHANNELS } from "@/lib/workspace-settings-shared";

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

/** Changes the model of a saved key. The saved key is tested with the new model first, so a wrong name never sticks. */
export async function saveModelAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can manage keys." };
  const provider = String(fd.get("provider") ?? "") as Provider;
  if (!AI_PROVIDERS.includes(provider)) return { error: "Unknown provider." };
  const model = String(fd.get("model") ?? "").trim().slice(0, 100) || null;
  const [row] = await db.select().from(schema.providerKey).where(and(eq(schema.providerKey.workspaceId, c.workspaceId), eq(schema.providerKey.provider, provider)));
  if (!row) return { error: "Save a key first." };
  let key: string;
  try { key = decryptSecret(row.encryptedKey); } catch { return { error: "The saved key cannot be read on this server. Replace it." }; }
  const t = await testKey(provider, key, model);
  if (!t.ok) return { error: `That model did not work with your key. ${t.error}` };
  await db.update(schema.providerKey).set({ model, lastTestStatus: "ok", lastTestedAt: new Date() }).where(eq(schema.providerKey.id, row.id));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "key.model", entity: "provider_key", data: { provider, model } });
  revalidatePath("/settings");
  return { ok: true, message: "Model saved." };
}

/**
 * The models a key can use, for the model picker. Uses the key typed into the form if there is one, otherwise the saved key,
 * otherwise (platform admins only, from /admin) the platform key. Keys never leave the server.
 */
export async function listModelsAction(provider: string, typedKey?: string, scope: "workspace" | "platform" = "workspace"): Promise<{ models?: string[]; error?: string }> {
  if (!AI_PROVIDERS.includes(provider as Provider)) return { error: "Unknown provider." };
  const p = provider as Provider;
  let key = (typedKey ?? "").trim().slice(0, 400);
  if (scope === "platform") {
    if (!(await assertPlatformAdmin())) return { error: "Not allowed." };
    if (!key) {
      await loadPlatformConfig();
      const env = PLATFORM_KEY_ENV[p];
      key = (env && process.env[env]?.trim()) || "";
    }
  } else {
    const c = await requireCtx();
    if (!canManage(c)) return { error: "Only admins and managers can manage keys." };
    if (!key) {
      const [row] = await db.select({ enc: schema.providerKey.encryptedKey }).from(schema.providerKey)
        .where(and(eq(schema.providerKey.workspaceId, c.workspaceId), eq(schema.providerKey.provider, p)));
      if (row) try { key = decryptSecret(row.enc); } catch { /* unreadable: fall through */ }
    }
  }
  if (!key && p !== "openrouter") return { error: "Paste a key to load its models." };
  try { return { models: await listModels(p, key) }; }
  catch (e) { return { error: friendlyAiError(e instanceof Error ? e.message : "") }; }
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

/**
 * The roles this person wants to see on Discover and Jobs. Saved per teammate (any role may save their own), in the
 * workspace settings under rolePrefs.<memberId>. Takes a form (Settings) or a plain object (Discover's "Save as my roles").
 */
export async function saveRolesAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  return saveRoles(c, { roles: fd.getAll("role").map(String), custom: String(fd.get("words") ?? "") });
}
export async function saveRolesDirect(prefs: { roles: string[]; custom: string }): Promise<Res> {
  const c = await requireCtx();
  return saveRoles(c, { roles: Array.isArray(prefs?.roles) ? prefs.roles.map(String) : [], custom: String(prefs?.custom ?? "") });
}
async function saveRoles(c: Awaited<ReturnType<typeof requireCtx>>, input: { roles: string[]; custom: string }): Promise<Res> {
  const prefs = cleanRolePrefs(input);
  await db.update(schema.workspace).set({
    settings: sql`jsonb_set(coalesce(${schema.workspace.settings}, '{}'::jsonb), '{rolePrefs}',
      coalesce(${schema.workspace.settings}->'rolePrefs', '{}'::jsonb) || jsonb_build_object(${c.memberId}::text, ${JSON.stringify(prefs)}::jsonb))`,
  }).where(eq(schema.workspace.id, c.workspaceId));
  revalidatePath("/discover"); revalidatePath("/jobs"); revalidatePath("/settings");
  const n = prefs.roles.length + prefs.custom.length;
  return { ok: true, message: n ? `Saved ${n} role${n === 1 ? "" : "s"}. Discover and Jobs now open on them.` : "Cleared. Discover and Jobs show every role." };
}

/** The channel Draft outreach starts on. Admins and managers. */
export async function outreachDefaultsAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (!canManage(c)) return { error: "Only admins and managers can change this." };
  const p = z.object({ channel: z.enum(OUTREACH_CHANNELS) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Pick a channel." };
  await db.update(schema.workspace).set({
    settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ outreachChannel: p.data.channel })}::jsonb`,
  }).where(eq(schema.workspace.id, c.workspaceId));
  revalidatePath("/settings"); revalidatePath("/documents/new");
  return { ok: true, message: "Saved." };
}
