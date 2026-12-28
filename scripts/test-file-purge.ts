/**
 * Manual removal of old stored files (super admin). Writes test rows and objects, so run it against a copy:
 *   DATABASE_URL=postgresql://.../tepatwaktu_qa npx tsx --env-file=.env.local scripts/test-file-purge.ts
 * Optional HTTP checks: BASE_URL=http://localhost:3100 (the app running on the same database).
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, like, ne } from "drizzle-orm";
import { db } from "@/db";
import { companies, companyMembers, employeeDocuments, employees, fileAssets, filePurges, leaveRequests, subscriptionOrders, subscriptionPlans, user } from "@/db/schema";
import { purgeableBreakdown, purgeCompanyFiles, runCompanyPurge, startCompanyPurge, storageOverview } from "@/features/storage/server/file-purge";
import { notificationFeed } from "@/features/notifications/server/notifications";
import { deletePrivateObject, getPrivateObject, putPrivateObject } from "@/lib/object-storage";

if (!process.env.DATABASE_URL?.includes("_qa")) { console.error("Jalankan di salinan database (nama berakhiran _qa)."); process.exit(1); }

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") { if (ok) passed++; else failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  -- ${detail}` : ""}`); }
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const PDF = new Uint8Array(Buffer.from("%PDF-1.4\n%qa\n"));
const MONTH = 30 * 86_400_000;

async function exists(key: string) { try { await getPrivateObject(process.env.OBJECT_STORAGE_BUCKET!, key); return true; } catch { return false; } }

async function main() {
  const [company] = await db.select({ id: companies.id }).from(companies).where(eq(companies.name, "Nusantara Kreatif")).limit(1);
  const [other] = await db.select({ id: companies.id }).from(companies).where(ne(companies.id, company.id)).limit(1);
  const [admin] = await db.select({ id: companyMembers.userId }).from(companyMembers).where(and(eq(companyMembers.companyId, company.id), eq(companyMembers.role, "admin"))).limit(1);
  const [employeeMember] = await db.select({ id: companyMembers.userId }).from(companyMembers).where(and(eq(companyMembers.companyId, company.id), eq(companyMembers.role, "employee"))).limit(1);
  const [actorUser] = await db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(eq(user.id, admin.id)).limit(1);
  const actor = { user: actorUser };
  const [employee] = await db.select({ id: employees.id }).from(employees).where(eq(employees.companyId, company.id)).limit(1);
  const [plan] = await db.select({ id: subscriptionPlans.id }).from(subscriptionPlans).limit(1);

  // Clean earlier runs.
  const old = await db.select({ id: fileAssets.id, bucket: fileAssets.bucket, key: fileAssets.objectKey }).from(fileAssets).where(like(fileAssets.objectKey, "qa-purge/%"));
  for (const row of old) await deletePrivateObject(row.bucket, row.key).catch(() => undefined);
  if (old.length) {
    await db.delete(subscriptionOrders).where(like(subscriptionOrders.invoiceNumber, "QA-PURGE-%"));
    await db.delete(leaveRequests).where(like(leaveRequests.reason, "QA purge%"));
    await db.delete(employeeDocuments).where(inArray(employeeDocuments.assetId, old.map((row) => row.id)));
    await db.delete(fileAssets).where(like(fileAssets.objectKey, "qa-purge/%"));
  }
  await db.delete(filePurges).where(inArray(filePurges.companyId, [company.id, other.id]));
  // Earlier purges of real QA rows would hide them; the QA copy has fake object keys anyway.
  await db.update(fileAssets).set({ purgedAt: null, purgeId: null }).where(inArray(fileAssets.companyId, [company.id, other.id]));

  const now = new Date();
  async function asset(label: string, category: "attendance_photo" | "employee_document" | "visit_attachment" | "announcement_image", ageMonths: number, opts: { companyId?: string; pdf?: boolean } = {}) {
    const key = `qa-purge/${label}-${randomUUID()}.${opts.pdf ? "pdf" : "png"}`;
    const body = opts.pdf ? PDF : PNG;
    const stored = await putPrivateObject({ key, body, contentType: opts.pdf ? "application/pdf" : "image/png" });
    const [row] = await db.insert(fileAssets).values({
      companyId: opts.companyId ?? company.id, ownerEmployeeId: opts.companyId ? null : employee.id, uploadedBy: admin.id, category,
      bucket: stored.bucket, objectKey: key, originalName: `${label}.${opts.pdf ? "pdf" : "png"}`, contentType: opts.pdf ? "application/pdf" : "image/png",
      byteSize: body.byteLength, checksumSha256: "qa", createdAt: new Date(now.getTime() - ageMonths * MONTH),
    }).returning();
    return row;
  }

  const photo = await asset("photo", "attendance_photo", 4);
  const selfie = await asset("selfie-doc", "attendance_photo", 4);
  await db.delete(employeeDocuments).where(and(eq(employeeDocuments.employeeId, employee.id), eq(employeeDocuments.kind, "certificate")));
  await db.insert(employeeDocuments).values({ employeeId: employee.id, assetId: selfie.id, kind: "certificate" });
  const visit = await asset("visit", "visit_attachment", 5);
  const leavePdf = await asset("leave", "employee_document", 4, { pdf: true });
  await db.insert(leaveRequests).values({ companyId: company.id, employeeId: employee.id, type: "permission", startDate: "2026-08-01", endDate: "2026-08-01", reason: "QA purge leave", attachmentAssetId: leavePdf.id });
  const ktp = await asset("ktp", "employee_document", 6);
  const proof = await asset("proof", "employee_document", 6);
  await db.insert(subscriptionOrders).values({ companyId: company.id, planId: plan.id, invoiceNumber: `QA-PURGE-${randomUUID()}`, amount: 1000, requestedBy: admin.id, proofAssetId: proof.id });
  const recent = await asset("recent", "attendance_photo", 1);
  const foreign = await asset("foreign", "attendance_photo", 4, { companyId: other.id });
  const gone = await asset("gone", "announcement_image", 4);
  await deletePrivateObject(gone.bucket, gone.objectKey);

  const kindsAll = ["attendance_photo", "visit_attachment", "announcement_image", "request_attachment"] as const;
  const before = await purgeableBreakdown(company.id, 3);
  check(before.request_attachment.files >= 1 && before.visit_attachment.files >= 1 && before.attendance_photo.files >= 1, "rincian menghitung foto absen, kunjungan, lampiran cuti", JSON.stringify(before));

  const overview = await storageOverview({ months: 3, kinds: [...kindsAll], companyId: company.id });
  check(overview.length === 1 && overview[0].companyId === company.id && overview[0].activeBytes > 0, "ringkasan storage per perusahaan", JSON.stringify(overview[0]));

  let rejected = false;
  try { await purgeCompanyFiles({ companyId: company.id, months: 4, kinds: [...kindsAll], actor }); } catch { rejected = true; }
  check(rejected, "batas umur selain 3/6/12 ditolak");

  const onlyPhotos = await purgeCompanyFiles({ companyId: company.id, months: 3, kinds: ["attendance_photo"], actor });
  const afterPhotos = await db.select().from(fileAssets).where(inArray(fileAssets.id, [photo.id, visit.id]));
  check(Boolean(afterPhotos.find((row) => row.id === photo.id)?.purgedAt) && !afterPhotos.find((row) => row.id === visit.id)?.purgedAt, "jenis 'Foto absen' saja tidak menyentuh lampiran kunjungan");
  check(onlyPhotos.failedCount === 0, "tanpa kegagalan", JSON.stringify(onlyPhotos));

  const all = await purgeCompanyFiles({ companyId: company.id, months: 3, kinds: [...kindsAll], actor });
  const rows = new Map((await db.select().from(fileAssets).where(like(fileAssets.objectKey, "qa-purge/%"))).map((row) => [row.id, row]));
  for (const [name, row] of [["foto absen", photo], ["kunjungan", visit], ["lampiran cuti", leavePdf], ["objek sudah hilang", gone]] as const) {
    check(Boolean(rows.get(row.id)?.purgedAt) && Boolean(rows.get(row.id)?.purgeId), `${name}: baris tetap ada dan ditandai`);
  }
  for (const [name, row] of [["foto absen", photo], ["kunjungan", visit], ["lampiran cuti", leavePdf]] as const) check(!(await exists(row.objectKey)), `${name}: objek dihapus dari storage`);
  for (const [name, row] of [["selfie/dokumen karyawan", selfie], ["KTP tak dirujuk", ktp], ["bukti bayar", proof], ["file 1 bulan", recent], ["perusahaan lain", foreign]] as const) {
    check(!rows.get(row.id)?.purgedAt && await exists(row.objectKey), `${name}: tidak tersentuh`);
  }
  check(all.failedCount === 0, "objek yang sudah hilang dihitung berhasil", JSON.stringify(all));
  const [leaveStill] = await db.select({ id: leaveRequests.attachmentAssetId }).from(leaveRequests).where(eq(leaveRequests.reason, "QA purge leave"));
  check(leaveStill?.id === leavePdf.id, "data cuti tetap merujuk lampirannya");

  const again = await purgeCompanyFiles({ companyId: company.id, months: 3, kinds: [...kindsAll], actor });
  check(again.fileCount === 0, "penghapusan kedua tidak memproses apa pun", JSON.stringify(again));
  const after = await purgeableBreakdown(company.id, 3);
  check(Object.values(after).every((item) => item.files === 0), "setelah hapus tidak ada sisa file lama", JSON.stringify(after));
  const [overviewAfter] = await storageOverview({ months: 3, kinds: [...kindsAll], companyId: company.id });
  check(overviewAfter.purgeableFiles === 0 && overviewAfter.lastPurgeAt !== null, "ringkasan memperbarui sisa & tanggal hapus terakhir");

  const purges = await db.select().from(filePurges).where(eq(filePurges.companyId, company.id));
  check(purges.length === 2, "riwayat tercatat per penghapusan (yang kosong tidak dicatat)", String(purges.length));

  // Notifications: admin sees the purge, an employee does not; an empty purge makes no item.
  const adminFeed = await notificationFeed({ companyId: company.id, userId: admin.id, role: "admin", isSuperAdmin: false }, { scope: "all" });
  const purgeItems = adminFeed.items.filter((item) => item.kind === "file_purge");
  check(purgeItems.length === 2, "admin menerima notifikasi untuk penghapusan yang berisi file", purgeItems.map((item) => `${item.title} | ${item.body}`).join(" || "));
  if (employeeMember) {
    const employeeFeed = await notificationFeed({ companyId: company.id, userId: employeeMember.id, role: "employee", isSuperAdmin: false }, { scope: "all" });
    check(!employeeFeed.items.some((item) => item.kind === "file_purge"), "karyawan tidak menerima notifikasi penghapusan");
  }

  // Storage failures: a file whose object cannot be removed stays unmarked; a whole failing batch stops the run.
  const failA = await asset("fail-a", "attendance_photo", 4);
  const failB = await asset("fail-b", "attendance_photo", 4);
  const partial = await purgeCompanyFiles({ companyId: company.id, months: 3, kinds: ["attendance_photo"], actor, deleteObject: async (bucket, key) => { if (key === failA.objectKey) throw new Error("storage down"); await deletePrivateObject(bucket, key); } });
  const [rowA] = await db.select().from(fileAssets).where(eq(fileAssets.id, failA.id));
  const [rowB] = await db.select().from(fileAssets).where(eq(fileAssets.id, failB.id));
  check(partial.failedCount === 1 && partial.fileCount === 1 && !rowA.purgedAt && !rowA.purgeId && Boolean(rowB.purgedAt), "file yang gagal dihapus tidak ditandai dan dihitung gagal", JSON.stringify(partial));
  check(await exists(failA.objectKey), "file yang gagal tetap ada di storage");
  for (let i = 0; i < 4; i++) await asset(`down-${i}`, "attendance_photo", 4);
  let calls = 0;
  const down = await purgeCompanyFiles({ companyId: company.id, months: 3, kinds: ["attendance_photo"], actor, batchSize: 2, deleteObject: async () => { calls++; throw new Error("storage down"); } });
  check(calls === 2 && down.fileCount === 0 && down.failedCount === 2, "storage mati: berhenti setelah satu batch gagal total", `${calls} panggilan, ${JSON.stringify(down)}`);
  const unmarked = await db.select({ id: fileAssets.id }).from(fileAssets).where(and(like(fileAssets.objectKey, "qa-purge/down-%"), isNotNull(fileAssets.purgedAt)));
  check(unmarked.length === 0, "storage mati: tidak ada file yang ditandai terhapus");
  const [downRow] = await db.select().from(filePurges).where(eq(filePurges.id, down.purgeId!));
  check(Boolean(downRow.finishedAt) && downRow.failedCount === 2, "riwayat ditutup walau gagal", JSON.stringify({ finishedAt: downRow.finishedAt, failed: downRow.failedCount }));
  const feedDown = await notificationFeed({ companyId: company.id, userId: admin.id, role: "admin", isSuperAdmin: false }, { scope: "all" });
  check(!feedDown.items.some((item) => item.id === `fp-${down.purgeId}`), "penghapusan tanpa file terhapus tidak memberi notifikasi");

  // One purge per company at a time: a second start while one is running is refused.
  const running = await startCompanyPurge({ companyId: company.id, months: 3, kinds: ["attendance_photo"], actor });
  let refused = "";
  try { await startCompanyPurge({ companyId: company.id, months: 3, kinds: ["attendance_photo"], actor }); } catch (error) { refused = (error as Error).message; }
  check(Boolean(running) && /masih berjalan/.test(refused), "penghapusan kedua saat masih berjalan ditolak", refused);
  const finished = await runCompanyPurge(running!.purgeId);
  check(finished.fileCount === 5 && finished.failedCount === 0, "penghapusan yang dimulai lalu dijalankan menghapus sisa file", JSON.stringify(finished));

  if (process.env.BASE_URL) {
    const login = await fetch(`${process.env.BASE_URL}/api/auth/sign-in/email`, { method: "POST", headers: { "content-type": "application/json", origin: process.env.BASE_URL }, body: JSON.stringify({ email: process.env.QA_SUPERADMIN_EMAIL, password: process.env.QA_SUPERADMIN_PASSWORD }) });
    const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    const image = await fetch(`${process.env.BASE_URL}/api/files/${photo.id}`, { headers: { cookie } });
    const bytes = new Uint8Array(await image.arrayBuffer());
    check(image.status === 200 && image.headers.get("x-file-purged") === "1" && image.headers.get("content-type") === "image/png" && bytes[1] === 0x50, "foto yang dihapus tampil sebagai gambar pengganti", String(image.status));
    const pdf = await fetch(`${process.env.BASE_URL}/api/files/${leavePdf.id}`, { headers: { cookie } });
    const body = await pdf.json().catch(() => ({}));
    check(pdf.status === 410 && /sudah dihapus/.test(body.message ?? ""), "PDF yang dihapus menjawab 410 dengan pesan", `${pdf.status} ${body.message}`);
    const live = await fetch(`${process.env.BASE_URL}/api/files/${recent.id}`, { headers: { cookie } });
    check(live.status === 200 && !live.headers.get("x-file-purged"), "file yang belum dihapus tetap terbuka", String(live.status));
  }

  console.log(`\n${passed} lulus, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(1); });
