"use client";

import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { AlertTriangle, Eye, EyeOff, Trash2, X } from "lucide-react";
import { deleteCompanyAction } from "@/app/superadmin/perusahaan/actions";

type Summary = { employees: number; attendances: number; files: number; orders: number; accounts: number };
const number = (value: number) => value.toLocaleString("id-ID");

/** Danger zone on the Super Admin company page: delete the company and all its data, after the Super Admin's password. */
export function CompanyDeleteCard({ companyId, companyName, summary }: { companyId: string; companyName: string; summary: Summary }) {
  const [open, setOpen] = useState(false);
  return <section className="module-card detail-action-card company-danger-card">
    <span className="eyebrow">Zona berbahaya</span>
    <h2>Hapus Perusahaan</h2>
    <p>Menghapus <strong>{companyName}</strong> beserta seluruh datanya secara permanen. Tindakan ini tidak dapat dibatalkan.</p>
    <button type="button" className="btn btn-danger btn-block" onClick={() => setOpen(true)}><Trash2 size={15}/> Hapus Perusahaan</button>
    {open && createPortal(<DeleteDialog companyId={companyId} companyName={companyName} summary={summary} onClose={() => setOpen(false)}/>, document.body)}
  </section>;
}

function DeleteDialog({ companyId, companyName, summary, onClose }: { companyId: string; companyName: string; summary: Summary; onClose: () => void }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const close = () => { if (!pending) onClose(); };

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    start(async () => {
      const result = await deleteCompanyAction({ companyId, password });
      if (!result.ok) { setError(result.error); setPassword(""); return; }
      router.replace(`/superadmin/perusahaan?dihapus=${encodeURIComponent(result.name)}` as Route);
      router.refresh();
    });
  }

  return <div className="standard-modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="standard-modal-card company-delete-modal" role="alertdialog" aria-modal="true" aria-labelledby="company-delete-title" aria-describedby="company-delete-warning">
      <header className="standard-modal-header"><div><h2 id="company-delete-title">Hapus Perusahaan {companyName}?</h2><p>Tindakan permanen, tidak dapat dibatalkan.</p></div><button type="button" className="icon-button" onClick={close} aria-label="Tutup" disabled={pending}><X size={18}/></button></header>
      <form onSubmit={submit}>
        <div className="standard-modal-body company-delete-body">
          <div className="company-delete-warning" id="company-delete-warning"><AlertTriangle size={22}/><div>
            <strong>Seluruh data perusahaan ini akan dihapus permanen:</strong>
            <ul>
              <li>{number(summary.employees)} karyawan beserta dokumen, kontrak, gaji, dan slip gaji</li>
              <li>{number(summary.attendances)} data kehadiran, serta izin/cuti, lembur, kunjungan, keluhan, dan pengumuman</li>
              <li>{number(summary.accounts)} akun login anggota perusahaan (tidak bisa login lagi)</li>
              <li>{number(summary.orders)} riwayat langganan/pembayaran beserta log pembayarannya</li>
              <li>{number(summary.files)} file yang diupload (foto, dokumen, lampiran)</li>
              <li>Master data, pengaturan, dan notifikasi perusahaan</li>
            </ul>
            <span>Yang tersisa hanya catatan di Log Aktivitas Super Admin (nama perusahaan, siapa yang menghapus, dan kapan).</span>
          </div></div>
          <label className="field"><span className="field-label">Password akun Super Admin Anda *</span>
            <span className="company-delete-password">
              <input className="input" type={show ? "text" : "password"} name="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Masukkan password untuk konfirmasi" disabled={pending} autoFocus/>
              <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Sembunyikan password" : "Tampilkan password"}>{show ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
            </span>
          </label>
          {error && <div className="announcement-inline-error" role="alert">{error}</div>}
        </div>
        <footer className="standard-modal-footer">
          <button type="button" className="btn btn-outline btn-compact" onClick={close} disabled={pending}>Batal</button>
          <button className="btn btn-danger btn-compact" disabled={pending || !password}><Trash2 size={15}/> {pending ? "Menghapus seluruh data..." : "Hapus Permanen"}</button>
        </footer>
      </form>
    </section>
  </div>;
}
