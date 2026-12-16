import { describe, expect, it } from "vitest";
import { summaryColumn, summaryText, type SummaryInput } from "@/lib/sheetsummary";

const base: SummaryInput = {
  card: true, status: "interested", stage: "interested", nowState: "waiting", attempts: 3,
  nextAt: new Date("2026-12-18T09:00:00Z"), closedAt: null, outcome: null,
  touch: { text: "Seen and replied (WhatsApp)", at: new Date("2026-12-16T10:00:00Z"), note: null },
  note: null,
};

describe("summaryText", () => {
  it("reads as one short line: last result, where they stand, next date, tries", () => {
    expect(summaryText(base, "Asia/Karachi")).toBe("16 Dec: Seen and replied (WhatsApp) · Interested, waiting for reply · Next 18 Dec · 3 tries");
  });

  it("uses the newest of the result note and the note entry", () => {
    const older = { ...base, note: { text: "old note", at: new Date("2026-12-10T10:00:00Z") }, touch: { ...base.touch!, note: "wants card limits" } };
    expect(summaryText(older, "UTC")).toMatch(/Note: wants card limits$/);
    const newer = { ...older, note: { text: "call  after\nEid", at: new Date("2026-12-17T10:00:00Z") } };
    expect(summaryText(newer, "UTC")).toMatch(/Note: call after Eid$/);
  });

  it("says closed and drops the next date for a closed lead", () => {
    const t = summaryText({ ...base, closedAt: new Date("2026-12-16T10:00:00Z"), outcome: "not_interested" }, "UTC");
    expect(t.startsWith("Closed 16 Dec: Not interested · 16 Dec:")).toBe(true);
    expect(t).not.toContain("Next");
  });

  it("uses the lead status outside the card flow, and the workspace time zone for dates", () => {
    const t = summaryText({ ...base, card: false, status: "contacted", attempts: 1, touch: { ...base.touch!, at: new Date("2026-12-16T21:00:00Z") } }, "Asia/Karachi");
    expect(t).toBe("17 Dec: Seen and replied (WhatsApp) · Contacted · Next 18 Dec · 1 try");
  });

  it("stays short", () => {
    const t = summaryText({ ...base, note: { text: "x".repeat(1000), at: new Date("2026-12-17T00:00:00Z") } }, "UTC");
    expect(t.length).toBeLessThanOrEqual(300);
    expect(t.endsWith("…")).toBe(true);
  });

  it("is empty-safe for a lead nobody has touched", () => {
    expect(summaryText({ ...base, touch: null, attempts: 0, nextAt: null, stage: "new", nowState: "your_turn" }, "UTC")).toBe("New, your turn");
  });
});

describe("summaryColumn", () => {
  it("finds the existing column whatever its case", () => {
    expect(summaryColumn([["id", "Name", " pursuit SUMMARY "], ["1", "a", ""]], 0)).toEqual({ col: 2, add: false });
  });
  it("adds one after the widest row when missing", () => {
    expect(summaryColumn([["id", "Name"], ["1", "a", "stray"]], 0)).toEqual({ col: 3, add: true });
  });
});
