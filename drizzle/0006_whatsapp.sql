CREATE TABLE "wa_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"number_id" uuid NOT NULL,
	"wa_id" text NOT NULL,
	"direction" text NOT NULL,
	"type" text NOT NULL,
	"text" text,
	"status" text,
	"error" text,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wa_number" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"phone_number_id" text NOT NULL,
	"waba_id" text,
	"display" text,
	"token_enc" text,
	"status" text DEFAULT 'connected' NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "wa_message" ADD CONSTRAINT "wa_message_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_message" ADD CONSTRAINT "wa_message_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_message" ADD CONSTRAINT "wa_message_number_id_wa_number_id_fk" FOREIGN KEY ("number_id") REFERENCES "public"."wa_number"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_number" ADD CONSTRAINT "wa_number_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wa_message_wa_uq" ON "wa_message" USING btree ("wa_id");--> statement-breakpoint
CREATE INDEX "wa_message_lead_idx" ON "wa_message" USING btree ("lead_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "wa_number_phone_uq" ON "wa_number" USING btree ("phone_number_id");--> statement-breakpoint
CREATE INDEX "wa_number_ws_idx" ON "wa_number" USING btree ("workspace_id");