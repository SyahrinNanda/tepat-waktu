// Notification timing rules (no server imports: used by the feed and the tests).

/** A complaint left Baru, or Ditinjau / Diproses, this many days gets a follow-up reminder, repeated every this many days. */
export const COMPLAINT_FOLLOW_UP_DAYS = 7;
const DAY = 86_400_000;

/**
 * The latest follow-up reminder for a complaint whose clock started at `start`: after 7 days → 7, after
 * 14 days → 14, ... `at` is when that reminder became due (it is the notification time). Null before 7 days.
 */
export function complaintOverdueStep(start: Date, now: Date) {
  const steps = Math.floor((now.getTime() - start.getTime()) / (COMPLAINT_FOLLOW_UP_DAYS * DAY));
  if (steps < 1) return null;
  const days = steps * COMPLAINT_FOLLOW_UP_DAYS;
  return { days, at: new Date(start.getTime() + days * DAY) };
}

/** Removing notifications from the list: company Admin (and owner) and Super Admin. */
export function canRemoveNotifications(role: string, isSuperAdmin: boolean) {
  return isSuperAdmin || role === "admin" || role === "owner";
}

/** Ids of feed items (server/notifications.ts): "<prefix>-<uuid>", plus "-<days>" for the weekly complaint reminders. */
export const NOTIFICATION_ID = /^(a|l|o|c|lr|or|ce|cn|cp|fp)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-\d{1,4})?$/;
