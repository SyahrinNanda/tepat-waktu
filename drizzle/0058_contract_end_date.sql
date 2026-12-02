-- Optional contract end date for non-permanent employees and the H-14/H-7/H-1 notices raised for it (30 Nov 2026).
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "contract_end_date" date;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contract_expiry_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE cascade,
	"employee_id" uuid NOT NULL REFERENCES "employees"("id") ON DELETE cascade,
	"end_date" date NOT NULL,
	"level" integer NOT NULL,
	"days_left" integer NOT NULL,
	"pushed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contract_expiry_notices_unique" ON "contract_expiry_notices" USING btree ("employee_id","end_date","level");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contract_expiry_notices_company_idx" ON "contract_expiry_notices" USING btree ("company_id","created_at");
--> statement-breakpoint
-- Active Kontrak Kerja rows with a duration already know their end date (start + N months - 1 day).
UPDATE "employees" e SET "contract_end_date" = ((c."start_date" + make_interval(months => c."duration_months")) - interval '1 day')::date
FROM "employee_contracts" c
WHERE c."employee_id" = e."id" AND c."active" AND c."duration_months" IS NOT NULL AND c."contract_type" <> 'Tetap' AND e."contract_end_date" IS NULL;
