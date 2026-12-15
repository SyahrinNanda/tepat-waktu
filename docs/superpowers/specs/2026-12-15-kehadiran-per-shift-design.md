# Kehadiran per shift (bukan per tanggal) — desain

Tanggal: 15 Desember 2026. Status: disetujui.

## Latar belakang dan tujuan

Kehadiran saat ini dibatasi satu baris per karyawan per tanggal (`attendance_employee_date_unique` pada
`employee_id, attendance_date`). Perusahaan 24 jam dengan shift bergilir (contoh: PT. Berlian Megah Putra,
Operator: Shift 1 07–13, Shift 2 13–19, Shift 3 19–01, Shift 4 01–07) bisa masuk dua kali di satu tanggal.

Kasus nyata (ASMAR, 14–15 Des 2026): Shift 4 tanggal 14 (00:58–07:09) sudah lengkap, sehingga pukul 19:00 ia
tidak bisa absen masuk Shift 3 ("Kehadiran hari ini selesai"). Pukul 00:48 tanggal 15 ia mau absen pulang,
tapi karena tidak ada shift terbuka, absen itu tercatat sebagai masuk Shift 4.

Tujuan: satu karyawan boleh punya lebih dari satu kehadiran di satu tanggal, **satu per shift**.

Bukan tujuan: jadwal/roster per karyawan, menggabungkan dua shift jadi satu baris, mengubah aplikasi mobile.

Anti-tujuan (gagal walau "jalan"):
- karyawan satu-shift (sebagian besar perusahaan) melihat perilaku berbeda dari sekarang;
- karyawan Shift 3 yang biasa pulang 01:30–03:45 malah ditawari absen masuk Shift 4;
- hitungan hari hadir / alpa di penggajian bertambah karena satu tanggal punya dua baris.

## Pendekatan (dipilih pengguna: A)

- **A. Satu kehadiran per shift** (dipilih): unik pada `(employee_id, attendance_date, shift_id)`. Benar untuk
  semua pola rotasi; pekerjaan besar karena banyak tempat menganggap satu tanggal = satu baris.
- B. Shift yang mulai dini hari dicatat ke tanggal sebelumnya: kecil, tetapi laporan membingungkan dan rotasi
  Shift 3 → langsung Shift 4 tetap bentrok.

## Aturan

### Basis data
- Ganti indeks unik menjadi `(employee_id, attendance_date, shift_id)` dengan `NULLS NOT DISTINCT`
  (Postgres 15+; produksi 17.11, lokal 17.10), sehingga baris tanpa shift tetap satu per tanggal.
- Migrasi Drizzle baru (`drizzle/0061_…`). Data lama tetap sah (sudah unik per tanggal).

### Kapan boleh absen masuk lagi di tanggal yang sama
- Hanya bila jabatan punya **lebih dari satu shift** yang berlaku hari itu. Karyawan satu-shift tidak berubah.
- Shift yang ditawarkan = shift hari itu yang **belum dipakai** di tanggal itu **dan** jendela masuknya terbuka:
  mulai 2 jam sebelum sampai 2 jam sesudah jam masuk shift (tidak melewati jam pulangnya). (Absen masuk pertama di tanggal itu tetap
  seperti sekarang: semua shift hari itu ditawarkan.)
- Tidak ada shift seperti itu → status "Kehadiran hari ini selesai" seperti sekarang, dengan kartu shift terakhir.
- Tersisa tepat satu shift → dipilih otomatis (aplikasi mobile hanya menampilkan pemilih bila >1 shift).

### Absen pulang selalu didahulukan
- Bila ada kehadiran yang masih terbuka (sudah masuk, belum pulang) dan masih dalam jendela pulangnya, tombolnya
  adalah **Pulang**, bukan Masuk shift berikutnya. Jendela pulang = aturan yang sudah ada
  (`overnightWindowEnd`: jam pulang + 6 jam, ditutup 1 jam sebelum shift yang sama mulai lagi), kini juga untuk
  baris hari ini. Ini menjaga kebiasaan Shift 3 pulang lewat 01:00.
- Lupa absen pulang: setelah jendela itu lewat, baris dibiarkan terbuka (dihitung seperti lupa pulang sekarang)
  dan karyawan boleh masuk shift berikutnya.
- Absen pulang selalu menutup baris terbuka yang paling baru.

### Laporan dan penggajian
- Hari hadir / alpa / cuti dihitung per **tanggal unik**, bukan per baris.
- Menit kerja, terlambat, pulang awal, lembur dijumlah dari semua baris (per shift masing-masing).
- Daftar harian dan riwayat menampilkan satu baris per shift, dengan nama shift.
- Rincian per tempat menyusul dari pemetaan dampak (lihat bagian "Dampak").

### Aplikasi mobile
- Bentuk respons API tidak berubah (`attendance`, `nextAction`, `shifts`, `attendanceDate`), sehingga mobile
  tidak perlu diubah.

## Dampak (dari pemetaan kode)

Harus diubah:
- `attendance-service.ts`: status absen sendiri, `recordAttendanceEvent`, `currentAttendance` (aturan di atas).
- `monthly-service.ts` impor Excel: `onConflictDoUpdate` pada `(employeeId, attendanceDate)` akan gagal setelah
  indeks diganti → target baru `(employeeId, attendanceDate, shiftId)`; impor mengisi shift dari jadwal jabatan.
- `monthly-service.ts` ringkasan bulanan (halaman + ekspor): Jumlah Kehadiran, Izin/Cuti, Alpa per tanggal unik.
- `payslip-calculation.ts` (`buildPayslip`): `daysWorked` dan `lateDays` per shift (sudah begitu sekarang),
  `absentDays` per tanggal unik (lihat keputusan gaji di bawah); menit kerja/terlambat/lembur tetap per shift.
- `admin-handler.ts` + `daily-attendance-manager.tsx` (Presensi Harian): dikunci per karyawan saja → satu baris
  per karyawan per shift; tambah/ubah manual mencari baris berdasarkan id (ubah) atau karyawan+tanggal+shift (baru).
- `employee-detail-page.tsx`, `app/dashboard/page.tsx` (persentase hadir hari ini bisa >100%),
  `monitor-page.tsx`: hitung orang/tanggal unik, bukan baris.

Tampilan saja (tambah nama shift / urutan kedua): ekspor harian, riwayat, presensi bulanan per karyawan,
API mobile riwayat kehadiran (tambah `shiftName`, bentuk respons tetap).

Aman: detail harian per id, laporan 30 hari (jumlah catatan), notifikasi/pengingat (tidak membaca kehadiran).

Pengujian yang perlu disesuaikan: `test-overnight-shift.ts`, `test-attendance.mjs`, `test-tenant-isolation.mjs`, seed.

Catatan teknis: menghapus jadwal kerja mengosongkan `shift_id` (`on delete set null`); dengan dua baris di satu
tanggal itu bisa bentrok indeks unik. Penghapusan jadwal yang sudah punya riwayat kehadiran harus ditolak
(cek handler jadwal; tambahkan bila belum).

## Keputusan gaji (disetujui pengguna, 15 Des 2026)
- Per **shift**: upah harian, komponen gaji per hari (`daysWorked`), potongan terlambat per hari (`lateDays`).
  5 tanggal × 2 shift = 10.
- Per **tanggal**: jumlah hari hadir di laporan, alpa (`absentDays`), izin/cuti, potongan alpa. Tanggal yang
  punya setidaknya satu shift hadir tidak alpa.
- Menit kerja/terlambat/lembur: per shift, dijumlahkan.
- Dua shift berturut-turut: dicatat dua kali masuk/pulang (dua shift), atau sekali masuk/pulang (shift pertama +
  lembur) — keduanya sah, perusahaan yang menentukan.
- Pergantian shift berturut-turut tetap seperti ini (diputuskan pengguna, 15 Des 2026): tidak ada pulang otomatis
  saat masuk shift berikutnya, dan keterlambatan shift kedua tetap dihitung dari jam masuk jadwalnya. Data produksi
  menunjukkan dua shift berturut-turut selama ini dicatat sekali masuk/pulang.

## Diserahkan ke pembuat
- Bentuk teknis kueri "baris terbuka terbaru", nama fungsi, struktur pengujian.
