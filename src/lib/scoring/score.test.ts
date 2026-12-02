import { describe, expect, it } from "vitest";
import { annualUsd, scoreCompany, tierFor, type CompanyEvidence } from "./score";

const now = Date.parse("2026-12-01T00:00:00Z");
const post = (o: Partial<CompanyEvidence["posts"][number]> = {}) => ({
  title: "Community Manager", description: "", salary: null, url: "https://acme.io/jobs/1", source: "Greenhouse",
  postedAt: new Date(now - 2 * 86400e3), ...o,
});

describe("annualUsd", () => {
  it("reads USD amounts and annualises monthly and hourly pay", () => {
    expect(annualUsd("$90k - $120k")).toBe(90_000);
    expect(annualUsd("USD 85,000 per year")).toBe(85_000);
    expect(annualUsd("$10,000/month")).toBe(120_000);
    expect(annualUsd("$60/hr")).toBe(120_000);
  });
  it("ignores other currencies and unclear text", () => {
    expect(annualUsd("PKR 100,000 - 150,000")).toBeNull();
    expect(annualUsd("₹12,00,000")).toBeNull();
    expect(annualUsd("Competitive")).toBeNull();
    expect(annualUsd(null)).toBeNull();
  });
});

describe("scoreCompany", () => {
  it("a fresh cluster of matching, paid, urgent roles with a website ranks A or better", () => {
    const r = scoreCompany({
      company: "Acme", domain: "acme.io", services: ["community", "marketing"],
      posts: [
        post({ salary: "$90k - $120k", description: "Start immediately" }),
        post({ title: "Marketing Lead", source: "Ashby" }),
        post({ title: "Social Media Manager" }),
      ],
    }, now);
    expect(r.score).toBeGreaterThanOrEqual(65);
    expect(["A", "A+"]).toContain(r.tier);
    expect(r.dimensions.fit).toBe(100);
    expect(r.breakdown.map((b) => b.id)).toEqual(expect.arrayContaining(["salary-disclosed", "urgency", "role-cluster", "fresh", "corroborated"]));
  });

  it("one stale, unrelated, link-less post is low priority", () => {
    const r = scoreCompany({ company: "Old Co", domain: null, services: ["design"], posts: [post({ title: "Accountant", url: null, postedAt: new Date(now - 120 * 86400e3) })] }, now);
    expect(r.tier).toBe("Low Priority");
    expect(r.dimensions.freshness).toBe(0);
    expect(r.dimensions.fit).toBe(0);
  });

  it("without configured services, fit is not scored rather than counted as zero", () => {
    const r = scoreCompany({ company: "Acme", domain: "acme.io", services: [], posts: [post()] }, now);
    expect(r.dimensions.fit).toBeNull();
  });

  it("posts without dates do not get freshness credit", () => {
    const r = scoreCompany({ company: "Acme", domain: null, services: [], posts: [post({ postedAt: null })] }, now);
    expect(r.dimensions.freshness).toBe(0);
  });

  it("tiers", () => {
    expect(tierFor(85)).toBe("A+");
    expect(tierFor(70)).toBe("A");
    expect(tierFor(50)).toBe("B");
    expect(tierFor(30)).toBe("C");
    expect(tierFor(5)).toBe("Low Priority");
  });
});
