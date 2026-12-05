import { describe, expect, it } from "vitest";
import { liveSearchPrompt, parseLiveResults } from "./live";

const item = (o: Record<string, unknown> = {}) => ({ companyName: "Acme", signalText: "Hiring a community lead.", sourceUrl: "https://acme.io/jobs", relevance: "high", ...o });

describe("parseLiveResults", () => {
  it("reads a plain JSON array", () => {
    const r = parseLiveResults(JSON.stringify([item({ website: "acme.io", contactName: "Sara", contactTitle: "CEO" })]), "AI");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ name: "Acme", url: "https://acme.io/jobs", website: "https://acme.io", source: "AI" });
    expect(r[0].meta?.contact).toBe("Sara, CEO");
  });
  it("skips fences, preamble and a citation marker before the answer", () => {
    const text = "Here is what I found [1]:\n```json\n" + JSON.stringify([item()]) + "\n```";
    expect(parseLiveResults(text, "AI").map((x) => x.name)).toEqual(["Acme"]);
  });
  it("drops results without a real source page, and caps the list", () => {
    const many = [item({ sourceUrl: "not a url" }), item({ companyName: "" }), ...Array.from({ length: 12 }, (_, i) => item({ companyName: `Co ${i}` }))];
    const r = parseLiveResults(JSON.stringify(many), "AI");
    expect(r).toHaveLength(8);
    expect(r[0].name).toBe("Co 0");
  });
  it("returns nothing for prose", () => {
    expect(parseLiveResults("I could not find anything.", "AI")).toEqual([]);
  });
});

describe("liveSearchPrompt", () => {
  it("includes the query and what the workspace sells, and forbids invention", () => {
    const p = liveSearchPrompt({ keywords: ["DAO tooling"], location: "Dubai", exclude: ["jobs"] }, ["community management"]);
    expect(p).toContain("DAO tooling");
    expect(p).toContain("Dubai");
    expect(p).toContain("community management");
    expect(p).toMatch(/Never invent/);
  });
});
