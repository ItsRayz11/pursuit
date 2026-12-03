import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { cache } from "react";
import { db, schema } from "@/db";
import { getAuth } from "@/lib/auth";
import { loadPlatformConfig } from "@/lib/platform-config";

export type Mode = "work" | "clients";
export const WS_COOKIE = "pursuit_ws";
export const MODE_COOKIE = "pursuit_mode";

export type Ctx = {
  userId: string;
  email: string;
  memberId: string;
  name: string;
  role: "admin" | "manager" | "bd" | "viewer";
  workspaceId: string;
  workspaceName: string;
  tz: string;
  mode: Mode;
  /** Which lead kind the current mode works on. */
  kind: "client" | "application";
  platformRole: "user" | "admin";
  onboarded: boolean;
};

export const getSession = cache(async () => {
  await loadPlatformConfig(); // settings saved on /admin (email, Google, feeds) reach process.env before anything reads them
  return getAuth().api.getSession({ headers: await headers() });
});

/**
 * Resolves the signed-in user to an active membership. The workspace comes from the pursuit_ws cookie when the user is
 * still an active member there, otherwise their oldest membership. Mode comes from the pursuit_mode cookie, then the
 * workspace default (set during onboarding), then "clients".
 */
export const getCtx = cache(async (): Promise<Ctx | null> => {
  const s = await getSession();
  if (!s) return null;
  const u = s.user as typeof s.user & { platformRole?: string; disabledAt?: Date | null };
  if (u.disabledAt) return null;
  const jar = await cookies();
  const wanted = jar.get(WS_COOKIE)?.value;

  const rows = await db
    .select({ m: schema.workspaceMember, w: schema.workspace })
    .from(schema.workspaceMember)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.workspaceMember.workspaceId))
    .where(and(eq(schema.workspaceMember.userId, u.id), eq(schema.workspaceMember.active, true)))
    .orderBy(asc(schema.workspaceMember.createdAt));
  const row = rows.find((r) => r.w.id === wanted) ?? rows[0];
  if (!row) return null;

  const settings = (row.w.settings ?? {}) as { mode?: Mode };
  const cm = jar.get(MODE_COOKIE)?.value;
  const mode: Mode = cm === "work" || cm === "clients" ? cm : settings.mode ?? "clients";
  return {
    userId: u.id, email: u.email, memberId: row.m.id, name: row.m.displayName, role: row.m.role,
    workspaceId: row.w.id, workspaceName: row.w.name, tz: row.w.timezone,
    mode, kind: mode === "work" ? "application" : "client",
    platformRole: u.platformRole === "admin" ? "admin" : "user",
    onboarded: Boolean(row.w.onboardedAt) || row.w.ownerUserId !== u.id,
  };
});

export async function requireCtx(): Promise<Ctx> {
  const c = await getCtx();
  if (!c) redirect("/login");
  return c;
}

/** Lists the workspaces the signed-in user can switch to. */
export async function myWorkspaces(userId: string) {
  return db.select({ id: schema.workspace.id, name: schema.workspace.name, role: schema.workspaceMember.role })
    .from(schema.workspaceMember)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.workspaceMember.workspaceId))
    .where(and(eq(schema.workspaceMember.userId, userId), eq(schema.workspaceMember.active, true)))
    .orderBy(asc(schema.workspaceMember.createdAt));
}

export const canManage = (c: Ctx) => c.role === "admin" || c.role === "manager";
export const canWrite = (c: Ctx) => c.role !== "viewer";
export const isPlatformAdmin = (c: Ctx) => c.platformRole === "admin";
