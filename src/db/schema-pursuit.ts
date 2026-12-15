import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { lead, user, workspace } from "./schema-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);

/* ---------- Signals: one shared feed of hiring posts (global, not per workspace) ---------- */
export const signal = pgTable("signal", {
  id: id(),
  source: text("source").notNull(), // e.g. remotive, greenhouse, telegram
  externalId: text("external_id").notNull(),
  title: text("title").notNull(),
  company: text("company").notNull(),
  companyDomain: text("company_domain"),
  location: text("location"),
  workType: text("work_type"), // remote | hybrid | onsite | freelance | full-time
  sector: text("sector"), // blockchain | engineering | marketing | design | product | general
  salary: text("salary"),
  skills: text("skills").array().notNull().default(sql`'{}'::text[]`),
  description: text("description"),
  url: text("url"),
  postedAt: ts("posted_at"),
  firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  raw: jsonb("raw"),
}, (t) => [
  uniqueIndex("signal_source_ext_uq").on(t.source, t.externalId),
  index("signal_posted_idx").on(t.postedAt),
  index("signal_company_idx").on(t.company),
  index("signal_sector_idx").on(t.sector, t.postedAt),
]);

/** One row per refresh. Also a lock: a refresh is skipped while another started under 10 minutes ago and has not finished. */
export const ingestRun = pgTable("ingest_run", {
  id: id(),
  trigger: text("trigger").notNull(), // cron | manual | admin | ingest_api
  status: text("status").notNull().default("running"), // running | success | partial | failed
  results: jsonb("results").notNull().default([]), // [{ source, found, stored, error?, ms }]
  stored: integer("stored").notNull().default(0),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
}, (t) => [
  index("ingest_run_started_idx").on(t.startedAt),
  // At most one unfinished built-in refresh: the database, not a read-then-write check, decides who runs.
  uniqueIndex("ingest_run_one_running_uq").on(sql`(true)`).where(sql`${t.finishedAt} is null and ${t.trigger} <> 'ingest_api'`),
]);

/* ---------- Discovery runs (Clients mode) ---------- */
export const discoveryRun = pgTable("discovery_run", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspace.id, { onDelete: "cascade" }),
  startedBy: text("started_by"),
  status: text("status").notNull().default("running"),
  params: jsonb("params").notNull().default({}),
  results: jsonb("results").notNull().default([]),
  leadsAdded: integer("leads_added").notNull().default(0),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
}, (t) => [index("discovery_ws_idx").on(t.workspaceId, t.startedAt)]);

/* ---------- Keys & AI usage ---------- */
/** Bring-your-own provider keys, encrypted with TOKEN_ENCRYPTION_KEY (AES-256-GCM). Never sent to the browser. */
export const providerKey = pgTable("provider_key", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspace.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  encryptedKey: text("encrypted_key").notNull(),
  last4: text("last4").notNull(),
  model: text("model"),
  enabled: boolean("enabled").notNull().default(true),
  lastTestStatus: text("last_test_status"),
  lastTestedAt: ts("last_tested_at"),
  createdBy: text("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("provider_key_ws_uq").on(t.workspaceId, t.provider)]);

/** Counts AI calls per workspace per day so platform keys stay inside PLATFORM_AI_DAILY_LIMIT. */
export const aiUsage = pgTable("ai_usage", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspace.id, { onDelete: "cascade" }),
  userId: text("user_id"),
  day: text("day").notNull(), // YYYY-MM-DD (UTC)
  useCase: text("use_case").notNull(),
  provider: text("provider").notNull(),
  model: text("model"),
  keySource: text("key_source").notNull(), // byok | platform
  ok: boolean("ok").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("ai_usage_ws_day_idx").on(t.workspaceId, t.day, t.keySource)]);

/* ---------- Work mode ---------- */
/** Profile, experience, education, skills, certifications and projects as one JSON document per user. */
export const careerProfile = pgTable("career_profile", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  data: jsonb("data").notNull().default({}),
  targetKeywords: text("target_keywords").array().notNull().default(sql`'{}'::text[]`),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const document = pgTable("document", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspace.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // cv | cover_letter | ats_report | outreach | apply_kit
  title: text("title").notNull(),
  content: text("content").notNull(),
  meta: jsonb("meta").notNull().default({}),
  leadId: uuid("lead_id").references(() => lead.id, { onDelete: "set null" }),
  signalId: uuid("signal_id").references(() => signal.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("document_user_idx").on(t.userId, t.createdAt), index("document_ws_idx").on(t.workspaceId, t.createdAt)]);

/* ---------- Knowledge: what the workspace tells the AI about itself (files, links, text). Feeds every AI draft. ---------- */
export const knowledgeItem = pgTable("knowledge_item", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspace.id, { onDelete: "cascade" }),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  kind: text("kind").notNull(), // file | link | text
  title: text("title").notNull(),
  /** The file name or the address it came from. */
  source: text("source"),
  /** Extracted plain text, capped. The file itself is not kept. */
  content: text("content").notNull(),
  /** What the person typed about a link; kept apart so reading the page again does not lose it. */
  note: text("note"),
  /** "all", or one sheet tab as "<connectionId>:<gid>" so only that tab's leads use it. */
  scope: text("scope").notNull().default("all"),
  /** all | outreach | followup | applications */
  use: text("use").notNull().default("all"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("knowledge_ws_idx").on(t.workspaceId, t.createdAt)]);
