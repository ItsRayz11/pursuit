import "server-only";
import { fence, knowledgeFor, tabOfLead } from "@/lib/knowledge";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import { db, schema } from "@/db";
import { dbTx } from "@/db/tx";
import { generate, type GenerateErr } from "@/lib/ai";
import { EngineError, applyConversation } from "@/lib/engine";
import { isCardFlow } from "@/lib/journey-db";
import { NOW_LABEL, STAGES, STAGE_LABEL, type Now, type Stage } from "@/lib/journey";
import { scopeAny } from "@/lib/leads";
import { dayKey, readSettings } from "@/lib/schedule";
import { canManage, canWrite, type Ctx } from "@/lib/session";
import { workspaceSettings } from "@/lib/workspace-settings";
import { ANGLE_NUMBERS, pickAngle, type Angle } from "./angles";
import { parseChat, transcript, type ParsedChat } from "./chat";
import { contactFromFileName, isExport, matchLead, newestPart, type Match } from "./chatimport";
import { bestReplies, replyPairs, type Pair } from "./examples";
import { checkDraft, tidy } from "./check";
import { factLine, factsFor, type Fact } from "./facts";
import { draftPrompt, parseDraft, parseReading, readPrompt, type ChatProfile, type Reading } from "./prompts";
import { callName, redact, type People } from "./redact";
import { COLD_STOP_AT, neverReplied } from "./timing";

const L = schema.lead, C = schema.leadConversation, M = schema.leadMessage, F = schema.offerFact;
type LeadRow = typeof L.$inferSelect;
export type Fail = { ok: false; error: string; needsKey?: boolean };

/** The lead, when this user may work on it and card steps are on. */
async function workable(c: Ctx, leadId: string): Promise<LeadRow> {
  const [l] = /^[0-9a-f-]{36}$/i.test(leadId) ? await db.select().from(L).where(and(scopeAny(c), eq(L.id, leadId))).limit(1) : [];
  if (!l || !canWrite(c) || !(canManage(c) || l.ownerId === c.memberId)) throw new EngineError("You cannot edit this lead.");
  if (l.kind !== "client" || !isCardFlow(await workspaceSettings(c.workspaceId))) throw new EngineError("Turn on activation milestones in Settings to use conversations and drafts.");
  return l;
}

/** Everyone on our side. Their names must not reach the AI either, and they tell us who wrote what. */
const team = async (c: Ctx) => (await db.select({ n: schema.workspaceMember.displayName }).from(schema.workspaceMember).where(eq(schema.workspaceMember.workspaceId, c.workspaceId))).map((m) => m.n);

/** `contact` is the name the chat was exported under, when it differs from the lead's: their lines are the lead's too. */
const readText = (l: LeadRow, names: string[], text: string, tz: string, now: Date, contact?: string | null): ParsedChat =>
  parseChat(text, { leadName: contact ? `${l.name} ${contact}` : l.name, leadPhone: l.phoneRaw, myNames: names, tz, now });
const people = (l: Pick<LeadRow, "name" | "company">, names: string[], p?: ParsedChat, contact?: string | null): People => ({
  lead: l.name, me: names, company: l.company, others: [...(p?.messages.filter((m) => m.who === "other").map((m) => m.sender) ?? []), ...(contact ? [contact] : [])],
});

/* ---------------- conversations ---------------- */

export const MAX_TEXT = 40_000;

/** Saves the text first, then asks the AI what it means. Without an AI answer the person fills in the form by hand. */
export async function saveConversation(c: Ctx, leadId: string, raw: string): Promise<{ id: string; note: string | null }> {
  const l = await workable(c, leadId);
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (text.length < 3) throw new EngineError("Paste the chat or write what was said.");
  if (text.length > MAX_TEXT) throw new EngineError("That is too long. Paste the most recent part of the chat.");
  const textHash = hashOf(text);
  const names = await team(c);
  const parsed = readText(l, names, text, c.tz, new Date());
  const [row] = await db.insert(C).values({ workspaceId: c.workspaceId, leadId: l.id, text, textHash, ...stamped(parsed, people(l, names, parsed)), createdBy: c.userId })
    .onConflictDoNothing().returning({ id: C.id });
  if (!row) {
    const [old] = await db.select({ id: C.id, status: C.status }).from(C).where(and(eq(C.leadId, l.id), eq(C.textHash, textHash)));
    if (old?.status === "new") return { id: old.id, note: "This text was already added. Check it below." };
    throw new EngineError("This conversation is already on the lead.");
  }
  const fail = await readConversation(c, l, row.id, text);
  return { id: row.id, note: fail && `Saved. ${fail} ${fail.endsWith("could not be read.") ? "Fill in the form below yourself." : "You can fill in the form below yourself."}` };
}

const hashOf = (text: string) => createHash("sha256").update(text.replace(/\s+/g, " ")).digest("hex");

/**
 * First and last dated message, and how our side answered, kept with the text so drafts need not parse every chat again.
 * The pairs are stored without the people's names and numbers, since they are shown to the AI for other leads.
 */
function stamped(p: ParsedChat, who: People | null) {
  const dated = p.messages.flatMap((m) => (m.at ? [m.at] : []));
  const pairs = who ? replyPairs(p).map((x) => ({ lead: redact(x.lead, who), us: redact(x.us, who) })) : [];
  return { firstAt: dated[0] ?? null, lastAt: dated.at(-1) ?? null, pairs: pairs.length ? pairs : null };
}

/* ---------------- chats exported from WhatsApp ---------------- */

export const MAX_IMPORT = 25;
export type ImportFile = { fileName: string; text: string };
export type ImportRow = {
  fileName: string; leadId: string | null; leadName: string | null; how: Match["how"]; candidates: { id: string; name: string }[];
  messages: number; firstAt: Date | null; lastAt: Date | null; problem: string | null;
};
const NOT_EXPORT = "Not a WhatsApp chat export";
const prepared = (raw: string) => newestPart(raw.replace(/\r\n/g, "\n").trim(), MAX_TEXT).text;

/** Which lead each file belongs to. Reads only: nothing is saved and no AI is asked. */
export async function previewImport(c: Ctx, files: ImportFile[]): Promise<ImportRow[]> {
  if (files.length > MAX_IMPORT) throw new EngineError(`Import at most ${MAX_IMPORT} chats at a time.`);
  if (!canWrite(c)) throw new EngineError("You cannot edit leads.");
  const [leads, names] = await Promise.all([
    db.select({ id: L.id, name: L.name, phoneNorm: L.phoneNorm, phoneRaw: L.phoneRaw }).from(L).where(and(scopeAny(c), eq(L.kind, "client"))),
    team(c),
  ]);
  const now = new Date();
  return Promise.all(files.map(async (f): Promise<ImportRow> => {
    const empty = { leadId: null, leadName: null, how: null, candidates: [], messages: 0, firstAt: null, lastAt: null };
    if (!isExport(f.text)) return { fileName: f.fileName, ...empty, problem: NOT_EXPORT };
    const m = matchLead(f, leads, names);
    const lead = leads.find((l) => l.id === m.leadId);
    const text = prepared(f.text);
    const p = parseChat(text, { leadName: lead?.name ?? "", leadPhone: lead?.phoneRaw ?? null, myNames: names, tz: c.tz, now });
    const st = stamped(p, null);
    const seen = lead && (await db.select({ id: C.id }).from(C).where(and(eq(C.leadId, lead.id), eq(C.textHash, hashOf(text)))).limit(1)).length;
    const problem = m.group ? "Group chat" : !lead ? "Pick a lead" : seen ? "Already imported" : null;
    return { fileName: f.fileName, leadId: lead?.id ?? null, leadName: lead?.name ?? null, how: m.how, candidates: m.candidates, messages: p.messages.length, firstAt: st.firstAt, lastAt: st.lastAt, problem };
  }));
}

/**
 * Saves each chat on its lead as an imported conversation. No AI is asked and the lead's stage stays as it is; only the dates of
 * first contact and last reply move, and only forward. A newer export of the same chat replaces the older one.
 */
export async function saveImport(c: Ctx, items: (ImportFile & { leadId: string })[]): Promise<{ saved: number; replaced: number; skipped: { fileName: string; reason: string }[] }> {
  if (items.length > MAX_IMPORT) throw new EngineError(`Import at most ${MAX_IMPORT} chats at a time.`);
  const names = await team(c);
  const now = new Date();
  let saved = 0, replaced = 0;
  const skipped: { fileName: string; reason: string }[] = [];
  for (const it of items) {
    let l: LeadRow;
    try { l = await workable(c, it.leadId); } catch (e) {
      if (e instanceof EngineError) { skipped.push({ fileName: it.fileName, reason: e.message }); continue; }
      throw e;
    }
    if (!isExport(it.text)) { skipped.push({ fileName: it.fileName, reason: NOT_EXPORT }); continue; }
    const text = prepared(it.text);
    const contact = contactFromFileName(it.fileName).name;
    const p = readText(l, names, text, c.tz, now, contact);
    const st = stamped(p, people(l, names, p, contact));
    const textHash = hashOf(text);
    const first = p.messages.find((m) => m.who === "me" && m.at)?.at ?? null;
    const reply = p.messages.findLast((m) => m.who === "lead" && m.at)?.at ?? null;
    const r = await dbTx.transaction(async (tx) => {
      await tx.select({ id: L.id }).from(L).where(eq(L.id, l.id)).for("update");
      if ((await tx.select({ id: C.id }).from(C).where(and(eq(C.leadId, l.id), eq(C.textHash, textHash))).limit(1)).length) return "seen" as const;
      // Only an earlier copy of this same chat is replaced: its last lines are all in the new text. A teammate's own chat with
      // the lead, a shorter export after "Clear chat", or a chat someone already read or confirmed are all kept.
      const older = st.lastAt ? await tx.select({ id: C.id, text: C.text }).from(C).where(and(eq(C.leadId, l.id), eq(C.source, "export"), eq(C.status, "imported"),
        sql`${C.lastAt} <= ${st.lastAt.toISOString()}::timestamptz`)) : [];
      const lines = new Set(text.split("\n").map((x) => x.trim()));
      const gone = older.filter((o) => { const tail = o.text.split("\n").map((x) => x.trim()).filter(Boolean).slice(-3); return tail.length > 0 && tail.every((x) => lines.has(x)); });
      if (gone.length) await tx.delete(C).where(inArray(C.id, gone.map((g) => g.id)));
      await tx.insert(C).values({ workspaceId: c.workspaceId, leadId: l.id, text, textHash, ...st, contact, source: "export", status: "imported", createdBy: c.userId });
      if (first || reply) await tx.update(L).set({
        ...(first ? { firstContactedAt: sql`least(${L.firstContactedAt}, ${first.toISOString()}::timestamptz)` } : {}),
        ...(reply ? { lastReplyAt: sql`greatest(${L.lastReplyAt}, ${reply.toISOString()}::timestamptz)` } : {}),
      }).where(eq(L.id, l.id));
      return gone.length;
    });
    if (r === "seen") skipped.push({ fileName: it.fileName, reason: "Already imported" });
    else { saved++; replaced += r; }
  }
  return { saved, replaced, skipped };
}

/** Returns why, when nothing could be read; the conversation stays saved either way. */
async function readConversation(c: Ctx, l: LeadRow, id: string, text: string, contact: string | null = null): Promise<string | null> {
  const now = new Date();
  const names = await team(c);
  const p = readText(l, names, text, c.tz, now, contact);
  const q = readPrompt({
    transcript: redact(transcript(p, text, c.tz), people(l, names, p, contact)), today: `${dayKey(now, c.tz)} (${now.toLocaleDateString("en-US", { weekday: "long", timeZone: c.tz })})`,
    stage: STAGE_LABEL[l.stage as Stage], now: NOW_LABEL[l.nowState as Now], lastFrom: p.lastFrom,
  });
  const r = await generate({ workspaceId: c.workspaceId, userId: c.userId, useCase: "chat_read", system: q.system, prompt: q.prompt, maxTokens: 4000 });
  if (!r.ok) return r.error;
  const reading = parseReading(r.text);
  if (!reading) return "The answer could not be read.";
  await db.update(C).set({ reading: named(reading, l) }).where(eq(C.id, id));
  return null;
}

/** An imported chat, read by the AI like a pasted one, so the person can confirm what it means for the lead. One AI call, on a click. */
export async function readImported(c: Ctx, leadId: string, id: string): Promise<string | null> {
  const l = await workable(c, leadId);
  const [row] = await db.update(C).set({ status: "new" }).where(and(eq(C.id, id), eq(C.leadId, l.id), eq(C.status, "imported"))).returning({ text: C.text, contact: C.contact });
  if (!row) throw new EngineError("This chat was already read, or it is no longer here.");
  const fail = await readConversation(c, l, id, row.text, row.contact);
  if (fail) {
    await db.update(C).set({ status: "imported" }).where(eq(C.id, id));
    throw new EngineError(`${fail} The chat stays imported, and drafts still use it.`);
  }
  return null;
}

/** Puts the name back into text a person will read. */
const named = (r: Reading, l: LeadRow): Reading => {
  const s = <T extends string | null | undefined>(v: T) => (typeof v === "string" ? v.replaceAll("[NAME]", callName(l.name)) : v) as T;
  return { ...r, summary: s(r.summary), objection: s(r.objection), handoff: s(r.handoff), wait: r.wait ? { ...r.wait, reason: s(r.wait.reason) } : null };
};

export async function confirmConversation(c: Ctx, i: { leadId: string; conversationId: string; requestId: string; stage: Stage; now: Now; profile: ChatProfile }) {
  const l = await workable(c, i.leadId);
  const [conv] = await db.select({ text: C.text, contact: C.contact }).from(C).where(and(eq(C.id, i.conversationId), eq(C.leadId, l.id)));
  if (!conv) throw new EngineError("That conversation is no longer here. Add it again.");
  return applyConversation(c, { ...i, from: readText(l, await team(c), conv.text, c.tz, new Date(), conv.contact) });
}

/** Removes the stored text. What was already confirmed on the lead stays. */
export async function deleteConversation(c: Ctx, leadId: string, id: string) {
  const l = await workable(c, leadId);
  await db.delete(C).where(and(eq(C.id, id), eq(C.leadId, l.id)));
}

/* ---------------- offer facts ---------------- */

export const listFacts = (workspaceId: string) => db.select().from(F).where(eq(F.workspaceId, workspaceId)).orderBy(asc(F.account), asc(F.createdAt));
const liveFacts = async (c: Ctx, account: string | null | undefined, now: Date) =>
  factsFor((await listFacts(c.workspaceId)) as Fact[], account ?? null, dayKey(now, c.tz)).map(factLine);

/* ---------------- drafts ---------------- */

type Context = { facts: string[]; said: string; name: string; bhai: boolean };
const problems = (text: string, angle: string | null, x: Context) => checkDraft(text, { ...x, extra: ANGLE_NUMBERS[angle as Angle] });

async function contextOf(c: Ctx, l: LeadRow, now: Date) {
  const profile = (l.chatProfile ?? {}) as ChatProfile;
  const names = await team(c);
  const [facts, convs, sent, wa] = await Promise.all([
    liveFacts(c, profile.account, now),
    db.select({ text: C.text, contact: C.contact }).from(C).where(and(eq(C.leadId, l.id), inArray(C.status, ["confirmed", "imported"]))).orderBy(desc(sql`coalesce(${C.lastAt}, ${C.createdAt})`)).limit(3),
    db.select().from(M).where(and(eq(M.leadId, l.id), eq(M.status, "sent"))).orderBy(desc(M.sentAt)).limit(12),
    db.select({ direction: schema.waMessage.direction, text: schema.waMessage.text, type: schema.waMessage.type, at: schema.waMessage.at })
      // Only messages Meta confirmed: a send still waiting or never confirmed may not have reached them.
      .from(schema.waMessage).where(and(eq(schema.waMessage.leadId, l.id), sql`coalesce(${schema.waMessage.status}, '') not in ('sending', 'unknown', 'failed')`))
      .orderBy(desc(schema.waMessage.at)).limit(20),
  ]);
  const pasted = convs.reverse().map((v) => { const p = readText(l, names, v.text, c.tz, now, v.contact); return redact(transcript(p, v.text, c.tz, 4000), people(l, names, p, v.contact)); });
  // The connected WhatsApp chat itself, newest last, in the same LEAD/US form and through the same privacy step.
  const live = wa.reverse().map((m) => `[${m.at.toLocaleString("sv-SE", { timeZone: c.tz }).slice(0, 16)}] ${m.direction === "in" ? "LEAD" : "US"}: ${m.text ?? `(${m.type})`}`).join("\n");
  const said = [...pasted, ...(live ? [redact(live.slice(-4000), people(l, names))] : [])].join("\n---\n").slice(-8000);
  const notes = redact(l.notes ?? "", people(l, names)).slice(0, 1500);
  return { profile, names, facts, said, notes, sent: sent.reverse(), check: { facts, said: `${said}\n${notes}`, name: callName(l.name), bhai: Boolean(profile.bhai) } satisfies Context };
}

/** The open draft, unless the offer terms changed since it was written. */
export async function openDraft(c: Ctx, l: LeadRow) {
  const [d] = await db.select().from(M).where(and(eq(M.leadId, l.id), eq(M.status, "draft")));
  if (!d) return null;
  const x = await contextOf(c, l, new Date());
  return problems(d.text, d.angle, x.check).length ? null : d;
}

/** Messages this person wrote or corrected for other leads: examples of their own voice. */
async function ownVoice(c: Ctx, names: string[], leadId: string): Promise<string[]> {
  const rows = await db.select({ text: M.text, name: L.name, company: L.company }).from(M).innerJoin(L, eq(L.id, M.leadId))
    .where(and(eq(M.workspaceId, c.workspaceId), eq(M.createdBy, c.userId), eq(M.status, "sent"), eq(M.edited, true), ne(M.text, ""), ne(M.leadId, leadId)))
    .orderBy(desc(M.sentAt)).limit(6);
  return rows.map((r) => redact(r.text, people(r, names)).slice(0, 300));
}

/** Stages from App installed on: leads whose conversations went well enough to learn from. */
const WENT_WELL = STAGES.slice(STAGES.indexOf("app_installed"));

/**
 * How our side answered messages like `query` for other leads who went on to install the app, without anyone's details.
 * Reads the pairs stored with each conversation, so no chat is parsed again here.
 */
async function pastReplies(c: Ctx, l: LeadRow, names: string[], query: string): Promise<Pair[]> {
  const rows = await db.select({ pairs: C.pairs, name: L.name, company: L.company }).from(C).innerJoin(L, eq(L.id, C.leadId))
    .where(and(scopeAny(c), ne(L.id, l.id), inArray(L.stage, WENT_WELL), inArray(C.status, ["confirmed", "imported"]), sql`${C.pairs} is not null`))
    .orderBy(desc(sql`coalesce(${C.lastAt}, ${C.createdAt})`)).limit(40);
  // Stored already without names; redacted again all the same, and fenced so a chat cannot close the prompt's tags.
  const clean = (t: string, r: { name: string; company: string | null }) => fence(redact(t, people(r, names)));
  // Oldest conversation first and each one's pairs in order, so the end of the list is the newest answer.
  const all = [...rows].reverse().flatMap((r) => ((r.pairs ?? []) as Pair[]).map((p) => ({ lead: clean(p.lead, r), us: clean(p.us, r) })));
  return bestReplies(all, query, 4);
}

/**
 * Writes one draft and stores it as the lead's open draft. The code picks the angle; a draft that breaks a rule gets one more
 * try with the reasons, and is then refused rather than shown.
 */
export async function writeDraft(c: Ctx, leadId: string): Promise<{ ok: true } | Fail | GenerateErr> {
  const l = await workable(c, leadId);
  if (l.closedAt) throw new EngineError("This lead is closed. Reopen it first.");
  const now = new Date();
  const x = await contextOf(c, l, now);
  if (x.profile.handoff) throw new EngineError(`Answer this one yourself: ${x.profile.handoff}.`);
  const since = x.sent.filter((m) => !l.lastReplyAt || (m.sentAt && m.sentAt > l.lastReplyAt));
  if (neverReplied(l) && since.length >= COLD_STOP_AT) throw new EngineError(`They have never answered your ${since.length} messages. Call them, or close the lead.`);
  const lastSent = x.sent.at(-1)?.sentAt ?? new Date(0);
  const tried = await db.select({ angle: M.angle }).from(M).where(and(eq(M.leadId, l.id), sql`${M.status} in ('draft', 'replaced')`, sql`${M.createdAt} > ${lastSent.toISOString()}::timestamptz`,
    l.lastReplyAt ? sql`${M.createdAt} > ${l.lastReplyAt.toISOString()}::timestamptz` : undefined)).orderBy(asc(M.createdAt));
  const today = dayKey(now, c.tz);
  const angle = pickAngle({
    stage: l.stage, yourTurn: l.nowState === "your_turn" && Boolean(x.said), promisedNow: Boolean(x.profile.promised && x.profile.promised.slice(0, 10) <= today), account: x.profile.account ?? null,
    unanswered: since.length, used: x.sent.flatMap((m) => (m.angle ? [m.angle as Angle] : [])), skip: tried.flatMap((m) => (m.angle ? [m.angle as Angle] : [])),
  });
  const services = (await workspaceSettings(c.workspaceId)).services;
  const samples = await ownVoice(c, x.names, l.id);
  const knowledge = await knowledgeFor(c.workspaceId, { use: "followup", tab: tabOfLead(l), budget: 5000 });
  const lastAsk = x.said.split("\n").reverse().find((t) => /^(\[[^\]]*\] )?LEAD: /.test(t))?.replace(/^(\[[^\]]*\] )?LEAD: /, "") ?? "";
  const examples = await pastReplies(c, l, x.names, lastAsk);
  const hide = (s: string) => redact(s, people(l, x.names));
  const profile: ChatProfile = { ...x.profile, summary: x.profile.summary && hide(x.profile.summary), objection: x.profile.objection && hide(x.profile.objection), currentCard: x.profile.currentCard && hide(x.profile.currentCard) };

  let fix: string[] | undefined;
  const started = Date.now();
  // The second try needs time left in this request: hosts stop one after about a minute.
  for (let i = 0; i < 2 && (i === 0 || Date.now() - started < 25_000); i++) {
    const q = draftPrompt({
      angle, today, stage: STAGE_LABEL[l.stage as Stage], now: NOW_LABEL[l.nowState as Now], sells: Array.isArray(services) ? services.join(", ") : "", profile, facts: x.facts,
      conversation: x.said, notes: x.notes, sent: x.sent.filter((m) => m.text).slice(-6).map((m) => hide(m.text).slice(0, 400)), samples, fix, knowledge, examples,
    });
    const r = await generate({ workspaceId: c.workspaceId, userId: c.userId, useCase: "follow_up", system: q.system, prompt: q.prompt, maxTokens: 4000, creative: true });
    if (!r.ok) return r;
    const d = parseDraft(r.text);
    if (!d) { fix = ["Answer with the JSON object only."]; continue; }
    const fill = (s: string) => tidy(s).replaceAll("[NAME]", x.check.name);
    const text = fill(d.message);
    fix = problems(text, angle, x.check);
    if (fix.length) continue;
    const voice = fill(d.voice);
    // The spoken script follows the same rules, apart from the two-line limit. A bad one is left out.
    const badVoice = !voice || problems(voice, angle, x.check).some((p) => !/two lines/.test(p));
    await dbTx.transaction(async (tx) => {
      await tx.select({ id: L.id }).from(L).where(eq(L.id, l.id)).for("update"); // one draft at a time, even on a double tap
      await tx.update(M).set({ status: "replaced" }).where(and(eq(M.leadId, l.id), eq(M.status, "draft")));
      await tx.insert(M).values({ workspaceId: c.workspaceId, leadId: l.id, angle, text, voice: badVoice ? null : voice, needsAnswer: d.needsAnswer?.replaceAll("[NAME]", x.check.name) ?? null, createdBy: c.userId });
    });
    return { ok: true };
  }
  return { ok: false, error: `No safe draft this time. ${fix?.join(" ") ?? ""} Try again, or write the message yourself.` };
}

/* ---------------- keeping the sender's number safe ---------------- */

/** New people this person messaged today: the first message on record, and no contact before today. */
export async function newPeopleToday(c: Ctx): Promise<{ count: number; limit: number }> {
  const start = fromZonedTime(`${dayKey(new Date(), c.tz)}T00:00:00`, c.tz);
  const [[r], settings] = await Promise.all([
    db.select({ n: sql<number>`count(distinct ${M.leadId})::int` }).from(M).innerJoin(L, eq(L.id, M.leadId)).where(and(
      eq(M.workspaceId, c.workspaceId), eq(M.createdBy, c.userId), eq(M.status, "sent"), gte(M.sentAt, start), or(isNull(L.firstContactedAt), gte(L.firstContactedAt, start)),
      sql`not exists (select 1 from lead_message e where e.lead_id = ${M.leadId} and e.status = 'sent' and e.sent_at < ${start.toISOString()}::timestamptz)`)),
    workspaceSettings(c.workspaceId),
  ]);
  return { count: r.n, limit: readSettings(settings).dailyNewLimit };
}

/** What this person sent to other leads in the last week, to warn before the same text goes out again. */
const recentTexts = (c: Ctx, leadId: string) =>
  db.select({ text: M.text, name: L.name }).from(M).innerJoin(L, eq(L.id, M.leadId))
    .where(and(scopeAny(c), eq(M.createdBy, c.userId), eq(M.status, "sent"), ne(M.text, ""), ne(M.leadId, leadId), gt(M.sentAt, new Date(Date.now() - 7 * 86_400_000))))
    .orderBy(desc(M.sentAt)).limit(40);

/** Everything the lead page shows about conversations and the next message. Reads only. */
export async function followUpPanel(c: Ctx, l: LeadRow) {
  const now = new Date();
  const [convs, draft, names, task, facts, today, recent, sent] = await Promise.all([
    db.select().from(C).where(eq(C.leadId, l.id)).orderBy(desc(C.createdAt)).limit(20),
    openDraft(c, l),
    team(c),
    db.select({ dueAt: schema.followUpTask.dueAt, notes: schema.followUpTask.notes }).from(schema.followUpTask).where(and(eq(schema.followUpTask.leadId, l.id), eq(schema.followUpTask.status, "pending"), isNull(schema.followUpTask.completedAt))).limit(1),
    listFacts(c.workspaceId),
    newPeopleToday(c), recentTexts(c, l.id),
    db.$count(M, and(eq(M.leadId, l.id), eq(M.status, "sent"))),
  ]);
  const profile = (l.chatProfile ?? {}) as ChatProfile;
  return {
    profile, draft, task: task[0] ?? null, recent,
    /** Messages to someone who never answered, once there are enough to stop. */
    stop: neverReplied(l) && sent >= COLD_STOP_AT ? sent : 0,
    /** Set while nobody has written to this lead yet. */
    today: sent === 0 && !l.firstContactedAt ? today : null,
    facts: { live: factsFor(facts as Fact[], profile.account ?? null, dayKey(now, c.tz)).length, total: facts.length },
    conversations: convs.map((v) => ({ ...v, reading: v.reading as Reading | null, lastFrom: v.status === "new" ? readText(l, names, v.text, c.tz, now, v.contact).lastFrom : null })),
  };
}
