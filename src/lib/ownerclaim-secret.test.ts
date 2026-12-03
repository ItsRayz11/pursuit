import { describe, expect, it } from "vitest";
import { MIN_CLAIM_SECRET, claimSecretFrom } from "@/lib/ownerclaim-secret";

describe("owner claim secret", () => {
  it("is off when unset, blank or short", () => {
    expect(claimSecretFrom(undefined)).toBeNull();
    expect(claimSecretFrom("   ")).toBeNull();
    expect(claimSecretFrom("x".repeat(MIN_CLAIM_SECRET - 1))).toBeNull();
  });
  it("accepts a long value and trims it", () => {
    const s = "k".repeat(MIN_CLAIM_SECRET);
    expect(claimSecretFrom(`  ${s}\n`)).toBe(s);
  });
});
