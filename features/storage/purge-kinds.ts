/** Kinds of stored files a super admin may remove once they are old (shared by the page and the server). */
export const PURGE_KINDS = ["attendance_photo", "visit_attachment", "announcement_image", "request_attachment"] as const;
export type PurgeKind = (typeof PURGE_KINDS)[number];

export const PURGE_KIND_LABELS: Record<PurgeKind, string> = {
  attendance_photo: "Foto absen",
  visit_attachment: "Lampiran kunjungan",
  announcement_image: "Gambar pengumuman",
  request_attachment: "Lampiran cuti/lembur",
};

/** Allowed minimum ages in months; 3 is the default and the floor. */
export const PURGE_MONTHS = [3, 6, 12] as const;
export const DEFAULT_PURGE_MONTHS = 3;

export function isPurgeKind(value: string): value is PurgeKind {
  return (PURGE_KINDS as readonly string[]).includes(value);
}

/** "380 MB", "1,2 GB". */
export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${units[unit]}`;
}
