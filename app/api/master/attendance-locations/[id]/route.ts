import { DELETE as remove, PATCH as update } from "@/features/master-data/attendance-locations/server/item-handler";
import { withUuidParams } from "@/lib/api-params";

// A malformed id answers 404 instead of a database error.
export const DELETE = withUuidParams(remove);
export const PATCH = withUuidParams(update);
