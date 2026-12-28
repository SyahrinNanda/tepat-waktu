# Hapus File Lama (Super Admin) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Super admin manually deletes stored photo/document objects older than N (≥3) months per company, sees storage per company, and company admins get a notification; database records stay.

**Architecture:** Penanda `purged_at`/`purge_id` di `file_assets` + tabel riwayat `file_purges`. Satu modul server (`features/storage/server/file-purge.ts`) memegang aturan kelayakan (SQL), ringkasan per perusahaan, dan proses hapus. Halaman super admin memakai modul itu; `/api/files/:id`, ZIP kunjungan, dan notifikasi membaca penanda.

**Tech Stack:** Next.js 16 (server components + server actions), Drizzle 0.45 / Postgres 17, AWS SDK S3 (SeaweedFS lokal), sharp (sekali, untuk membuat PNG pengganti).

**Spec:** `docs/superpowers/specs/2026-12-28-hapus-file-lama-design.md`

## Global Constraints
- Jangan commit/push tanpa diminta. Migrasi ditulis tangan di `drizzle/0062_file_purge.sql` + entri `_journal.json`.
- Tidak ada penghapusan otomatis; tidak ada email.
- Batas umur: 3, 6, atau 12 bulan; default 3; nilai lain ditolak.
- Dikecualikan selalu: aset di `employee_documents`, aset di `subscription_orders.proof_asset_id`, aset tak dirujuk (kategori `employee_document` tanpa rujukan cuti/lembur/klaim).
- Teks UI Bahasa Indonesia. Aplikasi mobile tidak diubah.

## Review Focus
- Aset `attendance_photo` yang juga ada di `employee_documents` (mis. selfie) → tidak boleh terhapus.
- Objek sudah hilang di storage (NoSuchKey / 404) → dianggap berhasil, aset tetap ditandai.
- Penghapusan diulang untuk perusahaan yang sama → hanya aset yang belum ditandai yang diproses; riwayat baru dengan 0 file tidak membuat notifikasi.
- Perusahaan lain tidak tersentuh (filter `company_id` di setiap query).
- Aset yang ditandai lalu dibuka: gambar → PNG pengganti 200; PDF → 410 berpesan.

---

### Task 1: Skema + migrasi
**Files:** Modify `db/schema.ts`, `drizzle/meta/_journal.json`; Create `drizzle/0062_file_purge.sql`.
- [ ] Tambah `filePurges` (`file_purges`): id uuid pk, companyId (cascade), performedByName text, performedByEmail text, months integer, cutoff timestamptz, kinds text[], fileCount integer default 0, byteTotal bigint(mode number) default 0, failedCount integer default 0, createdAt; index (company_id, created_at).
- [ ] Tambah ke `fileAssets`: `purgedAt` timestamptz null, `purgeId` uuid null → file_purges on delete set null.
- [ ] SQL migrasi idempoten (CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS); jalankan `npm run db:migrate` di DB QA → sukses.

### Task 2: Modul aturan & proses hapus
**Files:** Create `features/storage/server/file-purge.ts`, `features/storage/purge-kinds.ts`; Modify `lib/object-storage.ts`, `lib/audit.ts`; Test `scripts/test-file-purge.ts`.

**Interfaces (Produces):**
- `PURGE_KINDS = ["attendance_photo","visit_attachment","announcement_image","request_attachment"] as const`, `type PurgeKind`, `PURGE_KIND_LABELS: Record<PurgeKind,string>` ("Foto absen","Lampiran kunjungan","Gambar pengumuman","Lampiran cuti/lembur/klaim"), `PURGE_MONTHS = [3,6,12]` — di `purge-kinds.ts` (aman untuk klien).
- `purgeCutoff(months: number, now?: Date): Date`
- `storageOverview(input: { months: number; kinds: PurgeKind[]; companyId?: string; search?: string }): Promise<{ companyId; name; activeBytes; activeFiles; purgeableFiles; purgeableBytes; lastPurgeAt: Date|null }[]>` urut activeBytes desc.
- `purgeableBreakdown(companyId: string, months: number): Promise<Record<PurgeKind, { files: number; bytes: number }>>`
- `purgeCompanyFiles(input: { companyId: string; months: number; kinds: PurgeKind[]; actor: { user: { id; name; email } }; now?: Date }): Promise<{ purgeId: string; fileCount: number; byteTotal: number; failedCount: number }>`
- `deletePrivateObject` tidak melempar untuk objek yang tidak ada (`NoSuchKey`/`NotFound`).
- Audit action `"storage.purge": "Hapus file lama perusahaan"`.

- [ ] Tulis `scripts/test-file-purge.ts` (guard `_qa`, pola PASS/FAIL seperti `test-overnight-shift.ts`) yang menyiapkan di perusahaan "Nusantara Kreatif" aset uji (`object_key` berawalan `qa-purge/`, objek di-put sungguhan) dengan `created_at` 4 bulan lalu: foto absen, foto absen yang juga di `employee_documents`, lampiran kunjungan, lampiran cuti (dirujuk `leave_requests`), dokumen KTP, bukti bayar, file tak dirujuk, satu foto absen 1 bulan lalu; dan satu foto absen 4 bulan lalu di perusahaan lain. Asersi:
  - breakdown sebelum hapus menghitung tepat 1 foto absen, 1 kunjungan, 1 lampiran cuti (selfie/KTP/bukti bayar/tak dirujuk/1-bulan tidak terhitung);
  - `purgeCompanyFiles(kinds semua, months 3)` → fileCount 3, failedCount 0; objeknya hilang dari storage; baris `file_assets` masih ada dengan `purged_at` terisi; aset dikecualikan tetap `purged_at` null dan objeknya masih ada; aset perusahaan lain tidak berubah;
  - panggilan kedua → fileCount 0;
  - `kinds: ["attendance_photo"]` hanya menyentuh foto absen;
  - objek yang sudah hilang sebelum hapus tetap ditandai (failedCount 0);
  - `months: 4` ditolak (throw).
- [ ] Jalankan di QA → FAIL (modul belum ada).
- [ ] Implementasi. Kelayakan sebagai satu kondisi SQL bersama: `company_id = X AND purged_at IS NULL AND created_at < cutoff AND id NOT IN employee_documents.asset_id AND id NOT IN subscription_orders.proof_asset_id AND (category IN dipilih OR (request_attachment dipilih AND id IN rujukan cuti/lembur/klaim))`. Proses: insert `file_purges`, loop batch 200 (urut created_at, id), hapus objek dengan konkurensi 8, tandai yang berhasil, update total; audit.
- [ ] Jalankan di QA → semua PASS.

### Task 3: Penyajian file yang sudah dihapus
**Files:** Create `features/storage/purged-placeholder.ts` (konstanta base64 PNG ±480×320 bertuliskan "File sudah dihapus" + "Berumur lebih dari 3 bulan", dibuat sekali lokal dengan sharp); Modify `app/api/files/[id]/route.ts`, `features/visits/server/visit-service.ts`.
- [ ] Route: setelah cek akses, jika `asset.purgedAt` → gambar (`contentType` image/*): 200 PNG pengganti, `x-file-purged: 1`, `cache-control: private, max-age=3600`; selain itu 410 `{ message: "File ini sudah dihapus dari penyimpanan karena berumur lebih dari 3 bulan." }`.
- [ ] ZIP kunjungan: lewati lampiran dengan `purgedAt` terisi.
- [ ] Tambah ke `test-file-purge.ts` (HTTP opsional bila `BASE_URL` diset): unduh aset gambar yang ditandai → 200 + `x-file-purged`; PDF → 410.

### Task 4: Notifikasi
**Files:** Modify `features/notifications/server/notifications.ts`, `features/notifications/components/notification-meta.ts`, `app/api/mobile/notifications/route.ts`.
- [ ] `NotificationKind` += `"file_purge"`; sumber `file_purges` 30 hari terakhir, `file_count > 0`, hanya role admin/owner (dan super admin yang masuk perusahaan). Item: id `fp-<id>`, judul "File lama telah dihapus", isi `"<jenis> sebelum <tgl cutoff> · <n> file (<ukuran>)"`, href `/dashboard`.
- [ ] Ikon web (mis. `HardDrive`); mobile legacy map `file_purge → "announcement"`.
- [ ] Tambah ke tes: setelah purge, `notificationFeed` admin berisi `fp-…`; untuk role `employee` tidak.

### Task 5: Halaman Super Admin
**Files:** Create `app/superadmin/penyimpanan/page.tsx`, `app/superadmin/penyimpanan/actions.ts`, `features/storage/components/purge-dialog.tsx`; Modify `components/superadmin-shell.tsx` (menu "Penyimpanan File", ikon `HardDrive`, setelah "Semua Perusahaan").
- [ ] Page (searchParams `q`, `company`, `months`, `kinds`): filter form GET; tabel per perusahaan dari `storageOverview`; bila `company` dipilih tampilkan `purgeableBreakdown` + 10 riwayat terakhir `file_purges`. Ukuran pakai format KB/MB/GB.
- [ ] Action `purgeFilesAction(prev, form)` — `requireSuperAdmin`, validasi zod (companyId uuid, months ∈ PURGE_MONTHS, kinds ⊆ PURGE_KINDS non-kosong, `confirmName` sama dengan nama perusahaan, abaikan besar-kecil & spasi tepi), panggil `purgeCompanyFiles`, `revalidatePath("/superadmin/penyimpanan")`, pesan hasil.
- [ ] Dialog: ringkasan (file, ukuran, jenis, tanggal batas), input ketik nama perusahaan, tombol nonaktif sampai cocok; pola seperti `deletion-request-actions.tsx`.
- [ ] Verifikasi: `npx tsc --noEmit`, `npx eslint`, build, buka halaman di QA (port 3100) dan jalankan satu hapus sungguhan pada data uji; cek lonceng admin dan foto pengganti.

### Task 6: Regresi
- [ ] Di QA: `test-file-purge.ts`, `test-overnight-shift.ts`, `test:attendance`, `test:isolation`, `test-notification-rules.ts` → semua PASS. Bersihkan QA DB, port, objek `qa-purge/`.
