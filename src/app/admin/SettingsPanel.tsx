import { ActionForm, Submit } from "@/components/ActionForm";
import { ModelPicker } from "@/components/ModelPicker";
import { Fold } from "@/components/Fold";
import { encryptionReady, last4 } from "@/lib/crypto";
import { SETTING_GROUPS, settingDef, settingSource, type SettingKey } from "@/lib/platform-config";
import { ChevronDown } from "lucide-react";
import { saveSettingsAction } from "./actions";
import { SecretField } from "./SecretField";
import { Tip } from "@/components/Tip";

const appUrl = () => (process.env.BETTER_AUTH_URL || "https://pursuit-orcin.vercel.app").replace(/\/$/, "");

/** Setup steps for each group, folded so the panel shows one line per service until someone needs them. */
function Help({ id }: { id: string }) {
  return <details className="reveal"><summary>How to set up</summary><HelpBody id={id} /></details>;
}

/** Where to get each group's values, and anything the other service needs from us. */
function HelpBody({ id }: { id: string }) {
  if (id === "email") return (
    <p className="sub">Create an API key at <a href="https://resend.com/api-keys" target="_blank" rel="noreferrer">resend.com/api-keys</a> and verify your domain under <a href="https://resend.com/domains" target="_blank" rel="noreferrer">Domains</a>. The from address must use that domain. Saving sends a test email to you first. Once email is on, new accounts must confirm their address before signing in.</p>
  );
  if (id === "google") return (
    <p className="sub">In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Google Cloud credentials</a>, create an OAuth client ID (type: Web application) and add this authorised redirect URI: <code>{appUrl()}/api/auth/callback/google</code></p>
  );
  if (id === "sheets") return (
    <p className="sub">In <a href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noreferrer">Google Cloud service accounts</a>, create one, add a JSON key, and enable the Google Sheets API. You can paste the whole JSON file into the key box. Then share each sheet with the service account email.</p>
  );
  if (id === "ai") return (
    <p className="sub">Get keys at <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">Anthropic</a>, <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">OpenAI</a>, <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a> or <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">OpenRouter</a>. Saving tests each changed key with its model first. Leave a model blank for the default. These keys are spent by every workspace without its own key, so keep the daily limit low.</p>
  );
  if (id === "webhook") return <p className="sub">Each reminder is POSTed as JSON. With a secret, the body is signed with HMAC-SHA256 in the <code>x-leadflow-signature</code> header.</p>;
  return <p className="sub">Without a key, that source is skipped. Telegram channels come in through the separate worker, not a key here.</p>;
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
        ? <SecretField id={`f-${k}`} name={k} label={d.label} saved={src === "admin"} multiline={"multiline" in d && d.multiline}
            placeholder={src ? `Saved, ends in ${last4(v)}. Leave blank to keep.` : ("placeholder" in d ? d.placeholder : undefined)} />
        : <input id={`f-${k}`} name={k} type="text" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true"
            defaultValue={v} placeholder={"placeholder" in d ? d.placeholder : undefined} />}
      {d.secret && src === "admin" && <label className="check"><input type="checkbox" name={`${k}__clear`} value="1" /> Remove the saved value</label>}
    </div>
  );
}

/** One service, collapsed by default: the summary row shows its name and whether it is on. */
function Card({ title, pill, children }: { title: string; pill: [string, string]; children: React.ReactNode }) {
  return (
    <details className="cfg-card">
      <summary><h3>{title}</h3><span className={`pill ${pill[0]}`}>{pill[1]}</span><ChevronDown size={18} className="chev" aria-hidden /></summary>
      <div className="cfg-body">{children}</div>
    </details>
  );
}

type Group = (typeof SETTING_GROUPS)[number];

/** A group's pill: what its card shows, and what the "services on" count in the header uses. */
function groupState(g: Group): [string, string] {
  // Platform AI keys: count the keys only (models and the limit are optional extras).
  const counted = (g.keys as readonly SettingKey[]).filter((k) => g.id !== "ai" || settingDef(k).secret);
  const set = counted.filter((k) => settingSource(k)).length;
  if (set === 0) return ["mute", "Off"];
  if (g.id === "feeds" || g.id === "ai") return ["ok", `${set} of ${counted.length} on`];
  return set === counted.length ? ["ok", "On"] : ["warn", "Incomplete"];
}

export function SettingsPanel() {
  const ready = encryptionReady();
  const on = SETTING_GROUPS.filter((g) => groupState(g)[0] === "ok").length;
  return (
    <Fold id="config" title="Configuration" meta={`${on} of ${SETTING_GROUPS.length} services on`} open>
      <p className="sub title-tip">Stored encrypted <Tip>Values are encrypted in the database. A variable set on the host (Vercel) always wins.</Tip></p>
      {!ready && <p className="note-warn">TOKEN_ENCRYPTION_KEY is not set on the server, so settings cannot be saved here. Set it in the host&apos;s environment first.</p>}
      <div className="cfg-grid">
        {SETTING_GROUPS.map((g) => {
          const state = groupState(g);
          return (
            <Card key={g.id} title={g.title} pill={state}>
              <p className="cfg-what">{g.what}</p>
              <ActionForm action={saveSettingsAction} className="cfg-form">
                <input type="hidden" name="group" value={g.id} />
                {g.keys.map((k) => <Field key={k} k={k} />)}
                <Help id={g.id} />
                {ready && g.keys.some((k) => settingSource(k) !== "host") && <div><Submit className="btn" pendingText={g.id === "email" || g.id === "sheets" ? "Testing..." : "Saving..."}>Save</Submit></div>}
              </ActionForm>
            </Card>
          );
        })}
      </div>
    </Fold>
  );
}
