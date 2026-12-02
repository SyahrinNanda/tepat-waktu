// Payroll periods (no server imports: used by the calculation, the pages and the settings form).
//
// A company's period starts on `startDay` (1–31) of a month, i.e. it is cut off on day startDay - 1.
// Day 1 is the default calendar month.
// - startDay 2–28: named after the month it STARTS in: startDay 26, "Oktober 2026" = 26 Okt – 25 Nov 2026.
// - startDay 29–31 (cut-off 28/29/30): named after the month it is CUT OFF in. A month shorter than the
//   cut-off day is cut off on its last day and the next period starts on the 1st. Cut-off 28:
//   "Februari 2027" = 29 Jan – 28 Feb, "Maret 2027" = 1 – 28 Mar, "April 2027" = 29 Mar – 28 Apr.

export const monthNames = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const shortMonths = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export const MIN_PERIOD_START_DAY = 1;
export const MAX_PERIOD_START_DAY = 31;
/** From this start day on, periods follow the cut-off day (startDay - 1) and are named after the cut-off month. */
export const CUTOFF_NAMING_FROM = 29;
export const namedByCutoff = (startDay: number) => normalizeStartDay(startDay) >= CUTOFF_NAMING_FROM;

const pad = (value: number) => String(value).padStart(2, "0");
const iso = (date: Date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
const utc = (value: string) => new Date(`${value}T00:00:00Z`);
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const previousMonth = (year: number, month: number) => (month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 });
/** The cut-off date (startDay - 1, or the month's last day when the month is shorter) of year/month. */
const cutoffDate = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(Math.min(day - 1, daysIn(year, month)))}`;
export const addDays = (value: string, days: number) => { const date = utc(value); date.setUTCDate(date.getUTCDate() + days); return iso(date); };

export function normalizeStartDay(value: number | null | undefined) {
  const day = Math.floor(Number(value) || 1);
  return Math.min(MAX_PERIOD_START_DAY, Math.max(MIN_PERIOD_START_DAY, day));
}

/** The period named year/month: [start, end] inclusive and every date in it. */
export function payrollPeriod(year: number, month: number, startDay = 1) {
  const day = normalizeStartDay(startDay);
  let start: string, end: string;
  if (day >= CUTOFF_NAMING_FROM) {
    // Named after the cut-off month: from the day after last month's cut-off up to this month's cut-off.
    const previous = previousMonth(year, month);
    start = addDays(cutoffDate(previous.year, previous.month, day), 1);
    end = cutoffDate(year, month, day);
  } else {
    start = `${year}-${pad(month)}-${pad(day)}`;
    // Next month's (startDay - 1); Date.UTC rolls day 0 back to the last day of this month.
    end = iso(new Date(Date.UTC(year, month, day - 1)));
  }
  const dates: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date);
  return { start, end, dates };
}

/** The period (by name) that contains a date, e.g. 2026-11-14 with startDay 26 → Oktober 2026; 2027-01-30 with startDay 29 → Februari 2027. */
export function periodContaining(date: string, startDay = 1) {
  const day = normalizeStartDay(startDay);
  let year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7));
  if (day >= CUTOFF_NAMING_FROM) return date <= cutoffDate(year, month, day) ? { year, month } : nextPeriodName(year, month);
  if (Number(date.slice(8, 10)) < day) { month -= 1; if (month === 0) { month = 12; year -= 1; } }
  return { year, month };
}

export function nextPeriodName(year: number, month: number) {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/** "26 Okt – 25 Nov 2026", "1 – 30 Nov 2026", "26 Des 2026 – 25 Jan 2027". */
export function formatPeriodRange(start: string, end: string) {
  const [sy, sm, sd] = [Number(start.slice(0, 4)), Number(start.slice(5, 7)), Number(start.slice(8, 10))];
  const [ey, em, ed] = [Number(end.slice(0, 4)), Number(end.slice(5, 7)), Number(end.slice(8, 10))];
  if (sy === ey && sm === em) return `${sd} – ${ed} ${shortMonths[em - 1]} ${ey}`;
  if (sy === ey) return `${sd} ${shortMonths[sm - 1]} – ${ed} ${shortMonths[em - 1]} ${ey}`;
  return `${sd} ${shortMonths[sm - 1]} ${sy} – ${ed} ${shortMonths[em - 1]} ${ey}`;
}

export function periodLabel(year: number, month: number) {
  return `${monthNames[month - 1]} ${year}`;
}

/**
 * What changing the start day does next to the newest locked slip: the next period should start the
 * day after that slip ended. Otherwise some dates are counted twice (overlap) or in no slip (gap).
 */
export function periodTransition(latestFinal: { year: number; month: number; end: string } | null, startDay: number) {
  if (!latestFinal) return null;
  const next = nextPeriodName(latestFinal.year, latestFinal.month);
  const period = payrollPeriod(next.year, next.month, startDay);
  const expected = addDays(latestFinal.end, 1);
  if (period.start === expected) return null;
  const base = { finalLabel: periodLabel(latestFinal.year, latestFinal.month), nextLabel: periodLabel(next.year, next.month), nextRange: formatPeriodRange(period.start, period.end) };
  return period.start > expected
    ? { kind: "gap" as const, ...base, from: expected, to: addDays(period.start, -1) }
    : { kind: "overlap" as const, ...base, from: period.start, to: latestFinal.end };
}
