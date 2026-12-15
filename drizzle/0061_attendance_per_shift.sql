-- One attendance per shift instead of per date (15 Dec 2026): employees on rotating shifts may work two shifts
-- on one date. Rows without a shift stay one per date (NULLS NOT DISTINCT). Existing data is already unique per date.
DROP INDEX IF EXISTS "attendance_employee_date_unique";
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_employee_date_shift_unique') THEN
    ALTER TABLE "attendances" ADD CONSTRAINT "attendance_employee_date_shift_unique" UNIQUE NULLS NOT DISTINCT ("employee_id", "attendance_date", "shift_id");
  END IF;
END $$;
