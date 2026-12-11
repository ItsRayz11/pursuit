import "server-only";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import type { Tx } from "@/db/tx";
import { fit } from "@/lib/followup/timing";
import { readSettings } from "@/lib/schedule";
import { furthest, type Now, type Stage } from "@/lib/journey";

type Lead = Pick<typeof schema.lead.$inferSelect, "id" | "workspaceId" | "kind" | "stage" | "nowState">;

/** Card teams switch this on in Settings ("Activation milestones on leads"). Other workspaces keep the plain status flow. */
export async function cardFlowOf(tx: Tx, workspaceId: string): Promise<boolean> {
  const [w] = await tx.select({ s: schema.workspace.settings }).from(schema.workspace).where(eq(schema.workspace.id, workspaceId));
  return isCardFlow(w?.s);
}
export const isCardFlow = (settings: unknown): boolean => (settings as { milestones?: unknown } | null | undefined)?.milestones === true;

/** Card leads are never due in quiet hours. Other workspaces keep the plain time. */
export const cardDue = (at: Date, w: { settings: unknown; timezone: string } | undefined): Date =>
  w && isCardFlow(w.settings) ? fit(at, w.timezone, readSettings(w.settings).quiet) : at;

/**
 * Adds the changes to the lead's history and returns the lead fields to save in the same transaction.
 * The stage only goes forward unless `manual` (a person correcting it). `at: null` means nobody knows when it happened.
 */
export async function recordJourney(tx: Tx, lead: Lead, i: {
  stage?: Stage | null; now?: Now | null; at: Date | null; source: "crm" | "sheet"; actorId: string | null; reason?: string | null; manual?: boolean;
}): Promise<{ stage?: Stage; nowState?: Now }> {
  if (lead.kind !== "client") return {};
  const out: { stage?: Stage; nowState?: Now } = {};
  const add = (field: "stage" | "now", from: string, to: string) => tx.insert(schema.leadJourney).values({
    leadId: lead.id, workspaceId: lead.workspaceId, field, from, to, at: i.at, source: i.source, actorId: i.actorId, reason: i.reason?.trim() || null,
  });
  if (i.stage) {
    const to = i.manual ? i.stage : furthest(lead.stage as Stage, i.stage);
    if (to !== lead.stage) { await add("stage", lead.stage, to); out.stage = to; }
  }
  if (i.now && i.now !== lead.nowState) { await add("now", lead.nowState, i.now); out.nowState = i.now; }
  return out;
}
