/**
 * Write-back against the isolated staging database, with Google replaced by an in-memory sheet.
 * Run with:  INTEGRATION=1 DATABASE_URL=<staging> npx vitest run src/lib/sheetwrite.int.test.ts
 */
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const RUN = process.env.INTEGRATION === "1" && /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "");
const d = RUN ? describe : describe.skip;

const HEADER = ["Contacted y", "Status", "Lead Follow Up", "id", "created_time", "campaign_name", "platform", "full_name", "whatsapp_number", "email"];
let grid: string[][] = [];
let writes: { range: string; value: string }[] = [];
let appended: string[][] = [];
/** Columns (0-based) holding formulas that show nothing: empty in the normal read, filled in the formula read. */
let formulaCols = new Set<number>();
let gridCols = 26;
let grown = 0;

const colIndex = (letters: string) => letters.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });

/** A tiny fake of the parts of the Sheets API the app uses. */
async function fakeGoogle(url: string, init?: RequestInit) {
  const u = String(url);
  if (u.includes("oauth2.googleapis.com")) return json({ access_token: "t", expires_in: 3600 });
  if (u.includes("fields=sheets.properties")) return json({ sheets: [{ properties: { sheetId: 5, title: "Leads", gridProperties: { columnCount: gridCols } } }] });
  if (u.includes("/values:batchGet")) {
    const m = decodeURIComponent(u).match(/!([A-Z]+):([A-Z]+)/)!;
    const a = colIndex(m[1]), b = colIndex(m[2]);
    const cols: string[][] = [];
    for (let c = a; c <= b; c++) cols.push(grid.map((r) => r[c] ?? (formulaCols.has(c) ? "=IF(A1=\"\",\"\",1)" : "")));
    return json({ valueRanges: [{ values: cols }] });
  }
  if (u.endsWith(":batchUpdate") && !u.includes("/values")) {
    const body = JSON.parse(String(init?.body)) as { requests: { appendDimension: { length: number } }[] };
    grown += body.requests[0].appendDimension.length; gridCols += body.requests[0].appendDimension.length;
    return json({});
  }
  if (u.includes("/values:batchUpdate")) {
    const body = JSON.parse(String(init?.body)) as { data: { range: string; values: string[][] }[] };
    for (const x of body.data) {
      const m = x.range.match(/!([A-Z]+)(\d+)$/)!;
      const r = Number(m[2]) - 1, c = colIndex(m[1]);
      while (grid.length <= r) grid.push([]);
      grid[r][c] = x.values[0][0];
      writes.push({ range: x.range, value: x.values[0][0] });
    }
    return json({});
  }
  if (u.includes(":append")) {
    const body = JSON.parse(String(init?.body)) as { values: string[][] };
    for (const row of body.values) { grid.push(row); appended.push(row); }
    return json({});
  }
  if (u.includes("/values/")) return json({ values: grid.map((r) => [...r]) });
  return new Response("not found", { status: 404 });
}

d("write-back (database, fake Google)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let write: typeof import("@/lib/sheetwrite");
  let ops: typeof import("@/lib/sheetops");
  let workspaceId: string, userId: string, memberId: string, connId: string, mapId: string;
  const tag = crypto.randomUUID().slice(0, 6);
  const rowOf = (id: string) => grid.findIndex((r) => r[3] === id);
  const cell = (id: string, header: string) => grid[rowOf(id)]?.[HEADER.indexOf(header)] ?? "";

  const mkLead = async (id: string, vals: Partial<typeof schema.lead.$inferInsert>, custom: Record<string, unknown>) => {
    const [l] = await db.insert(schema.lead).values({
      workspaceId, name: "Name", acquiredAt: new Date(), connectionId: connId, sheetGid: "5", externalId: id, createdBy: "sheet-sync", ...vals, custom,
    }).returning();
    return l;
  };
  const leadOf = async (id: string) => (await db.select().from(schema.lead).where(eq(schema.lead.id, id)))[0];
  const row = (o: Record<string, string>) => HEADER.map((h) => o[h] ?? "");

  beforeAll(async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "bot@proj.iam.gserviceaccount.com";
    process.env.GOOGLE_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString().replace(/\n/g, "\\n");
    ({ db, schema } = await import("@/db"));
    ({ eq } = await import("drizzle-orm"));
    write = await import("@/lib/sheetwrite");
    ops = await import("@/lib/sheetops");
    const [m] = await db.select().from(schema.workspaceMember).where(eq(schema.workspaceMember.role, "admin")).limit(1);
    if (!m) throw new Error("Run the e2e suite first so a workspace exists.");
    workspaceId = m.workspaceId; userId = m.userId; memberId = m.id;
    const [c] = await db.insert(schema.spreadsheetConnection).values({ workspaceId, spreadsheetId: `WBSHEET${tag}`.padEnd(24, "x"), title: "WB test", mode: "two_way" }).returning();
    connId = c.id;
    const [mp] = await db.insert(schema.worksheetMapping).values({
      connectionId: connId, sheetGid: "5", sheetTitle: "Leads", enabled: true, confirmedAt: new Date(), valueMaps: { writeProgress: true },
      columnMap: (await import("@/lib/sheetparse")).DEFAULT_COLUMN_MAP,
    }).returning();
    mapId = mp.id;
    vi.stubGlobal("fetch", fakeGoogle);
  });
  afterAll(async () => {
    if (!RUN) return;
    vi.unstubAllGlobals();
    await db.delete(schema.lead).where(eq(schema.lead.connectionId, connId));
    await db.delete(schema.lead).where(eq(schema.lead.createdBy, `wb-${tag}`));
    await db.delete(schema.spreadsheetConnection).where(eq(schema.spreadsheetConnection.id, connId));
  });

  it("writes a CRM edit to the sheet row found by id, then goes quiet", async () => {
    const id = `WB${tag}1`;
    grid = [HEADER, row({ id, full_name: "Old Name", whatsapp_number: "0300 111", email: "a@x.com" })];
    const l = await mkLead(id, { name: "New Name", phoneRaw: "0300 111", email: "a@x.com" }, { sheetBase: { name: "Old Name", phoneRaw: "0300 111", email: "a@x.com", campaign: null, source: null } });
    writes = [];
    const r = await write.pushConnection(connId);
    expect(r.errors).toEqual([]);
    expect(r.updated).toBe(1);
    expect(cell(id, "full_name")).toBe("New Name");
    expect(writes.map((w) => w.range)).toEqual(["'Leads'!H2"]);
    const after = await leadOf(l.id);
    expect((after.custom as { sheetBase: { name: string } }).sheetBase.name).toBe("New Name");
    writes = [];
    const again = await write.pushConnection(connId);
    expect(again.updated).toBe(0);
    expect(writes).toHaveLength(0); // nothing differs any more: nothing written, and the sheet was not even read
  });

  it("never overwrites a cell the sheet changed too: it records a difference", async () => {
    const id = `WB${tag}2`;
    grid = [HEADER, row({ id, full_name: "Sheet Changed", whatsapp_number: "0300 222" })];
    const l = await mkLead(id, { name: "Crm Changed", phoneRaw: "0300 222" }, { sheetBase: { name: "Original", phoneRaw: "0300 222", email: null, campaign: null, source: null } });
    writes = [];
    await write.pushConnection(connId, { leadId: l.id });
    expect(cell(id, "full_name")).toBe("Sheet Changed");
    expect(writes).toHaveLength(0);
    const open = await db.select().from(schema.syncConflict).where(eq(schema.syncConflict.leadId, l.id));
    expect(open.map((c) => [c.field, c.sheetValue, c.crmValue])).toEqual([["name", "Sheet Changed", "Crm Changed"]]);
  });

  it("writes status and follow-up stage in the sheet's own wording", async () => {
    const id = `WB${tag}3`;
    grid = [HEADER, row({ id, full_name: "Dee", Status: "💬 WhatsApp", "Lead Follow Up": "🕒 24H Follow-up" })];
    const l = await mkLead(id, { name: "Dee", status: "interested", followUpStep: "h48" }, {
      sheetBase: { name: "Dee", phoneRaw: null, email: null, campaign: null, source: null },
      progressBase: { status: "contacted", step: "h24", closed: false }, sheetProgress: { status: "💬 WhatsApp", stage: "🕒 24H Follow-up" },
      journeySheet: { status: "whatsapp", stage: "24h follow-up", card: "spending", onboarded: "false" },
    });
    writes = [];
    const r = await write.pushConnection(connId, { leadId: l.id });
    expect(r.errors).toEqual([]);
    expect(cell(id, "Status")).toBe("⭐ Interested");
    expect(cell(id, "Lead Follow Up")).toBe("🔄 48H Follow-up");
    const after = await leadOf(l.id);
    const c = after.custom as { progressBase: { status: string; step: string }; sheetProgress: { status: string; stage: string } };
    expect(c.progressBase).toMatchObject({ status: "interested", step: "h48" });
    expect(c.sheetProgress).toEqual({ status: "⭐ Interested", stage: "🔄 48H Follow-up" });
    // Our own write must not come back as a change made in the sheet.
    expect((after.custom as { journeySheet: unknown }).journeySheet).toEqual({ status: "interested", stage: "48h follow-up", card: "spending", onboarded: "false" });
    writes = [];
    await write.pushConnection(connId, { leadId: l.id });
    expect(writes).toHaveLength(0);
  });

  it("a status changed on both sides becomes a difference, and either choice settles it", async () => {
    const id = `WB${tag}4`;
    grid = [HEADER, row({ id, full_name: "Eli", Status: "📵 No Answer", "Lead Follow Up": "🕒 24H Follow-up" })];
    const l = await mkLead(id, { name: "Eli", status: "interested", followUpStep: "h24" }, {
      sheetBase: { name: "Eli", phoneRaw: null, email: null, campaign: null, source: null },
      progressBase: { status: "contacted", step: "h24", closed: false }, sheetProgress: { status: "💬 WhatsApp", stage: "🕒 24H Follow-up" },
    });
    writes = [];
    await write.pushConnection(connId, { leadId: l.id });
    expect(writes).toHaveLength(0);
    expect(cell(id, "Status")).toBe("📵 No Answer"); // not overwritten
    const [diff] = await db.select().from(schema.syncConflict).where(eq(schema.syncConflict.leadId, l.id));
    expect(diff.field).toBe("progress");
    expect(diff.sheetValue).toBe("📵 No Answer | 🕒 24H Follow-up");

    // keep the CRM: the next push writes the CRM's state into the sheet
    await ops.resolveFieldConflict(workspaceId, userId, diff.id, "crm");
    await write.pushConnection(connId, { leadId: l.id });
    expect(cell(id, "Status")).toBe("⭐ Interested");

    // the other lead: take the sheet's value instead
    const id2 = `WB${tag}5`;
    grid.push(row({ id: id2, full_name: "Fay", Status: "❌ Not Interested", "Lead Follow Up": "🔴 Not Interested" }));
    const l2 = await mkLead(id2, { name: "Fay", status: "interested", followUpStep: "h24" }, {
      sheetBase: { name: "Fay", phoneRaw: null, email: null, campaign: null, source: null },
      progressBase: { status: "contacted", step: "h24", closed: false }, sheetProgress: { status: "💬 WhatsApp", stage: "🕒 24H Follow-up" },
    });
    await write.pushConnection(connId, { leadId: l2.id });
    const [diff2] = await db.select().from(schema.syncConflict).where(eq(schema.syncConflict.leadId, l2.id));
    await ops.resolveFieldConflict(workspaceId, userId, diff2.id, "sheet");
    const took = await leadOf(l2.id);
    expect(took.status).toBe("not_interested");
    expect(took.closedAt).not.toBeNull();
    expect(cell(id2, "Status")).toBe("❌ Not Interested"); // and the sheet is left as it was
  });

  it("never writes a status over the owner when the tab has two Status columns", async () => {
    const id = `WB${tag}two`;
    grid = [["Channel", "Status", "Status", "id", "full_name"], ["Meta", "📄 Owner Name", "💬 WhatsApp", id, "Two"]];
    const l = await mkLead(id, { name: "Two", status: "interested" }, {
      sheetBase: { name: "Two", phoneRaw: null, email: null, campaign: null, source: null },
      progressBase: { status: "contacted", step: "contact_started", closed: false }, sheetProgress: { status: "💬 WhatsApp", stage: "" },
    });
    await write.pushConnection(connId, { leadId: l.id });
    expect(grid[1]).toEqual(["Meta", "📄 Owner Name", "⭐ Interested", id, "Two"]);
  });

  it("writes the status of a lead worked here when the sheet's status cell was always blank", async () => {
    const id = `WB${tag}blank`;
    grid = [["Channel", "Status", "Status", "Notes", "id", "full_name"], ["Meta", "📄 Fazal", "", "", id, "Azad"]];
    const l = await mkLead(id, { name: "Azad", status: "contacted", followUpStep: "h24" }, {
      sheetBase: { name: "Azad", phoneRaw: null, email: null, campaign: null, source: null },
      sheetProgress: { status: "", stage: "" }, sheetNotes: "", // imported with empty cells: no progressBase was ever recorded
    });
    const r = await write.pushConnection(connId, { leadId: l.id });
    expect(r.errors).toEqual([]);
    expect(grid[1]).toEqual(["Meta", "📄 Fazal", "💬 WhatsApp", "", id, "Azad"]); // owner untouched
    expect((await leadOf(l.id)).custom).toMatchObject({ progressBase: { status: "contacted", step: "h24", closed: false } });
    writes = [];
    await write.pushConnection(connId, { leadId: l.id });
    expect(writes).toHaveLength(0);

    // A lead nobody worked yet stays blank.
    const id2 = `WB${tag}blank2`;
    grid.push(["Meta", "📄 Fazal", "", "", id2, "Fresh"]);
    const l2 = await mkLead(id2, { name: "Fresh" }, {
      sheetBase: { name: "Fresh", phoneRaw: null, email: null, campaign: null, source: null }, sheetProgress: { status: "", stage: "" },
    });
    writes = [];
    await write.pushConnection(connId, { leadId: l2.id });
    expect(writes).toHaveLength(0);
  });

  it("writes the summary into a chosen existing column, the team's Notes, carrying the lead's notes", async () => {
    const id = `WB${tag}inn`;
    const head = ["Channel", "Status", "Status", "Notes", "id", "full_name"];
    grid = [[...head], ["Meta", "📄 Fazal", "", "", id, "Inn"]];
    const sheetparse = await import("@/lib/sheetparse");
    await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true, writeSummary: true }, columnMap: { ...sheetparse.DEFAULT_COLUMN_MAP, summary: "Notes" } })
      .where(eq(schema.worksheetMapping.id, mapId));
    try {
      const l = await mkLead(id, { name: "Inn", notes: "call after 6pm" }, {
        sheetBase: { name: "Inn", phoneRaw: null, email: null, campaign: null, source: null }, sheetProgress: { status: "", stage: "" }, sheetNotes: "",
      });
      await db.insert(schema.leadActivity).values({ leadId: l.id, workspaceId, type: "contacted", actorId: userId, summary: "Message sent (WhatsApp)" });
      const r = await write.pushConnection(connId, { leadId: l.id });
      expect(r.errors).toEqual([]);
      expect(grid[0]).toEqual(head); // no column added
      const lines = grid[1][3].split("\n");
      expect(lines[0]).toBe("New");
      expect(lines[1]).toBe("Notes: call after 6pm");
      expect(lines[2]).toMatch(/ · WhatsApp · Message sent$/);
      expect((await leadOf(l.id)).custom).toMatchObject({ summaryText: grid[1][3] });
      writes = [];
      await write.pushConnection(connId, { leadId: l.id });
      expect(writes).toHaveLength(0); // the notes are not written over the summary on the next run

      // The team typed in the cell since: left alone until a sync has read it into the lead.
      grid[1][3] = "typed by team";
      writes = [];
      await write.pushConnection(connId, { leadId: l.id });
      expect(grid[1][3]).toBe("typed by team");
      await db.update(schema.lead).set({ notes: "typed by team", custom: { ...((await leadOf(l.id)).custom as object), sheetNotes: "typed by team" } })
        .where(eq(schema.lead.id, l.id));
      await write.pushConnection(connId, { leadId: l.id });
      expect(grid[1][3].split("\n")[1]).toBe("Notes: typed by team");
    } finally {
      await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true }, columnMap: sheetparse.DEFAULT_COLUMN_MAP }).where(eq(schema.worksheetMapping.id, mapId));
    }
  });

  it("keeps the team's own wording when only the follow-up step moved", async () => {
    const id = `WB${tag}step`;
    grid = [HEADER, row({ id, full_name: "Step", Status: "✅ Onboarded", "Lead Follow Up": "💬 Contact Started" })];
    const l = await mkLead(id, { name: "Step", status: "interested", followUpStep: "h24" }, {
      sheetBase: { name: "Step", phoneRaw: null, email: null, campaign: null, source: null },
      progressBase: { status: "interested", step: "contact_started", closed: false }, sheetProgress: { status: "✅ Onboarded", stage: "💬 Contact Started" },
    });
    await write.pushConnection(connId, { leadId: l.id });
    expect(cell(id, "Status")).toBe("✅ Onboarded");
    expect(cell(id, "Lead Follow Up")).toContain("24H");
  });

  it("writes a Pursuit summary line, adds the column once, and rewrites only after a change", async () => {
    const id = `WB${tag}sum`;
    grid = [[...HEADER], row({ id, full_name: "Sum", Status: "💬 WhatsApp" })]; // a copy: the header row gets a new cell
    const SUM = HEADER.length;
    await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true, writeSummary: true } }).where(eq(schema.worksheetMapping.id, mapId));
    try {
      const l = await mkLead(id, { name: "Sum", status: "contacted", followUpAttempts: 2 }, {
        sheetBase: { name: "Sum", phoneRaw: null, email: null, campaign: null, source: null },
      });
      await db.insert(schema.leadActivity).values({
        leadId: l.id, workspaceId, type: "contacted", actorId: userId, summary: "Seen and replied (WhatsApp)", data: { notes: "wants card limits" },
      });
      writes = [];
      const r = await write.pushConnection(connId, { leadId: l.id });
      expect(r.errors).toEqual([]);
      expect(grid[0][SUM]).toBe("Pursuit summary");
      const line = grid[rowOf(id)][SUM];
      expect(line.split("\n")[0]).toBe("Contacted · 2 tries");
      expect(line).toMatch(/\n\d+ \w+ · WhatsApp · Seen and replied: “wants card limits”$/);
      expect(grid[rowOf(id)][HEADER.indexOf("Status")]).toBe("💬 WhatsApp"); // nothing else in the row moved

      writes = [];
      await write.pushConnection(connId, { leadId: l.id });
      expect(writes).toHaveLength(0); // nothing new: no write

      await db.insert(schema.leadActivity).values({ leadId: l.id, workspaceId, type: "no_answer", actorId: userId, summary: "No answer (call). Retry scheduled (attempt 1 of 3)", occurredAt: new Date(Date.now() + 60_000) });
      writes = [];
      await write.pushConnection(connId, { leadId: l.id });
      expect(writes.map((w) => w.range)).toEqual([`'Leads'!K${rowOf(id) + 1}`]); // the header is there now: only the record
      const lines = grid[rowOf(id)][SUM].split("\n");
      expect(lines).toHaveLength(3); // newest first
      expect(lines[1]).toMatch(/ · Call · No answer$/);
      expect(lines[2]).toMatch(/ · WhatsApp · Seen and replied/);
    } finally {
      await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true } }).where(eq(schema.worksheetMapping.id, mapId));
    }
  });

  it("never writes the new column over formulas, and grows a full grid", async () => {
    const id = `WB${tag}frm`;
    grid = [[...HEADER], row({ id, full_name: "Frm" })];
    formulaCols = new Set([HEADER.length]); gridCols = HEADER.length + 1; grown = 0; // K holds formulas and is the last grid column
    await db.update(schema.worksheetMapping).set({ valueMaps: { writeSummary: true } }).where(eq(schema.worksheetMapping.id, mapId));
    try {
      const l = await mkLead(id, { name: "Frm" }, { sheetBase: { name: "Frm", phoneRaw: null, email: null, campaign: null, source: null } });
      const r = await write.pushConnection(connId, { leadId: l.id });
      expect(r.errors).toEqual([]);
      expect(grid[0][HEADER.length]).toBeUndefined(); // K untouched
      expect(grid[0][HEADER.length + 1]).toBe("Pursuit summary"); // L, after one new grid column
      expect(grown).toBe(1);
    } finally {
      formulaCols = new Set(); gridCols = 26;
      await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true } }).where(eq(schema.worksheetMapping.id, mapId));
    }
  });

  it("turning the summary on makes every lead of the sheet due again", async () => {
    const id = `WB${tag}due`;
    const l = await mkLead(id, { name: "Due" }, { summaryAt: new Date().toISOString(), summaryText: "old" });
    await ops.setSummaryWriteback(workspaceId, userId, connId, true);
    expect((await leadOf(l.id)).custom).not.toHaveProperty("summaryAt");
    await ops.setSummaryWriteback(workspaceId, userId, connId, false);
    await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true } }).where(eq(schema.worksheetMapping.id, mapId));
  });

  it("rewrites every row once when the record's format is newer than what the cell holds", async () => {
    const id = `WB${tag}ver`;
    grid = [[...HEADER, "Pursuit summary"], [...row({ id, full_name: "Ver" }), "old one-line summary"]];
    await db.update(schema.worksheetMapping).set({ valueMaps: { writeSummary: true } }).where(eq(schema.worksheetMapping.id, mapId));
    try {
      const l = await mkLead(id, { name: "Ver", status: "contacted" }, { summaryAt: new Date(Date.now() + 3_600_000).toISOString(), summaryText: "old one-line summary" });
      await write.pushConnection(connId); // the periodic run, not a one-lead push
      expect(grid[1][HEADER.length]).toBe("Contacted");
      expect((await leadOf(l.id)).custom).toMatchObject({ summaryV: "2" });
      writes = [];
      await write.pushConnection(connId);
      expect(writes.filter((w) => w.range.includes("K"))).toHaveLength(0); // done once, not again
    } finally {
      await db.update(schema.worksheetMapping).set({ valueMaps: { writeProgress: true } }).where(eq(schema.worksheetMapping.id, mapId));
    }
  });

  it("adds a CRM-created lead as a row once, and links it", async () => {
    grid = [HEADER];
    const [l] = await db.insert(schema.lead).values({
      workspaceId, name: "Hand Made", phoneRaw: "0300 999", source: "Manual", acquiredAt: new Date(), createdBy: `wb-${tag}`,
    }).returning();
    appended = [];
    expect(await write.appendLeadToSheet(l.id)).toBe("added");
    expect(appended).toHaveLength(1);
    const linked = await leadOf(l.id);
    expect(linked.externalId).toMatch(/^crm-/);
    expect(linked.connectionId).toBe(connId);
    expect(appended[0][HEADER.indexOf("full_name")]).toBe("Hand Made");
    expect(appended[0][HEADER.indexOf("id")]).toBe(linked.externalId);
    expect(await write.appendLeadToSheet(l.id)).toBe("none"); // already linked: no second row
    expect(appended).toHaveLength(1);
    void memberId; void mapId;
  });
});
