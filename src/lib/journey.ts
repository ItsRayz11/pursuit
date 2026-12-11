import { clean, cardMilestones, isTrue, type Milestone } from "@/lib/sheetprogress";

/**
 * A card lead carries two labels: Stage (how far they ever got) and Now (what is happening today). Pure rules, no database.
 * Stage only moves forward on its own, so "interested, then no response" never hides that the person was interested.
 */
export const STAGES = ["new", "talking", "interested", "app_installed", "card_active", "first_payment", "regular_user"] as const;
export type Stage = (typeof STAGES)[number];
export const NOWS = ["call_first", "waiting", "your_turn", "busy", "gone_quiet", "said_no", "not_a_fit"] as const;
export type Now = (typeof NOWS)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  new: "New", talking: "Talking", interested: "Interested", app_installed: "App installed", card_active: "Card active",
  first_payment: "First payment", regular_user: "Regular user",
};
export const NOW_LABEL: Record<Now, string> = {
  call_first: "Call first", waiting: "Waiting for reply", your_turn: "Your turn", busy: "Busy, asked for time", gone_quiet: "Gone quiet",
  said_no: "Said no", not_a_fit: "Not a fit",
};

export const rank = (s: string) => Math.max(0, STAGES.indexOf(s as Stage));
export const furthest = (a: Stage, b: Stage): Stage => (rank(b) > rank(a) ? b : a);
/** These two stop every follow-up. */
export const isStop = (n: string | null | undefined) => n === "said_no" || n === "not_a_fit";

const STAGE_OF_MILESTONE: Partial<Record<Milestone, Stage>> = { appDownloadedAt: "app_installed", cardPurchasedAt: "card_active", spendingStartedAt: "first_payment" };
export const stageOfMilestone = (m: Milestone): Stage => STAGE_OF_MILESTONE[m] ?? "interested";
/** Milestones that must be on for a stage to be true. */
export const milestonesOf = (s: Stage): Milestone[] =>
  rank(s) >= 5 ? ["appDownloadedAt", "referralSharedAt", "cardPurchasedAt", "spendingStartedAt"] : s === "card_active" ? ["appDownloadedAt", "referralSharedAt", "cardPurchasedAt"] : s === "app_installed" ? ["appDownloadedAt"] : [];

const SHEET: Record<string, { stage?: Stage; now: Now }> = {
  whatsapp: { stage: "talking", now: "waiting" },
  contacted: { stage: "talking", now: "waiting" },
  "in discussion": { stage: "talking", now: "waiting" },
  "follow-up": { stage: "talking", now: "your_turn" },
  interested: { stage: "interested", now: "waiting" },
  "no response": { now: "gone_quiet" },
  "no answer": { now: "gone_quiet" },
  "missing inbox": { now: "call_first" },
  "not interested": { now: "said_no" },
  "low quality": { now: "not_a_fit" },
  onboarded: { stage: "card_active", now: "your_turn" },
};

/** What a sheet row says about the journey. Unknown wording is ignored, never guessed. `now` is null when the sheet does not say. */
export function journeyFromSheet(i: { status?: string | null; stage?: string | null; card?: string | null; onboarded?: string | null }): { stage: Stage | null; now: Now | null; review: string | null } {
  const s = SHEET[clean(i.status)];
  // The follow-up column can also hold a final answer.
  const f = clean(i.stage);
  const now = s?.now ?? (f === "not interested" || f === "no response" ? SHEET[f].now : null);
  let stage: Stage | null = s?.stage ?? null;
  for (const m of cardMilestones(i.card)) stage = furthest(stage ?? "new", stageOfMilestone(m));
  if (isTrue(i.onboarded)) stage = furthest(stage ?? "new", "card_active");
  const review = stage && rank(stage) >= rank("card_active") && (isStop(now) || now === "call_first")
    ? `The sheet says “${NOW_LABEL[now!]}”, but also that they reached “${STAGE_LABEL[stage]}”.` : null;
  return { stage, now, review };
}

export type JourneyEvent = { field: string; from: string | null; to: string; at: Date | null; reason?: string | null; source?: string };
export type Moment = { label: string; at: Date | null; /** Whole days since the form; null when either date is unknown. */ day: number | null; reason: string | null; manual: boolean };

const DAY = 86_400_000;
/** The lead's story in order. A date nobody recorded stays unknown. */
export function moments(history: JourneyEvent[], acquiredAt: Date | null): Moment[] {
  const day = (at: Date | null) => (at && acquiredAt && at.getTime() >= acquiredAt.getTime() - DAY ? Math.max(0, Math.floor((at.getTime() - acquiredAt.getTime()) / DAY)) : null);
  return [
    { label: "Form filled", at: acquiredAt, day: acquiredAt ? 0 : null, reason: null, manual: false },
    ...history.map((e) => ({
      label: (e.field === "stage" ? STAGE_LABEL[e.to as Stage] : NOW_LABEL[e.to as Now]) ?? e.to,
      at: e.at, day: day(e.at), reason: e.reason ?? null, manual: e.field === "stage" && !!e.from && rank(e.to) < rank(e.from),
    })),
  ];
}
