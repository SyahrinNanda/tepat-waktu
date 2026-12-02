-- Package discount by subscription length (2 Dec 2026). discount_amount stays the total discount.
ALTER TABLE "subscription_orders" ADD COLUMN IF NOT EXISTS "duration_discount_percent" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "subscription_orders" ADD COLUMN IF NOT EXISTS "duration_discount" integer DEFAULT 0 NOT NULL;
