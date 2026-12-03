import { ActionForm, Submit } from "@/components/ActionForm";
import { platformKeys } from "@/lib/ai/providers";
import { encryptionReady, last4 } from "@/lib/crypto";
import { SETTING_GROUPS, settingDef, settingSource, type SettingKey } from "@/lib/platform-config";
import { saveSettingsAction } from "./actions";

const appUrl = () => (process.env.BETTER_AUTH_URL || "https://pursuit-bgre.netlify.app").replace(/\/$/, "");

/** Where to get each group's values, and anything the other service needs from us. */
function Help({ id }: { id: string }) {
  if (id === "email") return (
    <p className="sub">Create an API key at <a href="https://resend.com/api-keys" target="_blank" rel="noreferrer">resend.com/api-keys</a> and verify your domain under <a href="https://resend.com/domains" target="_blank" rel="noreferrer">Domains</a>. The from address must use that domain. Saving sends a test email to you first. Once email is on, new accounts must confirm their address before signing in.</p>
  );
  if (id === "google") return (
    <p className="sub">In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Google Cloud credentials</a>, create an OAuth client ID (type: Web application) and add this authorised redirect URI: <code>{appUrl()}/api/auth/callback/google</code></p>
  );
  if (id === "sheets") return (
    <p className="sub">In <a href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noreferrer">Google Cloud service accounts</a>, create one, add a JSON key, and enable the Google Sheets API. You can paste the whole JSON file into the key box. Then share each sheet with the service account email.</p>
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
      {d.secret && "multiline" in d && d.multiline
        ? <textarea id={`f-${k}`} name={k} rows={3} spellCheck={false} autoComplete="off" placeholder={src ? `Saved (ends in ${last4(v.trim())}). Paste a new key to replace it.` : d.placeholder} />
        : <input id={`f-${k}`} name={k} type={d.secret ? "password" : "text"} autoComplete="off" spellCheck={false}
            defaultValue={d.secret ? undefined : v} placeholder={d.secret && src ? `Saved, ends in ${last4(v)}. Leave blank to keep.` : ("placeholder" in d ? d.placeholder : undefined)} />}
      {d.secret && src === "admin" && <label className="check"><input type="checkbox" name={`${k}__clear`} value="1" /> Remove the saved value</label>}
    </div>
  );
}

export function SettingsPanel() {
  const ready = encryptionReady();
  return (
    <section className="panel glass" aria-labelledby="cfg-h">
      <div className="panel-head"><h2 id="cfg-h">Configuration</h2>
        <span className="sub">Values are encrypted in the database. A variable set on the host (Netlify) always wins.</span></div>
      {!ready && <p className="note-warn">TOKEN_ENCRYPTION_KEY is not set on the server, so settings cannot be saved here. Set it in the host&apos;s environment first.</p>}
      <div className="cfg-grid">
        {SETTING_GROUPS.map((g) => {
          const set = g.keys.filter((k) => settingSource(k)).length;
          const state = set === g.keys.length ? ["ok", "On"] : set === 0 ? ["mute", "Off"] : g.id === "feeds" ? ["ok", `${set} of ${g.keys.length} on`] : ["warn", "Incomplete"];
          return (
            <div key={g.id} className="cfg-card">
              <div className="panel-head"><h3>{g.title}</h3><span className={`pill ${state[0]}`}>{state[1]}</span></div>
              <p className="cfg-what">{g.what}</p>
              <ActionForm action={saveSettingsAction} className="cfg-form">
                <input type="hidden" name="group" value={g.id} />
                {g.keys.map((k) => <Field key={k} k={k} />)}
                <Help id={g.id} />
                {ready && g.keys.some((k) => settingSource(k) !== "host") && <div><Submit className="btn" pendingText={g.id === "email" || g.id === "sheets" ? "Testing..." : "Saving..."}>Save</Submit></div>}
              </ActionForm>
            </div>
          );
        })}
        <div className="cfg-card">
          <div className="panel-head"><h3>Platform AI keys</h3><span className={`pill ${platformKeys().length ? "ok" : "warn"}`}>{platformKeys().length ? "On" : "Off"}</span></div>
          <p className="cfg-what">Used when a workspace has no key of its own.</p>
          <div className="chips">{platformKeys().length
            ? platformKeys().map((k) => <span key={k.provider} className="pill ok">{k.provider}: {k.model}</span>)
            : <span className="pill warn">None: users need their own keys</span>}</div>
          <p className="sub">Set on the host (ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY and others).</p>
        </div>
      </div>
    </section>
  );
}
