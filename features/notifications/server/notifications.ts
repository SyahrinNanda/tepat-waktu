import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { announcements, contractExpiryNotices, employeeComplaints, employees, filePurges, leaveRequests, notificationReads, notificationStates, overtimeRequests } from "@/db/schema";
import { deliverContractExpiryPushes, raiseContractExpiryNotices } from "@/features/employees/server/contract-expiry";
import { contractNoticeWhen } from "@/features/employees/contract-expiry-rules";
import { COMPLAINT_FOLLOW_UP_DAYS, complaintOverdueStep, NOTIFICATION_ID } from "@/features/notifications/notification-rules";
import { formatBytes, isPurgeKind, PURGE_KIND_LABELS } from "@/features/storage/purge-kinds";

export type NotificationKind = "announcement" | "complaint" | "complaint_overdue" | "leave" | "overtime" | "leave_result" | "overtime_result" | "contract" | "file_purge";
export type NotificationItem = { id: string; kind: NotificationKind; title: string; body: string; href: string; at: string; read: boolean };
export type NotificationFeed = { items: NotificationItem[]; unread: number };

const REVIEWER_ROLES = ["admin", "owner", "general_manager", "hrd"];
const COMPLAINT_ROLES = ["admin", "owner", "hrd"];
/** Told when a super admin removed the company's old stored files. */
const STORAGE_ROLES = ["admin", "owner"];
const WINDOW_DAYS = 30;
/** Rows read per source; the feed is cut to the caller's limit after read/removed items are applied. */
const SOURCE_LIMIT = 100;
export const BELL_LIMIT = 30;
export const PAGE_LIMIT = 100;

const leaveLabels: Record<string, string> = { annual: "Cuti", sick: "Izin Sakit", permission: "Izin", special: "Cuti Khusus" };
const leaveName = (type: string, special: string | null) => (type === "special" && special ? `Cuti Khusus (${special})` : leaveLabels[type] ?? "izin/cuti");
const dateLabel = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
const range = (start: string, end: string) => (start === end ? dateLabel(start) : `${dateLabel(start)} – ${dateLabel(end)}`);
const hours = (minutes: number) => [Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} jam` : "", minutes % 60 ? `${minutes % 60} menit` : ""].filter(Boolean).join(" ") || "0 menit";

type FeedInput = { companyId: string; userId: string; role: string; isSuperAdmin: boolean };

/**
 * One user's notifications, built from the records themselves (edits, approvals and deletions show up
 * without a separate notification store):
 * - everyone: announcements published by someone else;
 * - admin / GM / HRD: leave and overtime requests waiting for review (not their own);
 * - admin / HRD: new employee complaints, and a weekly reminder for a complaint still Baru (not reviewed)
 *   or still Ditinjau / Diproses 7, 14, 21, ... days later;
 * - the requester: their leave / overtime request was approved or rejected;
 * - admin / GM / HRD: a non-permanent contract ends in 14, 7 or 1 day(s); the employee: their own contract.
 * - admin: a super admin removed the company's old photos and documents (file_purges with at least one file).
 *
 * Read: the user opened the item (notification_states.read_at) or chose "Tandai semua dibaca" / opened
 * the mobile list after it appeared (notification_reads.seen_at). Removed items (dismissed_at) never return.
 * scope "unread" is the bell; "all" is the Notifikasi page and the mobile list.
 */
export async function notificationFeed(input: FeedInput, options: { scope?: "unread" | "all"; limit?: number; now?: Date } = {}): Promise<NotificationFeed> {
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const overdueBefore = new Date(now.getTime() - COMPLAINT_FOLLOW_UP_DAYS * 86_400_000);
  const reviewer = REVIEWER_ROLES.includes(input.role);
  const complaintHandler = !input.isSuperAdmin && COMPLAINT_ROLES.includes(input.role);
  const notMine = or(isNull(employees.userId), ne(employees.userId, input.userId));
  // Raise today's contract-ending notices first (idempotent), so the bell does not wait for the scheduler.
  // Their pushes go out in the background (claimed per notice; the hourly scheduler retries what is left).
  await raiseContractExpiryNotices({ companyId: input.companyId }).catch((error) => console.error("Contract notices failed", error));
  void deliverContractExpiryPushes({ companyId: input.companyId }).catch((error) => console.error("Contract notice pushes failed", error));

  const [news, leaves, overtimes, complaints, unreviewed, processing, ownLeaves, ownOvertimes, contracts, purges, [seen]] = await Promise.all([
    db.select({ id: announcements.id, title: announcements.title, summary: announcements.summary, at: announcements.createdAt }).from(announcements)
      .where(and(eq(announcements.companyId, input.companyId), eq(announcements.status, "published"), ne(announcements.createdBy, input.userId), gte(announcements.createdAt, since)))
      .orderBy(desc(announcements.createdAt)).limit(SOURCE_LIMIT),
    reviewer ? db.select({ id: leaveRequests.id, type: leaveRequests.type, special: leaveRequests.specialLeaveName, start: leaveRequests.startDate, end: leaveRequests.endDate, name: employees.name, at: leaveRequests.createdAt })
      .from(leaveRequests).innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(eq(leaveRequests.companyId, input.companyId), eq(leaveRequests.status, "pending"), notMine, gte(leaveRequests.createdAt, since)))
      .orderBy(desc(leaveRequests.createdAt)).limit(SOURCE_LIMIT) : [],
    reviewer ? db.select({ id: overtimeRequests.id, date: overtimeRequests.overtimeDate, minutes: overtimeRequests.durationMinutes, name: employees.name, at: overtimeRequests.createdAt })
      .from(overtimeRequests).innerJoin(employees, eq(employees.id, overtimeRequests.employeeId))
      .where(and(eq(overtimeRequests.companyId, input.companyId), eq(overtimeRequests.status, "pending"), notMine, gte(overtimeRequests.createdAt, since)))
      .orderBy(desc(overtimeRequests.createdAt)).limit(SOURCE_LIMIT) : [],
    complaintHandler ? db.select({ id: employeeComplaints.id, ticket: employeeComplaints.ticketCode, title: employeeComplaints.title, anonymous: employeeComplaints.anonymous, reporter: employeeComplaints.reporterName, at: employeeComplaints.createdAt })
      .from(employeeComplaints).where(and(eq(employeeComplaints.companyId, input.companyId), eq(employeeComplaints.status, "new"), gte(employeeComplaints.createdAt, since)))
      .orderBy(desc(employeeComplaints.createdAt)).limit(SOURCE_LIMIT) : [],
    // Follow-up reminders have no age limit: a complaint stuck for months keeps reminding every 7 days.
    complaintHandler ? db.select({ id: employeeComplaints.id, ticket: employeeComplaints.ticketCode, title: employeeComplaints.title, start: employeeComplaints.createdAt })
      .from(employeeComplaints).where(and(eq(employeeComplaints.companyId, input.companyId), eq(employeeComplaints.status, "new"), lte(employeeComplaints.createdAt, overdueBefore)))
      .orderBy(desc(employeeComplaints.createdAt)).limit(SOURCE_LIMIT) : [],
    complaintHandler ? db.select({ id: employeeComplaints.id, ticket: employeeComplaints.ticketCode, title: employeeComplaints.title, start: employeeComplaints.processingStartedAt })
      .from(employeeComplaints).where(and(eq(employeeComplaints.companyId, input.companyId), inArray(employeeComplaints.status, ["reviewing", "in_progress"]), lte(employeeComplaints.processingStartedAt, overdueBefore)))
      .orderBy(desc(employeeComplaints.processingStartedAt)).limit(SOURCE_LIMIT) : [],
    db.select({ id: leaveRequests.id, type: leaveRequests.type, special: leaveRequests.specialLeaveName, start: leaveRequests.startDate, end: leaveRequests.endDate, status: leaveRequests.status, at: leaveRequests.reviewedAt })
      .from(leaveRequests).innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(eq(leaveRequests.companyId, input.companyId), eq(employees.userId, input.userId), ne(leaveRequests.status, "pending"), gte(leaveRequests.reviewedAt, since)))
      .orderBy(desc(leaveRequests.reviewedAt)).limit(SOURCE_LIMIT),
    db.select({ id: overtimeRequests.id, date: overtimeRequests.overtimeDate, status: overtimeRequests.status, at: overtimeRequests.reviewedAt })
      .from(overtimeRequests).innerJoin(employees, eq(employees.id, overtimeRequests.employeeId))
      .where(and(eq(overtimeRequests.companyId, input.companyId), eq(employees.userId, input.userId), ne(overtimeRequests.status, "pending"), gte(overtimeRequests.reviewedAt, since)))
      .orderBy(desc(overtimeRequests.reviewedAt)).limit(SOURCE_LIMIT),
    // Notices of the employee's current end date only (an extended contract drops the old ones).
    db.select({ id: contractExpiryNotices.id, employeeId: employees.id, name: employees.name, userId: employees.userId, contractType: employees.contractType, endDate: contractExpiryNotices.endDate, daysLeft: contractExpiryNotices.daysLeft, at: contractExpiryNotices.createdAt })
      .from(contractExpiryNotices).innerJoin(employees, and(eq(employees.id, contractExpiryNotices.employeeId), eq(employees.contractEndDate, contractExpiryNotices.endDate)))
      .where(and(eq(contractExpiryNotices.companyId, input.companyId), eq(employees.status, "active"), gte(contractExpiryNotices.createdAt, since), reviewer && !input.isSuperAdmin ? undefined : eq(employees.userId, input.userId)))
      .orderBy(desc(contractExpiryNotices.createdAt)).limit(SOURCE_LIMIT),
    STORAGE_ROLES.includes(input.role) ? db.select({ id: filePurges.id, kinds: filePurges.kinds, cutoff: filePurges.cutoff, months: filePurges.months, files: filePurges.fileCount, bytes: filePurges.byteTotal, at: filePurges.createdAt }).from(filePurges)
      // Once the purge has finished (or was cut off by a restart 30+ minutes ago), so the numbers are final.
      .where(and(eq(filePurges.companyId, input.companyId), gte(filePurges.fileCount, 1), gte(filePurges.createdAt, since), or(isNotNull(filePurges.finishedAt), lt(filePurges.createdAt, new Date(now.getTime() - 30 * 60_000)))))
      .orderBy(desc(filePurges.createdAt)).limit(SOURCE_LIMIT) : [],
    db.select({ seenAt: notificationReads.seenAt }).from(notificationReads).where(eq(notificationReads.userId, input.userId)).limit(1),
  ]);

  const verdict = (status: string) => (status === "approved" ? "disetujui" : "ditolak");
  const overdue = (row: { id: string; ticket: string; title: string; start: Date | null }, prefix: "cn" | "cp") => {
    const step = row.start ? complaintOverdueStep(row.start, now) : null;
    if (!step) return [];
    return [prefix === "cn"
      ? { id: `cn-${row.id}-${step.days}`, kind: "complaint_overdue" as const, title: `Keluhan belum ditinjau lebih dari ${step.days} hari`, body: `${row.ticket} · ${row.title} · segera tindak lanjuti`, href: `/dashboard/karyawan/keluhan/${row.id}`, at: step.at.toISOString() }
      : { id: `cp-${row.id}-${step.days}`, kind: "complaint_overdue" as const, title: `Keluhan diproses lebih dari ${step.days} hari`, body: `${row.ticket} · ${row.title} · belum selesai, mohon ditindaklanjuti`, href: `/dashboard/karyawan/keluhan/${row.id}`, at: step.at.toISOString() }];
  };
  const built: Omit<NotificationItem, "read">[] = [
    ...news.map((row) => ({ id: `a-${row.id}`, kind: "announcement" as const, title: `Pemberitahuan: ${row.title}`, body: row.summary, href: "/dashboard/pengumuman", at: row.at.toISOString() })),
    ...leaves.map((row) => ({ id: `l-${row.id}`, kind: "leave" as const, title: `Pengajuan ${leaveName(row.type, row.special)} baru`, body: `${row.name} · ${range(row.start, row.end)} · menunggu persetujuan`, href: `/dashboard/pengajuan/izin-cuti/${row.id}`, at: row.at.toISOString() })),
    ...overtimes.map((row) => ({ id: `o-${row.id}`, kind: "overtime" as const, title: "Pengajuan lembur baru", body: `${row.name} · ${dateLabel(row.date)} · ${hours(row.minutes)} · menunggu persetujuan`, href: "/dashboard/pengajuan/lembur", at: row.at.toISOString() })),
    ...complaints.map((row) => ({ id: `c-${row.id}`, kind: "complaint" as const, title: `Keluhan baru: ${row.title}`, body: `${row.ticket} · ${row.anonymous ? "Anonim" : row.reporter ?? "Karyawan"}`, href: `/dashboard/karyawan/keluhan/${row.id}`, at: row.at.toISOString() })),
    ...unreviewed.flatMap((row) => overdue(row, "cn")),
    ...processing.flatMap((row) => overdue(row, "cp")),
    ...ownLeaves.filter((row) => row.at).map((row) => ({ id: `lr-${row.id}`, kind: "leave_result" as const, title: `Pengajuan ${leaveName(row.type, row.special)} Anda ${verdict(row.status)}`, body: range(row.start, row.end), href: `/dashboard/pengajuan/izin-cuti/${row.id}`, at: row.at!.toISOString() })),
    ...ownOvertimes.filter((row) => row.at).map((row) => ({ id: `or-${row.id}`, kind: "overtime_result" as const, title: `Pengajuan lembur Anda ${verdict(row.status)}`, body: dateLabel(row.date), href: "/dashboard/pengajuan/lembur", at: row.at!.toISOString() })),
    ...contracts.map((row) => row.userId === input.userId
      ? { id: `ce-${row.id}`, kind: "contract" as const, title: `Kontrak kerja Anda berakhir ${contractNoticeWhen(row.daysLeft)}`, body: `Berakhir ${dateLabel(row.endDate)} · hubungi HRD untuk perpanjangan`, href: "/dashboard", at: row.at.toISOString() }
      : { id: `ce-${row.id}`, kind: "contract" as const, title: `Kontrak ${row.name} berakhir ${contractNoticeWhen(row.daysLeft)}`, body: `${row.contractType} · berakhir ${dateLabel(row.endDate)}`, href: `/dashboard/karyawan/${row.employeeId}?tab=kontrak`, at: row.at.toISOString() }),
    ...purges.map((row) => ({ id: `fp-${row.id}`, kind: "file_purge" as const, title: `File lama telah dihapus (lebih dari ${row.months} bulan)`,
      body: `${row.kinds.filter(isPurgeKind).map((kind) => PURGE_KIND_LABELS[kind]).join(", ")} yang diunggah sebelum ${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(row.cutoff)} · ${row.files} file (${formatBytes(row.bytes)}). Data kehadiran dan pengajuan tetap tersimpan.`,
      href: "/dashboard", at: row.at.toISOString() })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const states = built.length
    ? await db.select({ itemId: notificationStates.itemId, readAt: notificationStates.readAt, dismissedAt: notificationStates.dismissedAt }).from(notificationStates)
      .where(and(eq(notificationStates.userId, input.userId), inArray(notificationStates.itemId, built.map((item) => item.id))))
    : [];
  const stateOf = new Map(states.map((state) => [state.itemId, state]));
  const seenAt = seen?.seenAt.toISOString() ?? "";
  const visible = built
    .filter((item) => !stateOf.get(item.id)?.dismissedAt)
    .map((item) => ({ ...item, read: Boolean(stateOf.get(item.id)?.readAt) || item.at <= seenAt }));
  const unread = visible.filter((item) => !item.read).length;
  const limit = options.limit ?? (options.scope === "all" ? PAGE_LIMIT : BELL_LIMIT);
  const items = (options.scope === "all" ? visible : visible.filter((item) => !item.read)).slice(0, limit);
  return { items, unread };
}

/** "Tandai semua dibaca" (web) and opening the notification list (mobile): everything up to now is read. */
export async function markNotificationsSeen(userId: string) {
  const now = new Date();
  await db.insert(notificationReads).values({ userId, seenAt: now }).onConflictDoUpdate({ target: notificationReads.userId, set: { seenAt: now } });
}

const validIds = (itemIds: string[]) => [...new Set(itemIds)].filter((id) => NOTIFICATION_ID.test(id)).slice(0, PAGE_LIMIT);

/** The user opened these items: they leave the bell (and show as read on the list). */
export async function markNotificationsRead(userId: string, itemIds: string[]) {
  const ids = validIds(itemIds);
  if (!ids.length) return 0;
  const now = new Date();
  await db.insert(notificationStates).values(ids.map((itemId) => ({ userId, itemId, readAt: now, updatedAt: now })))
    .onConflictDoUpdate({ target: [notificationStates.userId, notificationStates.itemId], set: { readAt: now, updatedAt: now } });
  return ids.length;
}

/** Removes items from this user's bell and list. The announcement / request / complaint itself is untouched. */
export async function dismissNotifications(userId: string, itemIds: string[]) {
  const ids = validIds(itemIds);
  if (!ids.length) return 0;
  const now = new Date();
  await db.insert(notificationStates).values(ids.map((itemId) => ({ userId, itemId, readAt: now, dismissedAt: now, updatedAt: now })))
    .onConflictDoUpdate({ target: [notificationStates.userId, notificationStates.itemId], set: { dismissedAt: now, updatedAt: now } });
  return ids.length;
}

/** States of items that can no longer appear (older than the feed window plus a margin). */
export async function pruneNotificationStates(now = new Date()) {
  const before = new Date(now.getTime() - (WINDOW_DAYS + 60) * 86_400_000);
  const removed = await db.delete(notificationStates).where(lt(notificationStates.updatedAt, before)).returning({ itemId: notificationStates.itemId });
  return removed.length;
}
