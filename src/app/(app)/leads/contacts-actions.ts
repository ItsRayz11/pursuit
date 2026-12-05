"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, canWrite, requireCtx } from "@/lib/session";
import { scopeAny } from "@/lib/leads";
import { DATA_PROVIDERS, ENRICH_PROVIDERS, dataKeys } from "@/lib/datakeys";
import { domainOf, findContacts, isSharedHost, type Contact } from "@/lib/discovery/enrich";
import { EngineError, updateLead } from "@/lib/engine";

export type ContactsResult = { ok: true; domain: string; contacts: Contact[]; notes: string[] } | { ok: false; error: string; needsKey?: boolean };

/** The lead, when it is in the session's workspace and this user may edit it (managers, or the owner with write access). */
async function editableLead(c: Awaited<ReturnType<typeof requireCtx>>, leadId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) return null;
  const [l] = await db.select().from(schema.lead).where(and(scopeAny(c), eq(schema.lead.id, leadId))).limit(1);
  return l && canWrite(c) && (canManage(c) || l.ownerId === c.memberId) ? l : null;
}

/** Looks up decision-maker emails at the lead's company domain with every contact provider the workspace connected. */
export async function findContactsAction(leadId: string): Promise<ContactsResult> {
  const c = await requireCtx();
  const lead = await editableLead(c, leadId);
  if (!lead) return { ok: false, error: "You cannot edit this lead." };
  const domain = domainOf(lead.companyDomain) ?? domainOf(lead.website);
  if (!domain) return { ok: false, error: "Add the company's website to this lead first, under Details." };
  if (isSharedHost(domain)) return { ok: false, error: `${domain} hosts many companies, so a lookup would find its own staff. Add the company's own website under Details.` };
  const keys = await dataKeys(c.workspaceId, ENRICH_PROVIDERS);
  if (!Object.keys(keys).length) return { ok: false, needsKey: true, error: "Connect Hunter, Prospeo, People Data Labs or Apollo in Settings to look up contacts." };
  const r = await findContacts(domain, keys);
  const notes = r.outcomes.filter((o) => o.error).map((o) => `${DATA_PROVIDERS[o.provider].label}: ${o.error}`);
  await db.insert(schema.leadActivity).values({
    leadId: lead.id, workspaceId: c.workspaceId, type: "note", actorId: c.userId,
    summary: `Contact lookup on ${domain}: ${r.contacts.length} email${r.contacts.length === 1 ? "" : "s"} (${r.outcomes.map((o) => DATA_PROVIDERS[o.provider].label).join(", ")})`,
  });
  revalidatePath(`/leads/${lead.id}`);
  return { ok: true, domain, contacts: r.contacts, notes };
}

/** Puts a found contact on the lead: the email field, plus the person's name and title in the notes. */
export async function applyContactAction(leadId: string, contact: { name: string; title: string; email: string }): Promise<{ ok: boolean; error?: string }> {
  const c = await requireCtx();
  const lead = await editableLead(c, leadId);
  if (!lead) return { ok: false, error: "You cannot edit this lead." };
  const p = z.object({ name: z.string().max(200), title: z.string().max(200), email: z.email().max(200) }).safeParse(contact);
  if (!p.success) return { ok: false, error: "That contact is not valid." };
  const { name, title, email } = p.data;
  try {
    await updateLead(c, { leadId: lead.id, requestId: crypto.randomUUID(), email, appendNotes: `Contact: ${name}${title ? `, ${title}` : ""} <${email}>` });
  } catch (e) {
    return { ok: false, error: e instanceof EngineError ? e.message : "Could not save the contact." };
  }
  revalidatePath(`/leads/${lead.id}`);
  return { ok: true };
}
