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
import { AI_PROVIDERS, DEFAULT_MODEL, KEY_URL, PROVIDER_LABEL, platformKeys } from "@/lib/ai/providers";
import { platformDailyLimit, platformUsedToday } from "@/lib/ai";
import { decryptSecret, encryptionReady, maskKey } from "@/lib/crypto";
import { loadPlatformConfig } from "@/lib/platform-config";
import { Tiles, type TileItem } from "@/components/Tiles";
import { RoleGrid } from "@/components/RolePicker";
import { roleLabel } from "@/lib/roles";
import { rolePrefsOf } from "@/lib/workspace-settings";
import { OUTREACH_CHANNELS, OUTREACH_LABEL } from "@/lib/workspace-settings-shared";
import { Bell, Briefcase, Building2, CalendarClock, ClipboardCheck, Database, KeyRound, MessageCircle, Send, Smartphone, UserRound } from "lucide-react";
import { Tip } from "@/components/Tip";
import { Ext, Guide, Steps } from "@/components/Guide";
import { AiKeyRow, DataKeyRow } from "./KeyRows";
import { WhatsAppSection, whatsAppMeta } from "./WhatsAppSection";
import { MobileApp } from "@/components/InstallApp";
import { Knowledge, type KnowledgeRow } from "./Knowledge";
import { LogOptionsEditor } from "./LogOptionsEditor";
import type { LogOptions } from "@/lib/log-options";
import { listKnowledge } from "@/lib/knowledge";
import { trackedTabs } from "@/lib/leads";
import type { WorkspaceSettings } from "@/lib/workspace-settings";
import { outreachDefaultsAction, saveRolesAction, workspaceProfileAction } from "./actions";
import { DATA_PROVIDERS, DATA_PROVIDER_IDS } from "@/lib/datakeys";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

const ZONES = (() => { try { return Intl.supportedValuesOf("timeZone"); } catch { return ["UTC", "Asia/Karachi", "Asia/Dubai", "Europe/London", "America/New_York"]; } })();

/** A number with its unit inside the box, and an optional hint behind an (i). */
function N({ name, label, value, unit, tip }: { name: string; label: string; value: number; unit: string; tip?: string }) {
  return (
    <div className="field">
      <span><label htmlFor={`s-${name}`}>{label}</label>{tip && <Tip label={`About ${label}`}>{tip}</Tip>}</span>
      <span className="unit"><input id={`s-${name}`} type="number" name={name} defaultValue={value} min={0} step="any" required /><em>{unit}</em></span>
    </div>
  );
}

/** Decrypts only to show the first and last characters. Unreadable keys show their last 4. */
function masked(k: { encryptedKey: string; last4: string } | undefined) {
  if (!k) return null;
  try { return maskKey(decryptSecret(k.encryptedKey)); } catch { return `••••${k.last4}`; }
}

export default async function SettingsPage() {
  const c = await requireCtx();
  const mgr = canManage(c);
  const admin = c.role === "admin";
  const [[w], keys, used, [acct]] = await Promise.all([
    loadPlatformConfig().then(() => db.select().from(schema.workspace).where(eq(schema.workspace.id, c.workspaceId))),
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


  const aiSaved = AI_PROVIDERS.filter((p) => keys.some((k) => k.provider === p));
  const dataSaved = DATA_PROVIDER_IDS.filter((p) => keys.some((k) => k.provider === p));

  const [kb, tabs] = await Promise.all([listKnowledge(c.workspaceId), c.kind === "client" ? trackedTabs(c) : Promise.resolve([])]);
  const kbRows: KnowledgeRow[] = kb.map((k) => ({ ...k, createdAt: k.createdAt.toISOString() }));
  const roles = rolePrefsOf(ws, c.memberId);
  const lo = (ws.logOptions ?? {}) as Partial<LogOptions>;
  const logOpts: LogOptions = { channels: Array.isArray(lo.channels) ? lo.channels : [], results: Array.isArray(lo.results) ? lo.results : [], hidden: Array.isArray(lo.hidden) ? lo.hidden : [] };
  const roleCount = roles.roles.length + roles.custom.length;
  const channel = OUTREACH_CHANNELS.find((x) => x === ws.outreachChannel) ?? "email";
  const wa = c.kind === "client" ? await whatsAppMeta(c) : null;
  const ic = (I: typeof Bell) => <I size={17} />;

  const items: TileItem[] = [
    { id: "workspace", title: "Workspace & knowledge", meta: kb.length ? `${kb.length} knowledge source${kb.length === 1 ? "" : "s"}` : (ws.services ?? []).length ? `Sells: ${(ws.services ?? []).slice(0, 3).join(", ")}` : "Add what you sell", tone: kb.length || (ws.services ?? []).length ? undefined : "warn", icon: ic(Building2), content: (
      <>
        <ActionForm action={workspaceProfileAction} className="panel">
          <fieldset disabled={!admin} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
            <div className="fbar fbar-lt">
              <label className="field"><span>Workspace name</span><input type="text" name="name" defaultValue={w.name} maxLength={80} required /></label>
              <div className="field"><span><label htmlFor="s-services">What you sell</label><Tip label="About what you sell">Comma separated. Discover uses these to score how well a hiring company fits you, and AI drafts mention them.</Tip></span>
                <input id="s-services" type="text" name="services" defaultValue={(ws.services ?? []).join(", ")} placeholder="community management, KOL marketing, design" maxLength={1000} />
              </div>
              {admin && <div className="fit"><Submit>Save workspace</Submit></div>}
            </div>
            <div className="set-row"><div className="title-tip">WhatsApp drafts and milestones<Tip>AI follow-up drafts, the WhatsApp send flow and activation milestones on each lead.</Tip></div><label className="sw"><input type="checkbox" name="milestones" defaultChecked={Boolean(ws.milestones)} /><i></i></label></div>
            {!admin && <p className="sub">Only the workspace admin can change these.</p>}
          </fieldset>
        </ActionForm>
        {ws.milestones && (
          <div className="set-row"><div className="title-tip">Offer facts<Tip>The terms follow-up messages may mention, with their source and end date.{w.timezone !== "Asia/Karachi" ? ` Follow-ups are timed in ${w.timezone.replace(/_/g, " ")}.` : ""}</Tip></div><Link className="chip" href="/settings/offer">Open offer facts</Link></div>
        )}
        <div className="kb-head" id="knowledge">
          <h3>Knowledge</h3>
          <Guide what="What the AI reads before it writes any draft." label="How knowledge works"><Steps items={[
            <>Add anything about you and your offer: your <b>website</b>, <b>social profiles</b> (X, LinkedIn, YouTube, Telegram), a <b>pitch deck or brochure</b> (PDF), your <b>CV</b>, price lists, FAQs, or a few lines of text.</>,
            <>Links are read once when you add them (use the refresh button to read again). Many social sites show little text to a server: add a short description with those.</>,
            <>Only the text is kept; uploaded files are not stored. Up to 60 sources, 4 MB per file.</>,
            <><b>Use for leads in</b> limits a source to one Google Sheets tab, so each campaign or product gets its own facts. <b>Use in</b> limits it to first outreach, follow-ups or job applications.</>,
            <>Drafts use the sources for the lead&apos;s own tab first, then the ones for every lead. The AI keys in <a href="#keys">AI keys</a> do the writing.</>,
          ]} /></Guide>
        </div>
        <Knowledge items={kbRows} tabs={tabs.filter((t) => t.state !== "off").map((t) => ({ key: t.key, title: t.title }))} canEdit={mgr} />
      </>
    ) },
    { id: "roles", title: "Roles you want", meta: roleCount ? [...roles.roles.map(roleLabel), ...roles.custom].slice(0, 3).join(", ") + (roleCount > 3 ? ` +${roleCount - 3}` : "") : "All roles", icon: ic(Briefcase), content: (
      <ActionForm action={saveRolesAction} className="panel">
        <Guide what="Discover and Jobs show these roles first." label="How roles work"><Steps items={[
          <>Your own choice; teammates pick their own.</>,
          <>Each role matches job titles with its words (hover a role to see them). Add your own words for anything missing.</>,
          <>Discover and Jobs both have &ldquo;Show every role&rdquo; when you need it.</>,
        ]} /></Guide>
        <RoleGrid selected={roles.roles} words={roles.custom.join(", ")} />
        <div className="acts"><Submit>Save my roles</Submit><Link className="chip" href="/discover">Open Discover</Link></div>
      </ActionForm>
    ) },
    { id: "outreach", title: "Outreach", meta: `Starts on ${OUTREACH_LABEL[channel]}`, icon: ic(Send), content: (
      <ActionForm action={outreachDefaultsAction} className="set-row">
        <div className="title-tip">Default channel for AI drafts<Tip>Email drafts get a subject line; WhatsApp and Telegram drafts stay short. You can switch on each draft.</Tip></div>
        <div className="acts">
          <select name="channel" defaultValue={channel} aria-label="Default channel" disabled={!mgr}>{OUTREACH_CHANNELS.map((x) => <option key={x} value={x}>{OUTREACH_LABEL[x]}</option>)}</select>
          {mgr && <Submit className="chip">Save</Submit>}
        </div>
      </ActionForm>
    ) },
    { id: "keys", title: "AI keys", meta: aiSaved.length ? `${aiSaved.map((p) => PROVIDER_LABEL[p]).join(", ")} connected` : hasPlatform ? "Shared allowance" : "None connected", tone: aiSaved.length ? "ok" : hasPlatform ? undefined : "warn", icon: ic(KeyRound), content: (
      <>
        <Guide what={aiSaved.length ? "Your own key is used first, with no daily limit." : hasPlatform ? `Shared allowance: ${Math.max(0, limit - used)} of ${limit} requests left today.` : "Add a key to use AI drafts and writing tools."} label="About AI keys"><Steps items={[
          <>Get a key from <Ext href="https://console.anthropic.com/settings/keys">Anthropic</Ext>, <Ext href="https://platform.openai.com/api-keys">OpenAI</Ext>, <Ext href="https://aistudio.google.com/apikey">Google AI Studio</Ext> or <Ext href="https://openrouter.ai/keys">OpenRouter</Ext>, and paste it in its row. It is tested before it is saved.</>,
          <>Your own key is used first, with no daily limit. Without one, the shared allowance resets at midnight UTC.</>,
          <>Keys are encrypted; only their first and last characters are shown.</>,
        ]} /></Guide>
        {!encryptionReady() && <p className="note-warn">This server has no TOKEN_ENCRYPTION_KEY, so keys cannot be saved.</p>}
        <div className="key-list">
          {AI_PROVIDERS.map((p) => {
            const k = keys.find((x) => x.provider === p);
            return <AiKeyRow key={p} provider={p} label={PROVIDER_LABEL[p]} masked={mgr ? masked(k) : k ? `••••${k.last4}` : null} model={k?.model ?? null}
              defaultModel={DEFAULT_MODEL[p]} keyUrl={KEY_URL[p]} canEdit={mgr} />;
          })}
        </div>
      </>
    ) },
    { id: "data-keys", title: "Data keys", meta: dataSaved.length ? `${dataSaved.length} of ${DATA_PROVIDER_IDS.length} connected` : "Optional", tone: dataSaved.length ? "ok" : undefined, icon: ic(Database), content: (
      <>
        <Guide what="Optional paid sources for Discover and contacts." label="About data keys"><Steps items={[
          <>Each key uses your own credits with that provider. Leave them empty to use only the free sources.</>,
          <>Each row links to where you get its key.</>,
        ]} /></Guide>
        <div className="data-list">
          {DATA_PROVIDER_IDS.map((p) => {
            const k = keys.find((x) => x.provider === p);
            const d = DATA_PROVIDERS[p];
            return <DataKeyRow key={p} provider={p} label={d.label} use={d.use} hint={d.hint} url={d.url} masked={mgr ? masked(k) : k ? `••••${k.last4}` : null} canEdit={mgr} />;
          })}
        </div>
      </>
    ) },
    ...(wa ? [{ id: "whatsapp", title: "WhatsApp", meta: wa.text, tone: wa.tone, icon: ic(MessageCircle), content: <WhatsAppSection c={c} /> } satisfies TileItem] : []),
    { id: "account", title: "Your account", meta: c.email, icon: ic(UserRound), content: (
      <>
        <AccountSecurity email={c.email} hasPassword={Boolean(acct)} />
        <div className="set-row"><div className="title-tip">How records open<Tip>Your own choice, remembered in this browser.</Tip></div><LeadViewToggle /></div>
      </>
    ) },
    { id: "mobile-app", title: "Mobile app", meta: "Install on your phone", icon: ic(Smartphone), content: <MobileApp /> },
  ];

  if (mgr) {
    items.push({ id: "schedule", title: "Follow-up schedule", meta: `First contact ${s.firstContactMin} min · ${s.h24}/${s.h48}/${s.hFinal} h`, icon: ic(CalendarClock), content: (
      <ActionForm action={settingsAction} className="fold-stack">
        <fieldset disabled={!admin} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 14 }}>
          <div className="sched-block">
            <h3>When follow-ups are due <Tip label="About the schedule">Counted from the first recorded contact.</Tip></h3>
            <div className="num-grid">
              <N name="firstContactMin" label="First contact due" value={s.firstContactMin} unit="min" tip="Minutes after the lead is assigned." />
              <N name="h24" label="First follow-up" value={s.h24} unit="h" tip="Hours after first contact." />
              <N name="h48" label="Second follow-up" value={s.h48} unit="h" tip="Hours after first contact." />
              <N name="hFinal" label="Final follow-up" value={s.hFinal} unit="h" tip="Hours after first contact." />
              <N name="minGapMin" label="Never sooner than" value={s.minGapMin} unit="min" tip="Minutes from now. Stops follow-ups landing back to back." />
            </div>
          </div>
          <div className="sched-block" id="escalation">
            <h3>Unanswered attempts and escalation <Tip label="About escalation">Records are never closed automatically.</Tip></h3>
            <div className="num-grid">
              <N name="retryNoAnswerMin" label="Retry after no answer" value={s.retryNoAnswerMin} unit="min" />
              <N name="maxNoAnswer" label="Move on after" value={s.maxNoAnswer} unit="tries" tip="Unanswered attempts before the sequence moves to the next step." />
              <N name="escalateAfterMin" label="Escalate when overdue by" value={s.escalateAfterMin} unit="min" tip="Managers get an alert." />
              <N name="advanceReminderMin" label="Advance reminder" value={s.advanceReminderMin} unit="min" tip="Minutes before a follow-up is due. 0 turns it off." />
              {ws.milestones ? <N name="dailyNewLimit" label="Daily new-contact warning" value={s.dailyNewLimit} unit="people" tip="Per team member. Protects your WhatsApp number." />
                : <input type="hidden" name="dailyNewLimit" value={s.dailyNewLimit} />}
            </div>
          </div>
          <div className="sched-block" id="time">
            <h3>Time and quiet hours</h3>
            <div className="num-grid">
              <div className="field"><span><label htmlFor="s-tz">Workspace time zone</label><Tip label="About the time zone">Used for “today”, “yesterday” and daily counts.</Tip></span><select id="s-tz" name="timezone" defaultValue={w.timezone}>{ZONES.map((z) => <option key={z}>{z}</option>)}</select></div>
              <label className="field"><span>Quiet from</span><input type="time" name="quietStart" defaultValue={s.quiet.start} /></label>
              <label className="field"><span>Quiet until</span><input type="time" name="quietEnd" defaultValue={s.quiet.end} /></label>
            </div>
            <div className="set-row"><div>Quiet hours<small>No external messages in this window. In-app alerts still appear.</small></div><label className="sw"><input type="checkbox" name="quietEnabled" defaultChecked={s.quiet.enabled} /><i></i></label></div>
          </div>
          {admin && <div><Submit>Save schedule</Submit></div>}
        </fieldset>
      </ActionForm>
    ) });
    items.push({ id: "log-options", title: "Log results", meta: "Channels and results", icon: ic(ClipboardCheck), content: (
      <>
        <Guide what="What Log result offers for each channel." label="How results work"><Steps items={[
          <>Each channel (Call, WhatsApp, Email…) offers its own results, so a call can be &ldquo;Busy&rdquo; and a WhatsApp &ldquo;Seen, no reply&rdquo;.</>,
          <>Every result counts as one of the follow-up outcomes. That decides what happens next: a retry, a call-back time, or closing the lead.</>,
          <>Removing a built-in option hides it; Restore the defaults brings them back. You can also edit them from the Log result sheet.</>,
          <>Past entries keep the words they were saved with.</>,
        ]} /></Guide>
        <LogOptionsEditor initial={logOpts} canEdit={mgr} />
      </>
    ) });
    items.push({ id: "delivery", title: "Reminder delivery", meta: ext.length ? "In-app and webhook" : "In-app only", icon: ic(Bell), content: (
      <dl className="kv" style={{ gridTemplateColumns: "190px 1fr" }}>
        <dt>In-app alerts</dt><dd><span className="pill ok">Active</span> Shown under Alerts.</dd>
        <dt>External channel</dt><dd>{ext.length ? <span className="pill ok">Webhook configured</span> : <span className="pill mute">Not configured</span>} {ext.length ? "Queued messages are sent to your webhook with retries." : c.platformRole === "admin" ? <>Forward reminders to WhatsApp, email or push from <Link href="/admin#cfg-webhook">Admin &gt; Reminder webhook</Link>.</> : "The platform operator can set a webhook to forward reminders to WhatsApp, email or push."}</dd>
        <dt>Last background pass</dt><dd>{lastSweep ? new Date(lastSweep).toLocaleString([], { timeZone: c.tz }) : "Never"}</dd>
      </dl>
    ) });
  }

  return (
    <>
      <header className="top"><div><h1>Settings</h1><p>{c.workspaceName}</p></div></header>
      <Tiles id="settings" label="Settings sections" items={items} />
    </>
  );
}
