/**
 * Words the interface uses for each lead kind. The database keeps one vocabulary (LeadFlow's status enum) so the follow-up
 * engine, insights and imports work for both; only what people read changes with the mode.
 */
export type Kind = "client" | "application";

const STATUS: Record<Kind, Record<string, string>> = {
  client: {
    new: "New", contacted: "Contacted", interested: "Interested", proposal_sent: "Proposal sent",
    converted: "Converted", not_interested: "Not interested", no_response: "No response", cold: "Cold",
  },
  application: {
    new: "Saved", contacted: "Applied", interested: "Interviewing", proposal_sent: "Final round",
    converted: "Offer", not_interested: "Rejected", no_response: "Ghosted", cold: "Withdrawn",
  },
};

const OUTCOME: Record<Kind, Record<string, string>> = {
  client: {
    converted: "Converted", not_interested: "Not interested", no_response: "No response", dropped: "Dropped",
    duplicate: "Duplicate", invalid: "Invalid lead", other: "Other",
  },
  application: {
    converted: "Offer accepted", not_interested: "Rejected", no_response: "No reply", dropped: "Withdrew",
    duplicate: "Duplicate", invalid: "Posting removed", other: "Other",
  },
};

export const statusLabel = (kind: Kind, status: string) => STATUS[kind][status] ?? status.replace(/_/g, " ");
export const outcomeLabel = (kind: Kind, outcome: string) => OUTCOME[kind][outcome] ?? outcome.replace(/_/g, " ");
export const statusOptions = (kind: Kind, only?: string[]) =>
  Object.entries(STATUS[kind]).filter(([k]) => !only || only.includes(k)) as [string, string][];
export const outcomeOptions = (kind: Kind) => Object.entries(OUTCOME[kind]) as [string, string][];

/** Nouns: "lead"/"leads" vs "application"/"applications". */
export const noun = (kind: Kind, plural = false) => (kind === "application" ? (plural ? "applications" : "application") : plural ? "leads" : "lead");
export const Noun = (kind: Kind, plural = false) => { const n = noun(kind, plural); return n[0].toUpperCase() + n.slice(1); };

/** Base path of the list for a kind. Applications live at /applications, client leads at /leads; both render the same views. */
export const listPath = (kind: Kind) => (kind === "application" ? "/applications" : "/leads");

/** What the person records after a contact attempt ("Log result"). Same enum, wording per kind. */
const RESULT: Record<Kind, Record<string, string>> = {
  client: {
    reached: "Spoke to lead", no_answer: "No answer", interested: "Interested", callback_requested: "Callback requested",
    converted: "Converted", not_interested: "Not interested", dropped: "Dropped",
  },
  application: {
    reached: "Heard back", no_answer: "No reply yet", interested: "Interview stage", callback_requested: "They will get back to me",
    converted: "Got the offer", not_interested: "Rejected", dropped: "Withdrew",
  },
};
export const resultOptions = (kind: Kind) => Object.entries(RESULT[kind]) as [string, string][];
export const resultLabel = (kind: Kind, r: string) => RESULT[kind][r] ?? r.replace(/_/g, " ");

/** Follow-up sequence steps. */
const STEP: Record<Kind, Record<string, string>> = {
  client: { contact_started: "First contact", h24: "24H follow-up", h48: "48H follow-up", final: "Final follow-up", completed: "Sequence complete" },
  application: { contact_started: "Applied", h24: "First nudge", h48: "Second nudge", final: "Last nudge", completed: "Nudges done" },
};
/** `card`: card leads are timed by their conversation, so the hour-based names would be wrong. */
export const stepLabel = (kind: Kind, s: string, card = false) =>
  card && kind === "client" && s !== "completed" ? (s === "contact_started" ? "First contact" : "Follow-up") : STEP[kind][s] ?? s.replace(/_/g, " ");
