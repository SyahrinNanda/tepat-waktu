import { eq } from "drizzle-orm";
import { db } from "@/db";
import { platformSettings } from "@/db/schema";
import { DURATION_DISCOUNT_SETTING, parseDurationDiscounts } from "../duration-discount";

/** The current duration discount table (defaults until the Super Admin saves one). */
export async function loadDurationDiscounts(executor: Pick<typeof db, "select"> = db) {
  const [row] = await executor.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, DURATION_DISCOUNT_SETTING)).limit(1);
  return parseDurationDiscounts(row?.value);
}
