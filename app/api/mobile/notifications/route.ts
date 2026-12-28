import { AttendanceError, selfAttendanceContext } from "@/features/attendance/server/attendance-service";
import { BELL_LIMIT, markNotificationsSeen, notificationFeed } from "@/features/notifications/server/notifications";

export const runtime = "nodejs";

/** GET: the signed-in mobile user's notifications (read ones included, removed ones not), newest first. */
export async function GET(request: Request) {
  try {
    const context = await selfAttendanceContext(request);
    const feed = await notificationFeed({ companyId: context.companyId, userId: context.userId, role: context.role, isSuperAdmin: false }, { scope: "all", limit: BELL_LIMIT });
    // Released app builds only know the original kinds (an unknown kind has no icon there).
    const legacyKind = { contract: "announcement", complaint_overdue: "complaint", file_purge: "announcement" } as const;
    const items = feed.items.map((item) => (item.kind in legacyKind ? { ...item, kind: legacyKind[item.kind as keyof typeof legacyKind] } : item));
    // The app marks the first `unread` rows as new, so count the unread rows at the top of the list.
    const leadingUnread = items.findIndex((item) => item.read);
    return Response.json({ items, unread: leadingUnread === -1 ? items.length : leadingUnread });
  } catch (error) {
    if (error instanceof AttendanceError) return Response.json({ error: error.message }, { status: error.status });
    console.error("Mobile notifications failed", error);
    return Response.json({ error: "Notifikasi belum dapat dimuat." }, { status: 500 });
  }
}

/** POST: marks every current notification as seen (the bell was opened). */
export async function POST(request: Request) {
  try {
    const context = await selfAttendanceContext(request);
    await markNotificationsSeen(context.userId);
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof AttendanceError) return Response.json({ error: error.message }, { status: error.status });
    console.error("Mobile notifications mark-seen failed", error);
    return Response.json({ error: "Notifikasi belum dapat diperbarui." }, { status: 500 });
  }
}
