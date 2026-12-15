import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { normalizeCareer, type CareerData } from "@/lib/career/types";
import { cleanRolePrefs, type RolePrefs } from "@/lib/roles";

/**
 * Server-only readers. These take an id from trusted server code; they must never live in a "use server" file,
 * where every export becomes a public endpoint that anyone could call with someone else's id.
 */
export type WorkspaceSettings = {
  mode?: "work" | "clients";
  services?: string[];
  milestones?: boolean;
  sheetsServiceAccount?: boolean;
  /** Messages one teammate may send from Pursuit through the WhatsApp API in a day (Meta bills each one). */
  waDailyCap?: number;
  /** Sending through Meta from Pursuit ("Send now", templates). Off unless an admin turns it on: Meta bills every such message,
   *  while Open in WhatsApp (sent by hand from the phone) and receiving messages cost nothing. */
  waSendFromPursuit?: boolean;
  [k: string]: unknown;
};

export async function workspaceSettings(workspaceId: string): Promise<WorkspaceSettings> {
  const [w] = await db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, workspaceId));
  return (w?.s ?? {}) as WorkspaceSettings;
}

/** "What we sell" keywords, used for the Fit part of the lead score. */
export async function workspaceServices(workspaceId: string): Promise<string[]> {
  const v = (await workspaceSettings(workspaceId)).services;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export async function loadCareer(userId: string): Promise<CareerData> {
  const [p] = await db.select({ d: schema.careerProfile.data }).from(schema.careerProfile).where(eq(schema.careerProfile.userId, userId));
  return normalizeCareer(p?.d);
}

/** The roles one teammate saved (Settings or Discover), or none. */
export function rolePrefsOf(ws: WorkspaceSettings, memberId: string): RolePrefs {
  const all = ws.rolePrefs && typeof ws.rolePrefs === "object" ? (ws.rolePrefs as Record<string, unknown>) : {};
  return cleanRolePrefs(all[memberId]);
}
