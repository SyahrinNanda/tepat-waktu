/**
 * Pure tests for payroll periods, including cut-off 28/29/30 around February (no database).
 * Run: npx tsx scripts/test-payroll-period.ts
 */
import { addDays, payrollPeriod, periodContaining, periodTransition } from "@/features/payslips/payroll-period";

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`);
}
const range = (year: number, month: number, startDay: number) => { const p = payrollPeriod(year, month, startDay); return `${p.start}..${p.end}`; };
const next = (year: number, month: number) => (month === 12 ? [year + 1, 1] : [year, month + 1]);

// Unchanged behaviour for start days 1-28.
check(range(2027, 2, 1) === "2027-02-01..2027-02-28", "Tanggal 1 = bulan kalender (Feb 2027)", range(2027, 2, 1));
check(range(2026, 10, 26) === "2026-10-26..2026-11-25", "Mulai 26: Oktober = 26 Okt – 25 Nov", range(2026, 10, 26));
check(range(2027, 1, 28) === "2027-01-28..2027-02-27", "Mulai 28: Januari = 28 Jan – 27 Feb", range(2027, 1, 28));

// Cut-off 28 (start 29): every period ends on the 28th; after 28 Feb the next one starts on 1 Mar.
check(range(2027, 2, 29) === "2027-01-29..2027-02-28", "Cut-off 28: Februari 2027 = 29 Jan – 28 Feb", range(2027, 2, 29));
check(range(2027, 3, 29) === "2027-03-01..2027-03-28", "Cut-off 28: Maret 2027 = 1 – 28 Mar (bukan 29 Feb yang tidak ada)", range(2027, 3, 29));
check(range(2027, 4, 29) === "2027-03-29..2027-04-28", "Cut-off 28: April 2027 = 29 Mar – 28 Apr", range(2027, 4, 29));
check(range(2028, 3, 29) === "2028-02-29..2028-03-28", "Cut-off 28, kabisat: Maret 2028 = 29 Feb – 28 Mar", range(2028, 3, 29));
check(range(2027, 1, 29) === "2026-12-29..2027-01-28", "Cut-off 28: Januari 2027 = 29 Des 2026 – 28 Jan", range(2027, 1, 29));
// Cut-off 30 (start 31): short months close on their last day.
check(range(2027, 2, 31) === "2027-01-31..2027-02-28", "Cut-off 30: Februari 2027 = 31 Jan – 28 Feb", range(2027, 2, 31));
check(range(2027, 5, 31) === "2027-05-01..2027-05-30", "Cut-off 30: Mei 2027 = 1 – 30 Mei (April ditutup 30 Apr)", range(2027, 5, 31));

// No gap and no overlap: every date of 2026-2029 lies in exactly one period, for every start day.
for (const startDay of [1, 2, 15, 26, 28, 29, 30, 31]) {
  let ok = true, detail = "";
  let [year, month] = [2026, 1];
  let expected = payrollPeriod(year, month, startDay).start;
  for (let i = 0; i < 48; i++) {
    const p = payrollPeriod(year, month, startDay);
    if (p.start !== expected || p.end < p.start) { ok = false; detail = `${year}-${month}: ${p.start}..${p.end}, diharapkan mulai ${expected}`; break; }
    for (const date of [p.start, p.end, p.dates[Math.floor(p.dates.length / 2)]]) {
      const named = periodContaining(date, startDay);
      if (named.year !== year || named.month !== month) { ok = false; detail = `${date} masuk ${named.month}/${named.year}, bukan ${month}/${year}`; break; }
    }
    if (!ok) break;
    expected = addDays(p.end, 1);
    [year, month] = next(year, month);
  }
  check(ok, `Mulai tanggal ${startDay}: 48 periode berurutan tanpa celah/tumpang tindih`, detail);
}

// Switching from start day 28 to 29 after a locked "Januari 2027" (28 Jan – 27 Feb) is a real overlap.
const transition = periodTransition({ year: 2027, month: 1, end: "2027-02-27" }, 29);
check(transition?.kind === "overlap" && transition.nextLabel === "Februari 2027" && transition.from === "2027-01-29" && transition.to === "2027-02-27", "Ganti 28 → 29 setelah slip terkunci: peringatan tumpang tindih", JSON.stringify(transition));
// Locked "Februari 2027" with cut-off 28 → next "Maret 2027" continues on 1 Mar: no warning.
check(periodTransition({ year: 2027, month: 2, end: "2027-02-28" }, 29) === null, "Cut-off 28 berlanjut tanpa peringatan setelah Februari");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
