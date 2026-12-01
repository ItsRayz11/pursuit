import { describe, expect, it } from "vitest";
import { cleanText, companyKey, freshnessFromDate, normalizeDomain, prettyCompany, safeDate } from "./normalize";
import { toSignal } from "./refresh";

describe("normalizeDomain", () => {
  it("strips scheme, www and case", () => {
    expect(normalizeDomain("https://www.Acme.com/careers")).toBe("acme.com");
    expect(normalizeDomain("acme.io")).toBe("acme.io");
    expect(normalizeDomain("HTTP://acme.com")).toBe("acme.com");
  });
  it("rejects non-web schemes and bare words", () => {
    expect(normalizeDomain("ftp://acme.com")).toBeNull();
    expect(normalizeDomain("mailto:hi@acme.com")).toBeNull();
    expect(normalizeDomain("acme")).toBeNull();
    expect(normalizeDomain("   ")).toBeNull();
    expect(normalizeDomain(null)).toBeNull();
  });
});

describe("freshness and dates", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  it("buckets by age", () => {
    expect(freshnessFromDate("2026-11-28T00:00:00Z", now)).toBe("fresh");
    expect(freshnessFromDate("2026-11-10T00:00:00Z", now)).toBe("recent");
    expect(freshnessFromDate("2026-09-15T00:00:00Z", now)).toBe("aging");
    expect(freshnessFromDate("2025-01-01T00:00:00Z", now)).toBe("stale");
    expect(freshnessFromDate("not a date", now)).toBe("unknown");
  });
  it("drops invalid and future dates", () => {
    expect(safeDate("garbage", now)).toBeNull();
    expect(safeDate("2027-06-01T00:00:00Z", now)).toBeNull();
    expect(safeDate("2026-11-30T10:00:00Z", now)?.toISOString()).toBe("2026-11-30T10:00:00.000Z");
  });
});

describe("text helpers", () => {
  it("cleans html and entities and caps length", () => {
    expect(cleanText("<p>Hello&nbsp;<b>world</b> &amp; co</p>")).toBe("Hello world & co");
    expect(cleanText("x".repeat(50), 10)).toHaveLength(10);
  });
  it("company names", () => {
    expect(companyKey("  Uniswap  Labs. ")).toBe("uniswap labs");
    expect(prettyCompany("aptoslabs")).toBe("Aptoslabs");
    expect(prettyCompany("Coinbase Inc")).toBe("Coinbase Inc");
  });
});

describe("toSignal", () => {
  const base = { id: "x1", title: "Solidity Engineer", company: "acme", location: "Remote", work_type: "remote", description: "<p>Build</p>", skills: ["Solidity"], posted_date: "2026-11-30T00:00:00Z", source: "Remotive", apply_url: "https://remotive.com/x1", sector: "blockchain", salary: "" };
  it("maps a feed item", () => {
    const s = toSignal(base, Date.parse("2026-12-01T00:00:00Z"))!;
    expect(s.title).toBe("Solidity Engineer");
    expect(s.company).toBe("Acme");
    expect(s.description).toBe("Build");
    expect(s.companyDomain).toBeNull(); // a job board link is not the company's domain
    expect(s.salary).toBeNull();
  });
  it("keeps a company's own careers domain and rejects unsafe links", () => {
    expect(toSignal({ ...base, apply_url: "https://jobs.acme.io/1" })!.companyDomain).toBe("jobs.acme.io");
    expect(toSignal({ ...base, apply_url: "javascript:alert(1)" })!.url).toBeNull();
  });
  it("skips items without a title", () => {
    expect(toSignal({ ...base, title: "  " })).toBeNull();
  });
});
