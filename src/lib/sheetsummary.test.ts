import { describe, expect, it } from "vitest";
import { actionLine, SUMMARY_ACTIONS, summaryColumn, summaryText, type SummaryInput } from "@/lib/sheetsummary";

const base: SummaryInput = {
  card: true, status: "interested", stage: "interested", nowState: "waiting", attempts: 3,
  nextAt: new Date("2026-12-18T09:00:00Z"), closedAt: null, outcome: null,
  touches: [{ text: "Seen and replied (WhatsApp)", at: new Date("2026-12-16T10:00:00Z"), note: null }],
};

describe("actionLine", () => {
  it("puts the channel first and drops Pursuit's scheduling remarks", () => {
    expect(actionLine("No answer (call). Retry scheduled (attempt 1 of 3)")).toBe("Call · No answer");
    expect(actionLine("Message sent (WhatsApp)")).toBe("WhatsApp · Message sent");
  });
  it("keeps other text as it is", () => {
    expect(actionLine("Closed as invalid: Bob")).toBe("Closed as invalid: Bob");
    expect(actionLine("Lead reopened")).toBe("Lead reopened");
  });
});

describe("summaryText", () => {
  it("starts with where the lead stands, then one dated line per action", () => {
    expect(summaryText(base, "Asia/Karachi")).toBe("Interested, waiting for reply · Next 18 Dec · 3 tries\n16 Dec · WhatsApp · Seen and replied");
  });

  it("carries the lead's own notes under the status line when given", () => {
    expect(summaryText({ ...base, notes: "Wants  the card\nfor ads" }, "Asia/Karachi"))
      .toBe("Interested, waiting for reply · Next 18 Dec · 3 tries\nNotes: Wants the card for ads\n16 Dec · WhatsApp · Seen and replied");
    expect(summaryText({ ...base, notes: "  " }, "Asia/Karachi")).toBe(summaryText(base, "Asia/Karachi"));
  });

  it("lists actions newest first, with the reply they gave", () => {
    const t = summaryText({ ...base, touches: [
      { text: "No answer (call). Retry scheduled (attempt 1 of 3)", at: new Date("2026-12-14T10:00:00Z"), note: null },
      { text: "Interested (WhatsApp)", at: new Date("2026-12-16T10:00:00Z"), note: "will  apply\ntonight" },
      { text: "Message sent (WhatsApp)", at: new Date("2026-12-15T10:00:00Z"), note: null },
    ] }, "UTC");
    expect(t.split("\n").slice(1)).toEqual([
      "16 Dec · WhatsApp · Interested: “will apply tonight”",
      "15 Dec · WhatsApp · Message sent",
      "14 Dec · Call · No answer",
    ]);
  });

  it("says closed and drops the next date for a closed lead", () => {
    const t = summaryText({ ...base, closedAt: new Date("2026-12-16T10:00:00Z"), outcome: "not_interested" }, "UTC");
    expect(t.startsWith("Closed 16 Dec: Not interested · 3 tries\n")).toBe(true);
    expect(t).not.toContain("Next");
  });

  it("uses the lead status outside the card flow, and the workspace time zone for dates", () => {
    const t = summaryText({ ...base, card: false, status: "contacted", attempts: 1, touches: [{ ...base.touches[0], at: new Date("2026-12-16T21:00:00Z") }] }, "Asia/Karachi");
    expect(t).toBe("Contacted · Next 18 Dec · 1 try\n17 Dec · WhatsApp · Seen and replied");
  });

  it("lists at most the newest few actions and stays within the cell budget, never cutting a line in half", () => {
    const many = Array.from({ length: 30 }, (_, k) => ({ text: "Message sent (WhatsApp)", at: new Date(Date.UTC(2026, 11, 1 + k)), note: "x".repeat(500) }));
    const t = summaryText({ ...base, touches: many }, "UTC");
    const lines = t.split("\n");
    expect(lines.length).toBeLessThanOrEqual(1 + SUMMARY_ACTIONS);
    expect(lines[1].startsWith("30 Dec")).toBe(true);
    expect(t.length).toBeLessThanOrEqual(900);
    for (const l of lines.slice(1)) expect(l.endsWith("”")).toBe(true);
  });

  it("is empty-safe for a lead nobody has touched", () => {
    expect(summaryText({ ...base, touches: [], attempts: 0, nextAt: null, stage: "new", nowState: "your_turn" }, "UTC")).toBe("New, your turn");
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
