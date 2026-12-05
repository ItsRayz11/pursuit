import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Provider } from "./providers";

/**
 * Live web search through an AI provider's own search tool (ported from Leads-Gen workers/connectors/live-search).
 * Claude uses the server-side web_search tool, OpenAI the Responses API web_search tool, Gemini Google Search grounding.
 * Each returns the model's final text; lib/discovery/live.ts turns it into cited results.
 */
export const WEB_SEARCH_PROVIDERS: Provider[] = ["anthropic", "openai", "google"];

/** Models that support each provider's search tool. A workspace's saved model is not used here: not every model has the search tool. */
const SEARCH_MODEL: Partial<Record<Provider, string>> = { anthropic: "claude-opus-5-5", openai: "gpt-4o-mini", google: "gemini-3.6-flash" };

async function errBody(res: Response) {
  return (await res.text().catch(() => "")).slice(0, 300);
}

async function searchAnthropic(apiKey: string, prompt: string, signal?: AbortSignal): Promise<string> {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  let text = "";
  // A long search can pause mid-turn (pause_turn); sending the partial answer back lets the server continue it.
  for (let i = 0; i < 3; i++) {
    const res = await client.beta.messages.create({
      model: SEARCH_MODEL.anthropic!,
      max_tokens: 8000,
      messages,
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    }, { signal });
    if (res.stop_reason === "refusal") throw new Error("The model declined this search. Change the keywords and try again.");
    text += res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  if (!text.trim()) throw new Error("The model returned no text.");
  return text;
}

async function searchOpenAI(apiKey: string, prompt: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: SEARCH_MODEL.openai, input: prompt, tools: [{ type: "web_search" }], temperature: 0.2 }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`OpenAI web search error ${res.status}: ${await errBody(res)}`);
  const data = (await res.json()) as { output?: { type?: string; content?: { type?: string; text?: string }[] }[] };
  const chunks: string[] = [];
  for (const item of data.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) if (part.type === "output_text" && typeof part.text === "string") chunks.push(part.text);
  }
  return chunks.join("");
}

async function searchGoogle(apiKey: string, prompt: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${SEARCH_MODEL.google}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.2 } }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Google web search error ${res.status}: ${await errBody(res)}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
}

/** The signal ends the search when the caller's deadline passes, so no request outlives the server function. */
export function callWebSearch(provider: Provider, apiKey: string, prompt: string, signal?: AbortSignal): Promise<string> {
  switch (provider) {
    case "anthropic": return searchAnthropic(apiKey, prompt, signal);
    case "openai": return searchOpenAI(apiKey, prompt, signal);
    case "google": return searchGoogle(apiKey, prompt, signal);
    default: throw new Error("This provider has no web search.");
  }
}
