"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { canManage, canWrite, requireCtx } from "@/lib/session";
import { scopeAny } from "@/lib/leads";
import { DATA_PROVIDERS, ENRICH_PROVIDERS, dataKeys } from "@/lib/datakeys";
import { domainOf, findContacts, isSharedHost, leadDomain, websiteFromSearch, type Contact } from "@/lib/discovery/enrich";
import { companyFromRow } from "@/lib/sheetparse";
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
  const row = companyFromRow(lead.sourceRaw);
  const company = lead.company || row.company;
  const keys = await dataKeys(c.workspaceId, [...ENRICH_PROVIDERS, "serper"]);
  // The company's own site: the website on the lead (or its sheet row) first, so a website fixed under Details wins; then the
  // saved company domain, the email's domain (not gmail and the like), or a search on its name.
  let domain = leadDomain(lead.website || row.website) ?? domainOf(lead.companyDomain) ?? leadDomain(null, lead.email);
  const shared = !domain && domainOf(lead.website);
  let searchFailed = false;
  if (!domain && company && keys.serper) {
    try { domain = await websiteFromSearch(company, keys.serper, lead.location); } catch { searchFailed = true; }
  }
  if (!domain) {
    if (shared && isSharedHost(shared)) return { ok: false, error: `${shared} hosts many companies, so a lookup would find its own staff. Add the company's own website under Details.` };
    return { ok: false, error: company
      ? `No website found for “${company}”. ${!keys.serper ? "Connect Serper in Settings to search for it by name, or" : searchFailed ? "The Google search (Serper) failed. Try again, or" : "A Google search found only social or directory pages. You can"} add it under Details.`
      : "This lead has no company website, and its email is a personal address. Add the website under Details." };
  }
  if (lead.companyDomain !== domain || (!lead.company && company)) {
    await db.update(schema.lead).set({ companyDomain: domain, company: lead.company || company }).where(eq(schema.lead.id, lead.id));
  }
  delete keys.serper;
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
