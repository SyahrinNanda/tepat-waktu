import Link from "next/link";
import type { Metadata } from "next";
import { Logotype } from "@/components/logo";
import "./privacy.css";

export const metadata: Metadata = {
  title: "Kebijakan Privasi",
  description: "Bagaimana TepatWaktu (web dan aplikasi Android Tepat Waktu) mengumpulkan, memakai, membagikan, dan melindungi data pengguna.",
};

/** Public page linked from the Google Play listing and from inside the app. Keep it in sync with what the app actually collects. */
/** WhatsApp contact: shown in local format, linked in international format (62 + number without the leading 0). */
const CONTACT_WHATSAPP = "0882-4239-8639";
const CONTACT_WHATSAPP_LINK = "https://wa.me/6288242398639";
const EFFECTIVE_DATE = "5 Desember 2026";

export default function PrivacyPolicyPage() {
  return (
    <main className="privacy-page">
      <article className="privacy-doc">
        <header className="privacy-head">
          <Logotype />
          <h1>Kebijakan Privasi</h1>
          <p className="privacy-meta">Berlaku sejak {EFFECTIVE_DATE}</p>
        </header>

        <p>
          Kebijakan ini menjelaskan data apa yang dikumpulkan oleh TepatWaktu, yaitu aplikasi web di <strong>tepat-waktu.id</strong> dan
          aplikasi Android <strong>Tepat Waktu</strong> (<code>com.tepatwaktu.mobile</code>), untuk apa data itu dipakai, kepada siapa
          dibagikan, dan hak Anda atas data tersebut.
        </p>
        <p>
          TepatWaktu adalah layanan kehadiran dan administrasi karyawan yang dipakai oleh perusahaan. Data karyawan diisi dan dikelola oleh
          perusahaan tempat Anda bekerja. Perusahaan itu yang menentukan data apa yang dicatat dan untuk apa; TepatWaktu memproses data
          tersebut atas nama perusahaan untuk menjalankan layanan.
        </p>

        <h2>1. Data yang kami kumpulkan</h2>
        <h3>Akun</h3>
        <ul>
          <li>Nama, alamat email, dan nomor telepon.</li>
          <li>Password, yang hanya disimpan dalam bentuk hash (tidak dapat dibaca siapa pun, termasuk kami).</li>
          <li>Riwayat masuk: waktu, alamat IP, dan jenis perangkat/browser, untuk keamanan akun.</li>
        </ul>
        <h3>Data karyawan (diisi oleh perusahaan)</h3>
        <ul>
          <li>Kode karyawan, jabatan, divisi, jenis kelamin, tanggal lahir, tanggal mulai kerja, alamat, dan jenis serta masa kontrak.</li>
          <li>NPWP dan nomor BPJS, bila diisi perusahaan.</li>
          <li>Dokumen: foto profil, foto KTP, dan sertifikat, bila diunggah perusahaan.</li>
          <li>Data penggajian: gaji pokok, tunjangan, potongan, dan slip gaji.</li>
        </ul>
        <h3>Kehadiran dan kunjungan</h3>
        <ul>
          <li>Waktu absen masuk dan pulang.</li>
          <li>Foto yang diambil langsung dari kamera saat absen atau saat mencatat kunjungan.</li>
          <li>Lokasi GPS (koordinat dan tingkat akurasi) pada saat Anda absen atau mencatat kunjungan, untuk memastikan Anda berada di lokasi kerja yang ditentukan perusahaan.</li>
          <li>Alamat IP dan jenis perangkat pada saat absen.</li>
        </ul>
        <h3>Pengajuan dan komunikasi</h3>
        <ul>
          <li>Pengajuan izin, cuti, dan lembur beserta lampirannya, serta keluhan yang Anda kirim.</li>
          <li>Token notifikasi perangkat, agar kami bisa mengirim pemberitahuan (misalnya pengingat absen atau status pengajuan).</li>
        </ul>
        <h3>Perusahaan pelanggan</h3>
        <ul>
          <li>Nama dan data perusahaan, serta riwayat langganan dan pembayaran. Pembayaran diproses oleh Midtrans; kami tidak menyimpan nomor kartu atau data rekening pembayaran.</li>
        </ul>

        <h2>2. Izin perangkat di aplikasi Android</h2>
        <ul>
          <li><strong>Kamera</strong>: hanya dipakai saat Anda mengambil foto absen, foto kunjungan, atau lampiran.</li>
          <li><strong>Lokasi</strong>: hanya dibaca saat aplikasi sedang Anda gunakan untuk absen atau mencatat kunjungan. Aplikasi <strong>tidak</strong> melacak lokasi di latar belakang.</li>
          <li><strong>Foto/galeri</strong>: hanya untuk memilih lampiran pengajuan yang Anda pilih sendiri.</li>
          <li><strong>Notifikasi</strong>: untuk menampilkan pemberitahuan. Anda dapat mematikannya kapan saja di pengaturan HP.</li>
        </ul>
        <p>Aplikasi tidak memakai mikrofon, tidak membaca kontak, dan tidak membaca file lain di perangkat Anda.</p>

        <h2>3. Untuk apa data dipakai</h2>
        <ul>
          <li>Mencatat dan memverifikasi kehadiran, termasuk memastikan absen dilakukan di lokasi kerja dan oleh orang yang bersangkutan.</li>
          <li>Menyusun jadwal, rekap kehadiran, lembur, cuti, laporan kunjungan, dan penggajian untuk perusahaan Anda.</li>
          <li>Mengirim email dan notifikasi terkait akun dan pekerjaan, misalnya undangan akun, reset password, dan pengingat absen.</li>
          <li>Menjaga keamanan layanan dan mencegah penyalahgunaan.</li>
        </ul>
        <p>Kami <strong>tidak menjual</strong> data Anda dan <strong>tidak memakai</strong> data Anda untuk iklan.</p>

        <h2>4. Kepada siapa data dibagikan</h2>
        <ul>
          <li><strong>Perusahaan tempat Anda bekerja</strong>: admin, HRD, dan atasan Anda dapat melihat data Anda sesuai peran masing-masing.</li>
          <li>
            <strong>Penyedia layanan</strong> yang membantu kami menjalankan TepatWaktu dan hanya memproses data untuk keperluan itu:
            penyedia server dan basis data, Cloudflare (penyimpanan file seperti foto dan dokumen), penyedia pengiriman email
            (Brevo, Mailjet, Mailtrap), Expo (pengiriman notifikasi ke HP), dan Midtrans (pembayaran langganan).
          </li>
          <li>Saat admin mencari alamat lokasi kerja di peta, teks pencarian dikirim ke layanan peta (TomTom, Geoapify, atau OpenStreetMap). Lokasi absen karyawan tidak dikirim ke layanan ini.</li>
          <li><strong>Pihak berwenang</strong>, hanya bila diwajibkan oleh hukum yang berlaku.</li>
        </ul>

        <h2>5. Keamanan</h2>
        <ul>
          <li>Seluruh komunikasi dengan server memakai koneksi terenkripsi (HTTPS).</li>
          <li>Foto dan dokumen disimpan secara privat dan hanya dapat dibuka oleh pengguna yang berhak.</li>
          <li>Data setiap perusahaan dipisahkan sehingga tidak dapat dilihat oleh perusahaan lain.</li>
        </ul>

        <h2>6. Berapa lama data disimpan</h2>
        <p>
          Data disimpan selama akun perusahaan Anda aktif dan selama dibutuhkan perusahaan untuk keperluan kepegawaian. Bila akun atau
          perusahaan dihapus, data terkait dihapus, kecuali yang wajib disimpan lebih lama menurut hukum (misalnya catatan transaksi pembayaran).
        </p>

        <h2>7. Hak Anda</h2>
        <p>Sesuai Undang-Undang No. 27 Tahun 2022 tentang Pelindungan Data Pribadi, Anda berhak:</p>
        <ul>
          <li>melihat data Anda, lewat aplikasi atau dengan meminta kepada admin perusahaan Anda;</li>
          <li>meminta perbaikan data yang salah kepada admin perusahaan Anda;</li>
          <li>meminta penghapusan akun lewat halaman <Link href="/penghapusan-akun">Penghapusan Akun</Link>;</li>
          <li>menarik izin kamera, lokasi, atau notifikasi kapan saja dari pengaturan HP. Tanpa izin kamera dan lokasi, fitur absen tidak dapat dipakai.</li>
        </ul>

        <h2>8. Anak-anak</h2>
        <p>TepatWaktu ditujukan untuk perusahaan dan karyawannya, dan tidak ditujukan untuk anak-anak di bawah 18 tahun.</p>

        <h2>9. Perubahan kebijakan</h2>
        <p>Bila kebijakan ini berubah, versi terbaru akan dimuat di halaman ini dengan tanggal berlaku yang baru.</p>

        <h2>10. Hubungi kami</h2>
        <p>
          Pertanyaan tentang privasi atau data Anda dapat dikirim lewat WhatsApp ke <a href={CONTACT_WHATSAPP_LINK} target="_blank" rel="noopener noreferrer">{CONTACT_WHATSAPP}</a>.
        </p>
      </article>
    </main>
  );
}
