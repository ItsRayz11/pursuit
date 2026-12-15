import { describe, expect, it } from "vitest";
import { parseChat } from "./chat";
import { bestReplies, replyPairs } from "./examples";

const o = { leadName: "Ali Raza", leadPhone: null, myNames: ["Sana Seller"], tz: "Asia/Karachi", now: new Date("2026-12-15T10:00:00Z") };
const at = (d: number, h: number) => `${d}/12/26, ${h}:00 - `;
const L = (d: number, h: number, t: string) => `${at(d, h)}Ali Raza: ${t}`;
const U = (d: number, h: number, t: string) => `${at(d, h)}Sana Seller: ${t}`;

describe("replyPairs", () => {
  it("pairs each lead run with our answer", () => {
    const p = parseChat([L(1, 10, "fee kitni hai"), L(1, 10, "aur limit?"), U(1, 11, "fee 5 dollar hai"), L(2, 10, "ok app kahan se"), U(2, 12, "play store se")].join("\n"), o);
    expect(replyPairs(p)).toEqual([
      { lead: "fee kitni hai aur limit?", us: "fee 5 dollar hai" },
      { lead: "ok app kahan se", us: "play store se" },
    ]);
  });
  it("does not pair an answer that came days later", () => {
    expect(replyPairs(parseChat([L(1, 10, "fee kitni hai"), U(4, 10, "salam")].join("\n"), o))).toEqual([]);
  });
  it("keeps a voice note's words without the label, and skips files", () => {
    const p = parseChat([L(1, 10, "(voice note) card chahiye"), L(1, 10, "<Media omitted>"), U(1, 11, "ji zaroor")].join("\n"), o);
    expect(replyPairs(p)).toEqual([{ lead: "card chahiye", us: "ji zaroor" }]);
  });
  it("keeps the newest 60", () => {
    const lines: string[] = [];
    for (let i = 0; i < 80; i++) { const d = 1 + Math.floor(i / 10), h = 8 + (i % 10); lines.push(`${d}/11/26, ${h}:00 - Ali Raza: q${i}`, `${d}/11/26, ${h}:30 - Sana Seller: a${i}`); }
    const r = replyPairs(parseChat(lines.join("\n"), o));
    expect(r).toHaveLength(60);
    expect(r.at(-1)).toEqual({ lead: "q79", us: "a79" });
    expect(r[0]).toEqual({ lead: "q20", us: "a20" });
  });
});

describe("bestReplies", () => {
  const pairs = [
    { lead: "app kahan se download karun", us: "play store se" },
    { lead: "card ki fee kitni hai bhai", us: "fee 5 dollar hai, refund ho jati hai" },
    { lead: "limit kitni hai monthly", us: "10k tak" },
  ];
  it("picks the pair about the same question", () => {
    expect(bestReplies(pairs, "card ki fee kya hai", 1)).toEqual([pairs[1]]);
  });
  it("gives the newest when the question is too short", () => {
    expect(bestReplies(pairs, "ok", 2)).toEqual([pairs[1], pairs[2]]);
  });
  it("leaves out pairs with nothing in common", () => {
    expect(bestReplies(pairs, "payment kab tak aayegi wapis", 4)).toEqual([]);
  });
});
