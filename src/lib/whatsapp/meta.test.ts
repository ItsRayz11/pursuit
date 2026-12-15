import { describe, expect, it } from "vitest";
import { metaReady } from "./meta";

describe("metaReady", () => {
  it("hides the Meta setup until both server values are set", () => {
    expect(metaReady({})).toBe(false);
    expect(metaReady({ WHATSAPP_APP_SECRET: "s" })).toBe(false);
    expect(metaReady({ WHATSAPP_VERIFY_TOKEN: "t" })).toBe(false);
    expect(metaReady({ WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "" })).toBe(false);
    expect(metaReady({ WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "t" })).toBe(true);
  });
});
