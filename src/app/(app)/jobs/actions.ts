"use server";
import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canWrite, requireCtx } from "@/lib/session";
import { findDuplicate, insertLead } from "@/lib/leadcreate";
import { companyPosts, getSignal } from "@/lib/signals/query";
import { scoreCompany } from "@/lib/scoring/score";
import { normalizeDomain } from "@/lib/signals/normalize";

export type SaveResult = { ok?: boolean; leadId?: string; error?: string; already?: boolean };

/** Saves a job post as an application (Work mode). The first follow-up ("apply by") is due in 24 hours. */
export async function saveJobAction(signalId: string): Promise<SaveResult> {
  const c = await requireCtx();
  if (!canWrite(c)) return { error: "Your role is read-only." };
  const s = await getSignal(signalId);
  if (!s) return { error: "This post is no longer available." };
  const dup = await findDuplicate(c, { kind: "application", signalId: s.id, company: s.company, title: s.title });
  if (dup) return { ok: true, leadId: dup.id, already: true };
  const { id } = await insertLead(c, {
    kind: "application", name: s.company, company: s.company, title: s.title, location: s.location, website: s.url,
    source: s.source, signalId: s.id, sourceUrl: s.url, notes: s.salary ? `Pay: ${s.salary}` : null, firstDueHours: 24,
    activitySummary: `Saved from ${s.source}`,
  });
  revalidatePath("/jobs");
  revalidatePath("/applications");
  return { ok: true, leadId: id };
}

/** Workspace "what we sell" keywords, used for the Fit part of the lead score. */
export async function workspaceServices(workspaceId: string): Promise<string[]> {
  const [w] = await db.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, workspaceId));
  const v = (w?.s as { services?: unknown } | undefined)?.services;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Adds a hiring company as a scored client lead (Clients mode), with its open roles in the notes. */
export async function addCompanyLeadAction(company: string): Promise<SaveResult> {
  const c = await requireCtx();
  if (!canWrite(c)) return { error: "Your role is read-only." };
  const name = z.string().trim().min(1).max(200).safeParse(company);
  if (!name.success) return { error: "Company name is missing." };
  const posts = await companyPosts(name.data);
  if (!posts.length) return { error: "No recent posts for this company." };
  const [dup] = await db.select({ id: schema.lead.id }).from(schema.lead)
    .where(and(eq(schema.lead.workspaceId, c.workspaceId), eq(schema.lead.kind, "client"), sql`lower(${schema.lead.company}) = ${name.data.toLowerCase()}`)).limit(1);
  if (dup) return { ok: true, leadId: dup.id, already: true };
  const domain = posts.map((p) => normalizeDomain(p.url)).find((d) => d && !/greenhouse|lever|ashbyhq|remoteok|remotive|jobicy|weworkremotely|cryptojobslist/.test(d)) ?? null;
  const score = scoreCompany({ company: name.data, domain, services: await workspaceServices(c.workspaceId), posts: posts.map((p) => ({ ...p, postedAt: p.postedAt ?? p.firstSeenAt })) });
  const roles = posts.slice(0, 8).map((p) => `- ${p.title}${p.location ? ` (${p.location})` : ""}${p.url ? ` ${p.url}` : ""}`).join("\n");
  const { id } = await insertLead(c, {
    kind: "client", name: posts[0] ? name.data : name.data, company: name.data, website: domain ? `https://${domain}` : null,
    title: `Hiring: ${posts.length} open role${posts.length === 1 ? "" : "s"}`, source: "Discover", vertical: "hiring",
    score: score.score, tier: score.tier, scoreBreakdown: score, sourceUrl: posts[0]?.url ?? null,
    notes: `Open roles seen in the last 60 days:\n${roles}`, activitySummary: `Added from Discover (score ${score.score}, ${score.tier})`,
  });
  revalidatePath("/discover");
  revalidatePath("/leads");
  return { ok: true, leadId: id };
}
