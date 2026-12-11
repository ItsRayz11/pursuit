import { describe, expect, it } from "vitest";
import { furthest, journeyFromSheet, moments } from "@/lib/journey";

describe("what the sheet says about a lead", () => {
  it.each([
    ["💬 WhatsApp", "talking", "waiting"], ["📞 Contacted", "talking", "waiting"], ["💬 In Discussion", "talking", "waiting"],
    ["🔁 Follow-up", "talking", "your_turn"], ["⭐ Interested", "interested", "waiting"],
    ["📵 No Response", null, "gone_quiet"], ["📵 No Answer", null, "gone_quiet"], ["📩 Missing Inbox", null, "call_first"],
    ["❌ Not Interested", null, "said_no"], ["👎 Low Quality", null, "not_a_fit"], ["✅ Onboarded", "card_active", "your_turn"],
    ["", null, null], ["📄 Someone", null, null],
  ])("%s", (status, stage, now) => {
    expect(journeyFromSheet({ status })).toEqual({ stage, now, review: null });
  });
  it("keeps the furthest stage when columns disagree", () => {
    expect(journeyFromSheet({ status: "⭐ Interested", card: "4.💸 Spending" })).toMatchObject({ stage: "first_payment", now: "waiting", review: null });
    expect(journeyFromSheet({ status: "⭐ Interested", card: "FALSE", onboarded: "TRUE" })).toMatchObject({ stage: "card_active" });
  });
  it("asks for a look when someone who has the card is marked as not interested", () => {
    expect(journeyFromSheet({ status: "❌ Not Interested", card: "3.💳 Card Bought" })).toMatchObject({ stage: "card_active", now: "said_no", review: expect.stringContaining("Card active") });
  });
  it("reads a final answer from the follow-up column", () => {
    expect(journeyFromSheet({ status: "", stage: "🔴 Not Interested" }).now).toBe("said_no");
  });
});

describe("the story of a lead", () => {
  const d = (s: string) => new Date(`${s}T10:00:00Z`);
  it("never moves the stage backwards", () => {
    expect(furthest("interested", "talking")).toBe("interested");
    expect(furthest("interested", "first_payment")).toBe("first_payment");
  });
  it("counts days from the form and leaves unknown dates unknown", () => {
    const m = moments([
      { field: "stage", from: "new", to: "interested", at: null },
      { field: "now", from: "waiting", to: "gone_quiet", at: d("2026-11-20") },
      { field: "stage", from: "interested", to: "first_payment", at: d("2026-12-09") },
    ], d("2026-11-12"));
    expect(m.map((x) => [x.label, x.day])).toEqual([["Form filled", 0], ["Interested", null], ["Gone quiet", 8], ["First payment", 27]]);
  });
  it("shows no day count when the form date itself is unknown", () => {
    expect(moments([{ field: "stage", from: "new", to: "talking", at: d("2026-11-20") }], null).map((x) => x.day)).toEqual([null, null]);
  });
});
