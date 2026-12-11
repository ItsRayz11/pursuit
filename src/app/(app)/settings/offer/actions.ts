"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { requireCtx } from "@/lib/session";
import { ACCOUNTS, factState, parseFactLines } from "@/lib/followup/facts";
import { dayKey } from "@/lib/schedule";
import type { R } from "../../actions";

const F = schema.offerFact;
const MAX_FACTS = 60;
const NOT_ADMIN = { error: "Only the workspace admin can change offer facts." };
const done = (message: string): R => { revalidatePath("/", "layout"); return { ok: true, message }; };
const audit = (c: { workspaceId: string; userId: string }, action: string, data: Record<string, unknown>) =>
  db.insert(schema.auditLog).values({ workspaceId: c.workspaceId, actorId: c.userId, action, entity: "offer_fact", data });

const Fact = z.object({
  account: z.enum(ACCOUNTS), text: z.string().trim().min(3, "Write the fact").max(300), source: z.string().trim().max(200).optional(),
  endsOn: z.iso.date("Pick a valid end date").or(z.literal("")).optional(), confirmed: z.string().optional(),
});

/** Adds one fact, or changes it when `id` is given. Confirming needs a source, and an end date that has not passed. */
export async function saveFactAction(_p: R, fd: FormData): Promise<R> {
  const c = await requireCtx();
  if (c.role !== "admin") return NOT_ADMIN;
  const raw = Object.fromEntries(fd);
  const id = z.string().uuid().safeParse(raw.id);
  const p = Fact.safeParse(raw);
  if (!p.success) return { error: p.error.issues[0].message };
  const { account, text, source, endsOn } = p.data;
  const confirmed = p.data.confirmed === "on";
  if (confirmed && !source) return { error: "Say where this comes from before you confirm it." };
  const row = { account, text, source: source || null, endsOn: endsOn || null, confirmedAt: confirmed ? new Date() : null, confirmedBy: confirmed ? c.userId : null };
  if (factState(row, dayKey(new Date(), c.tz)) === "expired") return { error: "That end date has passed. Set the new one to confirm this fact again." };
  if (id.success) {
    const r = await db.update(F).set(row).where(and(eq(F.id, id.data), eq(F.workspaceId, c.workspaceId))).returning({ id: F.id });
    if (!r.length) return { error: "That fact no longer exists." };
  } else {
    if ((await db.$count(F, eq(F.workspaceId, c.workspaceId))) >= MAX_FACTS) return { error: `Keep it to ${MAX_FACTS} facts. Delete some first.` };
    await db.insert(F).values({ ...row, workspaceId: c.workspaceId, createdBy: c.userId });
  }
  await audit(c, "offer.saved", { account, text, endsOn: row.endsOn, confirmed });
  return done(confirmed ? "Saved. Messages can use it." : "Saved. Messages will not use it until you confirm it.");
}

export async function addFactsAction(_p: R, fd: FormData): Promise<R> {
  const c = await requireCtx();
  if (c.role !== "admin") return NOT_ADMIN;
  const { facts, errors } = parseFactLines(String(fd.get("lines") ?? "").slice(0, 20_000));
  if (errors.length) return { error: errors.slice(0, 3).join(" ") };
  if (!facts.length) return { error: "Write at least one line." };
  if ((await db.$count(F, eq(F.workspaceId, c.workspaceId))) + facts.length > MAX_FACTS) return { error: `Keep it to ${MAX_FACTS} facts.` };
  const now = new Date();
  await db.insert(F).values(facts.map(({ confirmed, ...f }) => ({ ...f, workspaceId: c.workspaceId, createdBy: c.userId, confirmedAt: confirmed ? now : null, confirmedBy: confirmed ? c.userId : null })));
  await audit(c, "offer.added", { count: facts.length });
  const open = facts.filter((f) => !f.confirmed).length;
  return done(`${facts.length} added.${open ? ` ${open} still to confirm.` : ""}`);
}

export async function deleteFactAction(_p: R, fd: FormData): Promise<R> {
  const c = await requireCtx();
  if (c.role !== "admin") return NOT_ADMIN;
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { error: "Invalid request." };
  const [old] = await db.delete(F).where(and(eq(F.id, id.data), eq(F.workspaceId, c.workspaceId))).returning({ text: F.text });
  if (old) await audit(c, "offer.deleted", { text: old.text });
  return done("Deleted.");
}
