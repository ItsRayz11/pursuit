"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { MODE_COOKIE, WS_COOKIE, requireCtx } from "@/lib/session";

const Input = z.object({
  mode: z.enum(["work", "clients"]),
  name: z.string().trim().min(1, "Name your workspace").max(80),
  timezone: z.string().trim().max(64),
});

export async function finishOnboardingAction(_p: { error?: string } | undefined, fd: FormData): Promise<{ error?: string }> {
  const c = await requireCtx();
  const p = Input.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  let tz = p.data.timezone;
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "UTC"; }
  if (c.role !== "admin") return { error: "Only the workspace admin can finish setup." };
  await db.update(schema.workspace).set({
    name: p.data.name, timezone: tz, onboardedAt: new Date(),
    settings: sql`coalesce(${schema.workspace.settings}, '{}'::jsonb) || ${JSON.stringify({ mode: p.data.mode })}::jsonb`,
  }).where(eq(schema.workspace.id, c.workspaceId));
  const jar = await cookies();
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 31536000 };
  jar.set(MODE_COOKIE, p.data.mode, opts);
  jar.set(WS_COOKIE, c.workspaceId, opts);
  redirect(p.data.mode === "work" ? "/profile?welcome=1" : "/");
}
