"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export const PAGE_SIZES = [10, 25, 50, 100] as const;

/** Page numbers to show: first, last, and the current page with one neighbour on each side; gaps become "…". */
export function pageList(current: number, total: number): (number | "gap")[] {
  const keep = [...new Set([1, total, current - 1, current, current + 1])].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  return keep.flatMap((page, index) => index && page - keep[index - 1] > 1 ? ["gap" as const, page] : [page]);
}

/** Client-side paging of `total` rows. The page is clamped, so it stays valid when the list shrinks. */
export function usePagination(total: number, initialPageSize = 10) {
  const [pageSize, setSize] = useState(initialPageSize);
  const [requestedPage, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const first = (page - 1) * pageSize;
  return {
    page, pageSize, pageCount, first,
    setPage,
    setPageSize: (size: number) => { setSize(size); setPage(1); },
    slice: <T,>(rows: T[]) => rows.slice(first, first + pageSize),
  };
}

/** "Menampilkan 1–10 dari 26 karyawan", rows per page, and the page buttons. */
export function TablePagination({ pagination, total, unit, label }: { pagination: ReturnType<typeof usePagination>; total: number; unit: string; label: string }) {
  const { page, pageSize, pageCount, first, setPage, setPageSize } = pagination;
  const last = Math.min(first + pageSize, total);
  return <nav className="table-pagination" aria-label={label}>
    <span>{total ? `Menampilkan ${first + 1}–${last} dari ${total} ${unit}` : `0 ${unit}`}</span>
    <label>Baris per halaman<select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>{PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
    <div>
      <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="Halaman sebelumnya"><ChevronLeft size={16}/></button>
      {pageList(page, pageCount).map((item, index) => item === "gap"
        ? <span key={`gap-${index}`} className="table-pagination-gap">…</span>
        : <button type="button" key={item} className={item === page ? "active" : undefined} aria-current={item === page ? "page" : undefined} onClick={() => setPage(item)}>{item}</button>)}
      <button type="button" disabled={page === pageCount} onClick={() => setPage(page + 1)} aria-label="Halaman berikutnya"><ChevronRight size={16}/></button>
    </div>
  </nav>;
}
