/** Workspace setting values shared by server and client code (no database access here). */
export const OUTREACH_CHANNELS = ["email", "linkedin", "telegram", "x", "whatsapp"] as const;
export type OutreachChannel = (typeof OUTREACH_CHANNELS)[number];
export const OUTREACH_LABEL: Record<OutreachChannel, string> = { email: "Email", linkedin: "LinkedIn", telegram: "Telegram", x: "X (Twitter)", whatsapp: "WhatsApp" };

/** The workspace's default channel for AI drafts (Settings > Outreach). */
export const outreachChannelOf = (ws: Record<string, unknown> | null | undefined): OutreachChannel =>
  OUTREACH_CHANNELS.find((x) => x === ws?.outreachChannel) ?? "email";
