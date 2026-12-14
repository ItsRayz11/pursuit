ALTER TABLE "wa_message" ADD COLUMN "source" text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE "wa_number" ADD COLUMN "templates" jsonb;--> statement-breakpoint
ALTER TABLE "wa_number" ADD COLUMN "templates_at" timestamp with time zone;