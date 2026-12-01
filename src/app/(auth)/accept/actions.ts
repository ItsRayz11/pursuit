"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { findInvite } from "@/lib/auth";
import { WS_COOKIE, getSession } from "@/lib/session";

/** An existing, signed-in user accepts an invitation addressed to their email and lands in that workspace. */
export async function acceptInviteAction(token: string): Promise<{ error?: string }> {
  const s = await getSession();
  if (!s) return { error: "Sign in first." };
  const inv = await findInvite(s.user.email, token);
  if (!inv) return { error: "This invitation is not for this account, or it expired." };
  await dbTx.transaction(async (tx) => {
    const [claimed] = await tx.update(schema.invite).set({ acceptedAt: new Date() })
      .where(and(eq(schema.invite.id, inv.id), isNull(schema.invite.acceptedAt))).returning();
    if (!claimed) return;
    const [existing] = await tx.select({ id: schema.workspaceMember.id }).from(schema.workspaceMember)
      .where(and(eq(schema.workspaceMember.workspaceId, inv.workspaceId), eq(schema.workspaceMember.userId, s.user.id)));
    if (existing) {
      await tx.update(schema.workspaceMember).set({ active: true, role: inv.role, deactivatedAt: null }).where(eq(schema.workspaceMember.id, existing.id));
    } else {
      await tx.insert(schema.workspaceMember).values({ workspaceId: inv.workspaceId, userId: s.user.id, role: inv.role, displayName: inv.displayName || s.user.name });
    }
    await tx.insert(schema.auditLog).values({ workspaceId: inv.workspaceId, actorId: s.user.id, action: "invite.accepted", entity: "invite", entityId: inv.id, data: sql`'{}'::jsonb` });
  });
  (await cookies()).set(WS_COOKIE, inv.workspaceId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 31536000 });
  redirect("/");
}
