-- Manual removal of old stored files by a super admin (28 Dec 2026). Only the stored objects are removed:
-- file_assets rows stay and are marked, so attendance, requests and visits keep every reference.
CREATE TABLE IF NOT EXISTS "file_purges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
  "performed_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "performed_by_name" text NOT NULL,
  "performed_by_email" text NOT NULL,
  "months" integer NOT NULL,
  "cutoff" timestamp with time zone NOT NULL,
  "kinds" text[] NOT NULL,
  "file_count" integer DEFAULT 0 NOT NULL,
  "byte_total" bigint DEFAULT 0 NOT NULL,
  "failed_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "file_purges_company_idx" ON "file_purges" ("company_id", "created_at");
--> statement-breakpoint
ALTER TABLE "file_assets" ADD COLUMN IF NOT EXISTS "purged_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "file_assets" ADD COLUMN IF NOT EXISTS "purge_id" uuid REFERENCES "file_purges"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "file_purges" ADD COLUMN IF NOT EXISTS "finished_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "file_assets_purge_idx" ON "file_assets" ("purge_id");
--> statement-breakpoint
ALTER TABLE "file_purges" ADD COLUMN IF NOT EXISTS "performed_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL;
