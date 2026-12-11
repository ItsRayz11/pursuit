import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Ctx } from "@/lib/session";
import type { Now, Stage } from "@/lib/journey";
import { cardDue } from "@/lib/journey-db";
import { normalizePhone } from "@/lib/phone";
import { normalizeDomain } from "@/lib/signals/normalize";
import { normalizeWebsiteInput } from "@/lib/url";
import type { ImportRow } from "./parse";

type Status = typeof schema.lead.$inferInsert.status;
type Outcome = typeof schema.lead.$inferInsert.outcome;

/** Reads a stage word from a spreadsheet ("Applied", "Interview", "Closed - won") into the shared status vocabulary. */
export function readStage(v: string | undefined): { status: Status; outcome?: Outcome } {
  const s = (v ?? "").toLowerCase();
  if (!s) return { status: "new" };
  if (/offer|won|convert|hired|closed.?won|signed|customer/.test(s)) return { status: "converted", outcome: "converted" };
  if (/reject|declin|not interested|lost|dead/.test(s)) return { status: "not_interested", outcome: "not_interested" };
  if (/ghost|no (response|reply|answer)/.test(s)) return { status: "no_response", outcome: "no_response" };
  if (/withdr|cold|paused|on hold/.test(s)) return { status: "cold" };
  if (/final|proposal|negotiat|quote/.test(s)) return { status: "proposal_sent" };
  if (/interview|interest|meeting|demo|call booked|screen/.test(s)) return { status: "interested" };
  if (/applied|contacted|reached|sent|emailed|messaged|follow/.test(s)) return { status: "contacted" };
  return { status: "new" };
}

/** Where an imported client stands. The date is unknown, because the file does not say when it happened. */
export function journeyOfStatus(status: Status): { stage: Stage; nowState: Now } {
  switch (status) {
    case "converted": return { stage: "first_payment", nowState: "your_turn" };
    case "interested": case "proposal_sent": return { stage: "interested", nowState: "waiting" };
    case "contacted": return { stage: "talking", nowState: "waiting" };
    case "not_interested": return { stage: "new", nowState: "said_no" };
    case "no_response": return { stage: "new", nowState: "gone_quiet" };
    default: return { stage: "new", nowState: "your_turn" };
  }
}

export type ImportReport = { created: number; duplicates: number; skipped: number; errors: string[] };

/**
 * Imports mapped rows as client leads or applications in batches of 200. A row needs a name or a company.
 * Duplicates (same email, phone, or company + role, in the workspace or earlier in the same file) are skipped, never merged.
 * Open records get a first follow-up for the importing member; closed ones keep their outcome and get none.
 */
export async function importRows(c: Ctx, kind: "client" | "application", rows: ImportRow[], source: string): Promise<ImportReport> {
  const L = schema.lead;
  const existing = await db.select({ e: L.emailNorm, p: L.phoneNorm, co: sql<string | null>`lower(${L.company})`, t: sql<string | null>`lower(${L.title})` })
    .from(L).where(and(eq(L.workspaceId, c.workspaceId), eq(L.kind, kind), isNull(L.mergedIntoId)));
  const emails = new Set(existing.map((x) => x.e).filter(Boolean) as string[]);
  const phones = new Set(existing.map((x) => x.p).filter(Boolean) as string[]);
  const pairs = new Set(existing.filter((x) => x.co && x.t).map((x) => `${x.co}|${x.t}`));

  const report: ImportReport = { created: 0, duplicates: 0, skipped: 0, errors: [] };
  const now = new Date();
  const [ws] = kind === "client" ? await db.select({ settings: schema.workspace.settings, timezone: schema.workspace.timezone }).from(schema.workspace).where(eq(schema.workspace.id, c.workspaceId)) : [];
  const values: (typeof L.$inferInsert)[] = [];
  for (const [i, r] of rows.entries()) {
    const name = (r.name || r.company || "").trim();
    if (!name) { report.skipped++; continue; }
    const emailNorm = r.email && /\S+@\S+\.\S+/.test(r.email) ? r.email.trim().toLowerCase() : null;
    const phoneNorm = normalizePhone(r.phone);
    const pair = r.company && r.title ? `${r.company.trim().toLowerCase()}|${r.title.trim().toLowerCase()}` : null;
    if ((emailNorm && emails.has(emailNorm)) || (phoneNorm && phones.has(phoneNorm)) || (pair && pairs.has(pair))) { report.duplicates++; continue; }
    if (emailNorm) emails.add(emailNorm);
    if (phoneNorm) phones.add(phoneNorm);
    if (pair) pairs.add(pair);
    const website = normalizeWebsiteInput(r.website) || null;
    const st = readStage(r.status);
    const closed = Boolean(st.outcome);
    const dueH = kind === "application" ? 24 : 1;
    values.push({
      workspaceId: c.workspaceId, kind, name: name.slice(0, 200),
      email: emailNorm ? r.email!.trim() : null, emailNorm, phoneRaw: r.phone?.trim() || null, phoneNorm,
      company: r.company?.trim() || null, title: r.title?.trim() || null, website, companyDomain: normalizeDomain(website),
      location: r.location?.trim() || null, notes: r.notes?.trim() || null, source: (r.source?.trim() || source).slice(0, 100),
      status: st.status, ...(kind === "client" ? journeyOfStatus(st.status) : {}), outcome: st.outcome ?? null, closedAt: closed ? now : null, followUpStep: closed ? "completed" : "contact_started",
      ownerId: c.memberId, acquiredAt: now, nextFollowUpAt: closed ? null : cardDue(new Date(now.getTime() + dueH * 3600e3 + i * 1000), ws),
      createdBy: c.userId, updatedBy: c.userId, custom: { importedRow: i + 2 },
    });
  }

  for (let i = 0; i < values.length; i += 200) {
    const chunk = values.slice(i, i + 200);
    try {
      const created = await db.insert(L).values(chunk).returning({ id: L.id, due: L.nextFollowUpAt, kind: L.kind, stage: L.stage, nowState: L.nowState });
      await db.insert(schema.leadActivity).values(created.map((l) => ({ leadId: l.id, workspaceId: c.workspaceId, type: "imported" as const, actorId: c.userId, summary: `Imported from ${source}`, idempotencyKey: "created" })));
      const story = created.filter((l) => l.kind === "client").flatMap((l) => [["stage", "new", l.stage], ["now", "your_turn", l.nowState]].filter(([, from, to]) => from !== to)
        .map(([field, from, to]) => ({ leadId: l.id, workspaceId: c.workspaceId, field, from, to, at: null, source: "import", actorId: c.userId })));
      if (story.length) await db.insert(schema.leadJourney).values(story);
      const tasks = created.filter((l) => l.due).map((l) => ({ workspaceId: c.workspaceId, leadId: l.id, step: "contact_started" as const, ownerId: c.memberId, dueAt: l.due!, dedupeKey: `${l.id}:contact_started:0` }));
      if (tasks.length) await db.insert(schema.followUpTask).values(tasks).onConflictDoNothing();
      report.created += created.length;
    } catch (e) {
      report.errors.push(`Rows ${i + 1}-${i + chunk.length}: ${e instanceof Error ? e.message.slice(0, 120) : "insert failed"}`);
    }
  }
  if (report.created) {
    await db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action: "import", entity: "lead", data: { kind, source, ...report } });
  }
  return report;
}
