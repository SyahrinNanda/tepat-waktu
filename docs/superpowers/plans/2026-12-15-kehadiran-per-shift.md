# Kehadiran per Shift Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Satu karyawan boleh punya beberapa kehadiran di satu tanggal, satu per shift, tanpa mengubah perilaku karyawan satu-shift dan tanpa mengubah API mobile.

**Architecture:** Indeks unik pindah ke `(employee_id, attendance_date, shift_id) NULLS NOT DISTINCT`. `attendance-service.ts` mendapat satu penentu "kehadiran yang sedang dikerjakan" (baris terbuka terbaru dalam jendela pulangnya) yang dipakai status, pencatatan, dan beranda. Pembaca lain menghitung hari per tanggal unik dan menampilkan baris per shift.

**Tech Stack:** Next.js 16, Drizzle ORM 0.45 / Postgres 17, tsx scripts untuk pengujian terhadap DB salinan `_qa`.

**Spec:** docs/superpowers/specs/2026-12-15-kehadiran-per-shift-design.md

## Global Constraints

- Karyawan yang jabatannya punya ≤1 shift hari itu: perilaku sama persis dengan sekarang.
- Respons `/api/attendance/me` (dipakai mobile) tetap: `attendance`, `nextAction`, `shifts`, `suggestedShiftId`, `attendanceDate`, `schedule`.
- `shifts` hanya berisi >1 opsi; tepat satu opsi tersisa → dipilih otomatis di server.
- Jendela masuk shift tambahan: jam masuk ± 120 menit, tidak melewati jam pulang shift.
- Jendela pulang: `overnightWindowEnd` yang sudah ada, berlaku untuk baris hari ini dan kemarin.
- Gaji: `daysWorked`/`lateDays` per baris (shift); `absentDays` per tanggal unik. Laporan: hadir/izin/alpa per tanggal unik.
- Tidak commit tanpa permintaan pengguna. Pengujian hanya di DB `_qa`.

## Review Focus

- Shift 3 pulang 01:30–03:45 sementara Shift 4 (01:00) belum dipakai → harus tetap **Pulang**.
- Karyawan satu-shift yang sudah lengkap hari ini → tetap "selesai", tidak ada baris kedua.
- Shift tambahan tersisa satu → server memilih otomatis, tidak error "Pilih shift".
- Admin menambah kehadiran manual shift kedua di Presensi Harian → baris baru, baris pertama utuh.
- Impor Excel untuk tanggal yang sudah punya satu baris → memperbarui baris itu (bukan duplikat).

---

### Task 1: Skema + migrasi
**Files:** Modify `db/schema.ts` (indeks attendances), Create `drizzle/0061_attendance_per_shift.sql`, Modify `drizzle/meta/_journal.json`.
- [ ] Ganti `uniqueIndex("attendance_employee_date_unique")` dengan `unique("attendance_employee_date_shift_unique").on(employeeId, attendanceDate, shiftId).nullsNotDistinct()`.
- [ ] SQL: `DROP INDEX IF EXISTS "attendance_employee_date_unique"`, `ALTER TABLE ... ADD CONSTRAINT ... UNIQUE NULLS NOT DISTINCT (...)` dijaga `IF NOT EXISTS` via DO-block; journal idx 61.
- [ ] Verifikasi: `npm run db:migrate` pada DB `_qa` sukses; `\d attendances` menunjukkan constraint baru.

### Task 2: Inti absen (`features/attendance/server/attendance-service.ts`)
**Produces:** `activeAttendance(executor, {companyId, employeeId, position, date, time})` → `{ row, date } | null` (baris terbuka terbaru, hari ini atau kemarin, dalam jendela pulang); `availableShifts(...)` → opsi shift tambahan.
- [ ] `getSelfAttendanceStatus`: aktif → check_out; tidak ada baris hari ini → perilaku lama; ada baris selesai + shift tersedia → check_in dengan `attendance: null`; selain itu selesai (baris terakhir).
- [ ] `recordAttendanceEvent`: check_out menutup `activeAttendance`; check_in menolak bila ada aktif, menentukan shift (pilihan / satu-satunya / tunggal), menyisipkan baris `(employee, date, shiftId)`; satu-shift + baris sudah ada → 409 seperti sekarang.
- [ ] `currentAttendance` memakai penentu yang sama.
- [ ] Tes di `scripts/test-overnight-shift.ts`: kasus ASMAR (Shift 4 14 Des lalu Shift 3 19:00 → baris kedua; 00:48 → pulang), Shift 3 pulang 01:45 dengan Shift 4 belum dipakai → check_out, karyawan satu-shift lengkap → null, satu shift tersisa → auto, semua tes lama tetap lulus.

### Task 3: Laporan & gaji
**Files:** `monthly-service.ts` (ringkasan + impor), `payslip-calculation.ts`, `employee-detail-page.tsx`, `app/dashboard/page.tsx`, `monitor-page.tsx`.
- [ ] Ringkasan bulanan: presensi/izin/alpa = ukuran set tanggal (hadir menang atas izin, izin atas alpa); nama shift = gabungan nama berbeda.
- [ ] Impor: cari baris tanggal itu; 0 → sisipkan, 1 → perbarui, >1 → galat baris "punya beberapa shift".
- [ ] Payslip: `absentDays` per tanggal tanpa baris hadir.
- [ ] Detail karyawan, beranda (hadir/terlambat hari ini = karyawan unik), monitor (hitungan hari/karyawan unik).
- [ ] Tes payslip & ringkasan: dua shift satu tanggal → hadir 1 hari, daysWorked 2.

### Task 4: Presensi Harian admin
**Files:** `admin-handler.ts`, `features/attendance/components/daily-attendance-manager.tsx`.
- [ ] Peta per `employeeId:attendanceId`; karyawan tanpa catatan tetap tampil sekali; label shift.
- [ ] Simpan: kirim `attendanceId` saat ubah; baru → cari `(employee, date, shiftId)`, bentrok → 409 jelas.

### Task 5: Tampilan & sisa
- [ ] Ekspor harian/riwayat/bulanan per karyawan: urut kedua jam masuk; API mobile riwayat tambah `shiftName`.
- [ ] Hapus jadwal kerja: pesan galat yang benar bila bentrok riwayat.
- [ ] Jalankan seluruh suite (overnight, attendance HTTP, isolation, payslip, payroll-period, import) di `_qa`; tsc + lint.
