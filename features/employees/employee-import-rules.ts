// Excel import of new employees: columns and row validation (no server imports: used by the import and the tests).
import { CONTRACT_TYPES } from "@/features/employees/contracts";

/** The template's columns: exactly the mandatory fields of "Tambah Karyawan". Order = template order. */
export const IMPORT_COLUMNS = [
  { key: "name", header: "Nama Karyawan", hint: "Wajib. Maksimal 120 karakter." },
  { key: "email", header: "Email", hint: "Wajib. Satu email untuk satu karyawan; tidak boleh sama dengan karyawan yang sudah ada atau baris lain." },
  { key: "birthDate", header: "Tanggal Lahir", hint: "Wajib. Format tanggal Excel atau YYYY-MM-DD / DD/MM/YYYY." },
  { key: "gender", header: "Jenis Kelamin", hint: "Wajib. Laki-laki atau Perempuan." },
  { key: "joinedAt", header: "Tanggal Mulai Kerja", hint: "Wajib. Format tanggal Excel atau YYYY-MM-DD / DD/MM/YYYY." },
  { key: "position", header: "Jabatan", hint: "Wajib. Nama jabatan aktif di Master Data → Jabatan." },
  { key: "department", header: "Divisi", hint: "Wajib. Nama divisi aktif di Master Data → Divisi." },
  { key: "contractType", header: "Tipe Kontrak", hint: `Wajib. ${CONTRACT_TYPES.join(", ")}.` },
  { key: "locations", header: "Lokasi Absen", hint: "Wajib. \"Semua\" untuk semua lokasi, atau nama lokasi kerja aktif dipisah koma." },
] as const;
export type ImportColumnKey = typeof IMPORT_COLUMNS[number]["key"];

export const MAX_IMPORT_ROWS = 500;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** One problem in the file, pointing at the Excel row number and column letter. */
export type ImportError = { row: number; column: string; field: string; message: string };
/** A cell value already turned into text, or a Date for real Excel date cells. */
export type RawCell = string | Date | null;
export type RawRow = { row: number; cells: Partial<Record<ImportColumnKey, RawCell>> };

export type ImportLookups = {
  /** Active Jabatan / Divisi names as stored. */
  positions: string[];
  divisions: string[];
  /** Active work locations. */
  locations: { id: string; name: string }[];
  /** Emails (lower case) already used by an employee of this company → that employee's name. */
  existingEmails: Map<string, string>;
  /** Emails (lower case) that cannot get a login account (another company / superadmin) → reason. Only when accounts are requested. */
  accountConflicts: Map<string, string>;
  /** Company "today" (YYYY-MM-DD): a birth date cannot be after it. */
  today: string;
};

export type ImportEmployee = {
  row: number; name: string; email: string; birthDate: string; gender: "male" | "female"; joinedAt: string;
  position: string; department: string; contractType: typeof CONTRACT_TYPES[number]; allLocations: boolean; locationIds: string[];
};

/** "A", "B", ... "Z", "AA" for a 1-based column number. */
export function columnLetter(column: number) {
  let letter = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) letter = String.fromCharCode(65 + ((n - 1) % 26)) + letter;
  return letter;
}

/** Header text compared without case, spaces or punctuation ("Tanggal lahir*" = "TANGGAL LAHIR"). */
export const headerKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const fold = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

const pad = (value: number) => String(value).padStart(2, "0");
function validDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year <= 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : null;
}

/** An Excel date cell, an Excel serial number, "YYYY-MM-DD" or "DD/MM/YYYY" (also with "-" or "."), as YYYY-MM-DD. */
export function parseImportDate(value: RawCell) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : validDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  const text = (value ?? "").trim();
  if (/^\d{4,5}(\.\d+)?$/.test(text)) { // serial number of a date typed into a "General" cell
    const date = new Date(Math.round((Number(text) - 25569) * 86_400_000));
    return validDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) return validDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (match) return validDate(Number(match[3]), Number(match[2]), Number(match[1]));
  return null;
}

const genders: Record<string, "male" | "female"> = { "laki-laki": "male", "laki laki": "male", lakilaki: "male", "pria": "male", l: "male", male: "male", perempuan: "female", wanita: "female", p: "female", female: "female" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Checks every row and returns either the employees to create or every problem found (all-or-nothing:
 * the caller imports nothing when there is a single error). Duplicate emails are reported both against
 * existing employees and between rows of the file. `columns` gives each field's column letter in the
 * uploaded file (default: the template order).
 */
export function validateImportRows(rows: RawRow[], lookups: ImportLookups, columns: Partial<Record<ImportColumnKey, string>> = {}): { employees: ImportEmployee[]; errors: ImportError[] } {
  const errors: ImportError[] = [];
  const position = new Map(lookups.positions.map((name) => [fold(name), name]));
  const division = new Map(lookups.divisions.map((name) => [fold(name), name]));
  const location = new Map(lookups.locations.map((item) => [fold(item.name), item]));
  const contract = new Map(CONTRACT_TYPES.map((name) => [fold(name), name]));
  const firstRowOfEmail = new Map<string, number>();
  const employees: ImportEmployee[] = [];

  for (const { row, cells } of rows) {
    const fail = (key: ImportColumnKey, message: string) => {
      const index = IMPORT_COLUMNS.findIndex((column) => column.key === key);
      errors.push({ row, column: columns[key] ?? columnLetter(index + 1), field: IMPORT_COLUMNS[index].header, message });
    };
    const text = (key: ImportColumnKey) => { const value = cells[key]; return value instanceof Date ? "" : (value ?? "").trim(); };
    const required = (key: ImportColumnKey) => {
      const value = cells[key];
      const empty = value === null || value === undefined || (typeof value === "string" && !value.trim());
      if (empty) fail(key, "Wajib diisi.");
      return !empty;
    };
    const errorCount = errors.length;

    const name = text("name");
    if (required("name") && name.length > 120) fail("name", "Maksimal 120 karakter.");

    const email = text("email").toLowerCase();
    if (required("email")) {
      if (!EMAIL.test(email) || email.length > 254) fail("email", `Format email "${email}" tidak valid.`);
      else if (lookups.existingEmails.has(email)) fail("email", `Email ${email} sudah dipakai karyawan "${lookups.existingEmails.get(email)}". Data karyawan tidak boleh duplikat.`);
      else if (firstRowOfEmail.has(email)) fail("email", `Email ${email} duplikat dengan baris ${firstRowOfEmail.get(email)} di file ini.`);
      else if (lookups.accountConflicts.has(email)) fail("email", lookups.accountConflicts.get(email)!);
      if (!firstRowOfEmail.has(email)) firstRowOfEmail.set(email, row);
    }

    let birthDate = "";
    if (required("birthDate")) {
      birthDate = parseImportDate(cells.birthDate ?? null) ?? "";
      if (!birthDate) fail("birthDate", "Tanggal tidak valid. Gunakan format tanggal Excel, YYYY-MM-DD, atau DD/MM/YYYY.");
      else if (birthDate > lookups.today) { fail("birthDate", "Tanggal lahir tidak boleh setelah hari ini."); birthDate = ""; }
    }

    const gender = genders[fold(text("gender"))];
    if (required("gender") && !gender) fail("gender", `"${text("gender")}" tidak dikenal. Isi Laki-laki atau Perempuan.`);

    let joinedAt = "";
    if (required("joinedAt")) {
      joinedAt = parseImportDate(cells.joinedAt ?? null) ?? "";
      if (!joinedAt) fail("joinedAt", "Tanggal tidak valid. Gunakan format tanggal Excel, YYYY-MM-DD, atau DD/MM/YYYY.");
      else if (birthDate && joinedAt <= birthDate) fail("joinedAt", "Tanggal mulai kerja harus setelah tanggal lahir.");
    }

    const positionName = position.get(fold(text("position")));
    if (required("position") && !positionName) fail("position", `Jabatan "${text("position")}" tidak ada di Master Data → Jabatan (aktif).`);
    const divisionName = division.get(fold(text("department")));
    if (required("department") && !divisionName) fail("department", `Divisi "${text("department")}" tidak ada di Master Data → Divisi (aktif).`);
    const contractType = contract.get(fold(text("contractType")));
    if (required("contractType") && !contractType) fail("contractType", `Tipe kontrak "${text("contractType")}" tidak dikenal. Isi salah satu: ${CONTRACT_TYPES.join(", ")}.`);

    let allLocations = false;
    const locationIds: string[] = [];
    if (required("locations")) {
      const names = text("locations").split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
      if (names.length === 1 && ["semua", "semua lokasi", "semua lokasi perusahaan"].includes(fold(names[0]))) allLocations = true;
      else {
        const unknown = names.filter((item) => !location.has(fold(item)));
        if (unknown.length) fail("locations", `Lokasi "${unknown.join(", ")}" tidak ada di Master Data → Lokasi Kerja (aktif). Isi "Semua" atau nama lokasi.`);
        else locationIds.push(...new Set(names.map((item) => location.get(fold(item))!.id)));
      }
    }

    if (errors.length === errorCount) employees.push({ row, name, email, birthDate, gender, joinedAt, position: positionName!, department: divisionName!, contractType: contractType!, allLocations, locationIds });
  }
  return { employees, errors };
}
