import { describe, expect, it } from "vitest";
import { autoMap, parseDelimited, rowsToRecords, sniffDelimiter } from "./parse";

describe("CSV parsing", () => {
  it("handles BOM, semicolons, quotes with newlines and blank lines", () => {
    const text = '﻿Name;Email;Notes\r\n"Ali, Khan";ali@x.com;"line1\nline2"\r\n\r\n;;\r\nSara;SARA@X.COM;ok\r\n';
    expect(sniffDelimiter(text)).toBe(";");
    const rows = parseDelimited(text);
    expect(rows[0]).toEqual(["Name", "Email", "Notes"]);
    const recs = rowsToRecords(rows);
    expect(recs.records).toHaveLength(2); // the blank and the all-empty rows are dropped
    expect(recs.records[0]).toEqual(["Ali, Khan", "ali@x.com", "line1\nline2"]);
  });
  it("detects tabs and commas", () => {
    expect(sniffDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
    expect(sniffDelimiter("a,b,c\n1,2,3")).toBe(",");
  });
  it("pads short rows and trims long ones to the header width", () => {
    const r = rowsToRecords([["a", "b", "c"], ["1"], ["1", "2", "3", "4"]]);
    expect(r.records).toEqual([["1", "", ""], ["1", "2", "3"]]);
  });
  it("makes duplicate and empty headers unique", () => {
    expect(rowsToRecords([["Email", "", "Email"], ["x", "y", "z"]]).headers).toEqual(["Email", "Column 2", "Email (2)"]);
  });
});

describe("autoMap", () => {
  it("maps common header spellings for client leads", () => {
    const m = autoMap(["Full Name", "E-mail Address", "WhatsApp Number", "Company Name", "Website URL", "Lead Source", "Comments"], "client");
    expect(m).toMatchObject({ name: 0, email: 1, phone: 2, company: 3, website: 4, source: 5, notes: 6 });
  });
  it("maps job tracker columns for applications", () => {
    const m = autoMap(["Company", "Position", "Job Link", "Status", "Recruiter", "Location"], "application");
    expect(m).toMatchObject({ company: 0, title: 1, website: 2, status: 3, name: 4, location: 5 });
  });
  it("never maps one column to two fields", () => {
    const m = autoMap(["Name"], "client");
    expect(Object.values(m).filter((v) => v === 0)).toHaveLength(1);
  });
});
