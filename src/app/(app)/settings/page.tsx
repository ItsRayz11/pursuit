import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { canManage, requireCtx } from "@/lib/session";
import { readSettings } from "@/lib/schedule";
import { externalChannels } from "@/lib/notify";
import { ActionForm, Submit } from "@/components/ActionForm";
import { settingsAction } from "../team/actions";
import { LeadViewToggle } from "@/components/LeadViewToggle";
import { AccountSecurity } from "@/components/AccountSecurity";
import { AI_PROVIDERS, DEFAULT_MODEL, PROVIDER_LABEL, platformKeys } from "@/lib/ai/providers";
import { platformDailyLimit, platformUsedToday } from "@/lib/ai";
import { encryptionReady } from "@/lib/crypto";
import type { WorkspaceSettings } from "@/lib/workspace-settings";
import { deleteDataKeyAction, deleteKeyAction, saveDataKeyAction, saveKeyAction, workspaceProfileAction } from "./actions";
import { DATA_PROVIDERS, DATA_PROVIDER_IDS } from "@/lib/datakeys";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

const ZONES = (() => { try { return Intl.supportedValuesOf("timeZone"); } catch { return ["UTC", "Asia/Karachi", "Asia/Dubai", "Europe/London", "America/New_York"]; } })();

function N({ name, label, value, unit }: { name: string; label: string; value: number; unit: string }) {
  return <label className="field"><span>{label}</span><input type="number" name={name} defaultValue={value} min={0} step="any" required /><small className="sub">{unit}</small></label>;
}

export default async function SettingsPage() {
  const c = await requireCtx();
  const mgr = canManage(c);
  const admin = c.role === "admin";
  const [[w], keys, used, [acct]] = await Promise.all([
    db.select().from(schema.workspace).where(eq(schema.workspace.id, c.workspaceId)),
    db.select().from(schema.providerKey).where(eq(schema.providerKey.workspaceId, c.workspaceId)),
    platformUsedToday(c.workspaceId),
    db.select({ id: schema.account.id }).from(schema.account).where(and(eq(schema.account.userId, c.userId), eq(schema.account.providerId, "credential"))),
  ]);
  const ws = (w.settings ?? {}) as WorkspaceSettings;
  const s = readSettings(w.settings);
  const ext = externalChannels();
  const lastSweep = (w.settings as { lastSweepAt?: string } | null)?.lastSweepAt;
  const limit = platformDailyLimit();
  const hasPlatform = platformKeys().length > 0;


  return (
    <>
      <header className="top"><div><h1>Settings</h1><p>{c.workspaceName}</p></div></header>

      <section className="panel glass">
        <h2>Workspace</h2>
        <ActionForm action={workspaceProfileAction} className="panel">
          <fieldset disabled={!admin} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
            <label className="field"><span>Workspace name</span><input type="text" name="name" defaultValue={w.name} maxLength={80} required /></label>
            <label className="field"><span>What you sell, comma separated</span>
              <input type="text" name="services" defaultValue={(ws.services ?? []).join(", ")} placeholder="community management, KOL marketing, design, recruiting" maxLength={1000} />
              <small className="sub">Discover uses these to score how well a hiring company fits you.</small>
            </label>
            <div className="set-row"><div>Activation milestones on leads<small>App downloaded, referral shared, card purchased, spending started. For card-affiliate teams.</small></div><label className="sw"><input type="checkbox" name="milestones" defaultChecked={Boolean(ws.milestones)} /><i></i></label></div>
            {admin ? <div><Submit>Save workspace</Submit></div> : <p className="sub">Only the workspace admin can change these.</p>}
          </fieldset>
        </ActionForm>
      </section>

      {ws.milestones && (
        <section className="panel glass">
          <div className="panel-head"><h2>Offer facts</h2><Link className="chip" href="/settings/offer">Open offer facts</Link></div>
          <p className="sub">The terms follow-up messages may mention, with their source and end date.{w.timezone !== "Asia/Karachi" ? ` Follow-ups are timed in ${w.timezone.replace(/_/g, " ")}. If your leads are in Pakistan, change the workspace time zone below.` : ""}</p>
        </section>
      )}

      <section className="panel glass" id="keys">
        <h2>AI keys</h2>
        <p className="sub">
          {keys.some((k) => (AI_PROVIDERS as string[]).includes(k.provider)) ? "Your own key is used first, with no daily limit." : hasPlatform ? `Without your own key, writing tools use the shared allowance: ${Math.max(0, limit - used)} of ${limit} requests left today (resets at midnight UTC).` : "Add a key to use the writing tools."}
          {" "}Keys are encrypted before they are stored and never shown again in full.
        </p>
        {!encryptionReady() && <p className="note-warn">This server has no TOKEN_ENCRYPTION_KEY, so keys cannot be saved.</p>}
        {AI_PROVIDERS.map((p) => {
          const k = keys.find((x) => x.provider === p);
          return (
            <div key={p} className="keyrow">
              <div><b>{PROVIDER_LABEL[p]}</b><div className="sub">{k ? <>Saved, ending in <span className="num">{k.last4}</span>{k.model ? `, model ${k.model}` : ""}</> : "Not set"}</div></div>
              {mgr ? (
                <ActionForm action={saveKeyAction}>
                  <input type="hidden" name="provider" value={p} />
                  <input type="password" name="key" placeholder={k ? "Paste a new key to replace it" : "Paste key"} autoComplete="off" aria-label={`${PROVIDER_LABEL[p]} key`} required />
                  <input type="text" name="model" placeholder={DEFAULT_MODEL[p]} aria-label={`${PROVIDER_LABEL[p]} model (optional)`} style={{ maxWidth: 200 }} />
                  <Submit className="chip primary" pendingText="Testing">{k ? "Replace" : "Test and save"}</Submit>
                </ActionForm>
              ) : <span />}
              {mgr && k ? <ActionForm action={deleteKeyAction}><input type="hidden" name="provider" value={p} /><Submit className="chip" pendingText="Removing">Remove</Submit></ActionForm> : <span />}
            </div>
          );
        })}
      </section>

      <section className="panel glass" id="data-keys">
        <h2>Data keys</h2>
        <p className="sub">Optional paid sources for Discover and lead contacts. Each one uses your own account and credits with that provider. Keys are encrypted and never shown again in full.</p>
        {DATA_PROVIDER_IDS.map((p) => {
          const k = keys.find((x) => x.provider === p);
          const d = DATA_PROVIDERS[p];
          return (
            <div key={p} className="keyrow">
              <div><b>{d.label}</b> <span className="sub">{d.use}</span><div className="sub">{k ? <>Saved, ending in <span className="num">{k.last4}</span></> : d.hint}</div></div>
              {mgr ? (
                <ActionForm action={saveDataKeyAction}>
                  <input type="hidden" name="provider" value={p} />
                  <input type="password" name="key" placeholder={k ? "Paste a new key to replace it" : p === "decodo" ? "username:password" : "Paste key"} autoComplete="off" aria-label={`${d.label} key`} required />
                  <Submit className="chip primary" pendingText="Saving">{k ? "Replace" : "Save"}</Submit>
                </ActionForm>
              ) : <span />}
              {mgr && k ? <ActionForm action={deleteDataKeyAction}><input type="hidden" name="provider" value={p} /><Submit className="chip" pendingText="Removing">Remove</Submit></ActionForm> : <span />}
            </div>
          );
        })}
      </section>

      <AccountSecurity email={c.email} hasPassword={Boolean(acct)} />

      <section className="panel glass">
        <h2>How records open</h2>
        <p className="sub">Your own choice, remembered in this browser.</p>
        <LeadViewToggle />
      </section>

      {mgr && (
        <ActionForm action={settingsAction} className="grid2">
          <fieldset disabled={!admin} style={{ border: 0, padding: 0, margin: 0, display: "contents" }}>
            <section className="panel glass">
              <h2>Follow-up schedule</h2>
              <p className="sub">Measured from the first recorded contact, not from when a task was closed.</p>
              <N name="firstContactMin" label="First contact due after assignment" value={s.firstContactMin} unit="minutes" />
              <N name="h24" label="First follow-up" value={s.h24} unit="hours after first contact" />
              <N name="h48" label="Second follow-up" value={s.h48} unit="hours after first contact" />
              <N name="hFinal" label="Final follow-up" value={s.hFinal} unit="hours after first contact" />
              <N name="minGapMin" label="Never schedule sooner than" value={s.minGapMin} unit="minutes from now" />
            </section>
            <section className="panel glass">
              <h2>Unanswered attempts and escalation</h2>
              <N name="retryNoAnswerMin" label="Retry after no answer" value={s.retryNoAnswerMin} unit="minutes" />
              <N name="maxNoAnswer" label="Move on after this many unanswered attempts" value={s.maxNoAnswer} unit="attempts. Records are never closed automatically." />
              <N name="escalateAfterMin" label="Escalate to managers when overdue by" value={s.escalateAfterMin} unit="minutes" />
              <N name="advanceReminderMin" label="Advance reminder" value={s.advanceReminderMin} unit="minutes before due. 0 turns it off." />
              {ws.milestones ? <N name="dailyNewLimit" label="Warn after messaging this many new people in a day" value={s.dailyNewLimit} unit="people, counted per team member. Protects your WhatsApp number." />
                : <input type="hidden" name="dailyNewLimit" value={s.dailyNewLimit} />}
            </section>
            <section className="panel glass">
              <h2>Time and quiet hours</h2>
              <label className="field"><span>Workspace time zone</span><select name="timezone" defaultValue={w.timezone}>{ZONES.map((z) => <option key={z}>{z}</option>)}</select><small className="sub">Used for “today”, “yesterday” and daily counts.</small></label>
              <div className="set-row"><div>Quiet hours<small>No external messages in this window. In-app alerts still appear.</small></div><label className="sw"><input type="checkbox" name="quietEnabled" defaultChecked={s.quiet.enabled} /><i></i></label></div>
              <div className="grid2" style={{ gap: 10 }}>
                <label className="field"><span>From</span><input type="time" name="quietStart" defaultValue={s.quiet.start} /></label>
                <label className="field"><span>Until</span><input type="time" name="quietEnd" defaultValue={s.quiet.end} /></label>
              </div>
            </section>
            {admin && <div><Submit>Save schedule</Submit></div>}
          </fieldset>
        </ActionForm>
      )}

      {mgr && (
        <section className="panel glass">
          <h2>Reminder delivery</h2>
          <dl className="kv" style={{ gridTemplateColumns: "190px 1fr" }}>
            <dt>In-app alerts</dt><dd><span className="pill ok">Active</span> Shown under Alerts.</dd>
            <dt>External channel</dt><dd>{ext.length ? <span className="pill ok">Webhook configured</span> : <span className="pill mute">Not configured</span>} {ext.length ? "Queued messages are sent to your webhook with retries." : "The platform operator can set a webhook to forward reminders to WhatsApp, email or push."}</dd>
            <dt>Last background pass</dt><dd>{lastSweep ? new Date(lastSweep).toLocaleString([], { timeZone: c.tz }) : "Never"}</dd>
          </dl>
        </section>
      )}
    </>
  );
}
