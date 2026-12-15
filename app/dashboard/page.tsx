import type { Metadata } from "next";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { CalendarClock, CheckCircle2, Clock3, Users } from "lucide-react";
import { db } from "@/db";
import { attendances, employees, leaveRequests } from "@/db/schema";
import { dateInTimeZone, requireCompany } from "@/lib/current-company";
import { getAppSettings } from "@/features/access/app-settings";
import { currentAttendance } from "@/features/attendance/server/attendance-service";
import { accessScope, employeeScopeFilter } from "@/features/access/team-scope";
import { StatusBadge } from "@/components/status-badge";
import { EmployeeDashboard } from "@/features/attendance/components/employee-dashboard";
import { MonitorSection } from "@/features/monitor/pages/monitor-page";

export const metadata: Metadata = { title: "Ringkasan" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ year?: string; month?: string }> }) {
  const context = await requireCompany();
  const params = await searchParams;
  const today = dateInTimeZone(context.timezone);
  let personalAttendance: { checkIn: string | null; checkOut: string | null; status: "present" | "late" | "absent" | "leave" } | null = null;
  // Everyone except the company admin must check in, so they all get the personal attendance card.
  const mustCheckIn = !context.isSuperAdmin && context.role !== "admin" && context.role !== "owner";
  if (mustCheckIn) {
    let [employee] = await db.select({ id: employees.id }).from(employees).where(and(
      eq(employees.companyId, context.companyId),
      eq(employees.userId, context.session.user.id),
      eq(employees.status, "active"),
    )).limit(1);
    if (!employee) {
      [employee] = await db.select({ id: employees.id }).from(employees).where(and(
        eq(employees.companyId, context.companyId),
        eq(employees.email, context.session.user.email.toLowerCase()),
        eq(employees.status, "active"),
      )).limit(1);
    }
    // Same rule as the check-in screen: a night shift (19:00-01:00) is still "today" until its check-out.
    personalAttendance = employee ? await currentAttendance({ companyId: context.companyId, employeeId: employee.id, timezone: context.timezone }) : null;
  }
  // Admin, GM, HRD: the company. Manager: their Divisi. Staff: only themselves.
  const scope = await accessScope({ companyId: context.companyId, userId: context.session.user.id, role: context.role });
  const scopeFilter = employeeScopeFilter(scope);
  const [[total], todayStatuses, [pending], recent] = await Promise.all([
    db.select({ value: count() }).from(employees).where(and(eq(employees.companyId, context.companyId), eq(employees.status, "active"), scopeFilter)),
    db.selectDistinct({ employeeId: attendances.employeeId, status: attendances.status }).from(attendances).innerJoin(employees, eq(attendances.employeeId, employees.id)).where(and(eq(attendances.companyId, context.companyId), eq(attendances.attendanceDate, today), inArray(attendances.status, ["present", "late"]), scopeFilter)),
    db.select({ value: count() }).from(leaveRequests).innerJoin(employees, eq(leaveRequests.employeeId, employees.id)).where(and(eq(leaveRequests.companyId, context.companyId), eq(leaveRequests.status, "pending"), scopeFilter)),
    db.select({ id: attendances.id, name: employees.name, position: employees.position, checkIn: attendances.checkIn, status: attendances.status })
      .from(attendances).innerJoin(employees, eq(attendances.employeeId, employees.id))
      .where(and(eq(attendances.companyId, context.companyId), eq(attendances.attendanceDate, today), scopeFilter)).orderBy(desc(attendances.createdAt)).limit(6),
  ]);
  const appSettings = await getAppSettings(context.companyId);
  const firstName = context.session.user.name.split(" ")[0];
  // People, not attendances: an employee on rotating shifts may have two shifts today. Late in either shift = late.
  const lateIds = new Set(todayStatuses.filter((row) => row.status === "late").map((row) => row.employeeId));
  const present = { value: new Set(todayStatuses.filter((row) => !lateIds.has(row.employeeId)).map((row) => row.employeeId)).size };
  const late = { value: lateIds.size };
  const recorded = present.value + late.value;
  const rate = Number(total.value) ? Math.round((recorded / Number(total.value)) * 100) : 0;

  return (
    <>
      {mustCheckIn ? <EmployeeDashboard
        name={context.session.user.name.split(" ")[0]}
        date={new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: context.timezone }).format(new Date())}
        timezone={context.timezone}
        initialAttendance={personalAttendance}
        display="notice"
      /> : null}
      <div className="page-heading"><div><h1>{appSettings.greeting ? appSettings.greeting.replaceAll("$nama", firstName) : `Selamat datang, ${firstName} 👋`}</h1><p>{appSettings.quote ?? "Berikut ringkasan kehadiran tim Anda hari ini."}</p></div><span className="badge blue">{new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: context.timezone }).format(new Date())}</span></div>
      <section className="stats-grid">
        <Stat icon={<Users size={19} />} tone="blue" label="Karyawan aktif" value={Number(total.value)} meta="Terdaftar di ruang kerja" />
        <Stat icon={<CheckCircle2 size={19} />} tone="green" label="Hadir hari ini" value={Number(present.value)} meta={`${rate}% dari total karyawan`} />
        <Stat icon={<Clock3 size={19} />} tone="orange" label="Terlambat" value={Number(late.value)} meta="Perlu tindak lanjut" />
        <Stat icon={<CalendarClock size={19} />} tone="red" label="Pengajuan baru" value={Number(pending.value)} meta="Menunggu persetujuan" />
      </section>
      <section className="dashboard-grid">
        <div className="card"><div className="card-head"><div><h2 className="card-title">Kehadiran hari ini</h2><p className="card-subtitle">Pembaruan pencatatan terbaru</p></div></div>
          {recent.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Karyawan</th><th>Jam masuk</th><th>Status</th></tr></thead><tbody>{recent.map((row) => <tr key={row.id}><td><div className="table-user"><span className="avatar">{row.name.slice(0,2).toUpperCase()}</span><span><strong>{row.name}</strong><small>{row.position}</small></span></div></td><td>{row.checkIn?.slice(0,5) ?? "—"}</td><td><StatusBadge value={row.status} /></td></tr>)}</tbody></table></div> : <div className="empty-state"><Clock3 size={28} /><strong>Belum ada pencatatan</strong><span>Kehadiran hari ini akan muncul di sini.</span></div>}
        </div>
        <div className="card"><div className="card-head"><div><h2 className="card-title">Tingkat kehadiran</h2><p className="card-subtitle">Rekap hari ini</p></div></div>
          <div className="donut-wrap"><div className="donut" style={{ "--value": rate } as React.CSSProperties} /><div className="donut-label"><strong>{rate}%</strong><small>TERCATAT</small></div></div>
          <div className="progress-row"><div className="progress-copy"><span>Hadir tepat waktu</span><strong>{Number(present.value)}</strong></div><div className="progress"><i style={{ width: `${rate}%`, background: "var(--green)" }} /></div></div>
          <div className="progress-row"><div className="progress-copy"><span>Terlambat</span><strong>{Number(late.value)}</strong></div><div className="progress"><i style={{ width: `${Number(total.value) ? Number(late.value)/Number(total.value)*100 : 0}%`, background: "var(--orange)" }} /></div></div>
        </div>
      </section>
      {context.role !== "employee" ? <MonitorSection context={context} params={params} employeeFilter={scopeFilter} limited={scope.kind === "team"} /> : null}
    </>
  );
}

function Stat({ icon, tone, label, value, meta }: { icon: React.ReactNode; tone: string; label: string; value: number; meta: string }) {
  return <article className="stat-card"><div className="stat-top"><span className={`stat-icon ${tone}`}>{icon}</span></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-meta">{meta}</div></article>;
}
