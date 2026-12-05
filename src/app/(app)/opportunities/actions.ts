"use server";
import { revalidatePath } from "next/cache";
import { canWrite, requireCtx } from "@/lib/session";
import { findDuplicate, insertLead } from "@/lib/leadcreate";
import { FUNDING, PROGRAMS } from "@/lib/career/opportunities";
import type { SaveResult } from "../jobs/actions";

/** Tracks a curated grant, scholarship or program as an application, so it gets the same follow-up reminders as a job. */
export async function saveOpportunityAction(id: string): Promise<SaveResult> {
  const c = await requireCtx();
  if (!canWrite(c)) return { error: "Your role is read-only." };
  const f = FUNDING.find((x) => x.id === id);
  const p = f ? null : PROGRAMS.find((x) => x.id === id);
  const item = f ?? p;
  if (!item) return { error: "That opportunity was not found." };
  const dup = await findDuplicate(c, { kind: "application", company: item.organization, title: item.title });
  if (dup) return { ok: true, leadId: dup.id, already: true };
  const { id: leadId } = await insertLead(c, {
    kind: "application", name: item.organization, company: item.organization, title: item.title, website: item.url, sourceUrl: item.url,
    source: f ? `${f.type} (curated)` : `${item.type} program (curated)`,
    notes: [item.description, f ? `Amount: ${f.amount}. Deadline: ${f.deadline}. Check both on the program's site.` : null].filter(Boolean).join("\n"),
    firstDueHours: 72, activitySummary: "Saved from Opportunities",
  });
  revalidatePath("/applications");
  return { ok: true, leadId };
}
