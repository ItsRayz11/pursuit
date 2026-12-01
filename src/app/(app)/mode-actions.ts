"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { MODE_COOKIE, WS_COOKIE, getSession, type Mode } from "@/lib/session";

const YEAR = 60 * 60 * 24 * 365;
const cookieOpts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: YEAR };

/** Switches between Find work and Find clients, then opens that mode's Today page. */
export async function setModeAction(mode: Mode) {
  if (mode !== "work" && mode !== "clients") return;
  (await cookies()).set(MODE_COOKIE, mode, cookieOpts);
  redirect("/");
}

/** Makes another workspace the active one, only if the signed-in user is an active member of it. */
export async function switchWorkspaceAction(workspaceId: string) {
  const s = await getSession();
  if (!s || !/^[0-9a-f-]{36}$/i.test(workspaceId)) return;
  const [m] = await db.select({ id: schema.workspaceMember.id }).from(schema.workspaceMember)
    .where(and(eq(schema.workspaceMember.userId, s.user.id), eq(schema.workspaceMember.workspaceId, workspaceId), eq(schema.workspaceMember.active, true)));
  if (!m) return;
  (await cookies()).set(WS_COOKIE, workspaceId, cookieOpts);
  redirect("/");
}
