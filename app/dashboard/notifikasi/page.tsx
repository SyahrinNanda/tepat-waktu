import type { Metadata } from "next";
import { requireCompany } from "@/lib/current-company";
import { notificationFeed } from "@/features/notifications/server/notifications";
import { canRemoveNotifications } from "@/features/notifications/notification-rules";
import { NotificationList } from "@/features/notifications/components/notification-list";

export const metadata: Metadata = { title: "Notifikasi" };

export default async function Page() {
  const context = await requireCompany({ allowExpired: true });
  const feed = await notificationFeed({ companyId: context.companyId, userId: context.session.user.id, role: context.role, isSuperAdmin: context.isSuperAdmin }, { scope: "all" });
  return <>
    <div className="master-page-head"><span>{context.isSuperAdmin ? "Super Admin" : "Panel"}</span><h1>Notifikasi</h1><p>Beranda / Notifikasi · 30 hari terakhir</p></div>
    <NotificationList items={feed.items} unread={feed.unread} canRemove={canRemoveNotifications(context.role, context.isSuperAdmin)}/>
  </>;
}
