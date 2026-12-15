/**
 * Check-in / check-out for a shift that ends after midnight (e.g. 19:00-01:00 at a 24-hour station).
 * Writes test rows, so run it against a copy of the database:
 *   DATABASE_URL=postgresql://.../tepatwaktu_qa npx tsx scripts/test-overnight-shift.ts
 */
import { and, eq, like } from "drizzle-orm";
import { db } from "@/db";
import { attendanceEvents, attendances, companies, companyMembers, employees, positionSchedules, positions, workScheduleDays, workSchedules } from "@/db/schema";
import { currentAttendance, getSelfAttendanceStatus, overnightWindowEnd, recordAttendanceEvent, type SelfAttendanceContext } from "@/features/attendance/server/attendance-service";
import { fetchMonthlyAttendanceSummary } from "@/features/attendance/server/monthly-service";

if (!process.env.DATABASE_URL?.includes("_qa")) { console.error("Jalankan di salinan database (nama berakhiran _qa)."); process.exit(1); }

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") { if (ok) passed++; else failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`); }

/** Local "YYYY-MM-DD HH:MM" in a time zone -> the UTC instant. */
function at(timezone: string, date: string, time: string) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
    const shown = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
    guess += wanted - shown;
  }
  return new Date(guess);
}

async function main() {
  const [company] = await db.select({ id: companies.id, name: companies.name, timezone: companies.timezone }).from(companies).where(eq(companies.name, "Nusantara Kreatif")).limit(1);
  const tz = company.timezone;
  const [actor] = await db.select({ id: companyMembers.userId }).from(companyMembers).where(and(eq(companyMembers.companyId, company.id), eq(companyMembers.role, "admin"))).limit(1);
  await db.delete(employees).where(and(eq(employees.companyId, company.id), like(employees.email, "zz-overnight-%")));
  await db.delete(positions).where(and(eq(positions.companyId, company.id), like(positions.name, "ZZ Overnight%")));
  await db.delete(workSchedules).where(and(eq(workSchedules.companyId, company.id), like(workSchedules.name, "ZZ Overnight%")));

  async function setup(label: string, start: string, end: string) {
    const [schedule] = await db.insert(workSchedules).values({ companyId: company.id, name: `ZZ Overnight ${label}`, workDays: "Setiap hari", startTime: start, endTime: end, graceMinutes: 10, active: true }).returning();
    for (let day = 1; day <= 7; day++) await db.insert(workScheduleDays).values({ scheduleId: schedule.id, dayOfWeek: day, enabled: true, startTime: start, endTime: end });
    const [position] = await db.insert(positions).values({ companyId: company.id, name: `ZZ Overnight ${label}`, scheduleId: schedule.id, active: true }).returning();
    await db.insert(positionSchedules).values({ positionId: position.id, scheduleId: schedule.id, sortOrder: 0 });
    const [employee] = await db.insert(employees).values({ companyId: company.id, employeeCode: `ZZ-ON-${label}`, name: `ZZ Overnight ${label}`, email: `zz-overnight-${label.toLowerCase()}@example.test`, position: position.name, department: "Umum", joinedAt: "2026-11-01", lockLocation: false, lockPhoto: false }).returning();
    const context = { userId: "zz", email: employee.email, platformRole: "user", companyId: company.id, companyName: company.name, timezone: tz, role: "employee", employeeId: employee.id, employeeName: employee.name } as unknown as SelfAttendanceContext;
    const act = (action: "check_in" | "check_out", date: string, time: string) => recordAttendanceEvent({ actorId: actor.id, companyId: company.id, employeeId: employee.id, timezone: tz, action, source: "admin", occurredAt: at(tz, date, time) });
    const status = (date: string, time: string) => getSelfAttendanceStatus(context, at(tz, date, time));
    const row = async (date: string) => (await db.select().from(attendances).where(and(eq(attendances.employeeId, employee.id), eq(attendances.attendanceDate, date))).limit(1))[0];
    return { employee, act, status, row };
  }

  // A night shift 19:00-01:00.
  const night = await setup("Malam", "19:00:00", "01:00:00");
  await night.act("check_in", "2026-11-23", "18:55");
  let s = await night.status("2026-11-24", "00:30");
  check(s.nextAction === "check_out", "00:30: shift malam yang belum pulang masih menunggu check-out", String(s.nextAction));
  s = await night.status("2026-11-24", "01:05");
  check(s.nextAction === "check_out" && s.attendance?.checkIn?.startsWith("18:55") === true, "01:05: tombol yang tersedia Pulang, bukan Masuk", JSON.stringify({ next: s.nextAction, in: s.attendance?.checkIn }));
  let failure = "";
  const out = await night.act("check_out", "2026-11-24", "01:05").catch((error: Error) => { failure = error.message; return null; });
  const first = await night.row("2026-11-23");
  check(out?.date === "2026-11-23" && first?.checkOut?.startsWith("01:05") === true, "Pulang 01:05 menutup kehadiran tanggal 23", failure || JSON.stringify(first));
  check(!(await night.row("2026-11-24")), "Tidak ada kehadiran baru yang terbuka di tanggal 24");
  const [report] = await fetchMonthlyAttendanceSummary({ companyId: company.id, year: 2026, month: 11, query: "ZZ-ON-Malam" });
  check(report?.jamAktualMinutes === 310 && report.jamKerjaMinutes === 300 && report.terlambatMinutes === 0 && report.lemburMinutes === 5, "Laporan Bulanan: 18:55-01:05 = 5 jam 10 menit kerja aktual, jadwal 5 jam, lembur 5 menit", JSON.stringify({ aktual: report?.jamAktualMinutes, jadwal: report?.jamKerjaMinutes, telat: report?.terlambatMinutes, lembur: report?.lemburMinutes, awal: report?.pulangAwalMinutes }));
  s = await night.status("2026-11-24", "01:30");
  check(s.nextAction === null, "Setelah check-out, hari itu selesai", String(s.nextAction));
  s = await night.status("2026-11-24", "18:50");
  check(s.nextAction === "check_in", "Sore berikutnya bisa check-in lagi untuk shift tanggal 24", String(s.nextAction));

  // Forgot to check out: the open night closes for check-out only until 6 hours after the shift end.
  await night.act("check_in", "2026-11-24", "19:00");
  s = await night.status("2026-11-25", "06:30");
  check(s.nextAction === "check_out", "06:30 (masih dalam 6 jam setelah jam pulang): masih bisa check-out", String(s.nextAction));
  const home = await currentAttendance({ companyId: company.id, employeeId: night.employee.id, timezone: tz, now: at(tz, "2026-11-25", "01:10") });
  check(home?.checkIn?.startsWith("19:00") === true && !home.checkOut, "Beranda 01:10: kartu absen menampilkan shift malam yang menunggu check-out", JSON.stringify(home));
  s = await night.status("2026-11-25", "07:30");
  check(s.nextAction === "check_in" && !s.attendance, "07:30 (lewat 6 jam): kembali ke absen Masuk hari baru", String(s.nextAction));

  // A day shift is not affected: a forgotten check-out stays on its own day.
  const day = await setup("Pagi", "08:00:00", "17:00:00");
  await day.act("check_in", "2026-11-23", "08:00");
  s = await day.status("2026-11-24", "00:30");
  check(s.nextAction === "check_in" && !s.attendance, "Shift pagi lupa absen pulang: lewat tengah malam tetap absen Masuk baru", String(s.nextAction));
  failure = "";
  await day.act("check_out", "2026-11-24", "00:30").catch((error: Error) => { failure = error.message; });
  check(/Absen masuk harus dicatat/.test(failure), "Shift pagi: check-out lewat tengah malam tidak menutup hari kemarin", failure);

  // Reported case: day 1 19:00 in, day 2 01:00 out, day 2 19:00 in again.
  await night.act("check_in", "2026-11-26", "19:00");
  await night.act("check_out", "2026-11-27", "01:00");
  s = await night.status("2026-11-27", "19:00");
  check(s.nextAction === "check_in" && !s.attendance, "Kasus laporan: 19:00 hari ke-2 tombol Masuk tersedia", JSON.stringify({ next: s.nextAction, att: s.attendance }));
  failure = "";
  const again = await night.act("check_in", "2026-11-27", "19:00").catch((error: Error) => { failure = error.message; return null; });
  check(again?.date === "2026-11-27", "Kasus laporan: check-in 19:00 hari ke-2 tercatat di tanggal 27", failure);

  // A long night shift ending in the afternoon (19:00-15:00): the window (end + 6 h = 21:00) would
  // swallow the next 19:00 start; it now closes 1 hour before the next start.
  const long = await setup("Panjang", "19:00:00", "15:00:00");
  await long.act("check_in", "2026-11-23", "19:00");
  await long.act("check_out", "2026-11-24", "15:00");
  s = await long.status("2026-11-24", "17:30");
  check(s.nextAction === null, "Shift 19:00-15:00: 17:30 masih tampil selesai (malam kemarin)", String(s.nextAction));
  s = await long.status("2026-11-24", "18:30");
  check(s.nextAction === "check_in", "Shift 19:00-15:00: 18:30 sudah bisa check-in shift berikutnya", String(s.nextAction));
  failure = "";
  const longAgain = await long.act("check_in", "2026-11-24", "18:45").catch((error: Error) => { failure = error.message; return null; });
  check(longAgain?.date === "2026-11-24", "Shift 19:00-15:00: check-in 18:45 tercatat di tanggal 24", failure);
  // Forgot the check-out on a long shift: still closable until 1 hour before the next start.
  s = await long.status("2026-11-25", "17:00");
  check(s.nextAction === "check_out", "Shift 19:00-15:00 lupa pulang: 17:00 masih bisa check-out", String(s.nextAction));

  check(overnightWindowEnd("19:00:00", "01:00:00") === 7 * 60 && overnightWindowEnd("23:00:00", "07:00:00") === 13 * 60 && overnightWindowEnd("19:00:00", "15:00:00") === 18 * 60 && overnightWindowEnd("20:00:00", "19:30:00") === 19 * 60 + 30, "Batas jendela: 01:00→07:00, 07:00→13:00, 15:00→18:00, shift 23,5 jam → jam pulang");

  // Rotating shifts (one attendance per shift): Operator with Shift 1 07-13, 2 13-19, 3 19-01, 4 01-07.
  const rotation: { schedule: typeof workSchedules.$inferSelect; label: string }[] = [];
  const [rotPosition] = await db.insert(positions).values({ companyId: company.id, name: "ZZ Overnight Rotasi", active: true }).returning();
  for (const [index, [label, start, end]] of ([["1", "07:00:00", "13:00:00"], ["2", "13:00:00", "19:00:00"], ["3", "19:00:00", "01:00:00"], ["4", "01:00:00", "07:00:00"]] as const).entries()) {
    const [schedule] = await db.insert(workSchedules).values({ companyId: company.id, name: `ZZ Overnight Shift ${label}`, workDays: "Setiap hari", startTime: start, endTime: end, graceMinutes: 5, active: true }).returning();
    for (let d = 1; d <= 7; d++) await db.insert(workScheduleDays).values({ scheduleId: schedule.id, dayOfWeek: d, enabled: true, startTime: start, endTime: end });
    await db.insert(positionSchedules).values({ positionId: rotPosition.id, scheduleId: schedule.id, sortOrder: index });
    rotation.push({ schedule, label });
  }
  const shiftId = (label: string) => rotation.find((item) => item.label === label)!.schedule.id;
  async function rotEmployee(code: string) {
    const [employee] = await db.insert(employees).values({ companyId: company.id, employeeCode: `ZZ-ON-${code}`, name: `ZZ Overnight ${code}`, email: `zz-overnight-${code.toLowerCase()}@example.test`, position: rotPosition.name, department: "Umum", joinedAt: "2026-11-01", lockLocation: false, lockPhoto: false }).returning();
    const context = { userId: "zz", email: employee.email, platformRole: "user", companyId: company.id, companyName: company.name, timezone: tz, role: "employee", employeeId: employee.id, employeeName: employee.name } as unknown as SelfAttendanceContext;
    const act = (action: "check_in" | "check_out", date: string, time: string, scheduleId?: string) => recordAttendanceEvent({ actorId: actor.id, companyId: company.id, employeeId: employee.id, timezone: tz, action, source: "self", occurredAt: at(tz, date, time), scheduleId });
    const status = (date: string, time: string) => getSelfAttendanceStatus(context, at(tz, date, time));
    const rows = (date: string) => db.select().from(attendances).where(and(eq(attendances.employeeId, employee.id), eq(attendances.attendanceDate, date)));
    return { employee, act, status, rows };
  }

  // ASMAR (14-15 Dec 2026): Shift 4 at dawn, Shift 3 the same evening, check-out at 00:48.
  const asmar = await rotEmployee("Asmar");
  s = await asmar.status("2026-12-14", "00:58");
  check(s.nextAction === "check_in" && s.shifts.length === 4, "Rotasi: absen masuk pertama menawarkan 4 shift", JSON.stringify({ next: s.nextAction, shifts: s.shifts.length }));
  await asmar.act("check_in", "2026-12-14", "00:58", shiftId("4"));
  s = await asmar.status("2026-12-14", "07:05");
  check(s.nextAction === "check_out", "Rotasi: 07:05 Shift 4 menunggu pulang", String(s.nextAction));
  await asmar.act("check_out", "2026-12-14", "07:09");
  s = await asmar.status("2026-12-14", "10:00");
  check(s.nextAction === null && s.attendance?.checkOut?.startsWith("07:09") === true, "Rotasi: 10:00 di luar jendela shift lain → selesai", JSON.stringify({ next: s.nextAction, att: s.attendance }));
  s = await asmar.status("2026-12-14", "18:55");
  check(s.nextAction === "check_in" && s.shifts.length === 0 && s.schedule.id === shiftId("3") && !s.attendance, "Rotasi: 18:55 Shift 3 bisa absen masuk (satu shift tersisa, dipilih otomatis)", JSON.stringify({ next: s.nextAction, shifts: s.shifts.length, sched: s.schedule.name, att: s.attendance }));
  failure = "";
  const second = await asmar.act("check_in", "2026-12-14", "18:57").catch((error: Error) => { failure = error.message; return null; });
  check(second?.date === "2026-12-14" && (await asmar.rows("2026-12-14")).length === 2, "Rotasi: Shift 3 tercatat sebagai kehadiran kedua tanggal 14", failure);
  s = await asmar.status("2026-12-15", "00:48");
  check(s.nextAction === "check_out" && s.attendanceDate === "2026-12-14" && s.attendance?.checkIn?.startsWith("18:57") === true, "Kasus ASMAR: 00:48 tombolnya Pulang Shift 3 (bukan Masuk Shift 4)", JSON.stringify({ next: s.nextAction, date: s.attendanceDate, att: s.attendance }));
  failure = "";
  const out48 = await asmar.act("check_out", "2026-12-15", "00:48").catch((error: Error) => { failure = error.message; return null; });
  check(out48?.date === "2026-12-14" && !(await asmar.rows("2026-12-15")).length, "Kasus ASMAR: pulang 00:48 menutup Shift 3 tanggal 14, tanggal 15 tetap kosong", failure);
  s = await asmar.status("2026-12-15", "00:55");
  check(s.nextAction === "check_in" && s.schedule.id === shiftId("4"), "Rotasi berturut-turut: setelah pulang Shift 3, Shift 4 bisa langsung absen masuk", JSON.stringify({ next: s.nextAction, sched: s.schedule.name }));
  failure = "";
  const back = await asmar.act("check_in", "2026-12-15", "00:56").catch((error: Error) => { failure = error.message; return null; });
  check(back?.date === "2026-12-15", "Rotasi berturut-turut: Shift 4 tercatat di tanggal 15", failure);
  failure = "";
  await asmar.act("check_in", "2026-12-15", "01:10").catch((error: Error) => { failure = error.message; });
  check(/belum absen pulang|sudah tercatat/.test(failure), "Absen masuk lagi saat shift masih terbuka ditolak", failure);

  // A Shift 3 that usually checks out late (01:45, 03:46) must not be offered Shift 4 (01:00) instead.
  const late = await rotEmployee("Yusuf");
  await late.act("check_in", "2026-12-14", "18:56", shiftId("3"));
  for (const time of ["01:05", "01:45", "03:46"]) {
    s = await late.status("2026-12-15", time);
    check(s.nextAction === "check_out" && s.attendanceDate === "2026-12-14", `Shift 3 pulang larut: ${time} tetap tombol Pulang`, JSON.stringify({ next: s.nextAction, date: s.attendanceDate }));
  }
  failure = "";
  const lateOut = await late.act("check_out", "2026-12-15", "03:46").catch((error: Error) => { failure = error.message; return null; });
  check(lateOut?.date === "2026-12-14", "Shift 3 pulang 03:46 tercatat di tanggal 14", failure);

  // Forgot to check out Shift 4: from 6 hours after its end (13:00), Shift 3 can still be checked in.
  const forgot = await rotEmployee("Lupa");
  await forgot.act("check_in", "2026-12-14", "01:00", shiftId("4"));
  s = await forgot.status("2026-12-14", "12:00");
  check(s.nextAction === "check_out", "Lupa pulang Shift 4: 12:00 masih tombol Pulang", String(s.nextAction));
  s = await forgot.status("2026-12-14", "18:30");
  check(s.nextAction === "check_in" && s.schedule.id === shiftId("3"), "Lupa pulang Shift 4: 18:30 Shift 3 bisa absen masuk", JSON.stringify({ next: s.nextAction, sched: s.schedule.name }));

  // A single-shift employee who completed the day never gets a second row.
  await night.act("check_in", "2026-12-14", "19:00");
  await night.act("check_out", "2026-12-15", "01:00");
  s = await night.status("2026-12-15", "02:00");
  check(s.nextAction === null, "Karyawan satu shift: setelah pulang malam itu selesai, tidak ada absen masuk kedua", String(s.nextAction));
  await day.act("check_in", "2026-12-16", "08:00");
  s = await day.status("2026-12-16", "23:30");
  check(s.nextAction === "check_out", "Shift pagi lupa pulang: 23:30 tetap tombol Pulang (perilaku lama)", String(s.nextAction));
  await day.act("check_out", "2026-12-16", "17:00");
  s = await day.status("2026-12-16", "18:00");
  check(s.nextAction === null, "Shift pagi setelah pulang: selesai", String(s.nextAction));

  // An administrator marked the day Alpa (with another schedule) before the single-shift employee checked in:
  // the check-in takes that row, no second row appears, and the status becomes Hadir.
  const [otherSchedule] = await db.select({ id: workSchedules.id }).from(workSchedules).where(and(eq(workSchedules.companyId, company.id), like(workSchedules.name, "ZZ Overnight Malam"))).limit(1);
  await db.insert(attendances).values({ companyId: company.id, employeeId: day.employee.id, attendanceDate: "2026-12-17", shiftId: otherSchedule.id, status: "absent" });
  await day.act("check_in", "2026-12-17", "07:55");
  const dayRows = await db.select().from(attendances).where(and(eq(attendances.employeeId, day.employee.id), eq(attendances.attendanceDate, "2026-12-17")));
  check(dayRows.length === 1 && dayRows[0].checkIn?.startsWith("07:55") === true && dayRows[0].status === "present", "Satu shift: absen masuk mengisi baris Alpa dari admin (tidak jadi dua baris)", JSON.stringify(dayRows.map((row) => ({ in: row.checkIn, status: row.status }))));

  // Rotation: an administrator already added Shift 3 as Alpa; the employee's check-in takes that row.
  await asmar.act("check_in", "2026-12-16", "01:00", shiftId("4"));
  await asmar.act("check_out", "2026-12-16", "07:00");
  await db.insert(attendances).values({ companyId: company.id, employeeId: asmar.employee.id, attendanceDate: "2026-12-16", shiftId: shiftId("3"), status: "absent" });
  failure = "";
  const blankShift = await asmar.act("check_in", "2026-12-16", "19:00").catch((error: Error) => { failure = error.message; return null; });
  check(blankShift?.date === "2026-12-16" && (await asmar.rows("2026-12-16")).length === 2, "Rotasi: absen masuk Shift 3 mengisi baris Alpa Shift 3 dari admin", failure);

  const [rotationReport] = await fetchMonthlyAttendanceSummary({ companyId: company.id, year: 2026, month: 12, query: "ZZ-ON-Asmar" });
  check(rotationReport?.presensiCount === 3, "Laporan Bulanan: 5 shift di 3 tanggal = hadir 3 hari", JSON.stringify({ hadir: rotationReport?.presensiCount }));

  for (const item of [night, day, long, asmar, late, forgot]) {
    await db.delete(attendanceEvents).where(eq(attendanceEvents.employeeId, item.employee.id));
    await db.delete(attendances).where(eq(attendances.employeeId, item.employee.id));
    await db.delete(employees).where(eq(employees.id, item.employee.id));
  }
  await db.delete(positions).where(and(eq(positions.companyId, company.id), like(positions.name, "ZZ Overnight%")));
  await db.delete(workSchedules).where(and(eq(workSchedules.companyId, company.id), like(workSchedules.name, "ZZ Overnight%")));
  console.log(`\nSummary: ${passed} passed, ${failed} failed, ${passed + failed} total`);
  process.exit(failed ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
