"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { account, companies, subscriptionOrders, subscriptionPlans } from "@/db/schema";
import { cookies } from "next/headers";
import { verifyPassword } from "better-auth/crypto";
import { deleteCompanyCompletely } from "@/features/platform-admin/server/company-deletion";
import { SELECTED_COMPANY_COOKIE } from "@/lib/selected-company";
import { periodEnd } from "@/features/subscriptions/plan-rules";
import { recordAudit } from "@/lib/audit";
import { requireSuperAdmin } from "@/lib/superadmin";

export async function setCompanyPlan(form: FormData) {
  const session = await requireSuperAdmin();
  const data = z.object({ companyId: z.uuid(), planId: z.uuid(), grantMonths: z.coerce.number().int().refine((value) => [0, 1, 3, 6, 12].includes(value)).default(0) }).parse(Object.fromEntries(form));
  const [plan] = await db.select({ id: subscriptionPlans.id, code: subscriptionPlans.code, name: subscriptionPlans.name }).from(subscriptionPlans).where(eq(subscriptionPlans.id, data.planId)).limit(1);
  if (!plan) throw new Error("Paket tidak ditemukan.");
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const rows = await tx.update(companies).set({ plan: plan.code, updatedAt: now }).where(eq(companies.id, data.companyId)).returning({ id: companies.id });
    if (rows.length) await recordAudit(session, { action: "company.plan_set", companyId: data.companyId, summary: data.grantMonths ? `Paket diubah ke ${plan.name} dan diaktifkan gratis ${data.grantMonths} bulan` : `Paket diubah ke ${plan.name}`, metadata: { planCode: plan.code, grantMonths: data.grantMonths } }, tx);
    if (!rows.length || !data.grantMonths) return rows;
    // A manual grant replaces the running subscription and reopens access for the chosen period.
    await tx.update(subscriptionOrders).set({ status: "cancelled", cancelledAt: now }).where(and(eq(subscriptionOrders.companyId, data.companyId), eq(subscriptionOrders.status, "active")));
    await tx.insert(subscriptionOrders).values({
      companyId: data.companyId, planId: plan.id, invoiceNumber: `MAN-${now.toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      transactionType: "manual", durationMonths: data.grantMonths, subtotal: 0, amount: 0, status: "active", startedAt: now,
      endsAt: periodEnd(now, { durationMonths: data.grantMonths, durationDays: 0 }), requestedBy: session.user.id, verifiedBy: session.user.id, verifiedAt: now,
    });
    return rows;
  });
  if (!updated.length) throw new Error("Perusahaan tidak ditemukan.");
  revalidatePath("/superadmin/langganan");
  revalidatePath("/dashboard/langganan");
  revalidatePath(`/superadmin/perusahaan/${data.companyId}`);
  revalidatePath("/superadmin/perusahaan");
  revalidatePath("/superadmin");
  revalidatePath("/dashboard");
}

export type DeleteCompanyResult = { ok: true; name: string; accounts: number; files: number; filesFailed: number } | { ok: false; error: string };

/** Wrong-password attempts per Super Admin (in memory): 5 per 15 minutes, then wait. */
const deleteAttempts = new Map<string, { count: number; since: number }>();
const ATTEMPT_WINDOW_MS = 15 * 60_000, MAX_ATTEMPTS = 5;

/**
 * "Hapus Perusahaan": deletes the company and every record linked to it (see company-deletion.ts).
 * The Super Admin must re-enter their own password.
 */
export async function deleteCompanyAction(input: { companyId: string; password: string }): Promise<DeleteCompanyResult> {
  const session = await requireSuperAdmin();
  const parsed = z.object({ companyId: z.uuid(), password: z.string().min(1, "Masukkan password akun Super Admin Anda.").max(200) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Data tidak valid." };

  const now = Date.now();
  const attempts = deleteAttempts.get(session.user.id);
  if (attempts && now - attempts.since < ATTEMPT_WINDOW_MS && attempts.count >= MAX_ATTEMPTS) {
    return { ok: false, error: "Terlalu banyak percobaan password salah. Coba lagi dalam 15 menit." };
  }
  const [credential] = await db.select({ hash: account.password }).from(account)
    .where(and(eq(account.userId, session.user.id), eq(account.providerId, "credential"))).limit(1);
  const valid = Boolean(credential?.hash) && await verifyPassword({ hash: credential!.hash!, password: parsed.data.password }).catch(() => false);
  if (!valid) {
    const fresh = !attempts || now - attempts.since >= ATTEMPT_WINDOW_MS;
    deleteAttempts.set(session.user.id, { count: fresh ? 1 : attempts.count + 1, since: fresh ? now : attempts.since });
    return { ok: false, error: "Password salah. Perusahaan tidak dihapus." };
  }
  deleteAttempts.delete(session.user.id);

  const result = await deleteCompanyCompletely(parsed.data.companyId, session);
  if (!result) return { ok: false, error: "Perusahaan tidak ditemukan atau sudah dihapus." };
  // Leave the tenant if the Super Admin had entered the deleted company.
  const store = await cookies();
  if (store.get(SELECTED_COMPANY_COOKIE)?.value === parsed.data.companyId) store.delete(SELECTED_COMPANY_COOKIE);
  for (const path of ["/superadmin", "/superadmin/perusahaan", "/superadmin/langganan", "/superadmin/users", "/superadmin/log"]) revalidatePath(path);
  return { ok: true, ...result };
}
