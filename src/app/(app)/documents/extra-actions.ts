"use server";
import { z } from "zod";
import { canWrite, requireCtx } from "@/lib/session";
import { generate } from "@/lib/ai";
import { profileContext, type CareerData } from "@/lib/career/types";
import { aiCheckPrompt, chatPrompt, linkedinPrompt, parseAiCheck, parseLinkedIn, type AiCheck, type ChatMessage } from "@/lib/career/extras";
import { loadCareer } from "@/lib/workspace-settings";

type Err = { ok: false; error: string; needsKey?: boolean };
const readOnly: Err = { ok: false, error: "Your role is read-only. Ask an admin for access to the AI tools." };

/** Scores how machine-written a text reads, with the phrases that give it away and concrete fixes. */
export async function aiCheckAction(text: string): Promise<{ ok: true; result: AiCheck } | Err> {
  const c = await requireCtx();
  if (!canWrite(c)) return readOnly;
  const p = z.string().max(50_000).safeParse(text);
  if (!p.success) return { ok: false, error: "That is too long. Check up to about 2,000 words at a time." };
  const t = p.data.trim();
  if (t.length < 80) return { ok: false, error: "Paste at least a few sentences (80 characters or more)." };
  if (t.length > 12000) return { ok: false, error: "That is too long. Check up to about 2,000 words at a time." };
  const q = aiCheckPrompt(t);
  const r = await generate({ workspaceId: c.workspaceId, userId: c.userId, useCase: "ai_check", system: q.system, prompt: q.prompt, maxTokens: 2000 });
  if (!r.ok) return r;
  const result = parseAiCheck(r.text, t);
  return result ? { ok: true, result } : { ok: false, error: "The answer could not be read. Try again." };
}

/**
 * Turns pasted LinkedIn profile text into career profile data. The page merges it into the form as it is when the answer
 * arrives (lib/career/extras mergeCareer), so edits made while this runs are kept. Nothing is saved until the user presses Save.
 */
export async function importLinkedInAction(text: string): Promise<{ ok: true; data: CareerData } | Err> {
  const c = await requireCtx();
  if (!canWrite(c)) return readOnly;
  const p = z.string().max(100_000).safeParse(text);
  const t = p.success ? p.data.trim() : "";
  if (t.length < 100) return { ok: false, error: "Paste the text of your LinkedIn profile: open it, select everything from your name to the end, and copy." };
  const q = linkedinPrompt(t.slice(0, 12000));
  const r = await generate({ workspaceId: c.workspaceId, userId: c.userId, useCase: "linkedin", system: q.system, prompt: q.prompt, maxTokens: 6000 });
  if (!r.ok) return r;
  const parsed = parseLinkedIn(r.text);
  if (!parsed) return { ok: false, error: "The profile could not be read from that text. Try again, or paste less." };
  return { ok: true, data: parsed };
}

const Msg = z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(8000) });

/** One assistant reply. The conversation lives in the browser; only the last 20 messages are sent. */
export async function chatAction(messages: ChatMessage[]): Promise<{ ok: true; reply: string; remainingToday: number | null } | Err> {
  const c = await requireCtx();
  if (!canWrite(c)) return readOnly;
  const p = z.array(Msg).min(1).max(60).safeParse(messages);
  if (!p.success) return { ok: false, error: "This conversation is too long to send. Clear it and start again." };
  if (p.data.at(-1)?.role !== "user" || !p.data.at(-1)?.content.trim()) return { ok: false, error: "Write a message first." };
  const career = await loadCareer(c.userId);
  const q = chatPrompt(p.data, career.profile.full_name ? profileContext(career) : null);
  const r = await generate({ workspaceId: c.workspaceId, userId: c.userId, useCase: "chat", system: q.system, prompt: q.prompt, maxTokens: 2000, creative: true });
  if (!r.ok) return r;
  return { ok: true, reply: r.text, remainingToday: r.remainingToday };
}
