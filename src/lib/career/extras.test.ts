import { describe, expect, it } from "vitest";
import { aiCheckPrompt, chatPrompt, mergeCareer, parseAiCheck, parseLinkedIn } from "./extras";
import { PROMPT_TEMPLATES, usableInWriter } from "./templates";
import { collabType, isCollab } from "./opportunities";
import { normalizeCareer } from "./types";

describe("parseAiCheck", () => {
  const text = "I am passionate about building communities and I leverage synergy daily.";
  it("clamps the score and keeps only phrases that are really in the text", () => {
    const r = parseAiCheck('Result: {"ai_score": 130, "verdict": "AI-Generated", "flagged_phrases": ["passionate about", "made up phrase"], "suggestions": ["Name one community"], "summary": "Generic."}', text);
    expect(r).toEqual({ score: 100, verdict: "AI-generated", flagged: ["passionate about"], suggestions: ["Name one community"], summary: "Generic." });
  });
  it("derives a verdict when the model gives an unknown one, and rejects non-JSON", () => {
    expect(parseAiCheck('{"ai_score": 30, "verdict": "meh"}', text)?.verdict).toBe("Likely human");
    expect(parseAiCheck("no json here", text)).toBeNull();
  });
});

describe("aiCheck limits", () => {
  it("sends up to 12000 characters and drops repeated phrases and suggestions", () => {
    expect(aiCheckPrompt("x".repeat(13000)).prompt).toContain("x".repeat(12000));
    expect(aiCheckPrompt("x".repeat(13000)).prompt).not.toContain("x".repeat(12001));
    const r = parseAiCheck(JSON.stringify({ ai_score: 70, flagged_phrases: ["fast-paced", "Fast-paced", "fast-paced"], suggestions: ["Cut it", "cut it"] }), "A fast-paced team.");
    expect(r?.flagged).toEqual(["fast-paced"]);
    expect(r?.suggestions).toEqual(["Cut it"]);
  });
});

describe("LinkedIn import", () => {
  it("parses and normalizes the model's JSON", () => {
    const d = parseLinkedIn('```json\n{"profile": {"full_name": "Ayesha"}, "experiences": [{"company_name": "Acme", "role_title": "PM"}]}\n```');
    expect(d?.profile.full_name).toBe("Ayesha");
    expect(d?.experiences[0].company_name).toBe("Acme");
  });
  it("merges without overwriting what the user wrote", () => {
    const base = normalizeCareer({ profile: { full_name: "Ayesha K", city: "" }, experiences: [{ company_name: "Acme", role_title: "PM" }], skills: [{ name: "SQL" }] });
    const add = normalizeCareer({ profile: { full_name: "Ayesha", city: "Lahore" }, experiences: [{ company_name: "acme", role_title: "pm" }, { company_name: "Beta", role_title: "Lead" }], skills: [{ name: "sql" }, { name: "Figma" }] });
    const m = mergeCareer(base, add);
    expect(m.profile.full_name).toBe("Ayesha K");
    expect(m.profile.city).toBe("Lahore");
    expect(m.experiences.map((e) => e.company_name)).toEqual(["Acme", "Beta"]);
    expect(m.skills.map((s) => s.name)).toEqual(["SQL", "Figma"]);
  });
});

describe("chatPrompt", () => {
  it("puts the profile in the system prompt and ends on the last message", () => {
    const q = chatPrompt([{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }, { role: "user", content: "fix my CV" }], "Name: A");
    expect(q.system).toContain("Name: A");
    expect(q.prompt).toContain("Person: hi");
    expect(q.prompt.trim().endsWith("Reply to the person's last message.")).toBe(true);
    expect(q.prompt).toMatch(/Person: fix my CV\s+Reply/);
  });
});

describe("collaboration detection", () => {
  it("finds collab posts by whole word", () => {
    expect(isCollab("We are looking for a Community Manager")).toBe(true);
    expect(isCollab("Join our Ambassador program")).toBe(true);
    expect(isCollab("Senior Backend Engineer")).toBe(false);
    expect(isCollab("kolkata office")).toBe(false);
    expect(collabType("KOL campaign for launch")).toBe("KOL");
    expect(collabType("Grants round 5")).toBe("Grant");
  });
});

describe("prompt templates", () => {
  it("offer only CV and cover-letter styles to the writer", () => {
    const ids = PROMPT_TEMPLATES.filter(usableInWriter).map((t) => t.id);
    expect(ids).not.toContain("scholarship-sop");
    expect(ids).not.toContain("linkedin-summary");
    expect(ids).toContain("human-cover-letter");
  });
});
