/**
 * The channels and results offered by "Log result". Built-in ones come from here; a workspace can add its own and hide any.
 * Every result counts as one of the engine's outcomes (`base`), which decides the next follow-up; the label is what people see.
 * No server code: the Log result sheet imports this.
 */
export type Base = "reached" | "no_answer" | "interested" | "callback_requested" | "converted" | "not_interested" | "dropped";
export type EngineChannel = "call" | "whatsapp" | "email" | "sms" | "other";
export type LogChannel = { id: string; label: string; base: EngineChannel; custom?: boolean };
/** `channels` empty means every channel. */
export type LogResult = { id: string; label: string; base: Base; channels: string[]; custom?: boolean };
export type LogOptions = { channels: { id: string; label: string }[]; results: { id: string; label: string; base: Base; channels: string[] }[]; hidden: string[] };

export const BASE_LABEL: Record<Base, string> = {
  reached: "Spoke / replied", no_answer: "No answer (retry)", interested: "Interested", callback_requested: "Call back at a time",
  converted: "Converted (closes)", not_interested: "Not interested (closes)", dropped: "Dropped (closes)",
};
export const BASES = Object.keys(BASE_LABEL) as Base[];

export const BUILTIN_CHANNELS: LogChannel[] = [
  { id: "call", label: "Call", base: "call" }, { id: "whatsapp", label: "WhatsApp", base: "whatsapp" }, { id: "email", label: "Email", base: "email" },
  { id: "sms", label: "SMS", base: "sms" }, { id: "other", label: "Other", base: "other" },
];

const r = (id: string, label: string, base: Base, channels: string[] = []): LogResult => ({ id, label, base, channels });
export const BUILTIN_RESULTS: LogResult[] = [
  r("call_spoke", "Spoke to them", "reached", ["call"]),
  r("call_no_answer", "No answer", "no_answer", ["call"]),
  r("call_busy", "Busy / cut the call", "no_answer", ["call"]),
  r("call_off", "Phone off", "no_answer", ["call"]),
  r("wa_replied", "Replied", "reached", ["whatsapp"]),
  r("wa_seen", "Seen, no reply", "no_answer", ["whatsapp"]),
  r("wa_not_delivered", "Not delivered", "no_answer", ["whatsapp"]),
  r("mail_replied", "Replied", "reached", ["email", "sms"]),
  r("mail_no_reply", "No reply yet", "no_answer", ["email", "sms"]),
  r("mail_bounced", "Bounced", "no_answer", ["email"]),
  r("other_reached", "Got a response", "reached", ["other"]),
  r("other_none", "No response", "no_answer", ["other"]),
  r("callback", "Call back later", "callback_requested", ["call", "whatsapp", "other"]),
  r("interested", "Interested", "interested"),
  r("converted", "Converted", "converted"),
  r("not_interested", "Not interested", "not_interested"),
  r("wrong_number", "Wrong number", "dropped", ["call", "whatsapp", "sms"]),
];

/** Built-ins minus hidden ones, plus the workspace's own. A custom channel uses the engine's "other" channel. */
export function mergeOptions(o: Partial<LogOptions> | null | undefined): { channels: LogChannel[]; results: LogResult[] } {
  const hidden = new Set(o?.hidden ?? []);
  const channels: LogChannel[] = [...BUILTIN_CHANNELS.filter((c) => !hidden.has(c.id)), ...(o?.channels ?? []).map((c) => ({ ...c, base: "other" as const, custom: true }))];
  const results: LogResult[] = [...BUILTIN_RESULTS.filter((x) => !hidden.has(x.id)), ...(o?.results ?? []).map((x) => ({ ...x, custom: true }))];
  return { channels: channels.length ? channels : BUILTIN_CHANNELS.slice(0, 1), results };
}

export const resultsFor = (results: LogResult[], channel: string) => results.filter((x) => !x.channels.length || x.channels.includes(channel));
