"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { appendLeadToSheet } from "@/lib/sheetwrite";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, canWrite, requireCtx } from "@/lib/session";
import { findDuplicate, insertLead } from "@/lib/leadcreate";
import { withKind } from "@/lib/leads";
import { normalizeWebsiteInput } from "@/lib/url";

const opt = (n: number) => z.string().trim().max(n).optional();
const Input = z.object({
  kind: z.enum(["client", "application"]),
  name: z.string().trim().min(1, "Enter a name").max(200),
  phone: opt(60), email: opt(200), source: opt(100), campaign: opt(100),
  company: opt(200), title: opt(200), website: opt(300), location: opt(200), notes: opt(4000),
  ownerId: z.string().uuid().optional().or(z.literal("")).or(z.literal("none")),
  force: z.string().optional(),
});

export type FormState = { error?: string; dupId?: string; dupName?: string } | undefined;

/** Adds a client lead (Clients mode) or a job application (Work mode) by hand. Never merges a duplicate automatically. */
export async function createLead(_prev: FormState, fd: FormData): Promise<FormState> {
  const base = await requireCtx();
  if (!canWrite(base)) return { error: "Your role is read-only." };
  const parsed = Input.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  const c = withKind(base, v.kind);
  const website = normalizeWebsiteInput(v.website);
  if (website === null) return { error: "Use a web address that starts with http:// or https://, or just the domain." };

  if (!v.force) {
    const dup = await findDuplicate(c, { kind: c.kind, phone: v.phone, email: v.email, company: v.company, title: v.title });
    if (dup) return { error: `${c.kind === "application" ? "An application" : "A lead"} with this phone, email or company and role already exists.`, dupId: dup.id, dupName: dup.name };
  }

  // BDs own what they create. Managers and admins may pick an owner; the default is themselves so follow-ups start.
  const ownerId = c.role === "bd" ? c.memberId : v.ownerId === "none" ? null : v.ownerId || c.memberId;
  let id: string;
  try {
    ({ id } = await insertLead(c, {
      kind: c.kind, name: v.name, phone: v.phone, email: v.email, source: v.source, campaign: v.campaign,
      company: v.company, title: v.title, website: website || null, location: v.location, notes: v.notes, ownerId,
      activitySummary: c.kind === "application" ? "Application added by hand" : "Lead added by hand",
    }));
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save." };
  }
  if (c.kind === "client") after(() => appendLeadToSheet(id)); // two-way sheets get the new lead as a row
  redirect(`/leads/${id}`);
}

export async function listOwners() {
  const c = await requireCtx();
  if (!canManage(c)) return [];
  return db.select({ id: schema.workspaceMember.id, name: schema.workspaceMember.displayName })
    .from(schema.workspaceMember)
    .where(and(eq(schema.workspaceMember.workspaceId, c.workspaceId), eq(schema.workspaceMember.active, true), sql`${schema.workspaceMember.role} <> 'viewer'`));
}
