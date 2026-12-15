import type { ParsedChat } from "./chat";

/** What a lead said and how our side answered: drafts learn the approach from leads who went on to install the app. */
export type Pair = { lead: string; us: string };

export const MAX_PAIRS = 60;
const SIDE = 300;
const GAP = 48 * 3_600_000;

const clean = (t: string) => (t === "(voice note or file)" ? "" : t.replace(/^\(voice note\)\s*/i, "").trim());

export function replyPairs(p: ParsedChat): Pair[] {
  const out: Pair[] = [];
  let lead: string[] = [], us: string[] = [], leadAt: Date | null = null, open = true;
  const close = () => {
    if (lead.length && us.length) out.push({ lead: lead.join(" ").slice(0, SIDE), us: us.join(" ").slice(0, SIDE) });
    lead = []; us = []; leadAt = null; open = true;
  };
  for (const m of p.messages) {
    const t = clean(m.text);
    if (m.who === "lead") {
      if (us.length || !open) close();
      if (t) { lead.push(t); leadAt = m.at ?? leadAt; }
    } else if (m.who === "me" && lead.length && open) {
      if (leadAt && m.at && m.at.getTime() - leadAt.getTime() > GAP) { open = false; continue; }
      if (t) us.push(t);
    }
  }
  close();
  return out.slice(-MAX_PAIRS);
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 3));

/** The pairs whose lead message is most like `query` (shared words). A query of under three words gets the newest pairs instead. */
export function bestReplies(pairs: Pair[], query: string, n = 4): Pair[] {
  const q = words(query);
  if (q.size < 3) return pairs.slice(-n);
  return pairs
    .map((p, i) => {
      const w = words(p.lead);
      let both = 0;
      for (const x of w) if (q.has(x)) both++;
      return { p, i, score: w.size ? (2 * both) / (w.size + q.size) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.i - a.i)
    .slice(0, n)
    .map((x) => x.p);
}
