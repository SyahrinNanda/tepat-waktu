"use server";

import { z } from "zod";
import { requireCompany } from "@/lib/current-company";
import { canRemoveNotifications } from "@/features/notifications/notification-rules";
import { dismissNotifications, markNotificationsRead, markNotificationsSeen, notificationFeed, type NotificationFeed } from "./notifications";

const itemIds = z.array(z.string().max(80)).max(100);
const feedInput = (context: Awaited<ReturnType<typeof requireCompany>>) => ({ companyId: context.companyId, userId: context.session.user.id, role: context.role, isSuperAdmin: context.isSuperAdmin });

/** The bell: unread notifications only (polled by the topbar). */
export async function loadNotificationsAction(): Promise<NotificationFeed> {
  const context = await requireCompany({ allowExpired: true });
  return notificationFeed(feedInput(context), { scope: "unread" });
}

/** Opening one or more notifications marks them read, so they leave the bell. */
export async function markNotificationsReadAction(ids: string[]) {
  const parsed = itemIds.safeParse(ids);
  if (!parsed.success) return { ok: false as const, error: "Notifikasi tidak valid." };
  const context = await requireCompany({ allowExpired: true });
  await markNotificationsRead(context.session.user.id, parsed.data);
  return { ok: true as const };
}

/** "Tandai semua dibaca": everything that has appeared so far is read. */
export async function markNotificationsSeenAction() {
  const context = await requireCompany({ allowExpired: true });
  await markNotificationsSeen(context.session.user.id);
  return { ok: true as const };
}

/** "Hapus": removes items from this user's own list (Admin and Super Admin only). */
export async function dismissNotificationsAction(ids: string[]) {
  const parsed = itemIds.min(1, "Pilih notifikasi yang akan dihapus.").safeParse(ids);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Notifikasi tidak valid." };
  const context = await requireCompany({ allowExpired: true });
  if (!canRemoveNotifications(context.role, context.isSuperAdmin)) return { ok: false as const, error: "Hanya Admin dan Super Admin yang dapat menghapus notifikasi." };
  const removed = await dismissNotifications(context.session.user.id, parsed.data);
  return { ok: true as const, removed };
}
