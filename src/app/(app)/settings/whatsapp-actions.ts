"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { decryptSecret, encryptSecret, encryptionReady } from "@/lib/crypto";
import { checkNumber } from "@/lib/whatsapp/graph";
import type { Res } from "./actions";

const N = schema.waNumber;
const digits = (max: number) => z.string().trim().regex(/^\d{5,30}$/, "Use the number ID Meta shows: digits only.").max(max);

/**
 * Links a WhatsApp number from Meta (the Phone number ID on the app's WhatsApp > API setup page) to a teammate.
 * Meta must confirm the number for the given access token first. After this, Meta's webhook events for that number land on the matching leads. Admins only.
 */
export async function connectWhatsAppAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin") return { error: "Only the workspace admin can connect WhatsApp." };
  const p = z.object({
    phoneNumberId: digits(30), wabaId: digits(30).or(z.literal("")).optional(),
    display: z.string().trim().max(30).optional(), memberId: z.string().uuid("Pick whose phone this is."),
    token: z.string().trim().max(1000).optional(),
  }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  const [m] = await db.select({ id: schema.workspaceMember.id }).from(schema.workspaceMember)
    .where(and(eq(schema.workspaceMember.id, p.data.memberId), eq(schema.workspaceMember.workspaceId, c.workspaceId)));
  if (!m) return { error: "Pick whose phone this is." };
  const [taken] = await db.select({ ws: N.workspaceId, tokenEnc: N.tokenEnc }).from(N).where(eq(N.phoneNumberId, p.data.phoneNumberId));
  if (taken && taken.ws !== c.workspaceId) return { error: "This number is connected to another workspace." };
  if (!encryptionReady()) return { error: "Token storage is not set up on this server (TOKEN_ENCRYPTION_KEY)." };
  // Proof of ownership: Meta must confirm the number for this token (a reconnect may reuse the token saved before).
  let token = p.data.token || "";
  if (!token && taken?.tokenEnc) { try { token = decryptSecret(taken.tokenEnc); } catch { token = ""; } }
  if (!token) return { error: "Paste the access token from your Meta app, so Meta can confirm the number is yours." };
  const check = await checkNumber(p.data.phoneNumberId, token);
  if (!check.ok) return { error: check.error };
  const row = {
    workspaceId: c.workspaceId, memberId: m.id, phoneNumberId: p.data.phoneNumberId, wabaId: p.data.wabaId || null,
    display: p.data.display || check.display, status: "connected", connectedAt: new Date(), disconnectedAt: null, tokenEnc: encryptSecret(token),
  };
  // A conflict can only update this workspace's own row, never move a number between workspaces.
  await db.insert(N).values(row).onConflictDoUpdate({ target: N.phoneNumberId, set: row, setWhere: eq(N.workspaceId, c.workspaceId) });
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "whatsapp.connect", entity: "wa_number", data: { phoneNumberId: p.data.phoneNumberId } });
  revalidatePath("/settings");
  return { ok: true, message: "Connected. New WhatsApp messages with leads will show up on their lead." };
}

/** Stops using a number. Messages already stored stay on their leads. */
export async function disconnectWhatsAppAction(_p: Res, fd: FormData): Promise<Res> {
  const c = await requireCtx();
  if (c.role !== "admin") return { error: "Only the workspace admin can disconnect WhatsApp." };
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { error: "Invalid request." };
  await db.update(N).set({ status: "disconnected", disconnectedAt: new Date() }).where(and(eq(N.id, id.data), eq(N.workspaceId, c.workspaceId)));
  await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "whatsapp.disconnect", entity: "wa_number", data: {} });
  revalidatePath("/settings");
  return { ok: true, message: "Disconnected." };
}
