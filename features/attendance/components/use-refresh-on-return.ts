"use client";

import { useEffect, useRef } from "react";

/**
 * Re-runs `refresh` when the page comes back into view (tab switched back, phone unlocked, browser
 * reopened) and every few minutes while it is visible. An attendance screen left open after a
 * night-shift check-out at 01:00 would otherwise still say "Kehadiran lengkap" at the next evening's
 * check-in time.
 */
export function useRefreshOnReturn(refresh: () => unknown, { minGapMs = 15_000, intervalMs = 5 * 60_000 } = {}) {
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);

  useEffect(() => {
    let last = Date.now();
    const run = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < minGapMs) return;
      last = Date.now();
      void refreshRef.current();
    };
    const timer = window.setInterval(run, intervalMs);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
    };
  }, [minGapMs, intervalMs]);
}
