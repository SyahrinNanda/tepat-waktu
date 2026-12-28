"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { companies } from "@/db/schema";
import { PURGE_KINDS, PURGE_MONTHS } from "@/features/storage/purge-kinds";
import { PurgeInputError, runCompanyPurge, startCompanyPurge } from "@/features/storage/server/file-purge";
import { requireSuperAdmin } from "@/lib/superadmin";

export type PurgeActionState = { ok?: boolean; error?: string; message?: string };

const schema = z.object({
  companyId: z.uuid(),
  months: z.coerce.number().refine((value) => (PURGE_MONTHS as readonly number[]).includes(value), "Batas umur file harus 3, 6, atau 12 bulan."),
  kinds: z.array(z.enum(PURGE_KINDS)).min(1, "Pilih minimal satu jenis file."),
  confirmName: z.string(),
});

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/** Starts removing one company's old stored files after the super admin typed the company name. */
export async function purgeFilesAction(_: PurgeActionState, form: FormData): Promise<PurgeActionState> {
  const session = await requireSuperAdmin();
  const parsed = schema.safeParse({ companyId: form.get("companyId"), months: form.get("months"), kinds: form.getAll("kinds"), confirmName: form.get("confirmName") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Permintaan tidak valid." };
  const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, parsed.data.companyId)).limit(1);
  if (!company) return { error: "Perusahaan tidak ditemukan." };
  if (normalize(parsed.data.confirmName) !== normalize(company.name)) return { error: "Nama perusahaan yang diketik tidak sama." };
  try {
    const started = await startCompanyPurge({ companyId: parsed.data.companyId, months: parsed.data.months, kinds: parsed.data.kinds, actor: session });
    if (!started) return { ok: true, message: "Tidak ada file lama yang perlu dihapus." };
    // A large company can take minutes: the work continues after the response, so no proxy timeout cuts it off.
    after(async () => {
      await runCompanyPurge(started.purgeId).catch((error) => console.error("File purge failed", started.purgeId, error));
      revalidatePath("/superadmin/penyimpanan");
    });
    revalidatePath("/superadmin/penyimpanan");
    return { ok: true, message: `Penghapusan file ${company.name} sedang berjalan. Muat ulang halaman untuk melihat hasilnya; admin perusahaan diberi tahu setelah selesai.` };
  } catch (error) {
    if (error instanceof PurgeInputError) return { error: error.message };
    console.error("File purge failed", error);
    return { error: "Penghapusan belum dapat diproses. Coba lagi beberapa saat lagi." };
  }
}
