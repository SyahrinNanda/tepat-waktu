# Hapus File Lama (Super Admin) — Desain

Status: disetujui pengguna 2026-12-28 ("oke sesuai, silahkan kerjakan").

## Tujuan
Super admin bisa menghemat penyimpanan dengan menghapus **file fisik** (foto & dokumen) yang berumur lebih dari 3 bulan,
secara **manual** per perusahaan, sambil melihat pemakaian storage per perusahaan. Admin perusahaan diberi tahu lewat notifikasi.
Data di database (kehadiran, cuti, lembur, kunjungan, klaim, pengumuman) **tidak berubah**.

## Bukan tujuan
- Tidak ada penghapusan otomatis/terjadwal.
- Tidak ada email; notifikasi hanya di lonceng web dan daftar notifikasi aplikasi.
- Aplikasi mobile tidak perlu di-update.

## Yang boleh dihapus (berdasarkan pemakaian file, bukan hanya kategorinya)
| Jenis | Sumber |
|---|---|
| Foto absen | `file_assets.category = attendance_photo` |
| Lampiran kunjungan | `category = visit_attachment` |
| Gambar pengumuman | `category = announcement_image` |
| Lampiran cuti / lembur / klaim | aset yang dirujuk `leave_requests.attachment_asset_id`, `overtime_requests.attachment_asset_id`, `expense_claims.proof_asset_id` |

**Tidak pernah dihapus:** foto profil, selfie, KTP, sertifikat (`employee_documents`), bukti bayar langganan
(`subscription_orders.proof_asset_id`), dan file yang tidak dirujuk di mana pun. Aset yang ada di `employee_documents`
atau `subscription_orders` dikecualikan walau kategorinya masuk daftar di atas.

Umur dihitung dari tanggal upload (`file_assets.created_at`). Batas umur bisa dipilih 3, 6, atau 12 bulan (default 3; minimum 3).

## Perubahan database (hanya penanda, data lain tidak disentuh)
- Tabel baru `file_purges`: id, company_id, performed_by_name, performed_by_email, cutoff (timestamptz), months, kinds (text[]),
  file_count, byte_total (bigint), failed_count, created_at. Menjadi riwayat dan sumber notifikasi.
- `file_assets.purged_at` (timestamptz null) dan `file_assets.purge_id` (uuid null → file_purges, on delete set null).
  Baris `file_assets` tidak dihapus agar semua rujukan tetap utuh.

## Halaman Super Admin: "Penyimpanan File" (`/superadmin/penyimpanan`)
- Filter: perusahaan (cari nama), jenis file (centang), batas umur (3/6/12 bulan).
- Tabel per perusahaan: total storage aktif, jumlah file aktif, file lama yang bisa dihapus (jumlah + ukuran) untuk filter
  yang dipilih, penghapusan terakhir. Diurutkan dari storage terbesar.
- Saat satu perusahaan dipilih: rincian per jenis file dan riwayat penghapusan perusahaan itu.
- Tombol "Hapus file lama" per perusahaan → dialog ringkasan (jumlah file, ukuran, jenis, tanggal batas) dan wajib
  mengetik nama perusahaan untuk konfirmasi.

## Proses hapus
1. Buat baris `file_purges`.
2. Ambil aset yang memenuhi syarat secara bertahap (batch), hapus objeknya di object storage (beberapa sekaligus).
   Objek yang sudah tidak ada dianggap berhasil.
3. Aset yang objeknya berhasil dihapus ditandai `purged_at` + `purge_id`. Yang gagal tidak ditandai (tetap bisa dicoba lagi)
   dan dihitung di `failed_count`.
4. Catat di Log Aktivitas super admin (`storage.purge`).

## Setelah dihapus
- `/api/files/:id` untuk aset yang ditandai:
  - gambar → PNG pengganti bertuliskan "File sudah dihapus" (status 200, header `x-file-purged: 1`), jadi web dan
    aplikasi HP lama langsung menampilkan penggantinya;
  - PDF/lainnya → 410 dengan pesan "File ini sudah dihapus dari penyimpanan karena berumur lebih dari 3 bulan."
- Unduhan ZIP kunjungan melewati lampiran yang sudah dihapus.
- Notifikasi (sumber: `file_purges`, 30 hari terakhir) untuk admin/owner perusahaan:
  judul "File lama telah dihapus", isi jenis file + tanggal batas + jumlah & ukuran. Aplikasi lama menerima kind
  `announcement` (pemetaan legacy seperti `contract`).

## Pendekatan yang dipertimbangkan
- **Hapus baris `file_assets`**: ditolak — banyak rujukan `restrict`/`set null`, data akan berubah.
- **Penghapusan otomatis terjadwal**: ditolak oleh pengguna (harus manual).
- **Penanda di `file_assets` + riwayat `file_purges`** (dipilih): data tetap, aplikasi tahu file sudah dihapus, notifikasi
  dibangun dari riwayat seperti notifikasi lain.

## Diserahkan ke pembuat
Ukuran batch dan konkurensi hapus, tampilan detail tabel, gambar pengganti (dibuat sekali dan disimpan sebagai konstanta
base64 karena image Docker alpine tidak punya font).
