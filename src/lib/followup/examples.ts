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
