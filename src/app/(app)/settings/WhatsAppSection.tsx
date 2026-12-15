import Link from "next/link";
import { settingSource } from "@/lib/platform-config";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Ctx } from "@/lib/session";
import { ActionForm, Submit } from "@/components/ActionForm";
import { CopyButton } from "@/components/CopyButton";
import { Tip } from "@/components/Tip";
import { connectWhatsAppAction, disconnectWhatsAppAction, refreshTemplatesAction, waCapAction, waSendAction } from "./whatsapp-actions";
import { workspaceSettings } from "@/lib/workspace-settings";
import { DEFAULT_DAILY_CAP, sendingOn } from "@/lib/whatsapp/send";
import { MetaSignup } from "./MetaSignup";
import { WaTargetSetting } from "./WaTargetSetting";
import { metaReady } from "@/lib/whatsapp/meta";

const appUrl = () => (process.env.BETTER_AUTH_URL || "https://pursuit-orcin.vercel.app").replace(/\/$/, "");

/** The short state shown on the WhatsApp box in Settings. */
export async function whatsAppMeta(c: Ctx): Promise<{ text: string; tone: "ok" | "mute" | "warn" }> {
  const rows = await db.select({ status: schema.waNumber.status }).from(schema.waNumber).where(eq(schema.waNumber.workspaceId, c.workspaceId));
  const live = rows.filter((r) => r.status === "connected").length;
  if (live) return { text: `${live} number${live > 1 ? "s" : ""} connected`, tone: "ok" };
  if (!metaReady() && !rows.length) return { text: "Manual sending (free)", tone: "ok" };
  return { text: metaReady() ? "Not connected" : "Server setup needed", tone: process.env.WHATSAPP_APP_SECRET ? "mute" : "warn" };
}

/** Free and within WhatsApp's rules: Pursuit writes the message and says who is due; the person sends it from their own WhatsApp. */
function Manual() {
  return (
    <>
      <p className="sub title-tip"><b>Manual sending (free).</b> You send from your own WhatsApp; Pursuit writes the message and reminds you who is due.
        <Tip>Open in WhatsApp opens the chat with the message typed, and you press Send. Or copy the message and paste it. Afterwards Pursuit asks whether you sent it. When someone answers, press They replied on the lead.</Tip></p>
      <WaTargetSetting />
    </>
  );
}

/** Settings > WhatsApp: the numbers whose messages Pursuit receives from Meta, and how to connect one. */
export async function WhatsAppSection({ c }: { c: Ctx }) {
  const admin = c.role === "admin";
  const [numbers, members] = await Promise.all([
    db.select({ n: schema.waNumber, who: schema.workspaceMember.displayName }).from(schema.waNumber)
      .leftJoin(schema.workspaceMember, eq(schema.workspaceMember.id, schema.waNumber.memberId))
      .where(eq(schema.waNumber.workspaceId, c.workspaceId)).orderBy(desc(schema.waNumber.connectedAt)),
    admin ? db.select({ id: schema.workspaceMember.id, name: schema.workspaceMember.displayName }).from(schema.workspaceMember)
      .where(and(eq(schema.workspaceMember.workspaceId, c.workspaceId), eq(schema.workspaceMember.active, true))) : [],
  ]);
  const live = numbers.filter((r) => r.n.status === "connected");
  const ws = await workspaceSettings(c.workspaceId);
  const paid = sendingOn(ws);
  const capSet = Number(ws.waDailyCap);
  const cap = Number.isFinite(capSet) && capSet >= 0 ? capSet : DEFAULT_DAILY_CAP;
  const ready = metaReady();
  // Without the Meta setup, and with no number left from it, only the free manual way shows.
  if (!ready && numbers.length === 0) return <Manual />;
  const hook = `${appUrl()}/api/whatsapp/webhook`;
  // Meta's signup button needs the app and its Embedded Signup configuration; without them only the manual form shows.
  // Both must be host env values: the page's security policy (proxy.ts) allows Meta's SDK only when it sees them.
  const signup = settingSource("WHATSAPP_APP_ID") === "host" && process.env.WHATSAPP_CONFIG_ID
    ? { appId: process.env.WHATSAPP_APP_ID ?? "", configId: process.env.WHATSAPP_CONFIG_ID, version: process.env.WHATSAPP_GRAPH_VERSION || "v27.0" } : null;
  return (
    <>
      <WaTargetSetting />
      <p className="sub title-tip">Messages with leads arrive on their lead by themselves, and messages you send from the phone are recorded.
        <Tip>Uses Meta&apos;s official WhatsApp Business Platform. Your number stays on the WhatsApp Business app. Messages with people who are not leads are not kept.</Tip></p>
      <div className="wa-cost">
        <span className="pill ok">Free</span><span>Receiving messages, recording what you send from the phone, importing chat history, and Open in WhatsApp (you press Send on the phone).</span>
        <span className="pill warn">Paid by Meta</span><span>Only &ldquo;Send from Pursuit&rdquo; (Send now and templates), which stays off unless an admin turns it on. <a href="https://developers.facebook.com/docs/whatsapp/pricing" target="_blank" rel="noreferrer">Meta&apos;s prices</a></span>
      </div>
      {numbers.length > 0 && (
        <ul className="wa-numbers">{numbers.map(({ n, who }) => (
          <li key={n.id} className="key-saved">
            <b>{n.display ?? `Number ID ${n.phoneNumberId}`}</b>
            <span className="sub">{who ?? "Removed teammate"}</span>
            <span className={`pill ${n.status === "connected" ? "ok" : "mute"}`}>{n.status === "connected" ? "Connected" : "Disconnected"}</span>
            {paid && n.status === "connected" && (c.role === "admin" || c.role === "manager") && (
              <ActionForm action={refreshTemplatesAction}><input type="hidden" name="id" value={n.id} />
                <Submit className="chip sm" pendingText="Checking">{Array.isArray(n.templates) ? `Templates: ${(n.templates as unknown[]).length}` : "Get templates"}</Submit></ActionForm>
            )}
            {admin && n.status === "connected" && (
              <ActionForm action={disconnectWhatsAppAction}><input type="hidden" name="id" value={n.id} /><Submit className="chip sm" pendingText="Working">Disconnect</Submit></ActionForm>
            )}
          </li>))}</ul>
      )}
      {admin && live.length > 0 && (
        <ActionForm action={waSendAction} className="set-row">
          <div>Send from Pursuit: {paid ? "On" : "Off"}<small>{paid
            ? "Send now and templates go through Meta, which bills every message. Turn off to keep WhatsApp free."
            : "Free: you send by hand with Open in WhatsApp. Replies still arrive here. Turning this on adds Send now, which Meta bills per message."}</small></div>
          <div className="acts"><input type="hidden" name="on" value={paid ? "0" : "1"} /><Submit className="chip">{paid ? "Turn off" : "Turn on"}</Submit></div>
        </ActionForm>
      )}
      {admin && paid && live.length > 0 && (
        <ActionForm action={waCapAction} className="set-row">
          <div>Messages from Pursuit, per person per day<small>Meta bills each message sent from Pursuit. Open in WhatsApp stays free and has no limit here.</small></div>
          <div className="acts"><input type="number" name="cap" aria-label="Daily limit" min={0} max={1000} defaultValue={cap} style={{ width: 90 }} /><Submit className="chip">Save</Submit></div>
        </ActionForm>
      )}
      {admin && (
        <details className="reveal" open={numbers.length === 0}>
          <summary>Connect a number</summary>
          {signup && <MetaSignup appId={signup.appId} configId={signup.configId} version={signup.version} members={members} me={c.memberId} />}
          {signup && <p className="sub">Or enter the IDs by hand:</p>}
          {!ready && <p className="warn-line">The server needs the Meta app secret and a verify token before Meta can deliver messages here.
            {c.platformRole === "admin" ? <> Add them under <Link href="/admin#cfg-whatsapp">Admin &gt; WhatsApp (Meta app)</Link>.</> : " Ask the platform admin to add them under Admin > WhatsApp."}
            <Tip label="Where to find these">App secret: developers.facebook.com &gt; your app &gt; App settings &gt; Basic &gt; App secret (Show). Verify token: any long random text you choose; paste the same text in Meta under WhatsApp &gt; Configuration &gt; Webhook &gt; Verify token.</Tip></p>}
          <div className="set-row"><div>Webhook address for Meta<small>In your Meta app: WhatsApp &gt; Configuration. Subscribe to messages, smb_message_echoes, history and account_update.</small></div>
            <div className="acts"><code className="num">{hook}</code><CopyButton text={hook} /></div></div>
          <ActionForm action={connectWhatsAppAction} className="fbar fbar-lt" resetOnOk>
            <label className="field"><span>Phone number ID</span><input type="text" name="phoneNumberId" inputMode="numeric" required placeholder="From WhatsApp > API setup" /></label>
            <label className="field"><span>Business account ID</span><input type="text" name="wabaId" inputMode="numeric" placeholder="WABA ID, for templates" /></label>
            <label className="field"><span>Shown as</span><input type="text" name="display" maxLength={30} placeholder="Taken from Meta if empty" /></label>
            <label className="field"><span>Whose phone</span><select name="memberId" defaultValue={c.memberId} required>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label className="field"><span>Access token</span><input name="token" type="password" autoComplete="new-password" placeholder="From WhatsApp > API setup" data-1p-ignore data-lpignore="true" /></label>
            <div className="fit"><Submit className="btn">Connect</Submit></div>
          </ActionForm>
        </details>
      )}
    </>
  );
}
