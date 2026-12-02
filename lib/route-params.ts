import { notFound } from "next/navigation";
import { z } from "zod";

/**
 * A detail page's `[id]` that must be a UUID. Anything else (a typo, an old link, a user id pasted
 * in) shows the 404 page instead of reaching Postgres, which would throw on the invalid uuid (error 500).
 */
export function uuidParam(id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  return id;
}
