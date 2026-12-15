import "server-only";
import { db, schema } from "@/db";
import { decryptSecret, encryptionReady } from "@/lib/crypto";

/**
 * Server settings a platform admin can save on /admin instead of the host's env settings.
 * Saved values are encrypted (TOKEN_ENCRYPTION_KEY) in platform_setting and copied into process.env, so every existing
 * reader (email.ts, sheetsapi.ts, jobsources.ts, sweep.ts...) works unchanged. A variable set on the host always wins.
 * Each server instance re-reads the table at most every TTL, so a change reaches every instance within that time.
 */

export type SettingKey = (typeof SETTINGS)[number]["key"];
type Def = { key: string; label: string; secret: boolean; multiline?: boolean; placeholder?: string; modelOf?: string };

export const SETTINGS = [
  { key: "RESEND_API_KEY", label: "Resend API key", secret: true, placeholder: "re_..." },
  { key: "EMAIL_FROM", label: "From address", secret: false, placeholder: "Pursuit <hello@yourdomain.com>" },
  { key: "GOOGLE_CLIENT_ID", label: "OAuth client ID", secret: false, placeholder: "....apps.googleusercontent.com" },
  { key: "GOOGLE_CLIENT_SECRET", label: "OAuth client secret", secret: true, placeholder: "GOCSPX-..." },
  { key: "GOOGLE_SERVICE_ACCOUNT_EMAIL", label: "Service account email", secret: false, placeholder: "bot@project.iam.gserviceaccount.com" },
  { key: "GOOGLE_PRIVATE_KEY", label: "Service account private key", secret: true, multiline: true, placeholder: "-----BEGIN PRIVATE KEY-----" },
  { key: "TWITTERAPI_IO_KEY", label: "twitterapi.io key (X hiring posts)", secret: true },
  { key: "JOOBLE_API_KEY", label: "Jooble API key", secret: true },
  { key: "WEBHOOK_URL", label: "Reminder webhook URL", secret: false, placeholder: "https://..." },
  { key: "WEBHOOK_SECRET", label: "Webhook signing secret", secret: true },
  { key: "ANTHROPIC_API_KEY", label: "Anthropic (Claude) key", secret: true, placeholder: "sk-ant-..." },
  { key: "ANTHROPIC_MODEL", label: "Anthropic model", secret: false, modelOf: "anthropic", placeholder: "claude-opus-5-5" },
  { key: "OPENAI_API_KEY", label: "OpenAI key", secret: true, placeholder: "sk-..." },
  { key: "OPENAI_MODEL", label: "OpenAI model", secret: false, modelOf: "openai", placeholder: "gpt-4o-mini" },
  { key: "GOOGLE_AI_API_KEY", label: "Google (Gemini) key", secret: true },
  { key: "GOOGLE_AI_MODEL", label: "Google model", secret: false, modelOf: "google", placeholder: "gemini-3.6-flash" },
  { key: "OPENROUTER_API_KEY", label: "OpenRouter key", secret: true, placeholder: "sk-or-..." },
  { key: "OPENROUTER_MODEL", label: "OpenRouter model", secret: false, modelOf: "openrouter", placeholder: "openai/gpt-4o-mini" },
  { key: "PLATFORM_AI_DAILY_LIMIT", label: "Shared requests per workspace per day", secret: false, placeholder: "20" },
  { key: "WHATSAPP_APP_ID", label: "Meta app ID", secret: false, placeholder: "From App settings > Basic" },
  { key: "WHATSAPP_APP_SECRET", label: "Meta app secret", secret: true, placeholder: "From App settings > Basic > App secret" },
  { key: "WHATSAPP_VERIFY_TOKEN", label: "Webhook verify token", secret: true, placeholder: "Any long random text, also pasted in Meta" },
  { key: "WHATSAPP_CONFIG_ID", label: "Embedded Signup configuration ID (optional)", secret: false, placeholder: "From Facebook Login for Business > Configurations" },
] as const satisfies readonly Def[];

export const SETTING_KEYS = SETTINGS.map((s) => s.key) as SettingKey[];

export const SETTING_GROUPS = [
  { id: "email", title: "Email", what: "Account verification, password resets and team invitations.", keys: ["RESEND_API_KEY", "EMAIL_FROM"] },
  { id: "google", title: "Google sign-in", what: "A \"Continue with Google\" button on sign-in and sign-up.", keys: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] },
  { id: "sheets", title: "Google Sheets service account", what: "Reads private sheets and writes back to them (two-way sync).", keys: ["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY"] },
  { id: "feeds", title: "Job feeds", what: "Extra job sources for Discover. Each one is optional.", keys: ["TWITTERAPI_IO_KEY", "JOOBLE_API_KEY"] },
  { id: "webhook", title: "Reminder webhook", what: "Forwards reminders to your own endpoint (WhatsApp, email or push relay).", keys: ["WEBHOOK_URL", "WEBHOOK_SECRET"] },
  { id: "whatsapp", title: "WhatsApp (Meta app)", what: "Lets Meta deliver WhatsApp messages to Pursuit, and shows the Connect with Meta button in Settings.",
    keys: ["WHATSAPP_APP_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_CONFIG_ID"] },
  { id: "ai", title: "Platform AI keys", what: "Used when a workspace has no key of its own, up to the daily limit per workspace. Each provider is optional; they are tried in this order.",
    keys: ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL", "GOOGLE_AI_API_KEY", "GOOGLE_AI_MODEL", "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "PLATFORM_AI_DAILY_LIMIT"] },
] as const satisfies readonly { id: string; title: string; what: string; keys: readonly SettingKey[] }[];
export type GroupId = (typeof SETTING_GROUPS)[number]["id"];

export const settingDef = (key: SettingKey) => SETTINGS.find((s) => s.key === key)!;

const TTL = 30_000;
// What the host set before any saved value was copied in, captured once per process. Kept on globalThis because Next can
// load this module more than once in one process; a later copy must not mistake a saved value for a host variable.
type Shared = { hostEnv: Map<string, string | undefined>; fromAdmin: Set<string> };
const g = globalThis as typeof globalThis & { __pursuitPlatformConfig?: Shared };
g.__pursuitPlatformConfig ??= {
  hostEnv: new Map(SETTING_KEYS.map((k) => [k, process.env[k]?.trim() || undefined])),
  fromAdmin: new Set(),
};
const { hostEnv, fromAdmin } = g.__pursuitPlatformConfig;
let loadedAt = 0;
let inflight: Promise<void> | null = null;

/** "host" = set in the host's env (read-only here), "admin" = saved on /admin, null = not set. */
export function settingSource(key: SettingKey): "host" | "admin" | null {
  if (hostEnv.get(key)) return "host";
  return fromAdmin.has(key) ? "admin" : null;
}

/** Makes saved settings visible in process.env. Cheap to call on every request: it reads the table at most once per TTL. */
export async function loadPlatformConfig(opts: { force?: boolean } = {}): Promise<void> {
  if (!opts.force && Date.now() - loadedAt < TTL) return;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const rows = await db.select({ key: schema.platformSetting.key, value: schema.platformSetting.value }).from(schema.platformSetting);
      const next = new Map<string, string>();
      if (encryptionReady()) {
        for (const r of rows) {
          if (!SETTING_KEYS.includes(r.key as SettingKey)) continue;
          try { next.set(r.key, decryptSecret(r.value)); } catch { console.error("platform setting could not be decrypted:", r.key); }
        }
      }
      for (const k of SETTING_KEYS) {
        if (hostEnv.get(k)) continue; // the host's value always wins
        const v = next.get(k);
        if (v) { process.env[k] = v; fromAdmin.add(k); }
        else if (fromAdmin.has(k)) { delete process.env[k]; fromAdmin.delete(k); }
      }
      loadedAt = Date.now();
    } catch (e) {
      // Keep the last good values. A missing table (migration not applied yet) must not take the site down.
      console.error("platform settings not loaded:", e instanceof Error ? e.message : e);
      loadedAt = Date.now() - TTL + 5_000;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}
