"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { BellOff, CheckCheck, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { TablePagination, usePagination } from "@/components/table-pagination";
import { dismissNotificationsAction, markNotificationsReadAction, markNotificationsSeenAction } from "@/features/notifications/server/actions";
import type { NotificationItem } from "@/features/notifications/server/notifications";
import { ago, announceNotificationsChanged, notificationIcons, NOTIFICATIONS_CHANGED } from "./notification-meta";

const fullDate = (iso: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/**
 * Notifikasi page: read and unread notifications of the last 30 days. Opening one marks it read.
 * Admin and Super Admin can remove notifications from their own list (the source record is not deleted).
 */
export function NotificationList({ items, unread, canRemove }: { items: NotificationItem[]; unread: number; canRemove: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  // The bell, this page or another tab changed something: reload the list.
  useEffect(() => {
    const onChanged = () => router.refresh();
    window.addEventListener(NOTIFICATIONS_CHANGED, onChanged);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, onChanged);
  }, [router]);

  const shown = useMemo(() => (filter === "unread" ? items.filter((item) => !item.read) : items), [items, filter]);
  const pagination = usePagination(shown.length, 25);
  const pageItems = pagination.slice(shown);
  const listed = new Set(items.map((item) => item.id));
  const picked = selected.filter((id) => listed.has(id)); // drops ids that are no longer listed
  const allOnPage = pageItems.length > 0 && pageItems.every((item) => picked.includes(item.id));

  function run(task: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    start(async () => {
      setError("");
      const result = await task();
      if (!result.ok) { setError(result.error ?? "Notifikasi belum dapat diperbarui."); return; }
      after?.();
      announceNotificationsChanged();
    });
  }
  const remove = (targets: string[]) => run(() => dismissNotificationsAction(targets), () => {
    setConfirm(null);
    setSelected((current) => current.filter((id) => !targets.includes(id)));
  });
  const showFilter = (next: "all" | "unread") => { setFilter(next); pagination.setPage(1); };
  const togglePage = (checked: boolean) => setSelected((current) => checked
    ? [...new Set([...current, ...pageItems.map((item) => item.id)])]
    : current.filter((id) => !pageItems.some((item) => item.id === id)));

  return <section className="module-card notification-page">
    <div className="notification-page-toolbar">
      <div className="notification-page-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={filter === "all"} className={filter === "all" ? "active" : ""} onClick={() => showFilter("all")}>Semua <b>{items.length}</b></button>
        <button type="button" role="tab" aria-selected={filter === "unread"} className={filter === "unread" ? "active" : ""} onClick={() => showFilter("unread")}>Belum dibaca <b>{unread}</b></button>
      </div>
      <div className="notification-page-actions">
        <button type="button" className="btn btn-outline btn-compact" disabled={busy || !unread} onClick={() => run(() => markNotificationsSeenAction())}><CheckCheck size={15}/> Tandai semua dibaca</button>
        {canRemove && <button type="button" className="btn btn-danger btn-compact" disabled={busy || !picked.length} onClick={() => setConfirm(picked)}><Trash2 size={15}/> Hapus{picked.length ? ` (${picked.length})` : ""}</button>}
      </div>
    </div>
    {error && <div className="announcement-inline-error" role="alert">{error}</div>}
    {shown.length ? <>
      {canRemove && <label className="notification-page-select-all"><input type="checkbox" checked={allOnPage} onChange={(event) => togglePage(event.target.checked)}/> Pilih semua di halaman ini</label>}
      <ul className="notification-page-list">{pageItems.map((item) => {
        const Icon = notificationIcons[item.kind];
        return <li key={item.id} className={item.read ? "is-read" : "is-unread"}>
          {canRemove && <input type="checkbox" aria-label={`Pilih ${item.title}`} checked={picked.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))}/>}
          <span className="notification-page-icon"><Icon size={17}/></span>
          <Link href={item.href as Route} onClick={() => { if (!item.read) void markNotificationsReadAction([item.id]).then(announceNotificationsChanged).catch(() => undefined); }}>
            <strong>{item.title}</strong><small>{item.body}</small><em>{ago(item.at)} · {fullDate(item.at)}</em>
          </Link>
          {!item.read && <span className="notification-page-dot" title="Belum dibaca" aria-label="Belum dibaca"/>}
          {canRemove && <button type="button" className="notification-page-remove" aria-label={`Hapus ${item.title}`} disabled={busy} onClick={() => setConfirm([item.id])}><Trash2 size={15}/></button>}
        </li>;
      })}</ul>
      <TablePagination pagination={pagination} total={shown.length} unit="notifikasi" label="Halaman notifikasi"/>
    </> : <div className="notification-page-empty"><BellOff size={30}/><strong>{filter === "unread" ? "Semua notifikasi sudah dibaca" : "Belum ada notifikasi"}</strong><span>Notifikasi 30 hari terakhir tampil di sini.</span></div>}
    <ConfirmDialog open={Boolean(confirm)} title="Hapus Notifikasi?" busy={busy}
      message={`${confirm?.length ?? 0} notifikasi akan dihapus dari daftar Anda. Data aslinya (pengumuman, pengajuan, keluhan, kontrak) tidak ikut terhapus.`}
      onCancel={() => setConfirm(null)} onConfirm={() => remove(confirm ?? [])}/>
  </section>;
}
