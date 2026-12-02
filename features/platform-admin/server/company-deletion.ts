import { and, count, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { attendances, companies, companyMembers, employees, fileAssets, paymentGatewayEvents, subscriptionOrders, user } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { deletePrivateObject } from "@/lib/object-storage";

/**
 * What deleting a company removes, shown in the warning before the Super Admin confirms. Everything
 * linked to the company goes: its rows (employees, attendance, requests, payroll, subscriptions, files…
 * all cascade from `companies`), the payment gateway log of its orders, the login accounts of its
 * members, and the uploaded files in object storage. Only the platform audit log keeps a line
 * (company name, who deleted it, when).
 */
export async function companyDeletionSummary(companyId: string) {
  const [[employeeCount], [attendanceCount], [fileCount], [orderCount], accountIds] = await Promise.all([
    db.select({ value: count() }).from(employees).where(eq(employees.companyId, companyId)),
    db.select({ value: count() }).from(attendances).where(eq(attendances.companyId, companyId)),
    db.select({ value: count() }).from(fileAssets).where(eq(fileAssets.companyId, companyId)),
    db.select({ value: count() }).from(subscriptionOrders).where(eq(subscriptionOrders.companyId, companyId)),
    accountsToDelete(companyId),
  ]);
  return { employees: Number(employeeCount.value), attendances: Number(attendanceCount.value), files: Number(fileCount.value), orders: Number(orderCount.value), accounts: accountIds.length };
}

/**
 * Login accounts that belong to the company only: its members and the employees' logins. Never a
 * Super Admin, and never an account that is also a member of another company.
 */
async function accountsToDelete(companyId: string, executor: Pick<typeof db, "select"> = db) {
  const [members, linked] = await Promise.all([
    executor.select({ id: companyMembers.userId }).from(companyMembers).where(eq(companyMembers.companyId, companyId)),
    executor.select({ id: employees.userId }).from(employees).where(eq(employees.companyId, companyId)),
  ]);
  const ids = [...new Set([...members, ...linked].map((row) => row.id).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return [];
  const [superAdmins, elsewhere] = await Promise.all([
    executor.select({ id: user.id }).from(user).where(and(inArray(user.id, ids), eq(user.platformRole, "superadmin"))),
    executor.select({ id: companyMembers.userId }).from(companyMembers).where(and(inArray(companyMembers.userId, ids), ne(companyMembers.companyId, companyId))),
  ]);
  const keep = new Set([...superAdmins, ...elsewhere].map((row) => row.id));
  return ids.filter((id) => !keep.has(id));
}

export type CompanyDeletionResult = { name: string; accounts: number; files: number; filesFailed: number };

/**
 * Deletes the company and everything linked to it, in one transaction (all or nothing), then removes
 * its files from object storage. A file that cannot be removed from storage is logged; the database
 * no longer points to it.
 */
export async function deleteCompanyCompletely(companyId: string, actor: { user: { id: string; name: string; email: string } }): Promise<CompanyDeletionResult | null> {
  const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
  if (!company) return null;
  const summary = await companyDeletionSummary(companyId);
  const files = await db.select({ bucket: fileAssets.bucket, key: fileAssets.objectKey }).from(fileAssets).where(eq(fileAssets.companyId, companyId));

  const accounts = await db.transaction(async (tx) => {
    const accountIds = await accountsToDelete(companyId, tx);
    // Written first so it names the company; its company_id becomes null when the company is gone.
    await recordAudit(actor, { action: "company.delete", companyId, summary: `Menghapus perusahaan ${company.name} beserta seluruh datanya`, metadata: { companyId, ...summary } }, tx);
    const orderIds = (await tx.select({ id: subscriptionOrders.id }).from(subscriptionOrders).where(eq(subscriptionOrders.companyId, companyId))).map((row) => row.id);
    if (orderIds.length) await tx.delete(paymentGatewayEvents).where(inArray(paymentGatewayEvents.orderId, orderIds));
    // Every company table cascades from here (employees, attendance, requests, payroll, files, orders, …).
    await tx.delete(companies).where(eq(companies.id, companyId));
    // Then the logins (sessions, credentials, push tokens and notification state cascade from user).
    if (accountIds.length) await tx.delete(user).where(inArray(user.id, accountIds));
    return accountIds.length;
  });

  let filesFailed = 0;
  for (const file of files) {
    try { await deletePrivateObject(file.bucket, file.key); }
    catch (error) { filesFailed += 1; console.error(`File ${file.key} perusahaan terhapus belum dapat dihapus dari storage:`, error); }
  }
  return { name: company.name, accounts, files: files.length, filesFailed };
}
