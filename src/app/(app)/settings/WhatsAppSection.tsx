import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Ctx } from "@/lib/session";
import { Fold } from "@/components/Fold";
import { ActionForm, Submit } from "@/components/ActionForm";
import { CopyButton } from "@/components/CopyButton";
import { Tip } from "@/components/Tip";
import { connectWhatsAppAction, disconnectWhatsAppAction, refreshTemplatesAction, waCapAction, waSendAction } from "./whatsapp-actions";
import { workspaceSettings } from "@/lib/workspace-settings";
import { DEFAULT_DAILY_CAP, sendingOn } from "@/lib/whatsapp/send";
import { MetaSignup } from "./MetaSignup";

const appUrl = () => (process.env.BETTER_AUTH_URL || "https://pursuit-orcin.vercel.app").replace(/\/$/, "");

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
  const ready = Boolean(process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_VERIFY_TOKEN);
  const hook = `${appUrl()}/api/whatsapp/webhook`;
  // Meta's signup button needs the app and its Embedded Signup configuration; without them only the manual form shows.
  const signup = process.env.WHATSAPP_APP_ID && process.env.WHATSAPP_CONFIG_ID
    ? { appId: process.env.WHATSAPP_APP_ID, configId: process.env.WHATSAPP_CONFIG_ID, version: process.env.WHATSAPP_GRAPH_VERSION || "v27.0" } : null;
  return (
    <Fold id="whatsapp" title="WhatsApp" meta={live.length ? `${live.length} number${live.length > 1 ? "s" : ""} connected` : "Not connected"}>
      <p className="sub title-tip">Messages with leads arrive on their lead by themselves, and messages you send from the phone are recorded.
        <Tip>Uses Meta&apos;s official WhatsApp Business Platform. Your number stays on the WhatsApp Business app. Messages with people who are not leads are not kept.</Tip></p>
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
          {!ready && <p className="warn-line">The server is missing WHATSAPP_APP_SECRET or WHATSAPP_VERIFY_TOKEN. Add both in Vercel before Meta can send messages here.</p>}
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
    </Fold>
  );
}
