-- Bell items read / removed per user, and when a complaint entered processing (30 Nov 2026).
CREATE TABLE IF NOT EXISTS "notification_states" (
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
	"item_id" text NOT NULL,
	"read_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_states_user_id_item_id_pk" PRIMARY KEY("user_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "employee_complaints" ADD COLUMN IF NOT EXISTS "processing_started_at" timestamp with time zone;
--> statement-breakpoint
-- Reports already under review count from their last handling.
UPDATE "employee_complaints" SET "processing_started_at" = COALESCE("handled_at", "updated_at")
WHERE "status" IN ('reviewing', 'in_progress') AND "processing_started_at" IS NULL;
