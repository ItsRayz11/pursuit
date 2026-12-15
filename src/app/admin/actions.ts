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
import { createHmac } from "node:crypto";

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
  // A form that holds only some of the group's fields (the AI daily limit) names them, so the others are left alone.
  const only = fd.getAll("only").map(String);
  for (const key of group.keys as readonly SettingKey[]) {
    if (settingSource(key) === "host" || (only.length && !only.includes(key))) continue;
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
  if (id === "whatsapp") {
    const appId = value("WHATSAPP_APP_ID"), secret = value("WHATSAPP_APP_SECRET"), token = value("WHATSAPP_VERIFY_TOKEN"), cfg = value("WHATSAPP_CONFIG_ID");
    if (appId && !/^\d{5,25}$/.test(appId)) return "The Meta app ID is a number, from App settings > Basic.";
    if (cfg && !/^\d{5,25}$/.test(cfg)) return "The configuration ID is a number, from Facebook Login for Business > Configurations.";
    if (secret && !/^[0-9a-f]{32}$/i.test(secret)) return "The app secret is 32 letters and digits, from App settings > Basic > App secret.";
    if (token && token.length < 16) return "Make the verify token at least 16 characters, for example a long random phrase.";
    if (appId && secret && (changed.has("WHATSAPP_APP_ID") || changed.has("WHATSAPP_APP_SECRET"))) return metaAppCheck(appId, secret);
  }
  return null;
}

/** Asks Meta for an app token: it only answers when the app ID and secret belong together. */
async function metaAppCheck(appId: string, secret: string): Promise<string | null> {
  try {
    const u = new URL("https://graph.facebook.com/oauth/access_token");
    u.search = new URLSearchParams({ client_id: appId, client_secret: secret, grant_type: "client_credentials" }).toString();
    const r = await fetch(u, { signal: AbortSignal.timeout(10_000) });
    if (r.ok) return null;
    const j = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
    return `Meta did not accept this app ID and secret. ${j?.error?.message ?? `HTTP ${r.status}`}`;
  } catch { return "Could not reach Meta to check the app secret. Try again."; }
}

type TestRes = { ok: boolean; message: string };
const plain = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * "Test" on /admin: checks a service with the values saved now, without changing anything, so the admin knows it works live.
 * Email sends a test message; Google sign-in, the service account, AI keys and the Meta app are checked with their provider;
 * the webhook receives a signed test reminder; job feeds run one search each (Jooble's free key counts every request).
 */
export async function testSettingsGroupAction(group: string): Promise<TestRes> {
  const me = await assertPlatformAdmin();
  if (!me) return { ok: false, message: "Not allowed." };
  await loadPlatformConfig({ force: true });
  const v = (k: SettingKey) => process.env[k]?.trim() || null;
  try {
    if (group === "email") {
      if (!v("RESEND_API_KEY") || !v("EMAIL_FROM")) return { ok: false, message: "Save the Resend key and the from address first." };
      const err = await validateGroup("email", v, me.userId, new Set());
      return err ? { ok: false, message: err.replace(/^Not saved: /, "") } : { ok: true, message: "Working: a test email was sent to you." };
    }
    if (group === "google") {
      const id = v("GOOGLE_CLIENT_ID"), sec = v("GOOGLE_CLIENT_SECRET");
      if (!id || !sec) return { ok: false, message: "Save the client ID and secret first." };
      // A made-up code: Google answers invalid_grant when the client is right, invalid_client when the ID or secret is wrong.
      const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(10_000),
        body: new URLSearchParams({ client_id: id, client_secret: sec, code: "pursuit-test", grant_type: "authorization_code", redirect_uri: `${(process.env.BETTER_AUTH_URL || "").replace(/\/$/, "")}/api/auth/callback/google` }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (j.error === "invalid_client" || j.error === "unauthorized_client") return { ok: false, message: "Google did not accept this client ID and secret." };
      return { ok: true, message: "Working: Google accepted the client ID and secret." };
    }
    if (group === "sheets") {
      const email = v("GOOGLE_SERVICE_ACCOUNT_EMAIL"), key = v("GOOGLE_PRIVATE_KEY");
      if (!email || !key) return { ok: false, message: "Save the service account email and key first." };
      const err = await testServiceAccount(email, key.replace(/^"|"$/g, "").replace(/\\n/g, "\n"));
      return err ? { ok: false, message: err } : { ok: true, message: "Working: Google issued a token for the service account." };
    }
    if (group === "ai") {
      const out: string[] = [];
      let any = false, bad = false;
      for (const p of ["anthropic", "openai", "google", "openrouter"] as const) {
        const key = v(PLATFORM_KEY_ENV[p] as SettingKey);
        if (!key) continue;
        any = true;
        const t = await testKey(p, key, v(PLATFORM_MODEL_ENV[p] as SettingKey));
        if (!t.ok) bad = true;
        out.push(`${PROVIDER_LABEL[p]}: ${t.ok ? "working" : t.error ?? "failed"}`);
      }
      return any ? { ok: !bad, message: out.join(" · ") } : { ok: false, message: "No platform AI key saved." };
    }
    if (group === "webhook") {
      const url = v("WEBHOOK_URL");
      if (!url) return { ok: false, message: "Save the webhook URL first." };
      const body = JSON.stringify({ id: "test", kind: "test", title: "Pursuit test reminder", body: "If you can read this, reminders reach your webhook.", leadId: null, memberId: null, createdAt: new Date() });
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (v("WEBHOOK_SECRET")) headers["x-leadflow-signature"] = createHmac("sha256", v("WEBHOOK_SECRET")!).update(body).digest("hex");
      const r = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(8000) });
      return r.ok ? { ok: true, message: `Working: your endpoint answered ${r.status}.` } : { ok: false, message: `Your endpoint answered ${r.status}.` };
    }
    if (group === "feeds") {
      const out: string[] = [];
      let any = false, bad = false;
      const tw = v("TWITTERAPI_IO_KEY"), jb = v("JOOBLE_API_KEY");
      if (tw) {
        any = true;
        const r = await fetch(`https://api.twitterapi.io/twitter/tweet/advanced_search?${new URLSearchParams({ query: "hiring web3", queryType: "Latest" })}`, { headers: { "X-API-Key": tw }, signal: AbortSignal.timeout(15_000) });
        if (!r.ok) bad = true;
        out.push(`twitterapi.io: ${r.ok ? "working" : `answered ${r.status}`}`);
      }
      if (jb) {
        any = true;
        const r = await fetch(`https://pk.jooble.org/api/${jb}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keywords: "marketing", location: "Pakistan" }), signal: AbortSignal.timeout(15_000) });
        if (!r.ok) bad = true;
        out.push(`Jooble: ${r.ok ? "working" : `answered ${r.status}`}`);
      }
      return any ? { ok: !bad, message: out.join(" · ") } : { ok: false, message: "No job feed key saved." };
    }
    if (group === "whatsapp") {
      const appId = v("WHATSAPP_APP_ID"), secret = v("WHATSAPP_APP_SECRET"), token = v("WHATSAPP_VERIFY_TOKEN");
      if (!secret || !token) return { ok: false, message: "Save the app secret and the verify token first: without them Meta's messages are refused." };
      if (!appId) return { ok: true, message: "Secret and verify token are saved. Add the app ID to check the secret with Meta." };
      const err = await metaAppCheck(appId, secret);
      return err ? { ok: false, message: err } : { ok: true, message: "Working: Meta accepted the app ID and secret. The webhook is ready for Meta." };
    }
    return { ok: false, message: "Unknown service." };
  } catch (e) {
    return { ok: false, message: `Could not test: ${plain(e)}` };
  }
}

const AI_IDS = ["anthropic", "openai", "google", "openrouter"] as const;

/**
 * One platform AI provider, the same way workspace keys work in Settings: a new key (tested with its model before it is
 * stored), a new model for the saved key, or removing the key and its model.
 */
export async function savePlatformAiAction(_p: Res, fd: FormData): Promise<Res> {
  const me = await assertPlatformAdmin();
  if (!me) return deny;
  if (!encryptionReady()) return { error: "TOKEN_ENCRYPTION_KEY is not set on the server, so keys cannot be stored safely." };
  const p = z.object({ provider: z.enum(AI_IDS), key: z.string().trim().max(400).optional(), model: z.string().trim().max(100).optional(), remove: z.enum(["1"]).optional() })
    .safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  await loadPlatformConfig({ force: true });
  const kName = PLATFORM_KEY_ENV[p.data.provider] as SettingKey, mName = PLATFORM_MODEL_ENV[p.data.provider] as SettingKey;
  if (settingSource(kName) === "host") return { error: "This key is set on the host (Vercel). Change it there." };
  const put = async (k: SettingKey, val: string | null) => {
    if (val === null) await db.delete(schema.platformSetting).where(eq(schema.platformSetting.key, k));
    else await db.insert(schema.platformSetting).values({ key: k, value: encryptSecret(val), updatedBy: me.userId })
      .onConflictDoUpdate({ target: schema.platformSetting.key, set: { value: encryptSecret(val), updatedBy: me.userId, updatedAt: new Date() } });
  };
  if (p.data.remove) {
    await put(kName, null);
    if (settingSource(mName) !== "host") await put(mName, null);
    await loadPlatformConfig({ force: true });
    revalidatePath("/admin");
    return { ok: true, message: `${PROVIDER_LABEL[p.data.provider]} key deleted.` };
  }
  const key = p.data.key || process.env[kName]?.trim() || "";
  if (!key) return { error: "Paste the key." };
  if (p.data.key && p.data.key.length < 10) return { error: "Paste the full key." };
  const model = p.data.model === undefined ? process.env[mName]?.trim() || null : p.data.model || null;
  const t = await testKey(p.data.provider, key, model);
  if (!t.ok) return { error: `Not saved: the ${PROVIDER_LABEL[p.data.provider]} key did not work${model ? ` with ${model}` : ""}. ${t.error ?? ""}`.trim() };
  if (p.data.key) await put(kName, p.data.key);
  if (p.data.model !== undefined && settingSource(mName) !== "host") await put(mName, model);
  await loadPlatformConfig({ force: true });
  revalidatePath("/admin");
  return { ok: true, message: "Tested and saved." };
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
