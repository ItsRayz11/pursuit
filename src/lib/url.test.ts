import { describe, expect, it } from "vitest";
import { normalizeWebsiteInput, safeHref } from "./url";

describe("safeHref", () => {
  it("keeps http(s) links", () => {
    expect(safeHref("https://acme.com/jobs")).toBe("https://acme.com/jobs");
    expect(safeHref("http://acme.com")).toBe("http://acme.com/");
  });
  it("drops scripts, data and garbage", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref(" JaVaScRiPt:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<script>1</script>")).toBeNull();
    expect(safeHref("acme.com")).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});

describe("normalizeWebsiteInput", () => {
  it("adds https to a bare domain and allows empty", () => {
    expect(normalizeWebsiteInput("acme.com")).toBe("https://acme.com/");
    expect(normalizeWebsiteInput("")).toBe("");
  });
  it("rejects other schemes", () => {
    expect(normalizeWebsiteInput("javascript:alert(1)")).toBeNull();
    expect(normalizeWebsiteInput("ftp://acme.com")).toBeNull();
  });
});
