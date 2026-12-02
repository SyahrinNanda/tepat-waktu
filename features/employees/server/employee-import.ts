import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { attendanceLocations, companyMembers, divisions, employeeAttendanceLocations, employees, positions, user } from "@/db/schema";
import { CONTRACT_TYPES } from "@/features/employees/contracts";
import { columnLetter, headerKey, IMPORT_COLUMNS, MAX_IMPORT_ROWS, validateImportRows, type ImportColumnKey, type ImportError, type RawCell, type RawRow } from "@/features/employees/employee-import-rules";
import { isDuplicateEmployeeEmail } from "@/features/employees/server/employee-email";
import { employeeCapacity, employeeLimitMessage } from "@/features/subscriptions/server/employee-capacity";
import { provisionEmployeeAccount } from "@/features/invitations/server/employee-account";

const SHEET = "Karyawan";
const LIST_SHEET = "Daftar Pilihan";
const TEMPLATE_ROWS = MAX_IMPORT_ROWS + 1;

async function companyLookups(companyId: string) {
  const [positionRows, divisionRows, locationRows] = await Promise.all([
    db.select({ name: positions.name }).from(positions).where(and(eq(positions.companyId, companyId), eq(positions.active, true))).orderBy(asc(positions.name)),
    db.select({ name: divisions.name }).from(divisions).where(and(eq(divisions.companyId, companyId), eq(divisions.active, true))).orderBy(asc(divisions.name)),
    db.select({ id: attendanceLocations.id, name: attendanceLocations.name }).from(attendanceLocations).where(and(eq(attendanceLocations.companyId, companyId), eq(attendanceLocations.active, true))).orderBy(asc(attendanceLocations.name)),
  ]);
  return { positions: positionRows.map((row) => row.name), divisions: divisionRows.map((row) => row.name), locations: locationRows };
}

/**
 * The import template: sheet "Karyawan" with the mandatory columns only (drop-downs for Jenis Kelamin,
 * Jabatan, Divisi and Tipe Kontrak), and sheet "Daftar Pilihan" with the company's current options and the rules.
 */
export async function buildEmployeeImportTemplate(companyId: string) {
  const lookups = await companyLookups(companyId);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TepatWaktu";
  const sheet = workbook.addWorksheet(SHEET, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = IMPORT_COLUMNS.map((column) => ({ header: column.header, key: column.key, width: column.key === "locations" ? 30 : column.key === "email" ? 32 : 22 }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FF1F1D1B" } };
  header.alignment = { vertical: "middle" };
  header.height = 22;
  IMPORT_COLUMNS.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAA30E" } };
    cell.note = column.hint;
  });
  for (const key of ["birthDate", "joinedAt"] as const) sheet.getColumn(key).numFmt = "yyyy-mm-dd";

  // Options sheet: one list per column, referenced by the drop-downs.
  const options = workbook.addWorksheet(LIST_SHEET);
  const lists: [string, string[]][] = [
    ["Jenis Kelamin", ["Laki-laki", "Perempuan"]],
    ["Tipe Kontrak", [...CONTRACT_TYPES]],
    ["Jabatan", lookups.positions],
    ["Divisi", lookups.divisions],
    ["Lokasi Absen", ["Semua", ...lookups.locations.map((item) => item.name)]],
  ];
  lists.forEach(([title, values], index) => {
    const column = options.getColumn(index + 1);
    column.width = 26;
    options.getCell(1, index + 1).value = title;
    options.getCell(1, index + 1).font = { bold: true };
    values.forEach((value, row) => { options.getCell(row + 2, index + 1).value = value; });
  });
  const rules = [
    "Cara mengisi:",
    "1. Isi data di sheet \"Karyawan\", mulai baris 2. Jangan ubah judul kolom di baris 1.",
    "2. Semua kolom wajib diisi. Tanggal memakai format tanggal Excel, YYYY-MM-DD, atau DD/MM/YYYY.",
    "3. Jabatan, Divisi, Jenis Kelamin, dan Tipe Kontrak dipilih dari daftar di sheet ini.",
    "4. Lokasi Absen: \"Semua\", atau satu/lebih nama lokasi dipisah koma (mis. Kantor Pusat, Gudang).",
    "5. Email tidak boleh sama dengan karyawan yang sudah ada atau baris lain. Jika ada satu saja kesalahan, seluruh file tidak diimpor dan baris/kolom yang salah ditampilkan.",
    `6. Maksimal ${MAX_IMPORT_ROWS} karyawan per file.`,
  ];
  rules.forEach((line, index) => { const cell = options.getCell(index + 1, lists.length + 2); cell.value = line; if (!index) cell.font = { bold: true }; });
  options.getColumn(lists.length + 2).width = 110;

  const listRange = (index: number, count: number) => `'${LIST_SHEET}'!$${columnLetter(index + 1)}$2:$${columnLetter(index + 1)}$${Math.max(2, count + 1)}`;
  const dropDowns: [ImportColumnKey, number][] = [["gender", 0], ["contractType", 1], ["position", 2], ["department", 3]];
  for (const [key, listIndex] of dropDowns) {
    const letter = columnLetter(IMPORT_COLUMNS.findIndex((column) => column.key === key) + 1);
    const formula = listRange(listIndex, lists[listIndex][1].length);
    for (let row = 2; row <= TEMPLATE_ROWS; row++) {
      sheet.getCell(`${letter}${row}`).dataValidation = { type: "list", allowBlank: true, formulae: [formula], showErrorMessage: true, errorTitle: lists[listIndex][0], error: `Pilih ${lists[listIndex][0]} dari daftar.` };
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** A cell as text (rich text, hyperlinks such as e-mails and formulas resolved), or the Date of a date cell. */
function cellValue(value: ExcelJS.CellValue): RawCell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    if ("result" in value) return cellValue(value.result as ExcelJS.CellValue);
    if ("richText" in value) return value.richText.map((part) => part.text).join("");
    if ("text" in value) return cellValue(value.text as ExcelJS.CellValue);
    if ("error" in value) return null;
    return null;
  }
  return String(value);
}

/** Reads the uploaded workbook: finds the columns by their header, returns the non-empty data rows. */
export async function readEmployeeImportFile(bytes: Uint8Array): Promise<{ rows: RawRow[]; columns: Partial<Record<ImportColumnKey, string>>; errors: ImportError[] }> {
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer); }
  catch { return { rows: [], columns: {}, errors: [{ row: 0, column: "-", field: "File", message: "File tidak dapat dibaca. Gunakan file .xlsx dari template import." }] }; }
  const sheet = workbook.getWorksheet(SHEET) ?? workbook.worksheets.find((item) => item.name !== LIST_SHEET);
  if (!sheet) return { rows: [], columns: {}, errors: [{ row: 0, column: "-", field: "File", message: `Sheet "${SHEET}" tidak ditemukan.` }] };

  const position = new Map<ImportColumnKey, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    const text = cellValue(cell.value);
    const match = typeof text === "string" ? IMPORT_COLUMNS.find((item) => headerKey(item.header) === headerKey(text)) : undefined;
    if (match && !position.has(match.key)) position.set(match.key, column);
  });
  const missing = IMPORT_COLUMNS.filter((column) => !position.has(column.key));
  if (missing.length) return { rows: [], columns: {}, errors: missing.map((column) => ({ row: 1, column: "-", field: column.header, message: `Kolom "${column.header}" tidak ditemukan di baris 1. Gunakan template import terbaru.` })) };

  const columns = Object.fromEntries([...position].map(([key, column]) => [key, columnLetter(column)])) as Record<ImportColumnKey, string>;
  const rows: RawRow[] = [];
  for (let number = 2; number <= sheet.rowCount; number++) {
    const row = sheet.getRow(number);
    const cells = Object.fromEntries([...position].map(([key, column]) => [key, cellValue(row.getCell(column).value)])) as RawRow["cells"];
    const empty = Object.values(cells).every((value) => value === null || (typeof value === "string" && !value.trim()));
    if (!empty) rows.push({ row: number, cells });
  }
  return { rows, columns, errors: [] };
}

export type EmployeeImportResult =
  | { ok: true; imported: number; accounts: { invited: number; notSent: number } | null }
  | { ok: false; message: string; errors: ImportError[] };

/**
 * Imports new employees from the template. All or nothing: any error (missing value, unknown Jabatan,
 * duplicate email against existing employees or another row, plan limit) imports no row and returns
 * every error with its row number and column letter.
 */
export async function importEmployees(input: { companyId: string; today: string; bytes: Uint8Array; createAccount: boolean; actor: { id: string; name: string } }): Promise<EmployeeImportResult> {
  const file = await readEmployeeImportFile(input.bytes);
  if (file.errors.length) return { ok: false, message: "Format file tidak sesuai template.", errors: file.errors };
  if (!file.rows.length) return { ok: false, message: "File tidak berisi data karyawan (baris 2 dan seterusnya kosong).", errors: [] };
  if (file.rows.length > MAX_IMPORT_ROWS) return { ok: false, message: `File berisi ${file.rows.length} karyawan. Maksimal ${MAX_IMPORT_ROWS} karyawan per import; bagi menjadi beberapa file.`, errors: [] };

  const emails = [...new Set(file.rows.map((row) => (typeof row.cells.email === "string" ? row.cells.email.trim().toLowerCase() : "")).filter(Boolean))];
  const [lookups, existing, accounts] = await Promise.all([
    companyLookups(input.companyId),
    emails.length ? db.select({ email: employees.email, name: employees.name }).from(employees)
      .where(and(eq(employees.companyId, input.companyId), inArray(sql`lower(${employees.email})`, emails))) : [],
    input.createAccount && emails.length ? db.select({ email: user.email, platformRole: user.platformRole, companyId: companyMembers.companyId }).from(user)
      .leftJoin(companyMembers, eq(companyMembers.userId, user.id)).where(inArray(sql`lower(${user.email})`, emails)) : [],
  ]);
  const accountConflicts = new Map<string, string>();
  for (const account of accounts) {
    const email = account.email.toLowerCase();
    if (account.platformRole === "superadmin") accountConflicts.set(email, "Email ini milik akun Superadmin TepatWaktu dan tidak bisa dipakai untuk karyawan.");
    else if (account.companyId && account.companyId !== input.companyId) accountConflicts.set(email, "Email ini sudah dipakai akun login di perusahaan lain. Gunakan email lain, atau import tanpa membuat akun login.");
  }
  const { employees: valid, errors } = validateImportRows(file.rows, {
    ...lookups, today: input.today, accountConflicts,
    existingEmails: new Map(existing.map((row) => [row.email.toLowerCase(), row.name])),
  }, file.columns);
  if (errors.length) return { ok: false, message: `${errors.length} kesalahan ditemukan. Tidak ada data yang diimpor; perbaiki file lalu import ulang.`, errors };

  let created: { id: string }[];
  try {
    created = await db.transaction(async (tx) => {
      // Plan limit, checked inside the transaction just before inserting.
      const capacity = await employeeCapacity(input.companyId, tx);
      if (capacity.max !== null && capacity.active + valid.length > capacity.max) throw new ImportLimitError(`${employeeLimitMessage(capacity)} Sisa kuota ${Math.max(0, capacity.max - capacity.active)} karyawan, file berisi ${valid.length}.`);
      const rows = await tx.insert(employees).values(valid.map((item) => ({
        companyId: input.companyId, employeeCode: `EMP-${randomUUID().slice(0, 8).toUpperCase()}`, name: item.name, email: item.email,
        birthDate: item.birthDate, gender: item.gender, joinedAt: item.joinedAt, position: item.position, department: item.department,
        contractType: item.contractType, allAttendanceLocations: item.allLocations,
      }))).returning({ id: employees.id });
      const links = rows.flatMap((row, index) => valid[index].locationIds.map((locationId) => ({ employeeId: row.id, locationId })));
      if (links.length) await tx.insert(employeeAttendanceLocations).values(links);
      return rows;
    });
  } catch (error) {
    if (error instanceof ImportLimitError) return { ok: false, message: error.message, errors: [] };
    if (isDuplicateEmployeeEmail(error)) return { ok: false, message: "Salah satu email baru saja dipakai karyawan lain (disimpan bersamaan). Tidak ada data yang diimpor; coba import ulang.", errors: [] };
    throw error;
  }

  if (!input.createAccount) return { ok: true, imported: created.length, accounts: null };
  // Login accounts + invitation emails after the import is saved; a failed email never undoes the import.
  let invited = 0, notSent = 0;
  for (const row of created) {
    const outcome = await provisionEmployeeAccount({ companyId: input.companyId, employeeId: row.id, actor: input.actor }).catch(() => "email_failed" as const);
    if (outcome === "invited" || outcome === "resent" || outcome === "linked") invited += 1; else notSent += 1;
  }
  return { ok: true, imported: created.length, accounts: { invited, notSent } };
}

class ImportLimitError extends Error {}
