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
  if (process.env.OPENROUTER_API_KEY) out.push({ provider: "openrouter", key: process.env.OPENROUTER_API_KEY, model: DEFAULT_MODEL.openrouter });
  return out;
}
