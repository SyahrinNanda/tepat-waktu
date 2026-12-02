"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { CheckCircle2, Download, FileSpreadsheet, UploadCloud, X } from "lucide-react";
import { MAX_IMPORT_ROWS, type ImportError } from "@/features/employees/employee-import-rules";

type Result = { ok: true; imported: number; accounts: { invited: number; notSent: number } | null } | { ok: false; message: string; errors: ImportError[] };
const TEMPLATE_URL = "/api/employees/import";

/**
 * "Import Excel" on Daftar Karyawan: download the template (mandatory columns only), upload it filled in.
 * All or nothing: when any row is wrong nothing is imported and every error is listed by row and column.
 */
export function EmployeeImportButton() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-outline employee-import-button" onClick={() => setOpen(true)}><FileSpreadsheet size={17}/> Import Excel</button>
    {/* Portal: the button sits inside the list's filter form, and forms cannot be nested. */}
    {open && createPortal(<ImportDialog onClose={() => setOpen(false)}/>, document.body)}
  </>;
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    try {
      const response = await fetch(TEMPLATE_URL, { method: "POST", body: new FormData(event.currentTarget) });
      const body = await response.json().catch(() => null) as Result | null;
      setResult(body ?? { ok: false, message: "Import belum dapat diproses. Coba lagi.", errors: [] });
      if (body?.ok) router.refresh();
    } catch {
      setResult({ ok: false, message: "Koneksi terputus. Periksa jaringan lalu coba lagi.", errors: [] });
    } finally {
      setPending(false);
    }
  }
  const close = () => { if (!pending) onClose(); };

  return <div className="standard-modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="standard-modal-card employee-import-modal" role="dialog" aria-modal="true" aria-labelledby="employee-import-title">
      <header className="standard-modal-header"><div><h2 id="employee-import-title">Import Data Karyawan</h2><p>Tambah banyak karyawan baru sekaligus dari file Excel.</p></div><button type="button" className="icon-button" onClick={close} aria-label="Tutup" disabled={pending}><X size={18}/></button></header>
      {result?.ok ? <>
        <div className="standard-modal-body">
          <div className="employee-import-success" role="status"><CheckCircle2 size={22}/><div>
            <strong>{result.imported} karyawan berhasil diimpor.</strong>
            {result.accounts && <span>Akun login dibuat dan undangan terkirim ke {result.accounts.invited} karyawan{result.accounts.notSent ? `; ${result.accounts.notSent} belum terkirim (kirim ulang dari halaman detail karyawan)` : ""}.</span>}
          </div></div>
        </div>
        <footer className="standard-modal-footer"><button type="button" className="btn btn-primary btn-compact" onClick={onClose}>Selesai</button></footer>
      </> : <form onSubmit={submit}>
        <div className="standard-modal-body employee-import-body">
          <ol className="employee-import-steps">
            <li><strong>Unduh template.</strong> Kolomnya hanya data wajib: Nama, Email, Tanggal Lahir, Jenis Kelamin, Tanggal Mulai Kerja, Jabatan, Divisi, Tipe Kontrak, dan Lokasi Absen. Pilihan Jabatan, Divisi, dan Lokasi mengikuti Master Data perusahaan.
              <a className="btn btn-outline btn-compact" href={TEMPLATE_URL} download><Download size={15}/> Unduh Template</a></li>
            <li><strong>Isi data</strong> mulai baris 2 (maksimal {MAX_IMPORT_ROWS} karyawan). Email tidak boleh sama dengan karyawan yang sudah ada atau baris lain.</li>
            <li><strong>Upload file.</strong> Jika ada satu saja kesalahan, <b>tidak ada data yang diimpor</b>, dan setiap kesalahan ditampilkan lengkap dengan baris dan kolomnya.</li>
          </ol>
          <input ref={input} type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(event) => { setFileName(event.target.files?.[0]?.name ?? ""); setResult(null); }}/>
          <button type="button" className="employee-import-drop" onClick={() => input.current?.click()} disabled={pending}><UploadCloud size={26}/><span>{fileName || "Pilih file Excel (.xlsx)"}</span><b>{fileName ? "Ganti File" : "Cari File"}</b></button>
          <label className="employee-account-choice">
            <input type="checkbox" name="createAccount"/>
            <span><strong>Buat akun login &amp; kirim undangan email</strong><small>Setiap karyawan menerima email untuk membuat password sendiri. Biarkan kosong bila akun akan dibuat nanti dari halaman detail karyawan.</small></span>
          </label>
          {result && !result.ok && <div className="employee-import-errors" role="alert">
            <p>{result.message}</p>
            {result.errors.length > 0 && <div className="table-scroll"><table><thead><tr><th>Baris</th><th>Kolom</th><th>Isian</th><th>Kesalahan</th></tr></thead><tbody>
              {result.errors.map((error, index) => <tr key={index}><td>{error.row || "–"}</td><td>{error.column}</td><td>{error.field}</td><td>{error.message}</td></tr>)}
            </tbody></table></div>}
          </div>}
        </div>
        <footer className="standard-modal-footer"><button type="button" className="btn btn-outline btn-compact" onClick={close} disabled={pending}>Batal</button><button className="btn btn-primary btn-compact" disabled={pending || !fileName}><UploadCloud size={15}/> {pending ? "Mengimpor..." : "Import"}</button></footer>
      </form>}
    </section>
  </div>;
}
