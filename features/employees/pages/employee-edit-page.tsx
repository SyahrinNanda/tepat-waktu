import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { positions, employeeDocuments, employees, divisions } from "@/db/schema";
import { EmployeeEditForm, type EmployeeAccountState } from "@/features/employees/components/employee-edit-form";
import { requireCompanyRole } from "@/lib/current-company";
import { employeeCapacity, employeeLimitMessage } from "@/features/subscriptions/server/employee-capacity";
import { EmployeeLimitNotice } from "@/features/employees/components/employee-limit-notice";
import { activeLocationOptions, employeeLocationIds } from "@/features/employees/server/employee-locations";
import { invitationStatuses } from "@/features/invitations/server/invitations";
import { uuidParam } from "@/lib/route-params";

export const metadata: Metadata = { title: "Edit Karyawan" };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ limit?: string; tab?: string }> }) {
  const id = uuidParam((await params).id);
  const { limit, tab } = await searchParams;
  const context = await requireCompanyRole(["admin", "general_manager", "hrd"]);
  const [[employee], positionRows, divisionRows, documentRows, locationRows, selectedLocationIds] = await Promise.all([
    db.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, context.companyId))).limit(1),
    db.select({ id: positions.id, name: positions.name }).from(positions).where(and(eq(positions.companyId, context.companyId), eq(positions.active, true))).orderBy(asc(positions.name)),
    db.select({ id: divisions.id, name: divisions.name }).from(divisions).where(and(eq(divisions.companyId, context.companyId), eq(divisions.active, true))).orderBy(asc(divisions.name)),
    db.select({ kind: employeeDocuments.kind, assetId: employeeDocuments.assetId }).from(employeeDocuments).where(eq(employeeDocuments.employeeId, id)),
    activeLocationOptions(context.companyId),
    employeeLocationIds(id),
  ]);
  if (!employee) notFound();
  const capacity = limit ? await employeeCapacity(context.companyId, undefined, { excludeEmployeeId: employee.id }) : null;
  const documents = Object.fromEntries(documentRows.map((row) => [row.kind, row.assetId]));
  const account: EmployeeAccountState = employee.userId ? (await invitationStatuses(context.companyId, [employee.userId])).get(employee.userId) ?? "active" : "none";
  return <><div className="master-page-head"><span>Panel Admin</span><h1>EDIT KARYAWAN</h1><p>Beranda / Karyawan / Edit Karyawan</p></div>{capacity?.full && <EmployeeLimitNotice message={`Karyawan ini belum bisa diaktifkan kembali. ${employeeLimitMessage(capacity)}`} canUpgrade={context.role === "admin"} />}<EmployeeEditForm employee={employee} positions={positionRows} divisions={divisionRows} documents={documents} locations={locationRows} selectedLocationIds={selectedLocationIds} account={account} initialTab={tab === "password" ? "password" : "detail"}/></>;
}
