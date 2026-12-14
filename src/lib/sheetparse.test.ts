import { describe, expect, it } from "vitest";
import { fromZonedTime } from "date-fns-tz";
import { DEFAULT_COLUMN_MAP, cleanAlias, decodeEntities, indexesOf, parseCsv, parseSheetDate, parseSheetUrl, parseTabList, parseWorksheet, resolveMap } from "./sheetparse";

const TZ = "Asia/Karachi";
const csv = [
  "Contacted y,Status,id,created_time,campaign_name,platform,full_name,whatsapp_number,whatsapp_number",
  ",,111,11/2/2026,camp A,fb,Ayesha Khan,ayesha@example.com,923001234567",
  "📄 Alex,⭐ Interested,222,11/3/2026,camp A,ig,\"Bilal, Jr\",0300 7654321,",
  ",,,,,,,,",
  ",,333,11/3/2026,camp B,fb,,0300000000,",
  ",,111,11/2/2026,camp A,fb,Dup Row,0300111222,",
  ",,444,,camp B,fb,No Contact,,",
].join("\n");

describe("csv", () => {
  it("handles quotes, commas and embedded newlines", () => {
    expect(parseCsv('a,"b,c","d\ne"\n1,2,3')).toEqual([["a", "b,c", "d\ne"], ["1", "2", "3"]]);
    expect(parseCsv('a,"say ""hi"""\r\nx,y')).toEqual([["a", 'say "hi"'], ["x", "y"]]);
  });
});

describe("tab list", () => {
  const html = String.raw`<script>items.push({name: "Class Data", pageUrl: "https:\/\/docs.google.com\/spreadsheets\/d\/ABC\/htmlview\/sheet?headers\x3dtrue&gid=0", gid: "0",initialSheet: ("0" == gid)});
items.push({name: "Leads \x26 \"Ads\"", pageUrl: "https:\/\/x\/y?gid\x3d123", gid: "123",initialSheet: false});
items.push({name: "Class Data", pageUrl: "https:\/\/x", gid: "0"});</script>`;
  it("reads names and ids, decodes escapes and ignores repeats", () => {
    expect(parseTabList(html)).toEqual([{ gid: "0", title: "Class Data" }, { gid: "123", title: 'Leads & "Ads"' }]);
  });
  it("returns nothing for a page without a tab list", () => expect(parseTabList("<html>Sign in</html>")).toEqual([]));
});

describe("sheet url", () => {
  it("extracts the spreadsheet id and gid", () => {
    const u = "https://docs.google.com/spreadsheets/d/1ExampleExampleExampleExampleExampleExample/edit?gid=123456789#gid=123456789";
    expect(parseSheetUrl(u)).toEqual({ spreadsheetId: "1ExampleExampleExampleExampleExampleExample", gid: "123456789" });
    expect(parseSheetUrl("https://evil.example/spreadsheets/d/abc")).toBeNull();
  });
  it("cleans owner names", () => expect(cleanAlias("📄 Alex")).toBe("Alex"));
});

describe("ids that lost digits", () => {
  it("refuses scientific-notation ids instead of letting leads collide", () => {
    const t = parseCsv("id,full_name\n1.23E+17,A\n1.23E+17,B\n99,C");
    const r = parseWorksheet(t, { ...DEFAULT_COLUMN_MAP, contact: [] }, TZ, fromZonedTime);
    expect(r.rows.map((x) => x.externalId)).toEqual(["99"]);
    expect(r.skipped[0].count).toBe(2);
  });
});

describe("dates with times", () => {
  const f = (v: string) => parseSheetDate(v, TZ, fromZonedTime)?.toISOString() ?? null;
  it("honours AM and PM", () => {
    expect(f("5/3/2026 3:45:00 PM")).toBe("2026-05-03T10:45:00.000Z"); // 15:45 PKT
    expect(f("5/3/2026 3:45 AM")).toBe("2026-05-02T22:45:00.000Z");
    expect(f("5/3/2026 12:10 AM")).toBe("2026-05-02T19:10:00.000Z"); // 00:10 PKT
    expect(f("5/3/2026 12:10 PM")).toBe("2026-05-03T07:10:00.000Z");
  });
  it("accepts 24-hour and ISO forms and rejects nonsense", () => {
    expect(f("2026-05-03 15:45")).toBe("2026-05-03T10:45:00.000Z");
    expect(f("5/3/2026 13:00 PM")).toBeNull();
    expect(f("13/40/2026")).toBeNull();
    expect(f("garbage")).toBeNull();
  });
  it("uses the offset an ISO time carries (Facebook's created_time) instead of the workspace zone", () => {
    expect(f("2026-12-09T01:36:00+08:00")).toBe("2026-12-08T17:36:00.000Z"); // 22:36 PKT on the 8th, not the 9th
    expect(f("2026-12-09T11:07:07+0800")).toBe("2026-12-09T03:07:07.000Z");
    expect(f("2026-12-09T03:07:07Z")).toBe("2026-12-09T03:07:07.000Z");
    expect(f("2026-12-09T03:07:07-05:30")).toBe("2026-12-09T08:37:07.000Z");
    expect(f("2026-12-09T03:07:07+25:00")).toBeNull();
    expect(f("2026-12-09T01:36:00+08")).toBe("2026-12-08T17:36:00.000Z"); // hour-only offset
    expect(f("2026-12-09T03:07:07+05:99")).toBeNull(); // offset minutes past 59
  });
  it("reads a two-digit year as this century", () => {
    expect(f("12/11/26")).toBe("2026-12-11T07:00:00.000Z"); // noon PKT, 11 December 2026
    expect(f("12/11/26 3:45 PM")).toBe("2026-12-11T10:45:00.000Z");
    expect(f("12/11/2")).toBeNull();
    expect(f("12/11/202")).toBeNull(); // a three-digit year is a typo, not 2020
    expect(f("1/5/99")).toBeNull(); // not 2099
  });
});

describe("worksheet parsing", () => {
  const r = parseWorksheet(parseCsv(csv), DEFAULT_COLUMN_MAP, TZ, fromZonedTime);
  it("keeps valid rows keyed by the persistent id, not the row number", () => {
    expect(r.rows.map((x) => x.externalId)).toEqual(["111", "222", "444"]);
  });
  it("finds the email and phone even when columns are misaligned or duplicated", () => {
    expect(r.rows[0].email).toBe("ayesha@example.com");
    expect(r.rows[0].phoneNorm).toBe("923001234567");
    expect(r.rows[1].phoneNorm).toBe("923007654321");
  });
  it("reads the owner alias and keeps the sheet status for display", () => {
    expect(r.rows[1].ownerAlias).toBe("Alex");
    expect(r.rows[1].sheetStatus).toContain("Interested");
  });
  it("reports skipped rows and ignores blank filler rows", () => {
    expect(r.skipped).toEqual(expect.arrayContaining([{ reason: "no name", count: 1 }, { reason: "repeated lead id", count: 1 }]));
  });
  it("interprets dates in the workspace time zone", () => {
    expect(r.rows[0].acquiredAt?.toISOString()).toBe("2026-11-02T07:00:00.000Z"); // noon PKT
    expect(r.rows[2].acquiredAt).toBeNull();
  });
  it("names missing columns instead of importing garbage", () => {
    const bad = parseWorksheet(parseCsv("a,b\n1,2"), DEFAULT_COLUMN_MAP, TZ, fromZonedTime);
    expect(bad.rows).toHaveLength(0);
    expect(bad.missingColumns.length).toBeGreaterThan(0);
  });
});

describe("rows that only hold empty checkboxes", () => {
  it("are filler, not leads with a missing id", () => {
    const t = [["id", "full_name", "sales qualified", "onboarded"], ["", "", "FALSE", "FALSE"], ["A1", "Ana", "FALSE", "FALSE"], ["", "No Id Person", "FALSE", ""]];
    const r = parseWorksheet(t, { ...DEFAULT_COLUMN_MAP, contact: [] }, TZ, fromZonedTime);
    expect(r.rows.map((x) => x.externalId)).toEqual(["A1"]);
    expect(r.skipped).toEqual([{ reason: "no usable lead id, phone or email", count: 1 }]); // a real row without an id is still reported
  });
});

describe("two columns with the same name", () => {
  const head = ["Channel", "Status", "Status", "id", "created_time", "full_name", "email", "whatsapp_number"];
  const row = ["Meta", "📄 Alex", "⭐ Interested", "A1", "11/2/2026", "Test Person", "t@example.com", "+9203001234567"];
  it("reads the owner from the first and the progress from the second", () => {
    const [r] = parseWorksheet([head, row], DEFAULT_COLUMN_MAP, TZ, fromZonedTime).rows;
    expect(r).toMatchObject({ ownerAlias: "Alex", sheetStatus: "⭐ Interested", phoneNorm: "923001234567" });
  });
  it("does not use the owner's name as a status when the status is empty", () => {
    const [r] = parseWorksheet([head, row.with(2, "")], DEFAULT_COLUMN_MAP, TZ, fromZonedTime).rows;
    expect(r).toMatchObject({ ownerAlias: "Alex", sheetStatus: null });
  });
  it("points write-back at the second column, never the owner", () => {
    const m = resolveMap(head, DEFAULT_COLUMN_MAP);
    expect(indexesOf(head, m.sheetStatus)).toEqual([2]);
    expect(indexesOf(head, m.owner)).toEqual([1]);
  });
  it("changes nothing when the owner has its own column", () => {
    const h = ["Contacted y", "Status", "id"];
    expect(resolveMap(h, DEFAULT_COLUMN_MAP)).toEqual(DEFAULT_COLUMN_MAP);
  });
  it("keeps status off the owner when the owner is one of the duplicates and status is 'all columns'", () => {
    const m = resolveMap(head, { ...DEFAULT_COLUMN_MAP, owner: "Status#1", sheetStatus: "Status" });
    expect(indexesOf(head, m.owner)).toEqual([1]);
    expect(indexesOf(head, m.sheetStatus)).toEqual([2]);
    const m2 = resolveMap(head, { ...DEFAULT_COLUMN_MAP, owner: "Status#2", sheetStatus: "Status" });
    expect(indexesOf(head, m2.sheetStatus)).toEqual([1]);
  });
  it("splits the duplicates when the owner points at a column that is not there", () => {
    const m = resolveMap(head, { ...DEFAULT_COLUMN_MAP, owner: "Card Status" });
    expect(indexesOf(head, m.owner)).toEqual([1]);
    expect(indexesOf(head, m.sheetStatus)).toEqual([2]);
  });
});

describe("rows without a usable id", () => {
  const head = ["id", "full_name", "email", "whatsapp_number", "n"];
  const parse = (rows: string[][]) => parseWorksheet([head, ...rows], DEFAULT_COLUMN_MAP, TZ, fromZonedTime);
  it("identifies a shortened id by phone, then email", () => {
    const r = parse([["1.23E+17", "Ana", "ANA@example.com", "03001234567", "1"], ["1.23E+17", "Bo", "Bo@example.com", "9.23E+11", "1"]]);
    expect(r.rows.map((x) => [x.externalId, x.weakId])).toEqual([["p:923001234567", true], ["e:bo@example.com", true]]);
  });
  it("lists a person it cannot identify, with the sheet row number", () => {
    const r = parse([["1.23E+17", "Cy", "", "", "1"]]);
    expect(r.rows).toHaveLength(0);
    expect(r.skippedRows).toEqual([{ row: 2, reason: "no usable lead id, phone or email" }]);
  });
  it("treats a row holding only a formula as blank", () => {
    expect(parse([["", "", "", "", "1"]])).toMatchObject({ rows: [], skipped: [], skippedRows: [] });
  });
  it("does not import the same person twice when another row has the real id", () => {
    const r = parse([["1.23E+17", "Ana", "ana@example.com", "03001234567", ""], ["777", "Ana", "ana@example.com", "", ""]]);
    expect(r.rows.map((x) => x.externalId)).toEqual(["777"]);
    expect(r.skippedRows).toEqual([{ row: 2, reason: "same person as another row" }]);
  });
});

describe("decodeEntities", () => {
  it("decodes named and numeric references once", () => {
    expect(decodeEntities("Leads &#8211; Jos&#233;&#8217;s &amp; Co &lt;3&gt;")).toBe("Leads – José’s & Co <3>");
    expect(decodeEntities("&amp;quot;")).toBe("&quot;");
    expect(decodeEntities("&#x27;a&#39; &bogus;")).toBe("'a' &bogus;");
  });
});
