"use server";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPlatformAdmin } from "@/lib/admin";
import { refreshSignals } from "@/lib/signals/refresh";

type Res = { ok?: boolean; message?: string; error?: string } | undefined;
const deny: Res = { error: "Not allowed." };

/** Disable or re-enable a user. Disabling also ends their sessions. An admin cannot disable themselves. */
export async function setUserDisabledAction(_p: Res, fd: FormData): Promise<Res> {
  const me = await assertPlatformAdmin();
  if (!me) return deny;
  const p = z.object({ userId: z.string().min(1).max(100), disable: z.enum(["1", "0"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  if (p.data.userId === me.userId) return { error: "You cannot disable your own account." };
  await db.update(schema.user).set({ disabledAt: p.data.disable === "1" ? new Date() : null }).where(eq(schema.user.id, p.data.userId));
  if (p.data.disable === "1") await db.delete(schema.session).where(eq(schema.session.userId, p.data.userId));
  revalidatePath("/admin");
  return { ok: true, message: p.data.disable === "1" ? "Disabled and signed out." : "Enabled." };
}

export async function setPlatformRoleAction(_p: Res, fd: FormData): Promise<Res> {
  const me = await assertPlatformAdmin();
  if (!me) return deny;
  const p = z.object({ userId: z.string().min(1).max(100), role: z.enum(["admin", "user"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  if (p.data.userId === me.userId && p.data.role === "user") return { error: "You cannot remove your own admin role." };
  await db.update(schema.user).set({ platformRole: p.data.role }).where(eq(schema.user.id, p.data.userId));
  revalidatePath("/admin");
  return { ok: true, message: p.data.role === "admin" ? "Now a platform admin." : "Admin role removed." };
}

/** Lets a workspace connect Google Sheets through the shared service account (see integrations/actions.ts). */
export async function setSheetSyncAction(_p: Res, fd: FormData): Promise<Res> {
  if (!(await assertPlatformAdmin())) return deny;
  const p = z.object({ workspaceId: z.string().uuid(), on: z.enum(["1", "0"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid request." };
  await db.update(schema.workspace).set({ settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ sheetsServiceAccount: p.data.on === "1" })}::jsonb` })
    .where(eq(schema.workspace.id, p.data.workspaceId));
  revalidatePath("/admin");
  return { ok: true, message: p.data.on === "1" ? "Sheet sync allowed." : "Sheet sync turned off." };
}

export async function runIngestAction(): Promise<Res> {
  if (!(await assertPlatformAdmin())) return deny;
  const r = await refreshSignals({ trigger: "admin", force: true });
  revalidatePath("/admin");
  if (r.skipped) return { error: "A refresh is already running." };
  return { ok: true, message: `${r.status}: ${r.stored} posts stored.` };
}
