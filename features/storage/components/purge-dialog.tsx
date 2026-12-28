"use client";

import { useActionState, useState } from "react";
import { AlertTriangle, LoaderCircle, Trash2, X } from "lucide-react";
import { ModalPortal } from "@/components/modal-portal";
import { purgeFilesAction, type PurgeActionState } from "@/app/superadmin/penyimpanan/actions";

type Props = { companyId: string; companyName: string; months: number; kinds: string[]; kindLabels: string[]; files: number; size: string; cutoffLabel: string };

/** "Hapus file lama" for one company: a summary and the company name typed as confirmation. */
export function PurgeDialog({ companyId, companyName, months, kinds, kindLabels, files, size, cutoffLabel }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [state, action, pending] = useActionState<PurgeActionState, FormData>(purgeFilesAction, {});
  const matches = typed.trim().replace(/\s+/g, " ").toLowerCase() === companyName.trim().replace(/\s+/g, " ").toLowerCase();
  const close = () => { if (!pending) { setOpen(false); setTyped(""); } };

  return <>
    <button className="btn btn-outline btn-sm" type="button" onClick={() => setOpen(true)}><Trash2 size={14} /> Hapus file lama</button>
    {state.ok && state.message && !open ? <small className="storage-result" role="status">{state.message}</small> : null}
    {open && <ModalPortal><div className="confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <form className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`purge-title-${companyId}`} action={action}>
        <input type="hidden" name="companyId" value={companyId} />
        <input type="hidden" name="months" value={months} />
        {kinds.map((kind) => <input key={kind} type="hidden" name="kinds" value={kind} />)}
        <header><div className="confirm-icon"><AlertTriangle size={22} /></div><button type="button" aria-label="Tutup" onClick={close}><X size={18} /></button></header>
        <div>
          <h2 id={`purge-title-${companyId}`}>Hapus file lama {companyName}?</h2>
          {state.ok ? <p role="status">{state.message}</p> : <>
            <p><strong>{files.toLocaleString("id-ID")} file ({size})</strong> yang diunggah sebelum <strong>{cutoffLabel}</strong> akan dihapus permanen dari penyimpanan: {kindLabels.join(", ")}.</p>
            <p>Data kehadiran, pengajuan, kunjungan, dan pengumuman tetap ada; fotonya diganti tulisan &quot;File sudah dihapus&quot;. Foto profil, KTP, sertifikat, selfie karyawan, dan bukti bayar tidak ikut dihapus. Admin perusahaan akan menerima notifikasi.</p>
            <div className="field"><label htmlFor={`purge-confirm-${companyId}`}>Ketik nama perusahaan untuk konfirmasi</label><input className="input" id={`purge-confirm-${companyId}`} name="confirmName" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={companyName} /></div>
          </>}
          {state.error && <div className="error-box deletion-dialog-error" role="alert">{state.error}</div>}
        </div>
        <footer>
          <button type="button" className="btn btn-outline" onClick={close} disabled={pending}>{state.ok ? "Tutup" : "Batal"}</button>
          {!state.ok && <button type="submit" className="btn btn-primary" disabled={pending || !matches}>{pending && <LoaderCircle size={15} className="spin" />} {pending ? "Menghapus..." : "Ya, hapus file"}</button>}
        </footer>
      </form>
    </div></ModalPortal>}
  </>;
}
