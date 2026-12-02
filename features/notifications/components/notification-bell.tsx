"use client";

import Link from "next/link";
import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlarmClock, Bell, CheckCheck } from "lucide-react";
import { hasSubscriptionAlert, subscriptionAlertCopy, type SubscriptionAlertInput } from "@/features/subscriptions/components/subscription-alerts";
import { loadNotificationsAction, markNotificationsReadAction, markNotificationsSeenAction } from "@/features/notifications/server/actions";
import type { NotificationItem } from "@/features/notifications/server/notifications";
import { ago, announceNotificationsChanged, notificationIcons, NOTIFICATIONS_CHANGED } from "./notification-meta";

const POLL_MS = 60_000;

/**
 * Topbar bell: the subscription warning (when any) plus the user's UNREAD notifications. Opening an item
 * marks it read and it leaves the bell; "Tandai semua dibaca" clears the bell; the full list (read ones
 * too) is on /dashboard/notifikasi. Refreshed on every page change, every minute and when the tab regains focus.
 */
export function NotificationBell({ subscription, canRenew }: { subscription?: SubscriptionAlertInput; canRenew: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const feed = await loadNotificationsAction();
      setItems(feed.items);
      setUnread(feed.unread);
    } catch { /* keep the last list */ }
  }, []);

  // Fetching from the server on every page change (the state is set after the response arrives).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refresh(); }, [refresh, pathname]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, POLL_MS);
    const onFocus = () => void refresh();
    const onChanged = () => void refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener(NOTIFICATIONS_CHANGED, onChanged);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", onFocus); window.removeEventListener(NOTIFICATIONS_CHANGED, onChanged); };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  function toggle() {
    setOpen(!open);
    if (!open) void refresh();
  }
  /** Opening an item: it is read, so it leaves the bell right away. */
  function openItem(item: NotificationItem) {
    setOpen(false);
    setItems((current) => current.filter((entry) => entry.id !== item.id));
    setUnread((count) => Math.max(0, count - 1));
    void markNotificationsReadAction([item.id]).then(announceNotificationsChanged).catch(() => undefined);
  }
  function readAll() {
    setItems([]);
    setUnread(0);
    void markNotificationsSeenAction().then(announceNotificationsChanged).catch(() => undefined);
  }

  const alert = subscription && hasSubscriptionAlert(subscription) ? subscriptionAlertCopy(subscription, canRenew) : null;
  const badge = unread + (alert ? 1 : 0);
  return <div className="notification-wrap" ref={ref}>
    <button className="icon-button notification-button" type="button" aria-label={badge ? `Notifikasi (${badge} baru)` : "Notifikasi"} aria-expanded={open} onClick={toggle}>
      <Bell size={19} />
      {badge ? <b className="notification-count">{badge > 9 ? "9+" : badge}</b> : null}
    </button>
    {open ? <div className="notification-panel" role="dialog" aria-label="Notifikasi">
      <div className="notification-panel-head">
        <strong className="notification-panel-title">Notifikasi{unread ? ` (${unread})` : ""}</strong>
        {items.length ? <button type="button" className="notification-read-all" onClick={readAll}><CheckCheck size={14}/> Tandai semua dibaca</button> : null}
      </div>
      <div className="notification-list">
        {alert ? <div className={`notification-item ${alert.tone}`}><AlarmClock size={16} /><span><b>{alert.title}</b><small>{alert.body}</small>{canRenew ? <Link href="/dashboard/langganan" onClick={() => setOpen(false)}>Buka Langganan</Link> : null}</span></div> : null}
        {items.map((item) => {
          const Icon = notificationIcons[item.kind];
          return <Link key={item.id} href={item.href as Route} className="notification-item notification-link fresh" onClick={() => openItem(item)}>
            <Icon size={16} />
            <span><b>{item.title}</b><small>{item.body}</small><em>{ago(item.at)}</em></span>
          </Link>;
        })}
        {!alert && !items.length ? <p className="notification-empty">Tidak ada notifikasi baru.</p> : null}
      </div>
      <Link className="notification-see-all" href={"/dashboard/notifikasi" as Route} onClick={() => setOpen(false)}>Lihat semua notifikasi</Link>
    </div> : null}
  </div>;
}
