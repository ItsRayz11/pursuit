CREATE TABLE "lead_journey" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"field" text NOT NULL,
	"from_value" text,
	"to_value" text NOT NULL,
	"at" timestamp with time zone,
	"source" text NOT NULL,
	"actor_id" text,
	"reason" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "stage" text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "now_state" text DEFAULT 'your_turn' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "lead_journey" ADD CONSTRAINT "lead_journey_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journey_lead_idx" ON "lead_journey" USING btree ("lead_id","seq");--> statement-breakpoint
CREATE INDEX "journey_ws_idx" ON "lead_journey" USING btree ("workspace_id","field","to_value");--> statement-breakpoint
CREATE INDEX "lead_ws_journey_idx" ON "lead" USING btree ("workspace_id","stage","now_state");--> statement-breakpoint
-- Phone numbers: same rules as lib/phone.ts. Rounded numbers (9.23E+11) have lost digits; +92 followed by 03... had an extra zero.
UPDATE "lead" SET "phone_norm" = NULL WHERE "phone_raw" ~* '^\s*\d+(\.\d+)?e\+?\d+\s*$';--> statement-breakpoint
UPDATE "lead" SET "phone_norm" = '92' || substr("phone_norm", 4) WHERE "phone_norm" ~ '^920\d{9,10}$';--> statement-breakpoint
UPDATE "lead" SET "phone_norm" = '92' || "phone_norm" WHERE "phone_norm" ~ '^3[0-5]\d{8}$' AND btrim("phone_raw") !~ '^\+';--> statement-breakpoint
UPDATE "lead" l SET "review_note" = 'Possible duplicate: another lead has the same phone number.'
  WHERE l."merged_into_id" IS NULL AND l."phone_norm" IS NOT NULL AND regexp_replace(l."phone_raw", '\D', '', 'g') ~ '^((00)?920|3[0-5]\d{8}$)'
    AND EXISTS (SELECT 1 FROM "lead" o WHERE o."workspace_id" = l."workspace_id" AND o."kind" = l."kind" AND o."phone_norm" = l."phone_norm" AND o."id" <> l."id" AND o."merged_into_id" IS NULL);--> statement-breakpoint
-- Stage and Now from what is already recorded. "Onboarded" in the sheet means the card is active, not that they paid.
UPDATE "lead" l SET "stage" = CASE
    WHEN l."spending_started_at" IS NOT NULL OR (l."status" = 'converted' AND l."closure_reason" IS DISTINCT FROM 'Marked in the sheet') THEN 'first_payment'
    WHEN l."card_purchased_at" IS NOT NULL OR l."status" = 'converted' THEN 'card_active'
    WHEN l."app_downloaded_at" IS NOT NULL THEN 'app_installed'
    WHEN l."referral_shared_at" IS NOT NULL OR l."status" IN ('interested', 'proposal_sent') OR EXISTS (
      SELECT 1 FROM "lead_activity" a WHERE a."lead_id" = l."id" AND (a."outcome" = 'interested' OR a."data"->>'status' = 'interested' OR a."data"->'changes'->'status'->>'to' = 'interested')) THEN 'interested'
    WHEN l."first_contacted_at" IS NOT NULL OR l."status" = 'contacted' THEN 'talking'
    ELSE 'new' END
  WHERE l."kind" = 'client';--> statement-breakpoint
UPDATE "lead" SET "now_state" = CASE
    WHEN "outcome" = 'not_interested' OR "status" = 'not_interested' THEN 'said_no'
    WHEN "outcome" IN ('dropped', 'duplicate', 'invalid', 'other') THEN 'not_a_fit'
    WHEN "status" = 'no_response' THEN 'gone_quiet'
    WHEN "status" IN ('contacted', 'interested', 'proposal_sent') THEN 'waiting'
    ELSE 'your_turn' END
  WHERE "kind" = 'client';--> statement-breakpoint
-- History starts with what we know. A date is filled only when someone recorded the moment in the CRM itself.
INSERT INTO "lead_journey" ("lead_id", "workspace_id", "field", "from_value", "to_value", "at", "source")
  SELECT l."id", l."workspace_id", 'stage', 'new', 'interested',
    (SELECT min(a."occurred_at") FROM "lead_activity" a WHERE a."lead_id" = l."id" AND (a."outcome" = 'interested' OR a."data"->'changes'->'status'->>'to' = 'interested')), 'backfill'
  FROM "lead" l WHERE l."kind" = 'client' AND (l."stage" = 'interested' OR (l."stage" IN ('app_installed', 'card_active', 'first_payment') AND EXISTS (
    SELECT 1 FROM "lead_activity" a WHERE a."lead_id" = l."id" AND (a."outcome" = 'interested' OR a."data"->>'status' = 'interested' OR a."data"->'changes'->'status'->>'to' = 'interested'))));--> statement-breakpoint
INSERT INTO "lead_journey" ("lead_id", "workspace_id", "field", "from_value", "to_value", "at", "source")
  SELECT l."id", l."workspace_id", 'stage', NULL, l."stage",
    CASE l."stage"
      WHEN 'talking' THEN l."first_contacted_at"
      ELSE (SELECT max(a."occurred_at") FROM "lead_activity" a WHERE a."lead_id" = l."id" AND (
        (a."type" = 'milestone' AND a."summary" = CASE l."stage" WHEN 'app_installed' THEN 'App downloaded recorded' WHEN 'card_active' THEN 'Card purchased recorded' ELSE 'Spending started recorded' END)
        OR (l."stage" = 'first_payment' AND a."outcome" = 'converted'))) END, 'backfill'
  FROM "lead" l WHERE l."kind" = 'client' AND l."stage" NOT IN ('new', 'interested');--> statement-breakpoint
INSERT INTO "lead_journey" ("lead_id", "workspace_id", "field", "from_value", "to_value", "at", "source")
  SELECT l."id", l."workspace_id", 'now', NULL, l."now_state", CASE WHEN l."closure_reason" IS DISTINCT FROM 'Marked in the sheet' THEN l."closed_at" END, 'backfill'
  FROM "lead" l WHERE l."kind" = 'client' AND l."now_state" <> 'your_turn';
