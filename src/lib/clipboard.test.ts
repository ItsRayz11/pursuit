import { describe, expect, it, vi } from "vitest";
import { copyText, type CopyEnv } from "./clipboard";

/** A tiny stand-in for the browser: a clipboard that works or throws, and execCommand that works or not. */
function env(o: { api?: "ok" | "reject" | "missing"; exec?: boolean | "throw" }): CopyEnv & { copied: string[] } {
  const copied: string[] = [];
  const area = { value: "", style: {} as Record<string, string>, setAttribute: vi.fn(), select: vi.fn(), remove: vi.fn() };
  return {
    copied,
    clipboard: o.api === "missing" ? undefined : { writeText: async (t: string) => { if (o.api === "reject") throw new Error("denied"); copied.push(t); } },
    makeArea: () => area,
    attach: vi.fn(),
    exec: () => { if (o.exec === "throw") throw new Error("nope"); if (o.exec) copied.push(area.value); return Boolean(o.exec); },
  };
}

describe("copyText", () => {
  it("uses the clipboard API when it works", async () => {
    const e = env({ api: "ok" });
    expect(await copyText("Salam", e)).toBe(true);
    expect(e.copied).toEqual(["Salam"]);
  });
  it("falls back to a hidden text box when the API is refused", async () => {
    const e = env({ api: "reject", exec: true });
    expect(await copyText("Salam", e)).toBe(true);
    expect(e.copied).toEqual(["Salam"]);
  });
  it("falls back when there is no clipboard API (plain http, old browsers)", async () => {
    const e = env({ api: "missing", exec: true });
    expect(await copyText("x", e)).toBe(true);
  });
  it("says false and never throws when both ways fail", async () => {
    expect(await copyText("x", env({ api: "reject", exec: false }))).toBe(false);
    expect(await copyText("x", env({ api: "missing", exec: "throw" }))).toBe(false);
  });
});
