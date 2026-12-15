"use server";
import { revalidatePath } from "next/cache";
import { and, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireCtx, type Ctx } from "@/lib/session";
import { decryptSecret, encryptSecret, encryptionReady } from "@/lib/crypto";
import { checkNumber, exchangeCode, listTemplates, startSync, subscribeApp } from "@/lib/whatsapp/graph";
import type { Res } from "./actions";

const N = schema.waNumber;
const digits = z.string().trim().regex(/^\d{5,30}$/, "Use the number ID Meta shows: digits only.");

async function memberOf(c: Ctx, memberId: string) {
  const [m] = await db.select({ id: schema.workspaceMember.id }).from(schema.workspaceMember)
    .where(and(eq(schema.workspaceMember.id, memberId), eq(schema.workspaceMember.workspaceId, c.workspaceId)));
  return m ?? null;
}

/**
 * Saves a number once Meta has confirmed it for the token, so nobody can claim another business's number ID.
 * A conflict updates this workspace's own row, or takes over a number another workspace disconnected (Meta has just
 * confirmed this token controls it); a number connected elsewhere is never moved.
 */
async function saveNumber(c: Ctx, i: { phoneNumberId: string; wabaId: string | null; display: string | null; memberId: string; token: string }): Promise<Res> {
  const [taken] = await db.select({ ws: N.workspaceId, status: N.status }).from(N).where(eq(N.phoneNumberId, i.phoneNumberId));
  if (taken && taken.ws !== c.workspaceId && taken.status === "connected") return { error: "This number is connected to another workspace." };
  const check = await checkNumber(i.phoneNumberId, i.token);
  if (!check.ok) return { error: check.error };
  const row = {
    workspaceId: c.workspaceId, memberId: i.memberId, phoneNumberId: i.phoneNumberId, wabaId: i.wabaId,
    display: i.display || check.display, status: "connected", connectedAt: new Date(), disconnectedAt: null, tokenEnc: encryptSecret(i.token),
  };
  await db.insert(N).values(row).onConflictDoUpdate({ target: N.phoneNumberId, set: row, setWhere: or(eq(N.workspaceId, c.workspaceId), ne(N.status, "connected")) });
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "whatsapp.connect", entity: "wa_number", data: { phoneNumberId: i.phoneNumberId } });
  return { ok: true };
}

const guard = (c: Ctx): string | null =>
  c.role !== "admin" ? "Only the workspace admin can connect WhatsApp." : !encryptionReady() ? "Token storage is not set up on this server (TOKEN_ENCRYPTION_KEY)." : null;

/** Links a number by hand: the Phone number ID and access token from the Meta app's WhatsApp > API setup page. */
export async function connectWhatsAppAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  const no = guard(c); if (no) return { error: no };
  const p = z.object({
    phoneNumberId: digits, wabaId: digits.or(z.literal("")).optional(),
    display: z.string().trim().max(30).optional(), memberId: z.string().uuid("Pick whose phone this is."),
    token: z.string().trim().max(1000).optional(),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  if (!(await memberOf(c, p.data.memberId))) return { error: "Pick whose phone this is." };
  // A reconnect may reuse the token saved before, but only from this workspace's own row.
  let token = p.data.token || "";
  if (!token) {
    const [own] = await db.select({ t: N.tokenEnc }).from(N).where(and(eq(N.phoneNumberId, p.data.phoneNumberId), eq(N.workspaceId, c.workspaceId)));
    if (own?.t) { try { token = decryptSecret(own.t); } catch { token = ""; } }
  }
  if (!token) return { error: "Paste the access token from your Meta app, so Meta can confirm the number is yours." };
  const r = await saveNumber(c, { phoneNumberId: p.data.phoneNumberId, wabaId: p.data.wabaId || null, display: p.data.display || null, memberId: p.data.memberId, token });
  if (!r?.ok) return r;
  revalidatePath("/settings");
  return { ok: true, message: "Connected. New WhatsApp messages with leads will show up on their lead." };
}

/**
 * Finishes Meta's "Connect with WhatsApp" signup (coexistence: the number stays on the phone app). Turns the code into
 * the business token, subscribes this app to the account's events, then asks Meta for the past chats. Meta allows that
 * once per signup and only within 24 hours, which is why it happens here and not later.
 */
export async function embeddedSignupAction(i: { code: string; phoneNumberId: string; wabaId: string; phoneOf: string }): Promise<Res & { history?: boolean }> {
  const c = await requireCtx();
  const no = guard(c); if (no) return { error: no };
  const p = z.object({ code: z.string().min(10).max(2000), phoneNumberId: digits, wabaId: digits, phoneOf: z.string().uuid() }).safeParse(i);
  if (!p.success) return { error: "Meta did not return the number. Run the signup again." };
  if (!(await memberOf(c, p.data.phoneOf))) return { error: "Pick whose phone this is." };
  const t = await exchangeCode(p.data.code);
  if (!t.ok) return { error: t.error };
  const sub = await subscribeApp(p.data.wabaId, t.token);
  if (!sub.ok) return { error: `Meta did not subscribe Pursuit to this account: ${sub.error}` };
  const r = await saveNumber(c, { phoneNumberId: p.data.phoneNumberId, wabaId: p.data.wabaId, display: null, memberId: p.data.phoneOf, token: t.token });
  if (!r?.ok) return r ?? { error: "Could not save the number." };
  const [contacts, history] = await Promise.all([startSync(p.data.phoneNumberId, t.token, "smb_app_state_sync"), startSync(p.data.phoneNumberId, t.token, "history")]);
  if (!history.ok || !contacts.ok) console.error("whatsapp sync", `history ${history.ok ? "ok" : `${history.code ?? ""} ${history.error}`}`, `contacts ${contacts.ok ? "ok" : `${contacts.code ?? ""} ${contacts.error}`}`);
  revalidatePath("/settings");
  return { ok: true, history: history.ok, message: history.ok ? "Connected. Past chats with leads are being imported."
    : `Connected. Meta did not start the chat import (${history.error}), so only new messages will show. Meta allows the import only in the first 24 hours after signup.` };
}

/** Copies the approved templates from Meta, so sending outside the 24 hours never waits on Meta while a page loads. */
export async function refreshTemplatesAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin" && c.role !== "manager") return { error: "Only admins and managers can refresh templates." };
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { error: "Invalid request." };
  const [n] = await db.select().from(N).where(and(eq(N.id, id.data), eq(N.workspaceId, c.workspaceId)));
  if (!n?.tokenEnc || !n.wabaId) return { error: "This number needs its business account ID (WABA ID) and token. Connect it again with both." };
  let token: string;
  try { token = decryptSecret(n.tokenEnc); } catch { return { error: "The saved token cannot be read. Connect the number again." }; }
  const r = await listTemplates(n.wabaId, token);
  if (!r.ok) return { error: r.error };
  await db.update(N).set({ templates: r.templates, templatesAt: new Date() }).where(eq(N.id, n.id));
  revalidatePath("/", "layout");
  return { ok: true, message: r.templates.length ? `${r.templates.length} approved template${r.templates.length > 1 ? "s" : ""}.` : "No approved templates yet. Create one in WhatsApp Manager." };
}

/** Stops using a number. Messages already stored stay on their leads. */
export async function disconnectWhatsAppAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin") return { error: "Only the workspace admin can disconnect WhatsApp." };
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { error: "Invalid request." };
  await db.update(N).set({ status: "disconnected", disconnectedAt: new Date(), tokenEnc: null }).where(and(eq(N.id, id.data), eq(N.workspaceId, c.workspaceId)));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "whatsapp.disconnect", entity: "wa_number", data: {} });
  revalidatePath("/settings");
  return { ok: true, message: "Disconnected." };
}

/** Turns paid sending through Meta on or off for the whole workspace. Off by default. */
export async function waSendAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin") return { error: "Only the workspace admin can change this." };
  const on = fd.get("on") === "1";
  await db.update(schema.workspace).set({ settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ waSendFromPursuit: on })}::jsonb` })
    .where(eq(schema.workspace.id, c.workspaceId));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: on ? "whatsapp.send_on" : "whatsapp.send_off", entity: "workspace", data: {} });
  revalidatePath("/", "layout");
  return { ok: true, message: on ? "Sending from Pursuit is on. Meta bills each message." : "Sending from Pursuit is off. Open in WhatsApp stays free." };
}

/** How many messages one teammate may send from Pursuit in a day. Meta bills each one, so this caps the bill. */
export async function waCapAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin") return { error: "Only the workspace admin can change this." };
  const p = z.coerce.number().int().min(0).max(1000).safeParse(fd.get("cap"));
  if (!p.success) return { error: "Use a whole number from 0 to 1,000." };
  await db.update(schema.workspace).set({ settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ waDailyCap: p.data })}::jsonb` })
    .where(eq(schema.workspace.id, c.workspaceId));
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved." };
}
