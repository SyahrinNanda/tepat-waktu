/**
 * Pure tests for notification timing and permissions (no database).
 * Run: npx tsx scripts/test-notification-rules.ts
 */
import { canRemoveNotifications, complaintOverdueStep, NOTIFICATION_ID } from "@/features/notifications/notification-rules";

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`);
}
const DAY = 86_400_000;
const start = new Date("2026-11-01T03:00:00Z");
const at = (days: number) => new Date(start.getTime() + days * DAY);
check(complaintOverdueStep(start, at(6.9)) === null, "Kurang dari 7 hari: belum ada pengingat");
check(complaintOverdueStep(start, at(7))?.days === 7, "Tepat 7 hari: pengingat 7 hari");
check(complaintOverdueStep(start, at(10))?.at.toISOString() === at(7).toISOString(), "Waktu pengingat = saat 7 hari terlewati");
check(complaintOverdueStep(start, at(15))?.days === 14 && complaintOverdueStep(start, at(29))?.days === 28, "Diulang tiap 7 hari (14, 28)");
check(canRemoveNotifications("admin", false) && canRemoveNotifications("owner", false) && canRemoveNotifications("admin", true), "Admin, owner, Super Admin boleh hapus");
check(!canRemoveNotifications("hrd", false) && !canRemoveNotifications("general_manager", false) && !canRemoveNotifications("employee", false), "HRD, GM, karyawan tidak boleh hapus");
const uuid = "0622fc72-0151-4667-a3b5-ca18ed8631e9";
check(["a", "l", "o", "c", "lr", "or", "ce", "fp"].every((prefix) => NOTIFICATION_ID.test(`${prefix}-${uuid}`)) && NOTIFICATION_ID.test(`cn-${uuid}-14`) && NOTIFICATION_ID.test(`cp-${uuid}-7`), "Format id notifikasi valid diterima");
check(!NOTIFICATION_ID.test(`x-${uuid}`) && !NOTIFICATION_ID.test("a-1; drop table") && !NOTIFICATION_ID.test(`a-${uuid}-`), "Id tidak valid ditolak");
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
