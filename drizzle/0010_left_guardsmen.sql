ALTER TABLE "lead_conversation" ADD COLUMN "source" text DEFAULT 'paste' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_conversation" ADD COLUMN "first_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead_conversation" ADD COLUMN "last_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead_conversation" ADD COLUMN "pairs" jsonb;