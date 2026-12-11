import { describe, expect, it } from "vitest";
import { normalizePhone } from "@/lib/phone";

describe("phone numbers for matching and WhatsApp links", () => {
  it.each(["+923001234567", "923001234567", "03001234567", "+9203001234567", "9203001234567", "0092 0300 1234567", "0092-300-1234567", "3001234567"])("reads %s as one Pakistani mobile", (p) => {
    expect(normalizePhone(p)).toBe("923001234567");
  });
  it("drops the extra zero from landlines too", () => {
    expect(normalizePhone("+92 021 12345678")).toBe("922112345678");
  });
  it("leaves other countries alone", () => {
    expect(normalizePhone("+971501234567")).toBe("971501234567");
    expect(normalizePhone("+13015550100")).toBe("13015550100");
    expect(normalizePhone("+3015550100")).toBe("3015550100"); // an explicit country code is never second-guessed
  });
  it("rejects a number the sheet shortened", () => {
    expect(normalizePhone("9.23E+11")).toBeNull();
    expect(normalizePhone("9.23001E+11")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
});
