import { afterEach, describe, expect, it, vi } from "vitest";
import { listModels } from "./providers";
import { maskKey } from "@/lib/crypto";

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("listModels", () => {
  it("keeps only OpenAI models that can write a message, sorted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ data: [{ id: "gpt-4o-mini" }, { id: "text-embedding-3-small" }, { id: "whisper-1" }, { id: "dall-e-3" }, { id: "gpt-4.1" }] })));
    expect(await listModels("openai", "sk-test")).toEqual(["gpt-4.1", "gpt-4o-mini"]);
  });

  it("strips Google's models/ prefix and drops models that cannot generate text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ models: [
      { name: "models/gemini-x-flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/text-embedding-x", supportedGenerationMethods: ["embedContent"] },
    ] })));
    expect(await listModels("google", "g-key")).toEqual(["gemini-x-flash"]);
  });

  it("sends no Authorization header when there is no key", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => reply({ data: [{ id: "openai/gpt-4o-mini" }] }));
    vi.stubGlobal("fetch", f);
    await listModels("openrouter", "");
    expect(f.mock.calls[0][1]?.headers).toEqual({});
  });

  it("reports the provider's error status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key", { status: 401 })));
    await expect(listModels("anthropic", "sk-ant-bad")).rejects.toThrow(/401/);
  });
});

describe("maskKey", () => {
  it("shows the first 6 and last 4 characters of a long key", () => {
    expect(maskKey("sk-proj-abcdefghijklmnop80cA")).toBe("sk-pro••••80cA");
  });
  it("shows only the end of a short value", () => {
    expect(maskKey("short-key-1234")).toBe("••••1234");
  });
});
