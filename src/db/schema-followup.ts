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
  status: text("status").notNull().default("new"), // new | confirmed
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
