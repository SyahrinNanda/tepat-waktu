import type { Metadata, Route } from "next";
import Link from "next/link";
import { HardDrive } from "lucide-react";
import { DEFAULT_PURGE_MONTHS, formatBytes, isPurgeKind, PURGE_KIND_LABELS, PURGE_KINDS, PURGE_MONTHS, type PurgeKind } from "@/features/storage/purge-kinds";
import { purgeableBreakdown, purgeCutoff, purgeHistory, storageOverview } from "@/features/storage/server/file-purge";
import { PurgeDialog } from "@/features/storage/components/purge-dialog";
import { requireSuperAdmin } from "@/lib/superadmin";

export const metadata: Metadata = { title: "Penyimpanan File" };

type Search = { q?: string; company?: string; months?: string; kind?: string | string[] };

const dateLabel = (value: Date) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Makassar" }).format(value);
const dateTime = (value: Date) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Makassar" }).format(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  await requireSuperAdmin();
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const months = (PURGE_MONTHS as readonly number[]).includes(Number(params.months)) ? Number(params.months) : DEFAULT_PURGE_MONTHS;
  const requested = [params.kind ?? []].flat().filter(isPurgeKind);
  const kinds: PurgeKind[] = requested.length ? [...new Set(requested)] : [...PURGE_KINDS];
  const companyId = params.company && UUID.test(params.company) ? params.company : undefined;
  const now = new Date();
  const cutoff = purgeCutoff(months, now);

  const [rows, selected] = await Promise.all([
    storageOverview({ months, kinds, search: q }),
    companyId ? Promise.all([storageOverview({ months, kinds, companyId }), purgeableBreakdown(companyId, months), purgeHistory(companyId)]) : null,
  ]);
  const [detail] = selected?.[0] ?? [];
  const totals = rows.reduce((sum, row) => ({ bytes: sum.bytes + row.activeBytes, files: sum.files + row.activeFiles, oldBytes: sum.oldBytes + row.purgeableBytes, oldFiles: sum.oldFiles + row.purgeableFiles }), { bytes: 0, files: 0, oldBytes: 0, oldFiles: 0 });
  const link = (extra: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    if (q) query.set("q", q);
    if (months !== DEFAULT_PURGE_MONTHS) query.set("months", String(months));
    if (kinds.length !== PURGE_KINDS.length) kinds.forEach((kind) => query.append("kind", kind));
    for (const [key, value] of Object.entries(extra)) { if (value) query.set(key, value); else query.delete(key); }
    const text = query.toString();
    return `/superadmin/penyimpanan${text ? `?${text}` : ""}` as Route;
  };
  const kindLabels = kinds.map((kind) => PURGE_KIND_LABELS[kind]);
  const dialog = (row: { companyId: string; name: string; purgeableFiles: number; purgeableBytes: number }) => row.purgeableFiles > 0
    ? <PurgeDialog companyId={row.companyId} companyName={row.name} months={months} kinds={kinds} kindLabels={kindLabels} files={row.purgeableFiles} size={formatBytes(row.purgeableBytes)} cutoffLabel={dateLabel(cutoff)} />
    : <span className="retention-sub">Tidak ada file lama</span>;

  return <>
    <header className="product-page-header"><div><span className="breadcrumb">Super Admin / Penyimpanan File</span><h1>PENYIMPANAN FILE</h1><p>Pemakaian penyimpanan per perusahaan dan penghapusan manual foto serta dokumen lama. Yang dihapus hanya file-nya; data kehadiran, pengajuan, kunjungan, dan pengumuman tetap ada. Foto profil, KTP, sertifikat, selfie karyawan, dan bukti bayar tidak pernah dihapus.</p></div></header>

    <form className="module-card audit-filters storage-filters" action="/superadmin/penyimpanan">
      <label className="field"><span className="field-label">Cari perusahaan</span><input className="input" name="q" defaultValue={q} placeholder="Nama perusahaan" /></label>
      <label className="field"><span className="field-label">Umur file lebih dari</span><select className="input" name="months" defaultValue={String(months)}>{PURGE_MONTHS.map((value) => <option key={value} value={value}>{value} bulan</option>)}</select></label>
      <fieldset className="field storage-kinds"><legend className="field-label">Jenis file</legend>
        {PURGE_KINDS.map((kind) => <label key={kind} className="storage-kind"><input type="checkbox" name="kind" value={kind} defaultChecked={kinds.includes(kind)} /> {PURGE_KIND_LABELS[kind]}</label>)}
      </fieldset>
      {companyId ? <input type="hidden" name="company" value={companyId} /> : null}
      <div className="audit-filters-actions">
        <button className="btn btn-primary" type="submit">Terapkan</button>
        {q || companyId || months !== DEFAULT_PURGE_MONTHS || kinds.length !== PURGE_KINDS.length ? <Link className="btn btn-outline" href="/superadmin/penyimpanan">Reset</Link> : null}
      </div>
    </form>

    <p className="audit-summary">{rows.length.toLocaleString("id-ID")} perusahaan · {formatBytes(totals.bytes)} tersimpan ({totals.files.toLocaleString("id-ID")} file) · {formatBytes(totals.oldBytes)} file lama bisa dihapus ({totals.oldFiles.toLocaleString("id-ID")} file, diunggah sebelum {dateLabel(cutoff)})</p>

    {companyId && detail ? <section className="module-card storage-detail">
      <div className="storage-detail-head"><div><span className="field-label">Rincian perusahaan</span><h2>{detail.name}</h2><small className="retention-sub">{formatBytes(detail.activeBytes)} tersimpan · {detail.activeFiles.toLocaleString("id-ID")} file</small></div>
        <div className="storage-detail-actions">{dialog(detail)}<Link className="btn btn-outline btn-sm" href={link({ company: undefined })}>Tutup rincian</Link></div></div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Jenis file lama (lebih dari {months} bulan)</th><th>Jumlah</th><th>Ukuran</th></tr></thead>
        <tbody>{PURGE_KINDS.map((kind) => <tr key={kind}><td>{PURGE_KIND_LABELS[kind]}{kinds.includes(kind) ? "" : <small className="retention-sub">Tidak dipilih di filter</small>}</td><td>{selected![1][kind].files.toLocaleString("id-ID")}</td><td>{formatBytes(selected![1][kind].bytes)}</td></tr>)}</tbody>
      </table></div>
      <h3 className="storage-history-title">Riwayat penghapusan</h3>
      {selected![2].length ? <div className="table-wrap"><table className="table">
        <thead><tr><th>Waktu (WITA)</th><th>Oleh</th><th>Batas</th><th>Jenis</th><th>Hasil</th></tr></thead>
        <tbody>{selected![2].map((purge) => <tr key={purge.id}>
          <td className="audit-time">{dateTime(purge.createdAt)}</td>
          <td><strong>{purge.performedByName}</strong><small className="retention-sub">{purge.performedByEmail}</small></td>
          <td>Lebih dari {purge.months} bulan<small className="retention-sub">sebelum {dateLabel(purge.cutoff)}</small></td>
          <td className="storage-kinds-cell">{purge.kinds.length === PURGE_KINDS.length ? "Semua jenis" : purge.kinds.filter(isPurgeKind).map((kind) => PURGE_KIND_LABELS[kind]).join(", ")}</td>
          <td className="storage-result-cell">{purge.fileCount.toLocaleString("id-ID")} file · {formatBytes(purge.byteTotal)}{purge.failedCount ? <small className="retention-sub">{purge.failedCount} gagal, bisa dicoba lagi</small> : null}
            {!purge.finishedAt ? <small className="retention-sub">{now.getTime() - purge.createdAt.getTime() < 30 * 60_000 ? "Sedang berjalan…" : "Terhenti, bisa dicoba lagi"}</small> : null}</td>
        </tr>)}</tbody>
      </table></div> : <p className="retention-sub">Belum pernah ada penghapusan file untuk perusahaan ini.</p>}
    </section> : null}

    <section className="module-card industry-table">
      {rows.length ? <div className="table-wrap"><table className="table">
        <thead><tr><th>Perusahaan</th><th>Tersimpan</th><th>File lama bisa dihapus</th><th>Hapus terakhir</th><th aria-label="Aksi" /></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.companyId} className={row.companyId === companyId ? "is-selected" : undefined}>
          <td><Link className="retention-company-link" href={link({ company: row.companyId })}>{row.name}</Link></td>
          <td><strong>{formatBytes(row.activeBytes)}</strong><small className="retention-sub">{row.activeFiles.toLocaleString("id-ID")} file</small></td>
          <td>{row.purgeableFiles ? <><strong>{formatBytes(row.purgeableBytes)}</strong><small className="retention-sub">{row.purgeableFiles.toLocaleString("id-ID")} file</small></> : "—"}</td>
          <td className="audit-time">{row.lastPurgeAt ? dateTime(row.lastPurgeAt) : "—"}</td>
          <td className="retention-actions">{dialog(row)}</td>
        </tr>)}</tbody>
      </table></div> : <div className="empty-state"><HardDrive size={26} /><strong>Tidak ada perusahaan</strong><span>Belum ada file tersimpan yang cocok dengan filter ini.</span></div>}
    </section>
  </>;
}
