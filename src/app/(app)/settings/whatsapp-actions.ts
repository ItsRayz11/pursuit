"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { encryptSecret, encryptionReady } from "@/lib/crypto";
import type { Res } from "./actions";

const N = schema.waNumber;
const digits = (max: number) => z.string().trim().regex(/^\d{5,30}$/, "Use the number ID Meta shows: digits only.").max(max);

/**
 * Links a WhatsApp number from Meta (the Phone number ID on the app's WhatsApp > API setup page) to a teammate.
 * After this, Meta's webhook events for that number land on the matching leads. Admins only.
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
  const [taken] = await db.select({ ws: N.workspaceId }).from(N).where(eq(N.phoneNumberId, p.data.phoneNumberId));
  if (taken && taken.ws !== c.workspaceId) return { error: "This number is connected to another workspace." };
  if (p.data.token && !encryptionReady()) return { error: "Token storage is not set up on this server (TOKEN_ENCRYPTION_KEY). Leave the token empty for now." };
  const row = {
    workspaceId: c.workspaceId, memberId: m.id, phoneNumberId: p.data.phoneNumberId, wabaId: p.data.wabaId || null,
    display: p.data.display || null, status: "connected", connectedAt: new Date(), disconnectedAt: null,
    ...(p.data.token ? { tokenEnc: encryptSecret(p.data.token) } : {}),
  };
  await db.insert(N).values(row).onConflictDoUpdate({ target: N.phoneNumberId, set: row });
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
