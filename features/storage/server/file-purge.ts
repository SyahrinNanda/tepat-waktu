import { and, count, desc, eq, ilike, inArray, isNull, lt, max, or, sql, sum, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { companies, fileAssets, filePurges } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { deletePrivateObject } from "@/lib/object-storage";
import { PURGE_KINDS, PURGE_MONTHS, type PurgeKind } from "@/features/storage/purge-kinds";

/**
 * Manual removal of old stored files by a super admin (see docs/superpowers/specs/2026-12-28-hapus-file-lama-design.md).
 * Only the stored objects go: file_assets rows stay, marked purged_at / purge_id, so every record keeps its references.
 *
 * A file may be removed when it is older than the cutoff, not removed yet, and is one of:
 * - attendance photos, visit attachments, announcement images (by category);
 * - attachments of leave / overtime requests (by reference).
 * Never: employee documents (profile photo, selfie, ID card, certificate), subscription payment proofs, and
 * files nothing refers to.
 */

const BATCH = 200;
const CONCURRENCY = 8;
const CATEGORY_KINDS = ["attendance_photo", "visit_attachment", "announcement_image"] as const;

const requestAttachmentIds = sql`(
  select attachment_asset_id from leave_requests where attachment_asset_id is not null
  union all select attachment_asset_id from overtime_requests where attachment_asset_id is not null)`;
const protectedAsset = sql`(exists (select 1 from employee_documents d where d.asset_id = ${fileAssets.id})
  or exists (select 1 from subscription_orders o where o.proof_asset_id = ${fileAssets.id}))`;
/** The kind a purgeable file is counted under. */
const kindOf = sql<PurgeKind>`case when ${fileAssets.category} in ('attendance_photo', 'visit_attachment', 'announcement_image') then ${fileAssets.category}::text else 'request_attachment' end`;

export class PurgeInputError extends Error {}

/** The moment before which uploads count as old: `months` calendar months before `now`. */
export function purgeCutoff(months: number, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}

function validate(months: number, kinds: PurgeKind[]) {
  if (!(PURGE_MONTHS as readonly number[]).includes(months)) throw new PurgeInputError("Batas umur file harus 3, 6, atau 12 bulan.");
  if (!kinds.length || kinds.some((kind) => !(PURGE_KINDS as readonly string[]).includes(kind))) throw new PurgeInputError("Pilih minimal satu jenis file.");
}

/** Old files that may be removed, for one company or all of them. */
function purgeable(input: { cutoff: Date; kinds: PurgeKind[]; companyId?: string }): SQL {
  const categories = CATEGORY_KINDS.filter((kind) => input.kinds.includes(kind));
  const byKind = [
    categories.length ? inArray(fileAssets.category, categories) : undefined,
    input.kinds.includes("request_attachment") ? sql`${fileAssets.id} in ${requestAttachmentIds}` : undefined,
  ].filter((part): part is SQL => Boolean(part));
  return and(
    input.companyId ? eq(fileAssets.companyId, input.companyId) : undefined,
    isNull(fileAssets.purgedAt),
    lt(fileAssets.createdAt, input.cutoff),
    sql`not ${protectedAsset}`,
    byKind.length ? or(...byKind) : sql`false`,
  )!;
}

export type StorageRow = { companyId: string; name: string; activeBytes: number; activeFiles: number; purgeableFiles: number; purgeableBytes: number; lastPurgeAt: Date | null };

/** Stored size per company (files still stored) and what the chosen filter would remove; largest first. */
export async function storageOverview(input: { months: number; kinds: PurgeKind[]; companyId?: string; search?: string; now?: Date }): Promise<StorageRow[]> {
  const cutoff = purgeCutoff(input.months, input.now);
  const companyFilter = and(input.companyId ? eq(companies.id, input.companyId) : undefined, input.search?.trim() ? ilike(companies.name, `%${input.search.trim()}%`) : undefined);
  const [list, active, old, purges] = await Promise.all([
    db.select({ id: companies.id, name: companies.name }).from(companies).where(companyFilter),
    db.select({ companyId: fileAssets.companyId, files: count(), bytes: sum(fileAssets.byteSize) }).from(fileAssets)
      .where(and(isNull(fileAssets.purgedAt), input.companyId ? eq(fileAssets.companyId, input.companyId) : undefined)).groupBy(fileAssets.companyId),
    input.kinds.length
      ? db.select({ companyId: fileAssets.companyId, files: count(), bytes: sum(fileAssets.byteSize) }).from(fileAssets)
        .where(purgeable({ cutoff, kinds: input.kinds, companyId: input.companyId })).groupBy(fileAssets.companyId)
      : [],
    db.select({ companyId: filePurges.companyId, at: max(filePurges.createdAt) }).from(filePurges)
      .where(input.companyId ? eq(filePurges.companyId, input.companyId) : undefined).groupBy(filePurges.companyId),
  ]);
  const activeOf = new Map(active.map((row) => [row.companyId, row]));
  const oldOf = new Map(old.map((row) => [row.companyId, row]));
  const purgeOf = new Map(purges.map((row) => [row.companyId, row.at]));
  return list
    .map((company) => ({
      companyId: company.id, name: company.name,
      activeFiles: Number(activeOf.get(company.id)?.files ?? 0), activeBytes: Number(activeOf.get(company.id)?.bytes ?? 0),
      purgeableFiles: Number(oldOf.get(company.id)?.files ?? 0), purgeableBytes: Number(oldOf.get(company.id)?.bytes ?? 0),
      lastPurgeAt: purgeOf.get(company.id) ?? null,
    }))
    .filter((row) => input.companyId || row.activeFiles > 0 || row.lastPurgeAt)
    .sort((a, b) => b.activeBytes - a.activeBytes || a.name.localeCompare(b.name));
}

/** Old removable files of one company, per kind. */
export async function purgeableBreakdown(companyId: string, months: number, now?: Date): Promise<Record<PurgeKind, { files: number; bytes: number }>> {
  const rows = await db.select({ kind: kindOf, files: count(), bytes: sum(fileAssets.byteSize) }).from(fileAssets)
    .where(purgeable({ cutoff: purgeCutoff(months, now), kinds: [...PURGE_KINDS], companyId })).groupBy(kindOf);
  const result = Object.fromEntries(PURGE_KINDS.map((kind) => [kind, { files: 0, bytes: 0 }])) as Record<PurgeKind, { files: number; bytes: number }>;
  for (const row of rows) result[row.kind] = { files: Number(row.files), bytes: Number(row.bytes ?? 0) };
  return result;
}

/** Latest purges of one company, newest first. */
export function purgeHistory(companyId: string, limit = 10) {
  return db.select().from(filePurges).where(eq(filePurges.companyId, companyId)).orderBy(desc(filePurges.createdAt)).limit(limit);
}

type Actor = { user: { id: string; name: string; email: string } };
type RunOptions = { deleteObject?: (bucket: string, key: string) => Promise<void>; batchSize?: number };
/** A purge without finished_at older than this was cut off (server restart) and no longer blocks a new one. */
const STALE_MINUTES = 30;

/** Purges still running for a company (not finished, started within STALE_MINUTES). */
const runningPurge = (companyId: string) => and(eq(filePurges.companyId, companyId), isNull(filePurges.finishedAt), sql`${filePurges.createdAt} > now() - make_interval(mins => ${STALE_MINUTES})`);

/**
 * Starts a purge: checks the input, refuses while another purge of the company runs, and writes the history row.
 * Nothing to remove: no history row (null). Run the work with runCompanyPurge (the page does it after responding).
 */
export async function startCompanyPurge(input: { companyId: string; months: number; kinds: PurgeKind[]; actor: Actor; now?: Date }) {
  validate(input.months, input.kinds);
  const now = input.now ?? new Date();
  const cutoff = purgeCutoff(input.months, now);
  const [{ value: pending }] = await db.select({ value: count() }).from(fileAssets).where(purgeable({ cutoff, kinds: input.kinds, companyId: input.companyId }));
  if (!Number(pending)) return null;
  return db.transaction(async (tx) => {
    // Serializes the check and the insert per company (two clicks, two super admins).
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`file-purge:${input.companyId}`}))`);
    const [busy] = await tx.select({ id: filePurges.id }).from(filePurges).where(runningPurge(input.companyId)).limit(1);
    if (busy) throw new PurgeInputError("Penghapusan file untuk perusahaan ini masih berjalan. Tunggu sampai selesai, lalu muat ulang halaman.");
    const [purge] = await tx.insert(filePurges).values({
      companyId: input.companyId, performedByUserId: input.actor.user.id, performedByName: input.actor.user.name, performedByEmail: input.actor.user.email,
      months: input.months, cutoff, kinds: input.kinds, createdAt: now,
    }).returning({ id: filePurges.id });
    return { purgeId: purge.id };
  });
}

/**
 * Does a started purge, batch by batch in upload order. Each batch is marked first (readers get the "File sudah
 * dihapus" placeholder, never a missing object), then its objects are removed; a file whose object could not be
 * removed is unmarked again (a later purge retries it) and counted as failed. A batch where every removal fails
 * means storage is unavailable: the run stops. Counts, finished_at and the audit entry are written in any case.
 */
export async function runCompanyPurge(purgeId: string, options: RunOptions = {}) {
  const remove = options.deleteObject ?? deletePrivateObject;
  const size = options.batchSize ?? BATCH;
  const [purge] = await db.select().from(filePurges).where(eq(filePurges.id, purgeId)).limit(1);
  if (!purge) throw new PurgeInputError("Riwayat penghapusan tidak ditemukan.");
  const kinds = purge.kinds.filter((kind): kind is PurgeKind => (PURGE_KINDS as readonly string[]).includes(kind));
  const where = purgeable({ cutoff: purge.cutoff, kinds, companyId: purge.companyId });
  let fileCount = 0, byteTotal = 0, failedCount = 0;
  // Keyset on (created_at, id); created_at as text keeps Postgres' microseconds, which a JS Date would drop.
  let cursor: { at: string; id: string } | null = null;
  try {
    for (;;) {
      const after: SQL | undefined = cursor ? sql`(${fileAssets.createdAt}, ${fileAssets.id}) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)` : undefined;
      const batch = await db.select({ id: fileAssets.id, at: sql<string>`${fileAssets.createdAt}::text` }).from(fileAssets)
        .where(and(where, after)).orderBy(fileAssets.createdAt, fileAssets.id).limit(size);
      if (!batch.length) break;
      cursor = { at: batch.at(-1)!.at, id: batch.at(-1)!.id };
      // Claim: only rows still unmarked, so a file is never counted twice.
      const claimed = await db.update(fileAssets).set({ purgedAt: new Date(), purgeId })
        .where(and(inArray(fileAssets.id, batch.map((row) => row.id)), isNull(fileAssets.purgedAt)))
        .returning({ id: fileAssets.id, bucket: fileAssets.bucket, key: fileAssets.objectKey, bytes: fileAssets.byteSize });
      const failed: string[] = [];
      for (let start = 0; start < claimed.length; start += CONCURRENCY) {
        const slice = claimed.slice(start, start + CONCURRENCY);
        const results = await Promise.allSettled(slice.map((row) => remove(row.bucket, row.key)));
        results.forEach((result, index) => {
          if (result.status === "fulfilled") { fileCount++; byteTotal += slice[index].bytes; }
          else { failed.push(slice[index].id); console.error("File lama gagal dihapus dari storage", slice[index].id, result.reason); }
        });
      }
      if (failed.length) await db.update(fileAssets).set({ purgedAt: null, purgeId: null }).where(and(inArray(fileAssets.id, failed), eq(fileAssets.purgeId, purgeId)));
      failedCount += failed.length;
      await db.update(filePurges).set({ fileCount, byteTotal, failedCount }).where(eq(filePurges.id, purgeId));
      if (claimed.length && failed.length === claimed.length) break;
    }
  } finally {
    await db.update(filePurges).set({ fileCount, byteTotal, failedCount, finishedAt: new Date() }).where(eq(filePurges.id, purgeId))
      .catch((error) => console.error("Riwayat penghapusan gagal ditutup", purgeId, error));
    await recordAudit({ user: { id: purge.performedByUserId, name: purge.performedByName, email: purge.performedByEmail } }, {
      action: "storage.purge", companyId: purge.companyId,
      summary: `Menghapus ${fileCount} file lama (lebih dari ${purge.months} bulan)${failedCount ? `, ${failedCount} gagal` : ""}`,
      metadata: { purgeId, months: purge.months, kinds, cutoff: purge.cutoff.toISOString(), fileCount, byteTotal, failedCount },
    }).catch((error) => console.error("Audit penghapusan file gagal dicatat", purgeId, error));
  }
  return { purgeId, fileCount, byteTotal, failedCount };
}

/** Starts and runs a purge in one go (scripts and tests). */
export async function purgeCompanyFiles(input: { companyId: string; months: number; kinds: PurgeKind[]; actor: Actor; now?: Date } & RunOptions) {
  const started = await startCompanyPurge(input);
  if (!started) return { purgeId: null, fileCount: 0, byteTotal: 0, failedCount: 0 };
  return runCompanyPurge(started.purgeId, input);
}
