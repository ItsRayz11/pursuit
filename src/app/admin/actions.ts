"use server";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPlatformAdmin } from "@/lib/admin";
import { refreshSignals } from "@/lib/signals/refresh";
import { decryptSecret, encryptSecret, encryptionReady } from "@/lib/crypto";
import { actionEmail, sendEmail } from "@/lib/email";
import { testServiceAccount } from "@/lib/sheetsapi";
import { SETTING_GROUPS, SETTING_KEYS, loadPlatformConfig, settingDef, settingSource, type SettingKey } from "@/lib/platform-config";
import { PLATFORM_KEY_ENV, PLATFORM_MODEL_ENV, PROVIDER_LABEL } from "@/lib/ai/providers";
import { testKey } from "@/lib/ai";

type Res = { ok?: boolean; message?: string; error?: string } | undefined;
const deny: Res = { error: "Not allowed." };

/** Disable or re-enable a user. Disabling also ends their sessions. An admin cannot disable themselves. */
export async function setUserDisabledAction(_p: Res, fd: FormData): Promise<Res> {
  const me = await assertPlatformAdmin();
  if (!me) return deny;
  const p = z.object({ userId: z.string().min(1).max(100), disable: z.enum(["1", "0"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  if (p.data.userId === me.userId) return { error: "You cannot disable your own account." };
  await db.update(schema.user).set({ disabledAt: p.data.disable === "1" ? new Date() : null }).where(eq(schema.user.id, p.data.userId));
  if (p.data.disable === "1") await db.delete(schema.session).where(eq(schema.session.userId, p.data.userId));
  revalidatePath("/admin");
  return { ok: true, message: p.data.disable === "1" ? "Disabled and signed out." : "Enabled." };
}

export async function setPlatformRoleAction(_p: Res, fd: FormData): Promise<Res> {
  const me = await assertPlatformAdmin();
  if (!me) return deny;
  const p = z.object({ userId: z.string().min(1).max(100), role: z.enum(["admin", "user"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  if (p.data.userId === me.userId && p.data.role === "user") return { error: "You cannot remove your own admin role." };
  await db.update(schema.user).set({ platformRole: p.data.role }).where(eq(schema.user.id, p.data.userId));
  revalidatePath("/admin");
  return { ok: true, message: p.data.role === "admin" ? "Now a platform admin." : "Admin role removed." };
}

/** Lets a workspace connect Google Sheets through the shared service account (see integrations/actions.ts). */
export async function setSheetSyncAction(_p: Res, fd: FormData): Promise<Res> {
  if (!(await assertPlatformAdmin())) return deny;
  const p = z.object({ workspaceId: z.string().uuid(), on: z.enum(["1", "0"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  await db.update(schema.workspace).set({ settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ sheetsServiceAccount: p.data.on === "1" })}::jsonb` })
    .where(eq(schema.workspace.id, p.data.workspaceId));
  revalidatePath("/admin");
  return { ok: true, message: p.data.on === "1" ? "Sheet sync allowed." : "Sheet sync turned off." };
}

export async function runIngestAction(): Promise<Res> {
  if (!(await assertPlatformAdmin())) return deny;
  const r = await refreshSignals({ trigger: "admin", force: true });
  revalidatePath("/admin");
  if (r.skipped) return { error: "A refresh is already running." };
  return { ok: true, message: `${r.status}: ${r.stored} posts stored.` };
}

/**
 * Saves one group of server settings from /admin. Secret fields left blank keep their saved value; the "clear" box removes it.
 * A value set in the host's env is never overwritten here. Email and the Sheets service account are tested before saving,
 * because a wrong value there turns on features (required email verification, private sheet reads) that would then fail.
 */
export async function saveSettingsAction(_p: Res, fd: FormData): Promise<Res> {
  const me = await assertPlatformAdmin();
  if (!me) return deny;
  if (!encryptionReady()) return { error: "TOKEN_ENCRYPTION_KEY is not set on the server, so settings cannot be stored safely." };
  const group = SETTING_GROUPS.find((g) => g.id === fd.get("group"));
  if (!group) return { error: "Invalid request." };
  await loadPlatformConfig({ force: true });

  // The values this group will have after saving: unchanged, new, or cleared (null).
  const next = new Map<SettingKey, string | null>();
  for (const key of group.keys as readonly SettingKey[]) {
    if (settingSource(key) === "host") continue;
    const raw = String(fd.get(key) ?? "").trim();
    if (fd.get(`${key}__clear`) === "1") next.set(key, null);
    else if (raw) next.set(key, raw);
    else if (!settingDef(key).secret) next.set(key, null); // plain fields show their value, so an emptied field means remove
  }
  const value = (k: SettingKey) => (next.has(k) ? next.get(k) ?? null : process.env[k]?.trim() || null);

  // A whole JSON key file pasted into the private key box: take both fields from it.
  if (group.id === "sheets" && next.get("GOOGLE_PRIVATE_KEY")?.startsWith("{")) {
    try {
      const j = JSON.parse(next.get("GOOGLE_PRIVATE_KEY")!) as { private_key?: string; client_email?: string };
      if (!j.private_key) return { error: "That JSON has no private_key field. Download a new key for the service account." };
      next.set("GOOGLE_PRIVATE_KEY", j.private_key);
      if (j.client_email && settingSource("GOOGLE_SERVICE_ACCOUNT_EMAIL") !== "host") next.set("GOOGLE_SERVICE_ACCOUNT_EMAIL", j.client_email);
    } catch { return { error: "That looks like JSON but could not be read. Paste the whole key file, or only the private_key value." }; }
  }

  const changed = new Set([...next].filter(([k, v]) => v !== (process.env[k]?.trim() || null)).map(([k]) => k));
  const err = await validateGroup(group.id, value, me.userId, changed);
  if (err) return { error: err };

  for (const [key, v] of next) {
    if (v === null) await db.delete(schema.platformSetting).where(eq(schema.platformSetting.key, key));
    else await db.insert(schema.platformSetting).values({ key, value: encryptSecret(v), updatedBy: me.userId })
      .onConflictDoUpdate({ target: schema.platformSetting.key, set: { value: encryptSecret(v), updatedBy: me.userId, updatedAt: new Date() } });
  }
  await loadPlatformConfig({ force: true });
  revalidatePath("/admin");
  return { ok: true, message: group.id === "email" && value("RESEND_API_KEY") && value("EMAIL_FROM") ? "Saved. A test email was sent to you." : "Saved." };
}

async function validateGroup(id: string, value: (k: SettingKey) => string | null, adminId: string, changed: Set<SettingKey>): Promise<string | null> {
  const tooLong = SETTING_KEYS.filter((k) => k !== "GOOGLE_PRIVATE_KEY").find((k) => (value(k)?.length ?? 0) > 500);
  if (tooLong) return `${settingDef(tooLong).label} is too long.`;
  if (id === "ai") {
    const lim = value("PLATFORM_AI_DAILY_LIMIT");
    if (lim && !/^\d{1,5}$/.test(lim)) return "The daily limit must be a whole number, such as 20.";
    // Test each provider whose key or model this save changes, so a wrong key or model name is never stored.
    for (const p of ["anthropic", "openai", "google", "openrouter"] as const) {
      const kName = PLATFORM_KEY_ENV[p] as SettingKey, mName = PLATFORM_MODEL_ENV[p] as SettingKey;
      if (!changed.has(kName) && !changed.has(mName)) continue;
      const key = value(kName);
      if (!key) { if (value(mName) && changed.has(mName)) return `${settingDef(mName).label} needs a key next to it.`; continue; }
      const t = await testKey(p, key, value(mName));
      if (!t.ok) return `Not saved: the ${PROVIDER_LABEL[p]} key did not work. ${t.error ?? ""}`.trim();
    }
    return null;
  }
  if (id === "email") {
    const key = value("RESEND_API_KEY"), from = value("EMAIL_FROM");
    if (!key && !from) return null;
    if (!key || !from) return "Email needs both the Resend API key and the from address.";
    if (!/^(?:[^<>@]*<)?[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>?$/.test(from)) return "The from address should look like hello@yourdomain.com or Pursuit <hello@yourdomain.com>.";
    const [u] = await db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, adminId));
    const m = actionEmail("Pursuit email is working", "This test confirms that Pursuit can send verification, password reset and invitation emails.", "Open Pursuit", process.env.BETTER_AUTH_URL || "https://pursuit-bgre.netlify.app");
    const r = await sendEmail(u.email, "Pursuit email test", m.text, m.html, { apiKey: key, from });
    return r.ok ? null : `Not saved: the test email to ${u.email} failed. ${r.error ?? ""}`.trim();
  }
  if (id === "google") {
    const cid = value("GOOGLE_CLIENT_ID"), sec = value("GOOGLE_CLIENT_SECRET");
    if (!cid && !sec) return null;
    if (!cid || !sec) return "Google sign-in needs both the client ID and the client secret.";
    if (!cid.endsWith(".apps.googleusercontent.com")) return "The client ID should end with .apps.googleusercontent.com.";
    return null;
  }
  if (id === "sheets") {
    const email = value("GOOGLE_SERVICE_ACCOUNT_EMAIL"), key = value("GOOGLE_PRIVATE_KEY");
    if (!email && !key) return null;
    if (!email || !key) return "The service account needs both the email and the private key.";
    if (!/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(email)) return "The service account email should end with .iam.gserviceaccount.com.";
    // Same normalising as sheetsapi.ts: hosts store the key on one line with literal "\n", sometimes in quotes.
    return testServiceAccount(email, key.replace(/^"|"$/g, "").replace(/\\n/g, "\n"));
  }
  if (id === "webhook") {
    const url = value("WEBHOOK_URL");
    if (!url) return value("WEBHOOK_SECRET") ? "Add the webhook URL, or clear the secret." : null;
    try { if (new URL(url).protocol !== "https:") return "The webhook URL must start with https://."; } catch { return "The webhook URL is not a valid address."; }
  }
  return null;
}

/**
 * Returns one saved secret so a platform admin can check it (the eye button on /admin). Values are never put in the page
 * itself, only fetched on this explicit request. Host env values are not revealed: they are managed on the host.
 */
export async function revealSettingAction(key: string): Promise<{ value?: string; error?: string }> {
  if (!(await assertPlatformAdmin())) return { error: "Not allowed." };
  if (!SETTING_GROUPS.some((g) => (g.keys as readonly string[]).includes(key))) return { error: "Unknown setting." };
  const k = key as SettingKey;
  await loadPlatformConfig();
  if (settingSource(k) !== "admin") return { error: settingSource(k) === "host" ? "This value is set on the host. View it in the host (Vercel) settings." : "Nothing saved." };
  const [row] = await db.select({ v: schema.platformSetting.value }).from(schema.platformSetting).where(eq(schema.platformSetting.key, k));
  if (!row) return { error: "Nothing saved." };
  try { return { value: decryptSecret(row.v) }; } catch { return { error: "The saved value could not be decrypted." }; }
}
