import { describe, expect, it } from "vitest";
import { parseAts } from "./prompts";
import { normalizeCareer, profileContext } from "./types";

describe("parseAts", () => {
  it("reads JSON wrapped in prose and clamps numbers", () => {
    const r = parseAts('Here you go:\n{"score": 140, "keyword_score": "55", "format_score": -3, "matched_keywords": ["React"], "missing_keywords": [], "strengths": [], "improvements": ["Add metrics"], "verdict": "Great", "summary": "ok"}');
    expect(r).toMatchObject({ score: 100, keyword_score: 55, format_score: 0, verdict: "Fair", matched_keywords: ["React"] });
  });
  it("returns null for non-JSON", () => {
    expect(parseAts("I cannot help with that")).toBeNull();
    expect(parseAts("{not json}")).toBeNull();
  });
});

describe("career data", () => {
  it("normalizes a Career Hub export and leaves empty fields out of prompts", () => {
    const d = normalizeCareer({ profile: { full_name: "Ayesha Khan", target_role: "Community Manager", years_experience: "4" }, skills: [{ name: "Discord" }, { name: "" }], experiences: "bad" });
    expect(d.profile.years_experience).toBe(4);
    expect(d.skills).toHaveLength(1);
    expect(d.experiences).toEqual([]);
    const ctx = profileContext(d);
    expect(ctx).toContain("Name: Ayesha Khan");
    expect(ctx).not.toContain("Phone:");
  });
  it("survives garbage input", () => {
    expect(normalizeCareer(null).profile.full_name).toBe("");
    expect(normalizeCareer("x").skills).toEqual([]);
  });
});
