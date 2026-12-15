import { sql } from "drizzle-orm";
import { boolean, date, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { lead, workspace } from "./schema-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const ws = () => uuid("workspace_id").notNull().references(() => workspace.id, { onDelete: "cascade" });
const leadRef = () => uuid("lead_id").notNull().references(() => lead.id, { onDelete: "cascade" });

/** Conversation text a person pasted or wrote down. It changes the lead only after they confirm what it means. */
export const leadConversation = pgTable("lead_conversation", {
  id: id(),
  workspaceId: ws(),
  leadId: leadRef(),
  text: text("text").notNull(),
  textHash: text("text_hash").notNull(), // the same paste twice is one conversation
  reading: jsonb("reading"), // what the AI proposed (lib/followup/prompts Reading), or null when nothing read it
  status: text("status").notNull().default("new"), // new | confirmed | imported (an exported chat: context for drafts, changes nothing on the lead's stage)
  source: text("source").notNull().default("paste"), // paste | export (a file from WhatsApp's own Export chat)
  firstAt: ts("first_at"), // first and last dated message, when the text has dates
  lastAt: ts("last_at"),
  contact: text("contact"), // export only: the contact's name from the file name, which tells the lead's lines apart when the lead was picked by hand
  pairs: jsonb("pairs"), // lib/followup/examples Pair[]: how our side answered, for drafts to other leads
  createdBy: text("created_by"),
  confirmedAt: ts("confirmed_at"),
  confirmedBy: text("confirmed_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("conversation_lead_hash_uq").on(t.leadId, t.textHash), index("conversation_lead_idx").on(t.leadId, t.createdAt)]);

/** Drafted and sent messages. At most one open draft per lead. */
export const leadMessage = pgTable("lead_message", {
  id: id(),
  workspaceId: ws(),
  leadId: leadRef(),
  status: text("status").notNull().default("draft"), // draft | sent | replaced
  angle: text("angle"), // lib/followup/angles; null when the person wrote it alone
  text: text("text").notNull(),
  voice: text("voice"), // the same point as a short voice note script
  needsAnswer: text("needs_answer"), // a question of the lead that no confirmed fact answers
  edited: boolean("edited").notNull().default(false), // the person changed the wording: an example of their voice
  createdBy: text("created_by"),
  sentAt: ts("sent_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("message_one_draft_uq").on(t.leadId).where(sql`${t.status} = 'draft'`),
  index("message_lead_idx").on(t.leadId, t.createdAt),
  index("message_voice_idx").on(t.workspaceId, t.createdBy, t.sentAt),
]);

/** Offer terms a message may use. Unconfirmed or past the end date = never used (lib/followup/facts). */
export const offerFact = pgTable("offer_fact", {
  id: id(),
  workspaceId: ws(),
  account: text("account").notNull().default("everyone"), // everyone | ad_spender | normal
  text: text("text").notNull(),
  source: text("source"),
  endsOn: date("ends_on", { mode: "string" }), // last valid day; null = no end date
  confirmedAt: ts("confirmed_at"),
  confirmedBy: text("confirmed_by"),
  createdBy: text("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("offer_fact_ws_idx").on(t.workspaceId, t.createdAt)]);

/**
 * A WhatsApp number connected through Meta's WhatsApp Business Platform (Cloud API, coexistence with the phone app).
 * Meta's webhook names the number by `phoneNumberId`, which is how an event finds its workspace and teammate.
 */
export const waNumber = pgTable("wa_number", {
  id: id(),
  workspaceId: ws(),
  memberId: uuid("member_id").notNull(), // the teammate whose phone this number is
  phoneNumberId: text("phone_number_id").notNull(),
  wabaId: text("waba_id"),
  display: text("display"), // the number as people see it, for Settings only
  tokenEnc: text("token_enc"), // encrypted access token (lib/crypto); only needed to send or to fetch media
  status: text("status").notNull().default("connected"), // connected | disconnected
  connectedAt: ts("connected_at").notNull().defaultNow(),
  disconnectedAt: ts("disconnected_at"),
  templates: jsonb("templates"), // approved templates (lib/whatsapp/graph Template[]), copied from Meta when an admin refreshes them
  templatesAt: ts("templates_at"),
}, (t) => [uniqueIndex("wa_number_phone_uq").on(t.phoneNumberId), index("wa_number_ws_idx").on(t.workspaceId)]);

/** One WhatsApp message between a connected number and a lead. Messages with people who are not leads are not stored. */
export const waMessage = pgTable("wa_message", {
  id: id(),
  workspaceId: ws(),
  leadId: leadRef(),
  numberId: uuid("number_id").notNull().references(() => waNumber.id, { onDelete: "cascade" }),
  waId: text("wa_id").notNull(), // Meta's message id: a retried webhook is stored once
  direction: text("direction").notNull(), // in (from the lead) | out (sent from the phone or Pursuit)
  type: text("type").notNull(), // text | image | audio | ...
  text: text("text"),
  source: text("source").notNull().default("live"), // live (webhook) | history (the phone's past chats) | pursuit (sent from Pursuit)
  status: text("status"), // out only: sent | delivered | read | failed
  error: text("error"),
  at: ts("at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("wa_message_wa_uq").on(t.waId), index("wa_message_lead_idx").on(t.leadId, t.at)]);
