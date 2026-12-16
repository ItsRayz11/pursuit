import { ActionForm, Submit } from "@/components/ActionForm";
import { ModelPicker } from "@/components/ModelPicker";
import { encryptionReady, last4 } from "@/lib/crypto";
import { SETTING_GROUPS, settingDef, settingSource, type SettingKey } from "@/lib/platform-config";
import { Bot, ChevronDown, LogIn, Mail, MessageCircle, Rss, Sheet, Webhook } from "lucide-react";
import { Tiles, type TileItem } from "@/components/Tiles";
import { GenerateToken, PlatformAiRow, TestButton } from "./ConfigControls";
import { DEFAULT_MODEL, KEY_URL, PLATFORM_KEY_ENV, PLATFORM_MODEL_ENV, PROVIDER_LABEL } from "@/lib/ai/providers";

const AI_ORDER = ["anthropic", "openai", "google", "openrouter"] as const;
import { saveSettingsAction } from "./actions";
import { SecretField } from "./SecretField";
import { Tip } from "@/components/Tip";
import { Ext, Guide, Steps } from "@/components/Guide";

const appUrl = () => (process.env.BETTER_AUTH_URL || "https://pursuit-orcin.vercel.app").replace(/\/$/, "");

const A = Ext;

/** Where to get each group's values, and anything the other service needs from us, as short numbered steps. */
function HelpBody({ id }: { id: string }) {
  const steps: Record<string, React.ReactNode[]> = {
    email: [
      <>Create an API key at <A href="https://resend.com/api-keys">resend.com/api-keys</A>.</>,
      <>Verify your domain under <A href="https://resend.com/domains">Resend &gt; Domains</A>. The from address must use that domain.</>,
      <>Save: a test email goes to you first. Once email is on, new accounts must confirm their address.</>,
    ],
    google: [
      <>In <A href="https://console.cloud.google.com/apis/credentials">Google Cloud &gt; Credentials</A>, create an OAuth client ID (Web application).</>,
      <>Add this authorised redirect URI: <code>{appUrl()}/api/auth/callback/google</code></>,
      <>Paste the client ID and secret here and save.</>,
    ],
    sheets: [
      <>In <A href="https://console.cloud.google.com/iam-admin/serviceaccounts">Google Cloud &gt; Service accounts</A>, create one and add a JSON key.</>,
      <>Turn on the <A href="https://console.cloud.google.com/apis/library/sheets.googleapis.com">Google Sheets API</A> for the same project.</>,
      <>Paste the whole JSON file into the key box (the email fills itself), then share each sheet with the service account email.</>,
    ],
    feeds: [
      <><b>X hiring posts:</b> sign up at <A href="https://twitterapi.io">twitterapi.io</A> and copy the API key from its dashboard. It is paid per request; the feed asks at most once an hour.</>,
      <><b>Jooble:</b> request a free key at <A href="https://jooble.org/api/about">jooble.org/api/about</A>. Its free key has a lifetime request cap, so each refresh and each Test uses one.</>,
      <>Telegram channels and the public job boards need no key: they are always on.</>,
    ],
    webhook: [
      <>Use it to get reminders outside Pursuit, for example on WhatsApp, email or a phone push. Pursuit POSTs each reminder as JSON to your address.</>,
      <>Make the address with a no-code tool such as <A href="https://www.make.com">Make</A> (Custom webhook), <A href="https://n8n.io">n8n</A> (Webhook node), <A href="https://pipedream.com">Pipedream</A> or <A href="https://zapier.com">Zapier</A> (Webhooks, paid plans), and send the message on from there.</>,
      <>Body: <code>{"{ id, kind, title, body, leadId, memberId, createdAt }"}</code>. With a secret, the body is signed with HMAC-SHA256 in the <code>x-leadflow-signature</code> header so your tool can check it came from Pursuit.</>,
      <>Save, then Test: your endpoint receives a test reminder.</>,
    ],
    whatsapp: [
      <>Open your app at <A href="https://developers.facebook.com/apps">developers.facebook.com/apps</A> &gt; App settings &gt; Basic: copy the App ID and the App secret (Show).</>,
      <>Verify token: press Generate (or type any long random text) and save.</>,
      <>In the Meta app: WhatsApp &gt; Configuration &gt; Webhook, set the callback URL to <code>{appUrl()}/api/whatsapp/webhook</code> and paste the same verify token. Subscribe to messages, smb_message_echoes, history, smb_app_state_sync and account_update.</>,
      <>Optional, for the Connect with Meta button: copy the configuration ID from Facebook Login for Business &gt; Configurations, then add <code>WHATSAPP_APP_ID</code> and <code>WHATSAPP_CONFIG_ID</code> as environment variables in Vercel and redeploy. These two must be on the host: the page security rules that allow Meta&apos;s button are set before saved settings load.</>,
      <>Receiving messages is free. Only sending from Pursuit is billed by Meta, and it is off unless a workspace turns it on.</>,
    ],
    ai: [
      <>Used when a workspace has no key of its own, up to the daily limit per workspace. Providers are tried in the order shown.</>,
      <>Get keys at <A href="https://console.anthropic.com/settings/keys">Anthropic</A>, <A href="https://platform.openai.com/api-keys">OpenAI</A>, <A href="https://aistudio.google.com/apikey">Google AI Studio</A> or <A href="https://openrouter.ai/keys">OpenRouter</A>.</>,
      <>Each key is tested with its model before it is saved. Leave the model empty for the default.</>,
      <>These keys are spent by every workspace without its own key, so keep the daily limit low.</>,
    ],
  };
  return <Steps items={steps[id] ?? []} />;
}

function Field({ k }: { k: SettingKey }) {
  const d = settingDef(k);
  const src = settingSource(k);
  const v = process.env[k]?.trim() ?? "";
  if (src === "host") {
    return (
      <div className="field"><span>{d.label} <span className="pill ok">Set on the host</span></span>
        <input type="text" disabled value={d.secret ? `•••• ${last4(v)}` : v} aria-label={d.label} /></div>
    );
  }
  return (
    <div className="field">
      <label htmlFor={`f-${k}`}>{d.label} {src === "admin" && <span className="pill ok">Saved</span>}</label>
      {"modelOf" in d && d.modelOf
        ? <ModelPicker id={`f-${k}`} provider={d.modelOf} name={k} defaultValue={v} placeholder={d.placeholder} label={d.label} scope="platform"
            keyInputId={`f-${k.replace("_MODEL", "_API_KEY")}`} />
        : d.secret
        ? k === "WHATSAPP_VERIFY_TOKEN" ? <span className="gen-row"><SecretField id={`f-${k}`} name={k} label={d.label} saved={src === "admin"}
            placeholder={src ? `Saved, ends in ${last4(v)}. Leave blank to keep.` : ("placeholder" in d ? d.placeholder : undefined)} /><GenerateToken target={`f-${k}`} /></span>
        : <SecretField id={`f-${k}`} name={k} label={d.label} saved={src === "admin"} multiline={"multiline" in d && d.multiline}
            placeholder={src ? `Saved, ends in ${last4(v)}. Leave blank to keep.` : ("placeholder" in d ? d.placeholder : undefined)} />
        : <input id={`f-${k}`} name={k} type="text" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true"
            defaultValue={v} placeholder={"placeholder" in d ? d.placeholder : undefined} />}
      {d.secret && src === "admin" && <label className="check"><input type="checkbox" name={`${k}__clear`} value="1" /> Remove the saved value</label>}
    </div>
  );
}

type Group = (typeof SETTING_GROUPS)[number];

/** A group's state: what its box shows, and what the "services on" count in the header uses. */
function groupState(g: Group): [TileItem["tone"], string] {
  // Platform AI keys: count the keys only (models and the limit are optional extras). WhatsApp: the secret and token are what matter.
  const counted = (g.keys as readonly SettingKey[]).filter((k) => (g.id !== "ai" || settingDef(k).secret) && (g.id !== "whatsapp" || settingDef(k).secret));
  const set = counted.filter((k) => settingSource(k)).length;
  if (set === 0) return ["mute", "Off"];
  if (g.id === "feeds" || g.id === "ai") return ["ok", `${set} of ${counted.length} on`];
  return set === counted.length ? ["ok", "On"] : ["warn", "Incomplete"];
}

const ICON: Record<string, React.ReactNode> = {
  email: <Mail size={17} />, google: <LogIn size={17} />, sheets: <Sheet size={17} />, feeds: <Rss size={17} />, webhook: <Webhook size={17} />,
  whatsapp: <MessageCircle size={17} />, ai: <Bot size={17} />,
};
const CARD: Record<string, string> = {
  email: "Resend", google: "Google OAuth client", sheets: "Service account", feeds: "Feed keys", webhook: "Webhook endpoint", whatsapp: "Meta app",
};
const TEST_NOTE: Record<string, string> = {
  feeds: "Runs one search per saved key (Jooble's free key counts it).", email: "Sends a test email to you.", webhook: "Sends a test reminder to your address.",
};
const val = (k: SettingKey) => process.env[k]?.trim() ?? "";

export function SettingsPanel() {
  const ready = encryptionReady();
  const on = SETTING_GROUPS.filter((g) => groupState(g)[0] === "ok").length;
  const items: TileItem[] = SETTING_GROUPS.map((g) => {
    const [tone, text] = groupState(g);
    const anySaved = (g.keys as readonly SettingKey[]).some((k) => settingSource(k));
    const test = anySaved && <TestButton group={g.id} note={TEST_NOTE[g.id]} />;
    if (g.id === "ai") {
      return { id: `cfg-${g.id}`, title: g.title, meta: text, tone, icon: ICON[g.id], content: (
        <>
          <Guide what={g.what}><HelpBody id="ai" /></Guide>
          <div className="key-list">
            {AI_ORDER.map((p) => {
              const kName = PLATFORM_KEY_ENV[p] as SettingKey, mName = PLATFORM_MODEL_ENV[p] as SettingKey;
              return <PlatformAiRow key={p} provider={p} label={PROVIDER_LABEL[p]} source={settingSource(kName)} last4={last4(val(kName))}
                model={val(mName) || null} defaultModel={DEFAULT_MODEL[p]} keyUrl={KEY_URL[p]} />;
            })}
          </div>
          {ready && (
            <ActionForm action={saveSettingsAction} className="set-row">
              <input type="hidden" name="group" value="ai" /><input type="hidden" name="only" value="PLATFORM_AI_DAILY_LIMIT" />
              <div>Shared requests per workspace per day<small>How many AI requests a workspace without its own key may make on these keys each day.</small></div>
              <div className="acts">
                <input type="number" name="PLATFORM_AI_DAILY_LIMIT" min={0} max={99999} defaultValue={val("PLATFORM_AI_DAILY_LIMIT")} placeholder="20" aria-label="Daily limit" style={{ width: 90 }}
                  disabled={settingSource("PLATFORM_AI_DAILY_LIMIT") === "host"} />
                <Submit className="chip">Save</Submit>{test}
              </div>
            </ActionForm>
          )}
        </>
      ) };
    }
    return { id: `cfg-${g.id}`, title: g.title, meta: text, tone, icon: ICON[g.id], content: (
      <>
        <Guide what={g.what}><HelpBody id={g.id} /></Guide>
        <ActionForm action={saveSettingsAction} className="cfg-form cfg-card key-card cfg-box">
          <input type="hidden" name="group" value={g.id} />
          <div className="ai-row-head"><h3>{CARD[g.id] ?? g.title}</h3><span className={`pill ${tone === "ok" ? "ok" : tone === "warn" ? "warn" : "mute"}`}>{tone === "ok" ? "Connected" : tone === "warn" ? "Incomplete" : "Not set"}</span></div>
          <div className="cfg-fields">{g.keys.map((k) => <Field key={k} k={k} />)}</div>
          <div className="acts">
            {ready && g.keys.some((k) => settingSource(k) !== "host") && <Submit className="btn" pendingText={g.id === "email" || g.id === "sheets" || g.id === "whatsapp" ? "Checking..." : "Saving..."}>Save</Submit>}
            {test}
          </div>
        </ActionForm>
      </>
    ) };
  });
  return (
    <details className="panel glass fold" id="config" open>
      <summary><h2>Configuration</h2>
        <span className="fold-meta">{on} of {SETTING_GROUPS.length} services on · stored encrypted</span>
        <Tip label="About configuration">Values are encrypted in the database. A variable set on the host (Vercel) always wins and can only be changed there.</Tip>
        <ChevronDown size={18} className="chev" aria-hidden /></summary>
      <div className="fold-body">
        {!ready && <p className="note-warn">TOKEN_ENCRYPTION_KEY is not set on the server, so settings cannot be saved here. Set it in the host&apos;s environment first.</p>}
        <Tiles id="admin-config" label="Services" items={items} />
      </div>
    </details>
  );
}
