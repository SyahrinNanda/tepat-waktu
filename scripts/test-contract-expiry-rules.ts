/**
 * Pure tests for the contract-ending notice steps (no database).
 * Run: npx tsx scripts/test-contract-expiry-rules.ts
 */
import { contractNoticeLevel, contractNoticeWhen, daysBetween } from "@/features/employees/contract-expiry-rules";

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`);
}
const level = (days: number) => contractNoticeLevel(days);
check(level(20) === null && level(15) === null, "Lebih dari 14 hari: belum ada notifikasi");
check(level(14) === 14 && level(8) === 14, "14..8 hari: tahap H-14");
check(level(7) === 7 && level(2) === 7, "7..2 hari: tahap H-7");
check(level(1) === 1 && level(0) === 1, "1 hari / hari terakhir: tahap H-1");
check(level(-1) === null, "Sudah berakhir: tidak ada notifikasi");
check(contractNoticeWhen(14) === "14 hari lagi" && contractNoticeWhen(1) === "besok" && contractNoticeWhen(0) === "hari ini", "Teks sisa waktu");
check(daysBetween("2027-02-27", "2027-03-01") === 2 && daysBetween("2028-02-28", "2028-03-01") === 2 && daysBetween("2026-12-31", "2027-01-14") === 14, "Hitung hari lintas bulan, kabisat, dan tahun");
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
