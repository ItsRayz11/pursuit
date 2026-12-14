import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/**
 * One call shape for every provider. Claude goes through the official SDK; OpenAI, Google and the
 * OpenAI-compatible proxies (OpenRouter, AgentRouter) use their HTTP APIs (ported from Leads-Gen lib/ai/providers.ts).
 */
export type Provider = "anthropic" | "openai" | "google" | "openrouter" | "agentrouter";
export const AI_PROVIDERS: Provider[] = ["anthropic", "openai", "google", "openrouter", "agentrouter"];
export const PROVIDER_LABEL: Record<Provider, string> = {
  anthropic: "Anthropic (Claude)", openai: "OpenAI", google: "Google (Gemini)", openrouter: "OpenRouter", agentrouter: "AgentRouter",
};
export const DEFAULT_MODEL: Record<Provider, string> = {
  anthropic: "claude-opus-5-5",
  openai: "gpt-4o-mini",
  google: "gemini-3.6-flash",
  openrouter: "openai/gpt-4o-mini",
  agentrouter: "claude-opus-5",
};
/** The host variables that hold the platform's own keys and models (also savable on /admin). AgentRouter has none. */
export const PLATFORM_KEY_ENV: Record<Provider, string> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", google: "GOOGLE_AI_API_KEY", openrouter: "OPENROUTER_API_KEY", agentrouter: "" };
export const PLATFORM_MODEL_ENV: Record<Provider, string> = { anthropic: "ANTHROPIC_MODEL", openai: "OPENAI_MODEL", google: "GOOGLE_AI_MODEL", openrouter: "OPENROUTER_MODEL", agentrouter: "" };
/** Where each provider issues API keys. */
export const KEY_URL: Record<Provider, string> = {
  anthropic: "https://console.anthropic.com/settings/keys",
  openai: "https://platform.openai.com/api-keys",
  google: "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/keys",
  agentrouter: "https://agentrouter.org",
};

/**
 * The models a key can use, read live from the provider so the list is never out of date. Text models only where the
 * provider says which ones generate text. Returns [] when the provider gives no list.
 */
export async function listModels(provider: Provider, apiKey: string): Promise<string[]> {
  const get = async (url: string, headers: Record<string, string>) => {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000), cache: "no-store" });
    if (!res.ok) throw new Error(`${res.status} ${await errBody(res)}`);
    return json(res, PROVIDER_LABEL[provider]);
  };
  let ids: string[] = [];
  if (provider === "anthropic") {
    const d = await get("https://api.anthropic.com/v1/models?limit=1000", { "x-api-key": apiKey, "anthropic-version": "2023-06-01" });
    ids = (d.data ?? []).map((m: { id: string }) => m.id);
  } else if (provider === "google") {
    const d = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": apiKey });
    ids = (d.models ?? []).filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m: { name: string }) => m.name.replace(/^models\//, ""));
  } else {
    const base = provider === "openai" ? "https://api.openai.com/v1" : provider === "openrouter" ? "https://openrouter.ai/api/v1" : "https://agentrouter.org/v1";
    const d = await get(`${base}/models`, apiKey ? { Authorization: `Bearer ${apiKey}` } : {});
    ids = (d.data ?? []).map((m: { id: string }) => m.id);
    // OpenAI also lists embedding, image, audio and moderation models that cannot write a message.
    if (provider === "openai") ids = ids.filter((id) => !/embedding|whisper|tts|dall-e|image|moderation|audio|realtime|transcribe|search|davinci|babbage/i.test(id));
  }
  return [...new Set(ids.filter((x) => typeof x === "string" && x))].sort((a, b) => a.localeCompare(b));
}

export type CallParams = { apiKey: string; model: string; system: string; prompt: string; maxTokens: number; creative: boolean };

async function errBody(res: Response) {
  return (await res.text().catch(() => "")).slice(0, 300);
}
async function json(res: Response, label: string) {
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) throw new Error(`${label} returned a non-JSON response (status ${res.status}).`);
  return res.json();
}

/**
 * Claude Opus 5.5: thinking is always on (no temperature, no budget_tokens); effort controls depth.
 * Short writing tasks use "medium". The server-side fallback re-runs a policy-declined request on another model.
 */
async function callAnthropic(p: CallParams): Promise<string> {
  const client = new Anthropic({ apiKey: p.apiKey, maxRetries: 2, timeout: 120_000 });
  const res = await client.beta.messages.create({
    model: p.model,
    max_tokens: p.maxTokens,
    system: p.system,
    messages: [{ role: "user", content: p.prompt }],
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  if (res.stop_reason === "refusal") throw new Error("The model declined this request. Edit the input and try again.");
  const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
  if (!text) throw new Error(res.stop_reason === "max_tokens" ? "The answer was cut off. Try a shorter input." : "The model returned no text.");
  return text;
}

async function callOpenAICompatible(p: CallParams, baseUrl: string, label: string): Promise<string> {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${p.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: p.model, max_tokens: p.maxTokens, temperature: p.creative ? 0.7 : 0.2,
      messages: [{ role: "system", content: p.system }, { role: "user", content: p.prompt }],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${label} error ${res.status}: ${await errBody(res)}`);
  const data = await json(res, label);
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error(`${label} returned no text.`);
  return text.trim();
}

async function callGoogle(p: CallParams): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(p.model)}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": p.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: p.system }] },
      contents: [{ role: "user", parts: [{ text: p.prompt }] }],
      generationConfig: { temperature: p.creative ? 0.7 : 0.2, maxOutputTokens: p.maxTokens },
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Google AI error ${res.status}: ${await errBody(res)}`);
  const data = await json(res, "Google AI");
  const text = data.candidates?.[0]?.content?.parts?.map((x: { text?: string }) => x.text ?? "").join("");
  if (typeof text !== "string" || !text.trim()) throw new Error("Google AI returned no text.");
  return text.trim();
}

export function callProvider(provider: Provider, p: CallParams): Promise<string> {
  switch (provider) {
    case "anthropic": return callAnthropic(p);
    case "openai": return callOpenAICompatible(p, "https://api.openai.com/v1", "OpenAI");
    case "google": return callGoogle(p);
    case "openrouter": return callOpenAICompatible(p, "https://openrouter.ai/api/v1", "OpenRouter");
    case "agentrouter": return callOpenAICompatible(p, "https://agentrouter.org/v1", "AgentRouter");
  }
}

/** Platform keys from the environment, in the order they are tried. */
export function platformKeys(): { provider: Provider; key: string; model: string }[] {
  const out: { provider: Provider; key: string; model: string }[] = [];
  if (process.env.ANTHROPIC_API_KEY) out.push({ provider: "anthropic", key: process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL.anthropic });
  if (process.env.OPENAI_API_KEY) out.push({ provider: "openai", key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL || DEFAULT_MODEL.openai });
  if (process.env.GOOGLE_AI_API_KEY) out.push({ provider: "google", key: process.env.GOOGLE_AI_API_KEY, model: process.env.GOOGLE_AI_MODEL || DEFAULT_MODEL.google });
  if (process.env.OPENROUTER_API_KEY) out.push({ provider: "openrouter", key: process.env.OPENROUTER_API_KEY, model: process.env.OPENROUTER_MODEL || DEFAULT_MODEL.openrouter });
  return out;
}
