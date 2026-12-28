import { Bell, CalendarClock, CheckCircle2, ClipboardList, FileClock, HardDrive, Megaphone, MessageSquareWarning, TimerReset } from "lucide-react";
import type { NotificationKind } from "@/features/notifications/server/notifications";

/** Icon per notification kind (bell and Notifikasi page). */
export const notificationIcons: Record<NotificationKind, typeof Bell> = {
  announcement: Megaphone, complaint: MessageSquareWarning, complaint_overdue: TimerReset, leave: ClipboardList, overtime: CalendarClock,
  leave_result: CheckCircle2, overtime_result: CheckCircle2, contract: FileClock, file_purge: HardDrive,
};

/** Fired after notifications are read or removed, so the bell and the Notifikasi page stay in step. */
export const NOTIFICATIONS_CHANGED = "tepatwaktu:notifications-changed";
export const announceNotificationsChanged = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

/** "baru saja", "5 menit lalu", "3 jam lalu", "2 hari lalu". */
export function ago(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "baru saja";
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  return `${Math.round(hours / 24)} hari lalu`;
}
