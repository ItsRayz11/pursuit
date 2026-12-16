/**
 * Sheet ingestion against the isolated staging database, with Google stubbed out.
 * Run with:  INTEGRATION=1 DATABASE_URL=<staging> npx vitest run src/lib/sheetsync.int.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const RUN = process.env.INTEGRATION === "1" && /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "");
const d = RUN ? describe : describe.skip;

const header = "Contacted y,Status,id,created_time,campaign_name,platform,full_name,whatsapp_number,whatsapp_number,Lead Follow Up,Notes,Card Status,onboarded,company_name,website";
// Dates relative to today, so the "recent lead" rule does not make the tests age out.
const today = (() => { const d = new Date(); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; })();
let body: string[] = [];
const csv = () => [header, ...body].join("\n");

d("sheet ingestion (database)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let sync: typeof import("@/lib/sheetsync");
  let workspaceId: string, memberId: string, memberName: string, connId: string;
  const tag = crypto.randomUUID().slice(0, 6);
  const id = (n: number) => `INT${tag}${n}`;

  beforeAll(async () => {
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    sync = await import("@/lib/sheetsync");
    const [m] = await db.select().from(schema.workspaceMember).where(eq(schema.workspaceMember.role, "admin")).limit(1);
    if (!m) throw new Error("Run the e2e suite first so a workspace exists.");
    workspaceId = m.workspaceId; memberId = m.id; memberName = m.displayName;
    const [c] = await db.insert(schema.spreadsheetConnection).values({ workspaceId, spreadsheetId: `INTSHEET${tag}`.padEnd(24, "x"), title: "INT test" }).returning();
    connId = c.id;
    await db.insert(schema.worksheetMapping).values({ connectionId: connId, sheetGid: "1", sheetTitle: "t", enabled: true, confirmedAt: new Date(), columnMap: (await import("@/lib/sheetparse")).DEFAULT_COLUMN_MAP });
    vi.stubGlobal("fetch", async () => new Response(csv(), { status: 200, headers: { "content-type": "text/csv" } }));
  });

  afterAll(async () => {
    if (!RUN) return;
    vi.unstubAllGlobals();
    await db.delete(schema.lead).where(eq(schema.lead.connectionId, connId));
    await db.delete(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connId));
  });

  const leads = () => db.select().from(schema.lead).where(eq(schema.lead.connectionId, connId));

  it("imports new rows once and assigns by owner name", async () => {
    body = [
      `,,${id(1)},11/2/2026,camp,fb,Ann One,ann${tag}@example.com,0300${tag.replace(/\D/g, "").padEnd(7, "1").slice(0, 7)}`,
      `📄 ${memberName},,${id(2)},${today},camp,ig,Bob Two,,`,
      `Nobody Known,,${id(3)},11/3/2026,camp,ig,Cy Three,,`,
      `,,,,,,,,`,
    ];
    const a = await sync.syncConnection(connId, "manual");
    expect(a.created).toBe(3);
    expect(a.assigned).toBe(1);
    const rows = await leads();
    expect(rows).toHaveLength(3);
    const bob = rows.find((r) => r.externalId === id(2))!;
    expect(bob.ownerId).toBe(memberId);
    const t = await db.select().from(schema.followUpTask).where(eq(schema.followUpTask.leadId, bob.id));
    expect(t).toHaveLength(1);
    const cy = rows.find((r) => r.externalId === id(3))!;
    expect(cy.ownerId).toBeNull();
    const conflicts = await db.select().from(schema.syncConflict).where(eq(schema.syncConflict.connectionId, connId));
    expect(conflicts.map((c) => c.field)).toContain("unmapped_owner");
  });

  it("running again changes nothing (idempotent)", async () => {
    const b = await sync.syncConnection(connId, "cron");
    expect(b.created).toBe(0);
    expect(b.updated).toBe(0);
    expect(await leads()).toHaveLength(3);
  });

  it("two syncs at once never create duplicates", async () => {
    body.push(`,,${id(4)},11/4/2026,camp,fb,Dee Four,,`, `,,${id(5)},11/4/2026,camp,fb,Eve Five,,`);
    await Promise.allSettled([sync.syncConnection(connId, "cron"), sync.syncConnection(connId, "cron")]);
    expect(await leads()).toHaveLength(5);
  });

  it("a run that runs out of time is partial, not failed, and keeps the rows it wrote", async () => {
    body.push(...Array.from({ length: 30 }, (_, i) => `,,${id(100 + i)},11/5/2026,camp,fb,Batch ${i},,`));
    const { sheetHealth } = await import("@/lib/sheethealth");
    const state = async () => (await sheetHealth([workspaceId])).find((h) => h.id === connId)?.state;
    const health = async () => (await db.select().from(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connId)))[0];
    await db.update(schema.spreadsheetConnection).set({ healthy: false, lastError: "old failure" }).where(eq(schema.spreadsheetConnection.id, connId));

    // No time left to even read the sheet: proves nothing, so an old error stays.
    const r = await sync.syncConnection(connId, "cron", undefined, Date.now() + 1);
    expect(r.partial).toBe(true);
    const [job] = await db.select().from(schema.syncJob).where(eq(schema.syncJob.connectionId, connId)).orderBy((await import("drizzle-orm")).desc(schema.syncJob.startedAt)).limit(1);
    expect(job.status).toBe("partial");
    expect((await health()).healthy).toBe(false);
    expect(await state()).toBe("error");

    // Read the sheet, then ran out of time before saving: the sheet works, so the old error clears, but nothing is "importing".
    vi.stubGlobal("fetch", async () => { await new Promise((ok) => setTimeout(ok, 1_500)); return new Response(csv(), { status: 200, headers: { "content-type": "text/csv" } }); });
    await sync.syncConnection(connId, "cron", undefined, Date.now() + 2_100);
    vi.stubGlobal("fetch", async () => new Response(csv(), { status: 200, headers: { "content-type": "text/csv" } }));
    expect(await health()).toMatchObject({ healthy: true, lastError: null });
    expect(await state()).toBe("ok");

    // Rows saved by a run that then stopped at the time limit: "importing".
    await db.insert(schema.syncJob).values({ connectionId: connId, trigger: "cron", status: "partial", rowsCreated: 5, finishedAt: new Date() });
    expect(await state()).toBe("importing");
    const conn = await health();
    expect(conn.healthy).toBe(true);
    const done = await sync.syncConnection(connId, "cron");
    expect(done.partial).toBe(false);
    expect(await leads()).toHaveLength(35);
    body.splice(-30);
    await db.delete(schema.lead).where((await import("drizzle-orm")).like(schema.lead.externalId, `INT${tag}1__`));
  });

  it("many rows with the same unknown owner open one question, not one per row", async () => {
    const ghost = "Ghost Person"; // owner names lose digits and emoji, so no tag here
    body.push(...Array.from({ length: 20 }, (_, i) => `${ghost},,${id(200 + i)},11/6/2026,camp,fb,Ghosted ${i},,`));
    try {
      await sync.syncConnection(connId, "cron");
      const open = await db.select().from(schema.syncConflict).where(eq(schema.syncConflict.connectionId, connId));
      expect(open.filter((c) => c.sheetValue === ghost)).toHaveLength(1);
    } finally {
      body.splice(-20);
      await db.delete(schema.lead).where((await import("drizzle-orm")).like(schema.lead.externalId, `INT${tag}2__`));
    }
  });

  it("row order and row numbers do not matter", async () => {
    body.reverse();
    const r = await sync.syncConnection(connId, "cron");
    expect(r.created).toBe(0);
    expect(await leads()).toHaveLength(5);
  });

  it("updates source fields but never CRM-owned fields", async () => {
    const [ann] = (await leads()).filter((l) => l.externalId === id(1));
    await db.update(schema.lead).set({ status: "interested", ownerId: memberId }).where(eq(schema.lead.id, ann.id));
    body = body.map((r) => (r.includes(id(1)) ? r.replace("Ann One", "Ann Renamed") : r));
    const r = await sync.syncConnection(connId, "cron");
    expect(r.updated).toBe(1);
    const [after] = (await leads()).filter((l) => l.externalId === id(1));
    expect(after.name).toBe("Ann Renamed");
    expect(after.status).toBe("interested");
    expect(after.ownerId).toBe(memberId);
  });

  it("a CRM edit is never overwritten by a later sheet edit; it becomes a conflict once", async () => {
    const [ann] = (await leads()).filter((l) => l.externalId === id(1));
    await db.update(schema.lead).set({ name: "Corrected In CRM" }).where(eq(schema.lead.id, ann.id));
    body = body.map((r) => (r.includes(id(1)) ? r.replace("Ann Renamed", "Ann Sheet Edit").replace(",camp,", ",camp2,") : r));
    const r = await sync.syncConnection(connId, "cron");
    expect(r.conflicts).toBe(1);
    const [after] = (await leads()).filter((l) => l.externalId === id(1));
    expect(after.name).toBe("Corrected In CRM");
    expect(after.campaign).toBe("camp2"); // an untouched field still follows the sheet
    const again = await sync.syncConnection(connId, "cron");
    expect(again.conflicts).toBe(0);
  });

  it("a row that disappears from the sheet never deletes the lead", async () => {
    body = body.filter((r) => !r.includes(id(5)));
    await sync.syncConnection(connId, "cron");
    expect(await leads()).toHaveLength(5);
  });

  it("flags a possible duplicate instead of merging", async () => {
    body.push(`,,${id(6)},11/5/2026,camp,fb,Ann Again,ann${tag}@example.com,`);
    const r = await sync.syncConnection(connId, "cron");
    expect(r.possibleDuplicates).toBe(1);
    const dup = (await leads()).find((l) => l.externalId === id(6))!;
    expect((dup.custom as { possibleDuplicateOf?: string }).possibleDuplicateOf).toBeTruthy();
    expect(dup.mergedIntoId).toBeNull();
  });

  it("reads company and website from the sheet, and only fills fields the team left empty", async () => {
    body.push(`,,${id(7)},11/5/2026,camp,fb,Cara Seven,,,,,,,SR Solar,srsolar${tag}.pk`);
    await sync.syncConnection(connId, "cron");
    const l = (await leads()).find((x) => x.externalId === id(7))!;
    expect(l).toMatchObject({ company: "SR Solar", website: `srsolar${tag}.pk`, companyDomain: `srsolar${tag}.pk` });
    await db.update(schema.lead).set({ company: "Typed by the team" }).where(eq(schema.lead.id, l.id));
    body = body.map((r) => (r.includes(id(7)) ? r.replace("SR Solar", "SR Solar Pvt") : r));
    await sync.syncConnection(connId, "cron");
    const after = (await leads()).find((x) => x.externalId === id(7))!;
    expect(after.company).toBe("Typed by the team");
  });

  it("brings the sheet's existing progress into the CRM", async () => {
    body = [
      `📄 ${memberName},💬 WhatsApp,${id(10)},${today},camp,fb,Dee Ten,,,🔄 48H Follow-up,Called twice,2.🔗 Referral Code Share,FALSE`,
      `📄 ${memberName},❌ Not Interested,${id(11)},${today},camp,fb,Eve Eleven,,,,,,FALSE`,
      `,,${id(12)},${today},camp,fb,Fay Twelve,,,,,,FALSE`,
    ];
    const a = await sync.syncConnection(connId, "manual");
    expect(a.progressed).toBeGreaterThanOrEqual(2);
    const all = await leads();
    const dee = all.find((l) => l.externalId === id(10))!;
    expect(dee.status).toBe("contacted");
    expect(dee.followUpStep).toBe("h48");
    expect(dee.ownerId).toBe(memberId);
    expect(dee.appDownloadedAt).not.toBeNull();
    expect(dee.referralSharedAt).not.toBeNull();
    expect(dee.cardPurchasedAt).toBeNull();
    const tasks = await db.select().from(schema.followUpTask).where(eq(schema.followUpTask.leadId, dee.id));
    expect(tasks.filter((t) => t.status === "pending").map((t) => t.step)).toEqual(["h48"]);
    const acts = await db.select().from(schema.leadActivity).where(eq(schema.leadActivity.leadId, dee.id));
    expect(acts.some((x) => x.type === "note" && x.summary === "Note from the sheet: Called twice")).toBe(true);

    const eve = all.find((l) => l.externalId === id(11))!;
    expect(eve.status).toBe("not_interested");
    expect(eve.closedAt).not.toBeNull();
    expect(eve.followUpStep).toBe("completed");
    const eveTasks = await db.select().from(schema.followUpTask).where(eq(schema.followUpTask.leadId, eve.id));
    expect(eveTasks.filter((t) => t.status === "pending")).toHaveLength(0);

    const fay = all.find((l) => l.externalId === id(12))!;
    expect(fay.status).toBe("new"); // nothing recorded in the sheet: stays new
  });

  it("assigns existing unassigned leads once their owner name is known (backfill)", async () => {
    await db.delete(schema.identityAlias).where(eq(schema.identityAlias.alias, "Someone Else")); // leftover from an earlier run
    // Gus arrives with an unknown owner name, so he is imported unassigned.
    body = [`Someone Else,,${id(13)},${today},camp,fb,Gus Thirteen,,,🕒 24H Follow-up,,,FALSE`];
    await sync.syncConnection(connId, "manual");
    let gus = (await leads()).find((l) => l.externalId === id(13))!;
    expect(gus.ownerId).toBeNull();
    expect(gus.followUpStep).toBe("h24");
    // The team links that name to a person. The already-imported lead is assigned right away, without waiting for a sheet change.
    const [m] = await db.select().from(schema.workspaceMember).where(eq(schema.workspaceMember.id, memberId));
    const ops = await import("@/lib/sheetops");
    const r = await ops.linkAlias(workspaceId, m.userId, "Someone Else", memberId);
    expect(r.assigned).toBeGreaterThanOrEqual(1);
    gus = (await leads()).find((l) => l.externalId === id(13))!;
    expect(gus.ownerId).toBe(memberId);
    // He sits in the 24H stage, so linking his owner also gives him an open task, or he would never show in the follow-up lists.
    const gusTasks = await db.select().from(schema.followUpTask).where(eq(schema.followUpTask.leadId, gus.id));
    expect(gusTasks.filter((t) => t.status === "pending").map((t) => t.step)).toEqual(["h24"]);
    expect(gus.nextFollowUpAt).not.toBeNull();
    // Linking again does not take a lead from someone who has it.
    const again = await ops.linkAlias(workspaceId, m.userId, "Someone Else", memberId);
    expect(again.assigned).toBe(0);
    await db.delete(schema.identityAlias).where(eq(schema.identityAlias.alias, "Someone Else"));
  });

  it("follows later sheet changes, and a newer sheet change wins over an older CRM edit", async () => {
    const dee = () => leads().then((r) => r.find((l) => l.externalId === id(10))!);
    body = [`📄 ${memberName},⭐ Interested,${id(10)},${today},camp,fb,Dee Ten,,,🕒 24H Follow-up,Called twice,2.🔗 Referral Code Share,FALSE`];
    await sync.syncConnection(connId, "manual");
    let d = await dee();
    expect(d.status).toBe("interested");
    expect(d.followUpStep).toBe("h24");

    // A teammate changes the status in the CRM. An unrelated change in the row (the note) must not undo it.
    await db.update(schema.lead).set({ status: "proposal_sent" }).where(eq(schema.lead.id, d.id));
    body = [`📄 ${memberName},⭐ Interested,${id(10)},${today},camp,fb,Dee Ten,,,🕒 24H Follow-up,Called three times,2.🔗 Referral Code Share,FALSE`];
    await sync.syncConnection(connId, "manual");
    d = await dee();
    expect(d.status).toBe("proposal_sent");
    expect(d.notes).toBe("Called three times");
    // Then someone changes the status in the sheet: that is the newer change, so it wins.
    // ("Not Interested" means the same with or without card steps, so this holds whatever the shared test workspace has switched on.)
    body = [`📄 ${memberName},❌ Not Interested,${id(10)},${today},camp,fb,Dee Ten,,,⏳ Final Follow-up,Called three times,2.🔗 Referral Code Share,FALSE`];
    await sync.syncConnection(connId, "manual");
    d = await dee();
    expect(d.status).toBe("not_interested");
    expect(d.closedAt).not.toBeNull();
  });

  it("an unrelated change in the row does not undo a CRM status the sheet has no wording for", async () => {
    const ivy = () => leads().then((r) => r.find((l) => l.externalId === id(20))!);
    const row = (note: string) => `📄 ${memberName},⭐ Interested,${id(20)},${today},camp,fb,Ivy Twenty,,,🕒 24H Follow-up,${note},,FALSE`;
    body = [row("Note one")];
    await sync.syncConnection(connId, "manual");
    let l = await ivy();
    expect(l.status).toBe("interested");
    // The team moves the lead to a status the sheet has no wording for; the write-back would record that as already agreed.
    await db.update(schema.lead).set({ status: "proposal_sent", custom: { ...(l.custom as object), progressBase: { status: "proposal_sent", step: "h24", closed: false } } }).where(eq(schema.lead.id, l.id));
    body = [row("Note two")]; // only the notes column changes in the sheet
    await sync.syncConnection(connId, "manual");
    l = await ivy();
    expect(l.status).toBe("proposal_sent");
    const acts = await db.select().from(schema.leadActivity).where(eq(schema.leadActivity.leadId, l.id));
    expect(acts.some((a) => a.summary === "Note from the sheet: Note two")).toBe(true);
  });

  it("assigns by first name and by the tab's name, and keeps the sheet's notes on the lead", async () => {
    const first = memberName.trim().split(/\s+/)[0];
    await db.update(schema.worksheetMapping).set({ sheetTitle: `Facebook Form - WhatsApp (${first})` }).where(eq(schema.worksheetMapping.connectionId, connId));
    body = [
      `📄 ${first},⭐ Interested,${id(40)},${today},camp,fb,Owner By First,,,,Asked for rates,,FALSE`,
      `,,${id(41)},${today},camp,fb,Owner By Tab,,,,,,FALSE`,
    ];
    await sync.syncConnection(connId, "manual");
    const all = await leads();
    const a = all.find((l) => l.externalId === id(40))!, b = all.find((l) => l.externalId === id(41))!;
    expect(a.ownerId).toBe(memberId);
    expect(b.ownerId).toBe(memberId);
    expect(a.notes).toBe("Asked for rates");
    // Notes typed in the app and then changed in the sheet: both texts are kept.
    await db.update(schema.lead).set({ notes: "Asked for rates\nSent the deck" }).where(eq(schema.lead.id, a.id));
    body[0] = body[0].replace("Asked for rates", "Will decide Monday");
    await sync.syncConnection(connId, "manual");
    const a2 = (await leads()).find((l) => l.externalId === id(40))!;
    expect(a2.notes).toBe("Will decide Monday\nAsked for rates\nSent the deck");
    await db.update(schema.worksheetMapping).set({ sheetTitle: "t" }).where(eq(schema.worksheetMapping.connectionId, connId));
  });

  it("the worker runs every connection, least recently attempted first", async () => {
    const r = await sync.syncAllConnections(30_000);
    expect(r.connections).toBeGreaterThan(0);
    expect(r.failed).toBe(0);
  });

  it("an unreadable (private) sheet is reported and marks the connection unhealthy", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>sign in</html>", { status: 200, headers: { "content-type": "text/html" } }));
    await sync.syncConnection(connId, "cron");
    const [c] = await db.select().from(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connId));
    expect(c.healthy).toBe(false);
    expect(c.lastError).toMatch(/not readable/);
    vi.stubGlobal("fetch", async () => new Response(csv(), { status: 200, headers: { "content-type": "text/csv" } }));
    await sync.syncConnection(connId, "cron");
    const [ok] = await db.select().from(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connId));
    expect(ok.healthy).toBe(true); // recovers on its own
  });

  it("keeps one lead when a shortened id is repaired in the sheet, and when it is shortened again", async () => {
    const mail = `weak${tag}@example.com`;
    const row = (ext: string) => `,,${ext},11/2/2026,camp,fb,Weak Id,${mail},`;
    const mine = async () => (await leads()).filter((l) => l.emailNorm === mail);
    body = [row("1.23E+17")];
    await sync.syncConnection(connId, "manual");
    const [first] = await mine();
    expect(first.externalId).toBe(`e:${mail}`);
    body = [row(id(901))];
    await sync.syncConnection(connId, "manual");
    expect((await mine()).map((l) => [l.id, l.externalId])).toEqual([[first.id, id(901)]]);
    body = [row("1.23E+17")];
    await sync.syncConnection(connId, "manual");
    expect((await mine()).map((l) => [l.id, l.externalId])).toEqual([[first.id, id(901)]]);
  });
});
