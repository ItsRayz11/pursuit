import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { decryptSecret } from "@/lib/crypto";
import { loadPlatformConfig } from "@/lib/platform-config";
import { AI_PROVIDERS, DEFAULT_MODEL, PROVIDER_LABEL, callProvider, platformKeys, type Provider } from "./providers";

export type UseCase = "cv" | "cover_letter" | "ats" | "apply_kit" | "outreach" | "qualify" | "insight" | "ai_check" | "linkedin" | "chat" | "web_search" | "chat_read" | "follow_up";
export type GenerateOk = { ok: true; text: string; provider: Provider; model: string; keySource: "byok" | "platform"; remainingToday: number | null };
/** Provider errors arrive as raw JSON with request ids. People need one plain sentence. */
export function friendlyAiError(raw: string): string {
  if (/401|403|invalid.*(api[- ]?key|x-api-key)|authentication|permission/i.test(raw)) return "The provider rejected the key. Check that you copied the whole key and that it is for this provider.";
  if (/429|rate.?limit|quota|insufficient|billing|credit/i.test(raw)) return "The provider says this key is out of quota or rate limited. Check billing with the provider, or try again in a minute.";
  if (/404|model/i.test(raw) && /not.?found|does not exist|unknown/i.test(raw)) return "The provider does not know that model name. Clear the model field to use the default.";
  if (/timed? ?out|timeout|abort|ECONN|fetch failed|ENOTFOUND/i.test(raw)) return "The provider did not answer in time. Try again.";
  if (/5\d\d|overloaded|unavailable/i.test(raw)) return "The provider is having trouble right now. Try again in a few minutes.";
  return "The AI request failed. Try again, and if it keeps failing check your key in Settings.";
}

export type GenerateErr = { ok: false; error: string; needsKey?: boolean };

const today = () => new Date().toISOString().slice(0, 10);
export const platformDailyLimit = () => Math.max(0, Number(process.env.PLATFORM_AI_DAILY_LIMIT ?? 20) || 0);

/** Platform-key calls this workspace made today (UTC). */
export async function platformUsedToday(workspaceId: string): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.aiUsage)
    .where(and(eq(schema.aiUsage.workspaceId, workspaceId), eq(schema.aiUsage.day, today()), eq(schema.aiUsage.keySource, "platform")));
  return n;
}

/** The workspace's own enabled keys for the given AI providers, decrypted, in AI_PROVIDERS order (Claude first). */
async function byokKeys(workspaceId: string, allowed: readonly Provider[] = AI_PROVIDERS) {
  const rows = await db.select().from(schema.providerKey).where(and(eq(schema.providerKey.workspaceId, workspaceId), eq(schema.providerKey.enabled, true)));
  const out: { provider: Provider; key: string; model: string }[] = [];
  for (const p of AI_PROVIDERS) {
    if (!allowed.includes(p)) continue;
    const r = rows.find((x) => x.provider === p);
    if (!r) continue;
    try { out.push({ provider: p, key: decryptSecret(r.encryptedKey), model: r.model || DEFAULT_MODEL[p] }); } catch { /* key unreadable with this server's TOKEN_ENCRYPTION_KEY */ }
  }
  return out;
}

export type KeyPick = { provider: Provider; key: string; model: string; source: "byok" | "platform" };
type RunArgs = { workspaceId: string; userId: string; useCase: UseCase; providers?: readonly Provider[] };

/**
 * Picks a key and runs one AI call with it. Key order: the workspace's own key (no limit), then a platform key while today's
 * platform calls stay under PLATFORM_AI_DAILY_LIMIT. `providers` limits which providers may serve the call (web search only
 * works on some). Every attempt is recorded in ai_usage, which is also the counter for the daily limit.
 */
export async function runWithKey<T>(args: RunArgs, call: (k: KeyPick) => Promise<T>): Promise<{ ok: true; value: T; pick: KeyPick; remainingToday: number | null } | GenerateErr> {
  const allowed = args.providers ?? AI_PROVIDERS;
  const own = await byokKeys(args.workspaceId, allowed);
  let pick: KeyPick | null = own[0] ? { ...own[0], source: "byok" } : null;
  let remaining: number | null = null;
  let reservation: string | null = null;
  const usageRow = (p: KeyPick, ok: boolean) => ({
    workspaceId: args.workspaceId, userId: args.userId, day: today(), useCase: args.useCase, provider: p.provider, model: p.model, keySource: p.source, ok,
  });
  if (!pick) {
    await loadPlatformConfig(); // platform keys may be saved on /admin rather than set on the host
    const plat = platformKeys().find((k) => allowed.includes(k.provider));
    if (!plat) {
      const which = allowed.length < AI_PROVIDERS.length ? ` from ${allowed.map((p) => PROVIDER_LABEL[p]).join(", ")}` : "";
      return { ok: false, needsKey: true, error: `No AI key${which} is set up yet. Add your own key in Settings, under AI keys.` };
    }
    const limit = platformDailyLimit();
    const p = { ...plat, source: "platform" as const };
    // Reserve the slot before calling the provider. The per-workspace advisory lock makes count + insert atomic,
    // so many requests at once cannot all see the same count and overshoot the daily limit.
    const r = await dbTx.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai:${args.workspaceId}`}))`);
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.aiUsage)
        .where(and(eq(schema.aiUsage.workspaceId, args.workspaceId), eq(schema.aiUsage.day, today()), eq(schema.aiUsage.keySource, "platform")));
      if (n >= limit) return null;
      const [row] = await tx.insert(schema.aiUsage).values(usageRow(p, false)).returning({ id: schema.aiUsage.id });
      return { id: row.id, used: n + 1 };
    });
    if (!r) return { ok: false, needsKey: true, error: `You used today's ${limit} free AI requests. Add your own key in Settings for unlimited use, or try again tomorrow (UTC).` };
    reservation = r.id;
    remaining = limit - r.used;
    pick = p;
  }
  const chosen = pick;
  const record = (ok: boolean) => reservation
    ? db.update(schema.aiUsage).set({ ok }).where(eq(schema.aiUsage.id, reservation))
    : db.insert(schema.aiUsage).values(usageRow(chosen, ok));
  try {
    const value = await call(chosen);
    await record(true);
    return { ok: true, value, pick: chosen, remainingToday: remaining };
  } catch (e) {
    await record(false).catch(() => {});
    const msg = e instanceof Error ? e.message : "The AI request failed.";
    const auth = /401|403|invalid.*key|authentication/i.test(msg);
    return { ok: false, needsKey: auth && chosen.source === "byok", error: auth && chosen.source === "byok" ? `Your ${PROVIDER_LABEL[chosen.provider]} key was rejected. Check it in Settings.` : friendlyAiError(msg) };
  }
}

/** Runs one AI writing task for a workspace. Never invents output: every failure comes back as a message to show. */
export async function generate(args: {
  workspaceId: string; userId: string; useCase: UseCase; system: string; prompt: string; maxTokens?: number; creative?: boolean;
}): Promise<GenerateOk | GenerateErr> {
  const r = await runWithKey(args, (k) => callProvider(k.provider, {
    apiKey: k.key, model: k.model, system: args.system, prompt: args.prompt, maxTokens: args.maxTokens ?? 4000, creative: args.creative ?? false,
  }));
  if (!r.ok) return r;
  return { ok: true, text: r.value, provider: r.pick.provider, model: r.pick.model, keySource: r.pick.source, remainingToday: r.remainingToday };
}

/** A tiny request to confirm a key works. */
export async function testKey(provider: Provider, key: string, model?: string | null): Promise<{ ok: boolean; error?: string }> {
  try {
    await callProvider(provider, { apiKey: key, model: model || DEFAULT_MODEL[provider], system: "Reply with one word.", prompt: "Say OK.", maxTokens: 300, creative: false });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: friendlyAiError(e instanceof Error ? e.message : "") };
  }
}

/** One line for writing pages: whether the workspace uses its own key or the shared allowance, and how much is left. */
export async function aiAllowanceText(workspaceId: string): Promise<string> {
  const [own, used] = await Promise.all([
    db.select({ p: schema.providerKey.provider }).from(schema.providerKey)
      .where(and(eq(schema.providerKey.workspaceId, workspaceId), eq(schema.providerKey.enabled, true), inArray(schema.providerKey.provider, AI_PROVIDERS))),
    platformUsedToday(workspaceId),
  ]);
  if (own.length) return "Using your own key: no daily limit.";
  await loadPlatformConfig();
  if (platformKeys().length) return `${Math.max(0, platformDailyLimit() - used)} of ${platformDailyLimit()} free AI requests left today.`;
  return "No AI key is set up. Add one in Settings.";
}
