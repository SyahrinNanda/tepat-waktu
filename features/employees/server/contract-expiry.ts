import { and, eq, gte, inArray, isNotNull, isNull, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { companies, companyMembers, contractExpiryNotices, employees } from "@/db/schema";
import { sendPush } from "@/features/notifications/server/push";
import { CONTRACT_NOTICE_LEVELS, contractNoticeLevel, contractNoticeWhen, daysBetween } from "@/features/employees/contract-expiry-rules";

/** Admin-side recipients of contract-ending notices (the same roles that review requests). */
export const CONTRACT_NOTICE_ROLES = ["admin", "owner", "general_manager", "hrd"] as const;

const todayIn = (timeZone: string, now: Date) => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now); }
  catch { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", year: "numeric", month: "2-digit", day: "2-digit" }).format(now); }
};
const longDate = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

/**
 * Raises the H-14 / H-7 / H-1 notices that are due today (company time zone) for active, non-permanent
 * employees with a contract end date. Idempotent: one notice per (employee, end date, level). If the end
 * date was set late, only the most urgent level that applies is raised (5 days left → the H-7 notice, "5 hari lagi").
 * Runs from the hourly scheduler (all companies) and before building a bell feed (one company).
 */
export async function raiseContractExpiryNotices(options: { companyId?: string; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const maxLevel = Math.max(...CONTRACT_NOTICE_LEVELS);
  // Rough window in SQL (time zones differ by less than a day), the exact day count in JS.
  const isoAround = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const candidates = await db.select({ id: employees.id, companyId: employees.companyId, endDate: employees.contractEndDate, timezone: companies.timezone })
    .from(employees).innerJoin(companies, eq(companies.id, employees.companyId))
    .where(and(
      options.companyId ? eq(employees.companyId, options.companyId) : undefined,
      eq(employees.status, "active"), isNotNull(employees.contractEndDate), ne(employees.contractType, "Tetap"),
      gte(employees.contractEndDate, isoAround(-2)), lte(employees.contractEndDate, isoAround(maxLevel + 2)),
    ));
  let raised = 0;
  for (const row of candidates) {
    const daysLeft = daysBetween(todayIn(row.timezone, now), row.endDate!);
    const level = contractNoticeLevel(daysLeft);
    if (level === null) continue;
    const inserted = await db.insert(contractExpiryNotices)
      .values({ companyId: row.companyId, employeeId: row.id, endDate: row.endDate!, level, daysLeft })
      .onConflictDoNothing().returning({ id: contractExpiryNotices.id });
    raised += inserted.length;
  }
  return { checked: candidates.length, raised };
}

/**
 * Pushes notices not pushed yet to the employee ("Kontrak kerja Anda ...") and to admin/GM/HRD
 * ("Kontrak <nama> ..."). Each notice is claimed (pushed_at) before sending, so concurrent runs never
 * send twice; a failed send is released for the next run. Only notices of the current end date of an
 * active employee, raised in the last 2 days, are pushed (a late push of an old step is noise).
 */
export async function deliverContractExpiryPushes(options: { companyId?: string; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const claimed = await db.update(contractExpiryNotices).set({ pushedAt: now })
    .where(and(
      isNull(contractExpiryNotices.pushedAt), gte(contractExpiryNotices.createdAt, new Date(now.getTime() - 2 * 86_400_000)),
      options.companyId ? eq(contractExpiryNotices.companyId, options.companyId) : undefined,
    ))
    .returning({ id: contractExpiryNotices.id, companyId: contractExpiryNotices.companyId, employeeId: contractExpiryNotices.employeeId, endDate: contractExpiryNotices.endDate, daysLeft: contractExpiryNotices.daysLeft });
  let sent = 0, failed = 0;
  for (const notice of claimed) {
    try {
      const [employee] = await db.select({ name: employees.name, userId: employees.userId, contractType: employees.contractType, endDate: employees.contractEndDate, status: employees.status })
        .from(employees).where(eq(employees.id, notice.employeeId)).limit(1);
      if (!employee || employee.status !== "active" || employee.endDate !== notice.endDate) continue;
      const when = contractNoticeWhen(notice.daysLeft), ends = longDate(notice.endDate);
      if (employee.userId) sent += (await sendPush([employee.userId], { title: `Kontrak kerja Anda berakhir ${when}`, body: `Berakhir ${ends} (${employee.contractType}). Hubungi HRD untuk informasi perpanjangan.`, href: "/dashboard" })).sent;
      const admins = (await db.select({ userId: companyMembers.userId }).from(companyMembers)
        .where(and(eq(companyMembers.companyId, notice.companyId), eq(companyMembers.isActive, true), inArray(companyMembers.role, CONTRACT_NOTICE_ROLES as unknown as never[]))))
        .map((member) => member.userId).filter((id) => id !== employee.userId);
      sent += (await sendPush(admins, { title: `Kontrak ${employee.name} berakhir ${when}`, body: `${employee.contractType} · berakhir ${ends}`, href: `/dashboard/karyawan/${notice.employeeId}?tab=kontrak` })).sent;
    } catch (error) {
      failed += 1;
      console.error("Contract notice push failed", error);
      await db.update(contractExpiryNotices).set({ pushedAt: null }).where(eq(contractExpiryNotices.id, notice.id)).catch(() => undefined);
    }
  }
  return { claimed: claimed.length, sent, failed };
}

/** Scheduler / cron entry: raise today's notices, then push them. */
export async function syncContractExpiryNotices(options: { companyId?: string; now?: Date } = {}) {
  const raisedResult = await raiseContractExpiryNotices(options);
  const pushResult = await deliverContractExpiryPushes(options);
  return { ...raisedResult, ...pushResult };
}
