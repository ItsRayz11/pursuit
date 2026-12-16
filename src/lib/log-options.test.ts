import { describe, expect, it } from "vitest";
import { BUILTIN_CHANNELS, guessBase, mergeOptions, resultsFor } from "./log-options";

describe("log options", () => {
  it("offers each channel its own results plus the shared ones", () => {
    const m = mergeOptions(null);
    const call = resultsFor(m.results, "call").map((r) => r.label);
    const wa = resultsFor(m.results, "whatsapp").map((r) => r.label);
    expect(call).toContain("Busy / cut the call");
    expect(call).not.toContain("Seen, no reply");
    expect(wa).toContain("Seen, no reply");
    expect(wa).toContain("Interested");
    expect(m.channels.map((c) => c.id)).toEqual(BUILTIN_CHANNELS.map((c) => c.id));
  });

  it("hides built-ins, adds custom ones, and a custom channel logs as other", () => {
    const m = mergeOptions({ hidden: ["sms", "call_off"], channels: [{ id: "c_1", label: "LinkedIn" }], results: [{ id: "c_2", label: "Asked for prices", base: "interested", channels: ["c_1"] }] });
    expect(m.channels.find((c) => c.id === "sms")).toBeUndefined();
    expect(m.channels.find((c) => c.id === "c_1")).toMatchObject({ base: "other", custom: true });
    expect(resultsFor(m.results, "call").map((r) => r.id)).not.toContain("call_off");
    expect(resultsFor(m.results, "c_1").map((r) => r.label)).toContain("Asked for prices");
  });

  it("never leaves the form without a channel", () => {
    expect(mergeOptions({ hidden: BUILTIN_CHANNELS.map((c) => c.id) }).channels).toHaveLength(1);
  });

  it("offers the WhatsApp steps the team uses", () => {
    const wa = resultsFor(mergeOptions(null).results, "whatsapp").map((r) => r.label);
    expect(wa.slice(0, 5)).toEqual(["Message sent", "Seen, no reply", "Seen and replied", "Discussion going on", "Not on WhatsApp"]);
  });

  it("guesses what a new result means from its name", () => {
    expect(guessBase("Sent price list")).toBe("no_answer");
    expect(guessBase("Seen, no response")).toBe("no_answer");
    expect(guessBase("Seen and replied")).toBe("reached");
    expect(guessBase("Very interested")).toBe("interested");
    expect(guessBase("Not interested now")).toBe("not_interested");
    expect(guessBase("Call back tomorrow")).toBe("callback_requested");
    expect(guessBase("Card purchased")).toBe("converted");
    expect(guessBase("Fake number")).toBe("dropped");
    expect(guessBase("Asked about fees")).toBe("reached");
  });
});

describe("guessBase never reads a negative name as a win", () => {
  it.each([["Won't pick up", "no_answer"], ["Not paid yet", "reached"], ["Didn't answer", "no_answer"], ["Not activated", "reached"], ["Paid", "converted"], ["Card activated", "converted"], ["Not interested", "not_interested"], ["No reply", "no_answer"]])("%s → %s", (label, base) => {
    expect(guessBase(label)).toBe(base);
  });
});
