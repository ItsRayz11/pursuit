/** What a message is about. The code chooses the angle, the AI only words it, so no two messages in a row make the same point. */
export const ANGLES = ["reply", "promised", "own_spend", "side_by_side", "setup_help", "limit_reminder", "check_in", "easy_out"] as const;
export type Angle = (typeof ANGLES)[number];
export const ANGLE_LABEL: Record<Angle, string> = {
  reply: "Answer their message", promised: "The time they asked for", own_spend: "Their own ad spend", side_by_side: "Side-by-side test", setup_help: "Help with setup",
  limit_reminder: "Higher limit reminder", check_in: "How it is going", easy_out: "Easy way out",
};
export const ANGLE_BRIEF: Record<Angle, string> = {
  reply: "Answer the lead's last message directly. If it asks something the facts do not cover, do not guess: put the question in needs_answer.",
  promised: "The lead asked to be contacted around now. Refer to what they said and continue from there.",
  own_spend: "Connect the card to the lead's own advertising spend, using only what they told us. If we do not know their spend, ask about it.",
  side_by_side: "Suggest a fair test: about $100 (or PKR 30,000) of ads on this card and the same on their current card, then compare the total rupees charged.",
  setup_help: "Offer concrete help with their next setup step (download, verification, first top-up, adding the card to the ad account). Ask which step they are on.",
  limit_reminder: "Remind them that a normal account has to request the higher limit, and offer to help them do it.",
  check_in: "They already use the card. Ask how the last payment went or whether anything needs fixing. Do not sell.",
  easy_out: "Make it easy to say no. Ask politely whether to keep in touch or leave it here. No pressure and no guilt.",
};
/** Amounts an angle may mention although they are not offer terms. */
export const ANGLE_NUMBERS: Partial<Record<Angle, number[]>> = { side_by_side: [100, 30000] };

const PLAN: Record<string, Angle[]> = {
  new: ["own_spend", "side_by_side", "setup_help"],
  talking: ["own_spend", "side_by_side", "setup_help"],
  interested: ["setup_help", "side_by_side", "own_spend"],
  app_installed: ["setup_help", "side_by_side", "own_spend"],
  card_active: ["setup_help", "side_by_side", "limit_reminder", "own_spend"],
  first_payment: ["limit_reminder", "check_in", "own_spend"],
  regular_user: ["check_in", "limit_reminder", "own_spend"],
};

/**
 * `used`: angles already sent, oldest first. `skip`: angles drafted since the last message and turned down ("Another angle").
 */
export function pickAngle(i: { stage: string; yourTurn: boolean; promisedNow: boolean; account: string | null; unanswered: number; used: Angle[]; skip: Angle[] }): Angle {
  const first: Angle[] = i.yourTurn ? ["reply"] : i.promisedNow ? ["promised"] : [];
  const rest = (PLAN[i.stage] ?? PLAN.talking).filter((a) => a !== "limit_reminder" || i.account === "normal");
  const list: Angle[] = [...first, ...(i.unanswered >= 3 && !i.yourTurn ? ["easy_out" as const] : []), ...rest];
  const last = i.used.at(-1);
  const ok = (a: Angle) => !i.skip.includes(a) && (a !== last || a === "reply" || a === "promised");
  const open = list.filter(ok);
  // Everything was turned down: start over, but never with the one just shown or just sent.
  const pool = open.length ? open : list.filter((a) => a !== i.skip.at(-1) && a !== last);
  const age = (a: Angle) => i.used.lastIndexOf(a); // -1 = never used, so it comes first
  const firsts = pool.filter((a) => first.includes(a));
  if (firsts.length) return firsts[0];
  return [...pool].sort((a, b) => age(a) - age(b))[0] ?? list[0];
}
