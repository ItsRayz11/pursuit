import "server-only";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Ctx } from "@/lib/session";
import { fit } from "@/lib/followup/timing";
import { isCardFlow } from "@/lib/journey-db";
import { normalizePhone } from "@/lib/phone";
import { readSettings } from "@/lib/schedule";
import { workspaceSettings } from "@/lib/workspace-settings";
import { normalizeDomain } from "@/lib/signals/normalize";

export type NewLead = {
  kind: "client" | "application";
  name: string;
  phone?: string | null;
  email?: string | null;
  source?: string | null;
  campaign?: string | null;
  company?: string | null;
  website?: string | null;
  title?: string | null;
  location?: string | null;
  notes?: string | null;
  score?: number | null;
  tier?: string | null;
  scoreBreakdown?: unknown;
  vertical?: string | null;
  signalId?: string | null;
  sourceUrl?: string | null;
  /** Workspace member who owns the follow-ups. Defaults to the creator. null = unassigned. */
  ownerId?: string | null;
  /** First follow-up due after this many hours (default 1 for clients, 24 for applications: "apply by tomorrow"). */
  firstDueHours?: number;
  activitySummary?: string;
};

export type Dup = { id: string; name: string };

/** Same normalized phone or email, or (for company records) same company + title, in this workspace and kind. */
export async function findDuplicate(c: Ctx, n: Pick<NewLead, "kind" | "phone" | "email" | "company" | "title" | "signalId">): Promise<Dup | null> {
  const L = schema.lead;
  const phoneNorm = normalizePhone(n.phone ?? undefined);
  const emailNorm = n.email ? n.email.trim().toLowerCase() : null;
  const conds = [];
  if (phoneNorm) conds.push(sql`${L.phoneNorm} = ${phoneNorm}`);
  if (emailNorm) conds.push(sql`${L.emailNorm} = ${emailNorm}`);
  if (n.signalId) conds.push(sql`${L.signalId} = ${n.signalId}`);
  if (n.company && n.title) conds.push(sql`(lower(${L.company}) = ${n.company.trim().toLowerCase()} and lower(${L.title}) = ${n.title.trim().toLowerCase()})`);
  if (!conds.length) return null;
  const [dup] = await db.select({ id: L.id, name: L.name }).from(L)
    .where(and(eq(L.workspaceId, c.workspaceId), eq(L.kind, n.kind), isNull(L.mergedIntoId), sql`(${sql.join(conds, sql` or `)})`))
    .limit(1);
  return dup ?? null;
}

/**
 * Creates one lead (client prospect or job application) with its "created" activity and, when someone owns it,
 * the first follow-up task. The owner must be a member of the workspace.
 */
export async function insertLead(c: Ctx, n: NewLead): Promise<{ id: string }> {
  const ownerId = n.ownerId === undefined ? c.memberId : n.ownerId;
  if (ownerId && ownerId !== c.memberId) {
    const [m] = await db.select({ id: schema.workspaceMember.id }).from(schema.workspaceMember)
      .where(and(eq(schema.workspaceMember.id, ownerId), eq(schema.workspaceMember.workspaceId, c.workspaceId),
        eq(schema.workspaceMember.active, true), ne(schema.workspaceMember.role, "viewer")));
    if (!m) throw new Error("That owner is not an active member who can work leads.");
  }
  const now = new Date();
  const dueHours = n.firstDueHours ?? (n.kind === "application" ? 24 : 1);
  let due = ownerId ? new Date(now.getTime() + dueHours * 3600e3) : null;
  if (due && n.kind === "client") {
    const settings = await workspaceSettings(c.workspaceId);
    if (isCardFlow(settings)) due = fit(due, c.tz, readSettings(settings).quiet); // card leads are never due at night
  }
  const email = n.email?.trim() || null;
  const [lead] = await db.insert(schema.lead).values({
    workspaceId: c.workspaceId,
    kind: n.kind,
    name: n.name.trim().slice(0, 200),
    phoneRaw: n.phone?.trim() || null,
    phoneNorm: normalizePhone(n.phone ?? undefined),
    email,
    emailNorm: email ? email.toLowerCase() : null,
    source: n.source?.trim() || "Manual",
    campaign: n.campaign?.trim() || null,
    company: n.company?.trim() || null,
    companyDomain: normalizeDomain(n.website),
    website: n.website?.trim() || null,
    title: n.title?.trim() || null,
    location: n.location?.trim() || null,
    notes: n.notes?.trim() || null,
    score: n.score ?? null,
    tier: n.tier ?? null,
    scoreBreakdown: n.scoreBreakdown ?? null,
    vertical: n.vertical ?? null,
    signalId: n.signalId ?? null,
    sourceUrl: n.sourceUrl ?? null,
    ownerId,
    acquiredAt: now,
    nextFollowUpAt: due,
    createdBy: c.userId,
    updatedBy: c.userId,
  }).returning({ id: schema.lead.id });

  await db.insert(schema.leadActivity).values({
    leadId: lead.id, workspaceId: c.workspaceId, type: "created", actorId: c.userId,
    summary: n.activitySummary ?? (n.kind === "application" ? "Job saved" : "Lead added by hand"), idempotencyKey: "created",
  });
  if (ownerId && due) {
    await db.insert(schema.followUpTask).values({
      workspaceId: c.workspaceId, leadId: lead.id, step: "contact_started", ownerId, dueAt: due, dedupeKey: `${lead.id}:contact_started:0`,
    }).onConflictDoNothing();
  }
  return lead;
}
