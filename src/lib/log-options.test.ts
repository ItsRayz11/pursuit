import { describe, expect, it } from "vitest";
import { BUILTIN_CHANNELS, mergeOptions, resultsFor } from "./log-options";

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
});
