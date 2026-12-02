-- The company break is now deducted on every worked day without a recorded break, so the
-- "only when the day is longer than X minutes" threshold is no longer used.
ALTER TABLE "payroll_settings" DROP COLUMN IF EXISTS "break_min_work_minutes";
