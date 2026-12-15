import { createHash, randomUUID } from "node:crypto";
import { clientIp } from "@/lib/client-ip";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  attendanceEvents,
  attendanceLocations,
  attendances,
  companies,
  companyMembers,
  positions,
  positionSchedules,
  employeeAttendanceLocations,
  employees,
  fileAssets,
  user,
  workScheduleDays,
  workSchedules,
} from "@/db/schema";
import { getAppSession } from "@/lib/app-session";
import { deletePrivateObject, objectStorageBucket, putPrivateObject } from "@/lib/object-storage";
import { compressUpload, storedFileName } from "@/lib/file-compression";
import { ensureEmployeeRecord } from "./employee-link";
import { getSubscriptionStatus, SUBSCRIPTION_EXPIRED_MESSAGE } from "@/features/subscriptions/server/subscription-status";
import { selectedCompanyFromRequest } from "@/lib/selected-company";
import { clockMinutes, crossesMidnight, minutesLate, type ShiftOption } from "@/features/attendance/shift-time";

export type AttendanceAction = "check_in" | "check_out";
type CompanyRole = "owner" | "admin" | "general_manager" | "hrd" | "manager" | "employee";
type EventSource = "self" | "admin" | "superadmin";

export class AttendanceError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Actor = {
  userId: string;
  email: string;
  platformRole: "user" | "superadmin";
};

export type SelfAttendanceContext = Actor & {
  companyId: string;
  companyName: string;
  timezone: string;
  role: CompanyRole;
  employeeId: string;
  employeeName: string;
};

async function assertSubscriptionActive(companyId: string) {
  const status = await getSubscriptionStatus(companyId);
  if (status.state === "expired") throw new AttendanceError(SUBSCRIPTION_EXPIRED_MESSAGE, 402);
}

export async function authenticatedActor(request: Request): Promise<Actor> {
  const session = await getAppSession(request.headers);
  if (!session) throw new AttendanceError("Sesi tidak ditemukan.", 401);
  const [account] = await db.select({ platformRole: user.platformRole }).from(user).where(eq(user.id, session.user.id)).limit(1);
  return { userId: session.user.id, email: session.user.email, platformRole: account?.platformRole ?? "user" };
}

export async function selfAttendanceContext(request: Request): Promise<SelfAttendanceContext> {
  const actor = await authenticatedActor(request);
  if (actor.platformRole === "superadmin") throw new AttendanceError("Super Admin tidak diwajibkan mencatat kehadiran.", 403);

  const [membership] = await db
    .select({ companyId: companyMembers.companyId, companyName: companies.name, timezone: companies.timezone, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companyMembers.companyId, companies.id))
    .where(eq(companyMembers.userId, actor.userId))
    .limit(1);
  if (!membership) throw new AttendanceError("Keanggotaan perusahaan tidak ditemukan.", 403);
  await assertSubscriptionActive(membership.companyId);
  if (membership.role === "admin" || membership.role === "owner") {
    throw new AttendanceError("Admin Perusahaan tidak diwajibkan mencatat kehadiran.", 403);
  }

  let [employee] = await db
    .select({ id: employees.id, name: employees.name })
    .from(employees)
    .where(and(eq(employees.companyId, membership.companyId), eq(employees.userId, actor.userId), eq(employees.status, "active")))
    .limit(1);

  // Safe one-time linking for invited accounts whose employee email already
  // matches the verified Better Auth identity.
  if (!employee) {
    [employee] = await db
      .select({ id: employees.id, name: employees.name })
      .from(employees)
      .where(and(eq(employees.companyId, membership.companyId), eq(employees.email, actor.email.toLowerCase()), eq(employees.status, "active")))
      .limit(1);
    if (employee) await db.update(employees).set({ userId: actor.userId }).where(and(eq(employees.id, employee.id), eq(employees.companyId, membership.companyId)));
  }
  // Members without an employee record yet (e.g. GM/HRD/Manager accounts) get one, so they can check in like staff.
  if (!employee) {
    const [account] = await db.select({ name: user.name }).from(user).where(eq(user.id, actor.userId)).limit(1);
    const linked = await ensureEmployeeRecord({ companyId: membership.companyId, userId: actor.userId, name: account?.name ?? actor.email, email: actor.email, role: membership.role });
    if (linked) employee = linked;
  }
  if (!employee) throw new AttendanceError("Akun belum terhubung ke data karyawan aktif.", 409);

  return { ...actor, ...membership, employeeId: employee.id, employeeName: employee.name };
}

export async function attendanceManagerContext(request: Request, requestedCompanyId?: string | null) {
  const actor = await authenticatedActor(request);
  if (actor.platformRole === "superadmin") {
    const selectedCompanyId = requestedCompanyId ?? selectedCompanyFromRequest(request);
    if (!selectedCompanyId) throw new AttendanceError("Perusahaan wajib dipilih oleh Super Admin.", 400);
    const [company] = await db.select({ id: companies.id, name: companies.name, timezone: companies.timezone }).from(companies).where(eq(companies.id, selectedCompanyId)).limit(1);
    if (!company) throw new AttendanceError("Perusahaan tidak ditemukan.", 404);
    return { ...actor, companyId: company.id, companyName: company.name, timezone: company.timezone, source: "superadmin" as const };
  }

  const conditions = requestedCompanyId
    ? and(eq(companyMembers.userId, actor.userId), eq(companyMembers.companyId, requestedCompanyId))
    : eq(companyMembers.userId, actor.userId);
  const [membership] = await db
    .select({ companyId: companyMembers.companyId, companyName: companies.name, timezone: companies.timezone, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(companies, eq(companyMembers.companyId, companies.id))
    .where(conditions)
    .limit(1);
  if (!membership || !["admin", "owner", "general_manager", "hrd"].includes(membership.role)) {
    throw new AttendanceError("Hanya Admin, General Manager, dan HRD yang dapat mengelola kehadiran karyawan.", 403);
  }
  await assertSubscriptionActive(membership.companyId);
  return { ...actor, ...membership, source: "admin" as const };
}

type UploadedPhoto = {
  bucket: string;
  key: string;
  originalName: string;
  contentType: string;
  byteSize: number;
  checksumSha256: string;
};

function detectImage(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { contentType: "image/jpeg", extension: "jpg" };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { contentType: "image/png", extension: "png" };
  if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return { contentType: "image/webp", extension: "webp" };
  throw new AttendanceError("Format foto harus JPEG, PNG, atau WebP.", 415);
}

export async function uploadAttendancePhoto(file: File, input: { companyId: string; employeeId: string; action: AttendanceAction; actorId: string }): Promise<UploadedPhoto> {
  if (file.size < 1_000) throw new AttendanceError("Foto kamera tidak valid atau terlalu kecil.");
  if (file.size > 5 * 1024 * 1024) throw new AttendanceError("Ukuran foto maksimal 5 MB.", 413);
  const sourceBytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectImage(sourceBytes);
  const compressed = await compressUpload(sourceBytes, detected.contentType, detected.extension, "selfie");
  const bytes = compressed.bytes;
  const checksumSha256 = createHash("sha256").update(bytes).digest("hex");
  const key = `companies/${input.companyId}/attendance/${input.employeeId}/${new Date().toISOString().slice(0, 10)}/${input.action}-${randomUUID()}.${compressed.extension}`;
  const stored = await putPrivateObject({
    key,
    body: bytes,
    contentType: compressed.contentType,
    storageCompression: compressed.storageCompression,
    metadata: { company: input.companyId, employee: input.employeeId, action: input.action, uploader: input.actorId, sha256: checksumSha256, uploadQuality: String(compressed.quality ?? "original") },
  });
  return { ...stored, originalName: storedFileName(file.name, input.action, compressed.extension), contentType: compressed.contentType, byteSize: bytes.byteLength, checksumSha256 };
}

function zonedParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
  return { date: `${value("year")}-${value("month")}-${value("day")}`, time: `${value("hour")}:${value("minute")}:${value("second")}` };
}

function isLate(actual: string, start: string, end: string, graceMinutes: number) {
  return minutesLate(actual, start, end) > graceMinutes;
}

function weekdayNumber(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

const formatDistance = (meters: number) => meters >= 1000 ? `${(meters / 1000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} km` : `${Math.round(meters)} m`;

function distanceInMeters(latitudeA: number, longitudeA: number, latitudeB: number, longitudeB: number) {
  const radians = (value: number) => value * Math.PI / 180;
  const earthRadius = 6_371_000;
  const latitudeDelta = radians(latitudeB - latitudeA);
  const longitudeDelta = radians(longitudeB - longitudeA);
  const value = Math.sin(latitudeDelta / 2) ** 2 + Math.cos(radians(latitudeA)) * Math.cos(radians(latitudeB)) * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadius * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The work schedule that applies to one employee on one date. Used by both the check-in screen and
 * the recorder, so what the employee sees is exactly what lateness is judged against.
 * - source "position": an active schedule of the employee's active position. A position can have
 *   several schedules (shifts); then the chosen / already recorded one (`scheduleId`) wins (at check-in
 *   the employee picks the shift when more than one works that day, see positionShiftOptions),
 *   else the working-day schedule whose start time is closest to `time` (shown as the suggestion),
 *   else the primary (first) one;
 * - source "company":  otherwise the company's oldest active schedule;
 * - source "default":  no schedule configured yet: 08:00–17:00 is shown, but lateness is not judged.
 * The schedule's row for that weekday overrides its times; a disabled row makes it a day off.
 */
export type ResolvedSchedule = { id?: string; name: string; startTime: string; endTime: string; graceMinutes: number; isWorkday: boolean; source: "position" | "company" | "default" };

export const DEFAULT_SCHEDULE: ResolvedSchedule = { name: "Jadwal perusahaan", startTime: "08:00:00", endTime: "17:00:00", graceMinutes: 15, isWorkday: true, source: "default" };

/** Distance between two clock times on a 24h circle, so 23:00 and 00:30 are 90 minutes apart. */
const clockDistance = (a: string, b: string) => { const diff = Math.abs(clockMinutes(a) - clockMinutes(b)); return Math.min(diff, 1440 - diff); };

const scheduleColumns = {
  id: workSchedules.id, name: workSchedules.name, baseStart: workSchedules.startTime, baseEnd: workSchedules.endTime, graceMinutes: workSchedules.graceMinutes,
  dayEnabled: workScheduleDays.enabled, dayStart: workScheduleDays.startTime, dayEnd: workScheduleDays.endTime,
};
const scheduleDayJoin = (date: string) => and(eq(workScheduleDays.scheduleId, workSchedules.id), eq(workScheduleDays.dayOfWeek, weekdayNumber(date)));

/** The active schedules of the employee's active position on one date, in their order, with that weekday's times. */
async function positionScheduleRows(executor: Executor, companyId: string, position: string | null, date: string) {
  const rows = position ? await executor.select(scheduleColumns).from(positions)
    .innerJoin(positionSchedules, eq(positionSchedules.positionId, positions.id))
    .innerJoin(workSchedules, and(eq(workSchedules.id, positionSchedules.scheduleId), eq(workSchedules.active, true)))
    .leftJoin(workScheduleDays, scheduleDayJoin(date))
    .where(and(eq(positions.companyId, companyId), eq(positions.name, position), eq(positions.active, true)))
    .orderBy(asc(positionSchedules.sortOrder), asc(workSchedules.name)) : [];
  return rows.map((row) => ({ ...row, start: row.dayStart ?? row.baseStart, end: row.dayEnd ?? row.baseEnd, workday: row.dayEnabled !== false }));
}

/**
 * Shifts the employee must choose from at check-in: the position's schedules that work on that date.
 * Only a position with MORE THAN ONE such schedule needs a choice; otherwise this returns [] and the
 * single schedule (or the day off) applies without asking.
 */
export async function positionShiftOptions(executor: Executor, companyId: string, position: string | null, date: string): Promise<ShiftOption[]> {
  const workdays = (await positionScheduleRows(executor, companyId, position, date)).filter((row) => row.workday);
  return workdays.length > 1 ? workdays.map((row) => ({ id: row.id, name: row.name, startTime: row.start, endTime: row.end, graceMinutes: row.graceMinutes ?? 15 })) : [];
}

export async function resolveSchedule(executor: Executor, input: { companyId: string; position: string | null; date: string; time?: string; scheduleId?: string | null }): Promise<ResolvedSchedule> {
  const columns = scheduleColumns, dayJoin = scheduleDayJoin(input.date);
  const resolved = await positionScheduleRows(executor, input.companyId, input.position, input.date);
  const workdays = resolved.filter((row) => row.workday);
  const position = resolved.find((row) => row.id === input.scheduleId)
    ?? (input.time && workdays.length ? workdays.reduce((best, row) => clockDistance(row.start, input.time!) < clockDistance(best.start, input.time!) ? row : best) : undefined)
    ?? workdays[0] ?? resolved[0];
  const [company] = position ? [] : await executor.select(columns).from(workSchedules)
    .leftJoin(workScheduleDays, dayJoin)
    .where(and(eq(workSchedules.companyId, input.companyId), eq(workSchedules.active, true)))
    .orderBy(asc(workSchedules.createdAt), asc(workSchedules.id)).limit(1);

  const row = position ?? company;
  if (!row) return DEFAULT_SCHEDULE;
  return {
    id: row.id,
    name: row.name,
    startTime: row.dayStart ?? row.baseStart,
    endTime: row.dayEnd ?? row.baseEnd,
    graceMinutes: row.graceMinutes ?? 15,
    isWorkday: row.dayEnabled !== false,
    source: position ? "position" : "company",
  };
}

/**
 * A shift that ends after midnight (e.g. 19:00-01:00) is still open the next morning: its check-out
 * belongs to the day it started. It stays open until this long after the shift's end time (but never
 * into the next start of the shift, see OVERNIGHT_NEXT_SHIFT_LEAD_MINUTES); later
 * the employee is on a new day (the missed check-out is then counted until the shift end, as for any
 * forgotten check-out).
 */
export const OVERNIGHT_CHECKOUT_GRACE_MINUTES = 6 * 60;
/**
 * The window always closes this long before the same shift starts again, so the next evening's
 * check-in is never blocked by last night's row (and an early check-in still works), whatever the
 * shift's length.
 */
export const OVERNIGHT_NEXT_SHIFT_LEAD_MINUTES = 60;

/** Last minute (today's clock) at which yesterday's overnight shift still counts as the working day. */
export function overnightWindowEnd(startTime: string, endTime: string) {
  const end = clockMinutes(endTime);
  return Math.max(end, Math.min(end + OVERNIGHT_CHECKOUT_GRACE_MINUTES, clockMinutes(startTime) - OVERNIGHT_NEXT_SHIFT_LEAD_MINUTES));
}

const previousDate = (date: string) => { const value = new Date(`${date}T00:00:00Z`); value.setUTCDate(value.getUTCDate() - 1); return value.toISOString().slice(0, 10); };

/**
 * Check-in window of an extra shift on a date that already has one (see attendanceState): from this long
 * before its start until this long after it, on the same date and never past the shift's end. Between those
 * windows the day shows as done. A first check-in of the day is not limited by it.
 */
export const EXTRA_SHIFT_WINDOW_MINUTES = 120;

/** Whether `time` (today's clock) is within an extra shift's check-in window. */
export function extraShiftOpen(shift: { startTime: string; endTime: string }, time: string) {
  const start = clockMinutes(shift.startTime), now = clockMinutes(time);
  const end = crossesMidnight(shift.startTime, shift.endTime) ? 1440 : clockMinutes(shift.endTime);
  return now >= Math.max(0, start - EXTRA_SHIFT_WINDOW_MINUTES) && now < Math.min(end, start + EXTRA_SHIFT_WINDOW_MINUTES);
}

type AttendanceRow = { id: string; checkIn: string | null; checkOut: string | null; status: "present" | "late" | "absent" | "leave"; shiftId: string | null; note: string | null; attendanceDate: string };
type DatedRow = { row: AttendanceRow; date: string };

/**
 * One attendance per shift: an employee on rotating shifts may have several rows on one date (e.g. Shift 4
 * 01:00-07:00 and Shift 3 19:00-01:00). This works out, at today's `time`, what the employee is doing:
 * - latest: the newest checked-in attendance, today's or yesterday's night shift still within its check-out
 *   window (overnightWindowEnd);
 * - active: latest while it waits for its check-out. Check-out always comes first, so a night shift that
 *   checks out at 02:00 is never offered the 01:00 shift instead. A row of today is left behind (forgotten
 *   check-out) only once 6 hours past its shift end while another shift can be checked in;
 * - options: the position's shifts of today (non-empty only with more than one, see positionShiftOptions);
 * - available: the options not used today whose extra-shift window is open now (extraShiftOpen).
 * A position with one shift never gets a second row on a date: available is always empty for it.
 */
async function attendanceState(executor: Executor, input: { companyId: string; employeeId: string; position: string | null; date: string; time: string }) {
  const yesterday = previousDate(input.date);
  const [rows, options] = await Promise.all([
    executor.select({ id: attendances.id, checkIn: attendances.checkIn, checkOut: attendances.checkOut, status: attendances.status, shiftId: attendances.shiftId, note: attendances.note, attendanceDate: attendances.attendanceDate }).from(attendances)
      .where(and(eq(attendances.companyId, input.companyId), eq(attendances.employeeId, input.employeeId), inArray(attendances.attendanceDate, [yesterday, input.date]))),
    positionShiftOptions(executor, input.companyId, input.position, input.date),
  ]);
  const scheduleOf = (row: AttendanceRow) => resolveSchedule(executor, { companyId: input.companyId, position: input.position, date: row.attendanceDate, time: row.checkIn ?? undefined, scheduleId: row.shiftId });
  const now = clockMinutes(input.time);
  const todayRows = rows.filter((row) => row.attendanceDate === input.date);
  const candidates: DatedRow[] = [];
  for (const row of rows) {
    if (!row.checkIn) continue;
    if (row.attendanceDate === yesterday) {
      const schedule = await scheduleOf(row);
      if (!crossesMidnight(schedule.startTime, schedule.endTime) || now > overnightWindowEnd(schedule.startTime, schedule.endTime)) continue;
    }
    candidates.push({ row, date: row.attendanceDate });
  }
  candidates.sort((a, b) => a.date.localeCompare(b.date) || (a.row.checkIn ?? "").localeCompare(b.row.checkIn ?? ""));
  const latest = candidates.at(-1) ?? null;
  const used = new Set(todayRows.filter((row) => row.checkIn).map((row) => row.shiftId));
  const unused = options.filter((option) => !used.has(option.id));
  const available = unused.filter((option) => extraShiftOpen(option, input.time));
  let active = latest && !latest.row.checkOut ? latest : null;
  if (active && active.date === input.date && available.length) {
    const schedule = await scheduleOf(active.row);
    if (!crossesMidnight(schedule.startTime, schedule.endTime) && now > clockMinutes(schedule.endTime) + OVERNIGHT_CHECKOUT_GRACE_MINUTES) active = null;
  }
  return { todayRows, latest, active, options, unused, available };
}

/** The attendance an employee is working on now: the open shift, else the last one of today (or last night's, early in the morning). */
export async function currentAttendance(input: { companyId: string; employeeId: string; timezone: string; now?: Date }) {
  const zoned = zonedParts(input.now ?? new Date(), input.timezone);
  const [employee] = await db.select({ position: employees.position }).from(employees).where(and(eq(employees.id, input.employeeId), eq(employees.companyId, input.companyId))).limit(1);
  const state = await attendanceState(db, { companyId: input.companyId, employeeId: input.employeeId, position: employee?.position ?? null, date: zoned.date, time: zoned.time });
  const row = state.active?.row ?? state.latest?.row ?? state.todayRows[0];
  return row ? { checkIn: row.checkIn, checkOut: row.checkOut, status: row.status } : null;
}

/** Late only on a working day of a configured schedule, and only past start time + grace. */
export function isLateCheckIn(schedule: ResolvedSchedule, time: string) {
  return schedule.isWorkday && schedule.source !== "default" && isLate(time, schedule.startTime, schedule.endTime, schedule.graceMinutes);
}

/**
 * Rules for an employee's own check-in, from the employee list's lock switches:
 * - requireLocation: "Kunci Lokasi" on and the company has an active attendance location -> must be inside a radius;
 * - requirePhoto: "Kunci Foto" on -> a camera photo must be sent.
 */
export async function selfAttendanceRules(companyId: string, employeeId: string, executor: Executor = db) {
  const [[employee], locations] = await Promise.all([
    executor.select({ lockLocation: employees.lockLocation, lockPhoto: employees.lockPhoto }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId))).limit(1),
    allowedAttendanceLocations(executor, companyId, employeeId),
  ]);
  return { requireLocation: Boolean(employee?.lockLocation && locations.length), requirePhoto: employee?.lockPhoto ?? true };
}

/**
 * Active locations an employee may check in at. "Semua Lokasi Perusahaan" -> every active company
 * location; "Lokasi Tertentu" -> only the chosen ones. If none of the chosen ones is still active, it
 * falls back to all active company locations so the employee is never locked out by a deactivation.
 */
export async function allowedAttendanceLocations(executor: Executor, companyId: string, employeeId: string) {
  const columns = { id: attendanceLocations.id, name: attendanceLocations.name, latitude: attendanceLocations.latitude, longitude: attendanceLocations.longitude, radiusMeters: attendanceLocations.radiusMeters };
  const active = and(eq(attendanceLocations.companyId, companyId), eq(attendanceLocations.active, true));
  const [employee] = await executor.select({ all: employees.allAttendanceLocations }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId))).limit(1);
  if (employee && !employee.all) {
    const chosen = await executor.select(columns).from(employeeAttendanceLocations)
      .innerJoin(attendanceLocations, eq(attendanceLocations.id, employeeAttendanceLocations.locationId))
      .where(and(eq(employeeAttendanceLocations.employeeId, employeeId), active));
    if (chosen.length) return chosen;
  }
  return executor.select(columns).from(attendanceLocations).where(active);
}

/** The option whose start is closest to `time` (the suggestion shown in the shift picker). */
const closestShift = (shifts: ShiftOption[], time: string) => shifts.reduce((best, shift) => clockDistance(shift.startTime, time) < clockDistance(best.startTime, time) ? shift : best);

export async function getSelfAttendanceStatus(context: SelfAttendanceContext, now = new Date()) {
  const zoned = zonedParts(now, context.timezone);
  const [[employee], rules] = await Promise.all([
    db.select({ position: employees.position }).from(employees).where(and(eq(employees.id, context.employeeId), eq(employees.companyId, context.companyId))).limit(1),
    selfAttendanceRules(context.companyId, context.employeeId),
  ]);
  const position = employee?.position ?? null;
  const state = await attendanceState(db, { companyId: context.companyId, employeeId: context.employeeId, position, date: zoned.date, time: zoned.time });
  let attendance: AttendanceRow | null, workDate = zoned.date, shifts: ShiftOption[] = [], scheduleId: string | null | undefined, nextAction: "check_in" | "check_out" | null;
  if (state.active) {
    // Waiting for its check-out (yesterday's while a night shift is still open).
    ({ row: attendance, date: workDate } = state.active);
    scheduleId = attendance.shiftId; nextAction = "check_out";
  } else if (!state.latest) {
    // First check-in of the day: every shift of the position today may be picked, as before.
    attendance = state.todayRows.find((row) => !row.checkIn) ?? null;
    shifts = state.options; scheduleId = attendance?.shiftId; nextAction = "check_in";
  } else if (state.available.length) {
    // Another shift of today (rotating shifts): a fresh attendance; a single remaining shift is taken without asking.
    attendance = null;
    shifts = state.available.length > 1 ? state.available : [];
    scheduleId = closestShift(state.available, zoned.time).id; nextAction = "check_in";
  } else {
    ({ row: attendance, date: workDate } = state.latest);
    scheduleId = attendance.shiftId; nextAction = null;
  }
  const schedule = await resolveSchedule(db, { companyId: context.companyId, position, date: workDate, time: attendance?.checkIn ?? zoned.time, scheduleId });
  return {
    employee: { id: context.employeeId, name: context.employeeName },
    company: { id: context.companyId, name: context.companyName, timezone: context.timezone },
    schedule,
    rules,
    attendance: attendance ? { id: attendance.id, checkIn: attendance.checkIn, checkOut: attendance.checkOut, status: attendance.status, shiftId: attendance.shiftId } : null,
    /** The day this attendance belongs to: yesterday while an overnight shift waits for its check-out. */
    attendanceDate: workDate,
    /** Non-empty only when check-in must pick one of several shifts; suggestedShiftId = start closest to now. */
    shifts,
    suggestedShiftId: shifts.length ? schedule.id ?? null : null,
    nextAction,
    serverTime: now.toISOString(),
  };
}

export async function recordAttendanceEvent(input: {
  actorId: string;
  companyId: string;
  employeeId: string;
  timezone: string;
  action: AttendanceAction;
  source: EventSource;
  occurredAt?: Date;
  clientCapturedAt?: Date | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  note?: string | null;
  photo?: UploadedPhoto | null;
  /** Shift chosen at check-in; required for a self check-in when the position has several shifts that day. */
  scheduleId?: string | null;
}) {
  const occurredAt = input.occurredAt ?? new Date();
  const zoned = zonedParts(occurredAt, input.timezone);
  try {
    return await withTransactionRetry(() => db.transaction(async (tx) => {
      const [employee] = await tx.select({ id: employees.id, userId: employees.userId, position: employees.position, lockLocation: employees.lockLocation }).from(employees).where(and(eq(employees.id, input.employeeId), eq(employees.companyId, input.companyId), eq(employees.status, "active"))).for("update").limit(1);
      if (!employee) throw new AttendanceError("Karyawan aktif tidak ditemukan.", 404);
      // Kunci Lokasi off: the employee may check in outside the radius (coordinates are still recorded).
      if (input.source === "self" && employee.lockLocation) {
        const locations = await allowedAttendanceLocations(tx, input.companyId, input.employeeId);
        if (locations.length) {
          if (input.latitude == null || input.longitude == null) throw new AttendanceError("Aktifkan izin lokasi untuk mencatat kehadiran.", 422);
          const accuracyAllowance = Math.min(Math.max(input.accuracyMeters ?? 0, 0), 50);
          const distances = locations.map((location) => ({ location, distance: distanceInMeters(input.latitude!, input.longitude!, location.latitude, location.longitude) }));
          const insideLocation = distances.some(({ location, distance }) => distance <= location.radiusMeters + accuracyAllowance);
          if (!insideLocation) {
            // Name the nearest location and how far away the phone's point is, so the employee (and support) can tell
            // a really wrong place from an imprecise GPS point.
            const nearest = distances.reduce((best, item) => item.distance < best.distance ? item : best);
            throw new AttendanceError(`Anda berada di luar radius lokasi kehadiran yang aktif. Jarak ke ${nearest.location.name} sekitar ${formatDistance(nearest.distance)} (radius ${nearest.location.radiusMeters} m).`, 422);
          }
        }
      }
      if (input.source !== "self" && employee.userId) {
        const [targetMembership] = await tx.select({ role: companyMembers.role }).from(companyMembers).where(and(eq(companyMembers.companyId, input.companyId), eq(companyMembers.userId, employee.userId))).limit(1);
        if (targetMembership && ["admin", "owner"].includes(targetMembership.role)) {
          throw new AttendanceError("Super Admin dan Admin Perusahaan tidak memiliki kehadiran.", 400);
        }
      }

      // The employee row is locked (see the select above), so concurrent requests for the same employee run one
      // after another while different employees never wait on each other. Duplicates are also blocked by the
      // unique constraints (employee_id, attendance_date, shift_id) and (attendance_id, type).
      const state = await attendanceState(tx, { companyId: input.companyId, employeeId: input.employeeId, position: employee.position, date: zoned.date, time: zoned.time });
      let attendance: { id: string; checkIn: string | null; checkOut: string | null; status: AttendanceRow["status"]; shiftId: string | null; note: string | null };
      let workDate = zoned.date;
      let schedule: ResolvedSchedule;
      if (input.action === "check_out") {
        // Closes the open shift: today's, or yesterday's night shift after midnight.
        if (!state.active) throw new AttendanceError(state.latest?.row.checkOut ? "Absen pulang hari ini sudah tercatat." : "Absen masuk harus dicatat sebelum absen pulang.", 409);
        workDate = state.active.date;
        [attendance] = await tx.select().from(attendances).where(eq(attendances.id, state.active.row.id)).for("update");
        if (attendance.checkOut) throw new AttendanceError("Absen pulang hari ini sudah tercatat.", 409);
        schedule = await resolveSchedule(tx, { companyId: input.companyId, position: employee.position, date: workDate, time: attendance.checkIn ?? zoned.time, scheduleId: attendance.shiftId });
      } else {
        if (state.active) throw new AttendanceError(state.active.date === zoned.date && !state.available.length ? "Absen masuk hari ini sudah tercatat." : "Masih ada shift yang belum absen pulang. Catat absen pulang terlebih dahulu.", 409);
        const extra = state.todayRows.some((row) => row.checkIn) || (Boolean(state.latest) && input.source === "self");
        let scheduleId: string | null | undefined;
        if (extra) {
          // Another shift on a date that already has one (rotating shifts). The employee only gets the shifts whose
          // window is open; an administrator may record any shift not used yet that day.
          const choices = input.source === "self" ? state.available : state.unused;
          if (!choices.length) throw new AttendanceError("Absen masuk hari ini sudah tercatat.", 409);
          if (input.scheduleId) {
            if (!choices.some((shift) => shift.id === input.scheduleId)) throw new AttendanceError(state.options.some((shift) => shift.id === input.scheduleId) ? "Absen masuk untuk shift ini sudah tercatat atau belum dibuka." : "Shift yang dipilih tidak berlaku untuk jabatan Anda hari ini.", 422);
            scheduleId = input.scheduleId;
          } else if (choices.length === 1 || input.source !== "self") {
            scheduleId = closestShift(choices, zoned.time).id;
          } else {
            throw new AttendanceError("Pilih shift kerja Anda terlebih dahulu sebelum absen masuk.", 422);
          }
        } else if (state.options.length) {
          if (input.scheduleId) {
            if (!state.options.some((shift) => shift.id === input.scheduleId)) throw new AttendanceError("Shift yang dipilih tidak berlaku untuk jabatan Anda hari ini.", 422);
            scheduleId = input.scheduleId;
          } else if (input.source === "self") {
            throw new AttendanceError("Pilih shift kerja Anda terlebih dahulu sebelum absen masuk.", 422);
          }
        }
        schedule = await resolveSchedule(tx, { companyId: input.companyId, position: employee.position, date: workDate, time: zoned.time, scheduleId });
        const shiftId = schedule.id ?? null;
        // A row of today without a check-in (e.g. marked Alpa/Izin by an administrator) takes the check-in: for a
        // single-shift position whatever shift the administrator picked, otherwise the row of the chosen shift.
        const blank = state.todayRows.find((row) => !row.checkIn && (row.shiftId === shiftId || (!extra && (row.shiftId === null || state.options.length < 2))));
        if (blank) {
          [attendance] = await tx.select().from(attendances).where(eq(attendances.id, blank.id)).for("update");
        } else {
          const [created] = await tx.insert(attendances).values({ companyId: input.companyId, employeeId: input.employeeId, attendanceDate: zoned.date, shiftId, status: "present" }).onConflictDoNothing().returning();
          if (!created) throw new AttendanceError("Absen masuk untuk shift ini sudah tercatat.", 409);
          attendance = created;
        }
      }

      let photoAssetId: string | null = null;
      if (input.photo) {
        const [asset] = await tx.insert(fileAssets).values({
          companyId: input.companyId,
          ownerEmployeeId: input.employeeId,
          uploadedBy: input.actorId,
          category: "attendance_photo",
          bucket: input.photo.bucket,
          objectKey: input.photo.key,
          originalName: input.photo.originalName,
          contentType: input.photo.contentType,
          byteSize: input.photo.byteSize,
          checksumSha256: input.photo.checksumSha256,
        }).returning({ id: fileAssets.id });
        photoAssetId = asset.id;
      }

      // A check-in decides the status anew (a row marked Alpa/Izin beforehand becomes Hadir or Terlambat).
      const status = input.action === "check_in" ? (isLateCheckIn(schedule, zoned.time) ? "late" : "present") : attendance.status;
      await tx.insert(attendanceEvents).values({
        attendanceId: attendance.id,
        companyId: input.companyId,
        employeeId: input.employeeId,
        type: input.action,
        source: input.source,
        photoAssetId,
        occurredAt,
        clientCapturedAt: input.clientCapturedAt ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        accuracyMeters: input.accuracyMeters ?? null,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        note: input.note ?? null,
        recordedBy: input.actorId,
      });

      await tx.update(attendances).set(input.action === "check_in"
        ? { checkIn: zoned.time, status, shiftId: schedule.id ?? attendance.shiftId, note: input.note ?? attendance.note, updatedAt: new Date() }
        : { checkOut: zoned.time, note: input.note ?? attendance.note, updatedAt: new Date() })
        .where(eq(attendances.id, attendance.id));

      return { attendanceId: attendance.id, action: input.action, time: zoned.time, date: workDate, status, photoAssetId };
    }, { isolationLevel: "read committed", accessMode: "read write" }));
  } catch (error) {
    if (input.photo) await deletePrivateObject(input.photo.bucket, input.photo.key).catch(() => undefined);
    if (error instanceof AttendanceError) throw error;
    const code = pgErrorCode(error);
    if (code === "23505") throw new AttendanceError("Kehadiran untuk aksi ini sudah tercatat.", 409);
    if (code === "40001" || code === "40P01") throw new AttendanceError("Server sedang sibuk memproses kehadiran lain. Silakan coba lagi.", 503);
    throw error;
  }
}

/** Postgres SQLSTATE of a (possibly wrapped) driver error. */
function pgErrorCode(error: unknown): string | undefined {
  for (let current: unknown = error, depth = 0; current && typeof current === "object" && depth < 4; current = (current as { cause?: unknown }).cause, depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/**
 * Re-runs a transaction that Postgres aborted with a serialization failure (40001) or deadlock
 * (40P01); Postgres expects the client to retry these. Check-ins use row locks, so this is a
 * safety net rather than the normal path.
 */
export async function withTransactionRetry<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const code = pgErrorCode(error);
      if (attempt >= attempts || (code !== "40001" && code !== "40P01")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 15 * 2 ** attempt + Math.random() * 40));
    }
  }
}

export function requestMetadata(request: Request) {
  return {
    ipAddress: clientIp(request.headers),
    userAgent: request.headers.get("user-agent"),
  };
}

export { objectStorageBucket };

/**
 * Deletes one attendance day with its check-in/out events AND their photos: the file_assets rows
 * and the objects in storage (deleting the attendance alone left both behind).
 * Returns false when the attendance does not exist in this company.
 */
export async function deleteAttendanceWithPhotos(companyId: string, attendanceId: string) {
  const photos = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: fileAssets.id, bucket: fileAssets.bucket, key: fileAssets.objectKey })
      .from(attendanceEvents).innerJoin(fileAssets, eq(fileAssets.id, attendanceEvents.photoAssetId))
      .where(and(eq(attendanceEvents.attendanceId, attendanceId), eq(attendanceEvents.companyId, companyId)));
    // Events cascade with the attendance; their photo assets are removed right after (FK is restrict).
    const deleted = await tx.delete(attendances).where(and(eq(attendances.id, attendanceId), eq(attendances.companyId, companyId))).returning({ id: attendances.id });
    if (!deleted.length) return null;
    if (rows.length) await tx.delete(fileAssets).where(and(eq(fileAssets.companyId, companyId), inArray(fileAssets.id, rows.map((row) => row.id))));
    return rows;
  });
  if (!photos) return false;
  // Storage is not transactional: remove objects only after the database commit.
  const results = await Promise.allSettled(photos.map((photo) => deletePrivateObject(photo.bucket, photo.key)));
  results.forEach((result, index) => { if (result.status === "rejected") console.error(`Foto kehadiran ${photos[index].key} gagal dihapus dari storage:`, result.reason); });
  return true;
}
