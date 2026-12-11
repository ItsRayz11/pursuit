CREATE TABLE "lead_conversation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"text" text NOT NULL,
	"text_hash" text NOT NULL,
	"reading" jsonb,
	"status" text DEFAULT 'new' NOT NULL,
	"created_by" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"angle" text,
	"text" text NOT NULL,
	"voice" text,
	"needs_answer" text,
	"edited" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offer_fact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"account" text DEFAULT 'everyone' NOT NULL,
	"text" text NOT NULL,
	"source" text,
	"ends_on" date,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "last_reply_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "chat_profile" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_conversation" ADD CONSTRAINT "lead_conversation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_conversation" ADD CONSTRAINT "lead_conversation_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_message" ADD CONSTRAINT "lead_message_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_message" ADD CONSTRAINT "lead_message_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_fact" ADD CONSTRAINT "offer_fact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_lead_hash_uq" ON "lead_conversation" USING btree ("lead_id","text_hash");--> statement-breakpoint
CREATE INDEX "conversation_lead_idx" ON "lead_conversation" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "message_one_draft_uq" ON "lead_message" USING btree ("lead_id") WHERE "lead_message"."status" = 'draft';--> statement-breakpoint
CREATE INDEX "message_lead_idx" ON "lead_message" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "message_voice_idx" ON "lead_message" USING btree ("workspace_id","created_by","sent_at");--> statement-breakpoint
CREATE INDEX "offer_fact_ws_idx" ON "offer_fact" USING btree ("workspace_id","created_at");