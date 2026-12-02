/**
 * Pure tests for the employee Excel import rules (no database).
 * Run: npx tsx scripts/test-employee-import-rules.ts
 */
import { columnLetter, headerKey, parseImportDate, validateImportRows, type ImportLookups, type RawRow } from "@/features/employees/employee-import-rules";

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  -- ${detail}` : ""}`);
}
const lookups: ImportLookups = {
  positions: ["Supervisor", "HR Specialist"], divisions: ["Operasional", "People"],
  locations: [{ id: "loc-1", name: "Kantor Pusat" }, { id: "loc-2", name: "Gudang Timur" }],
  existingEmails: new Map([["andi@tepatwaktu.id", "Andi Saputra"]]), accountConflicts: new Map(), today: "2026-11-30",
};
const good = (row: number, email: string, extra: Partial<RawRow["cells"]> = {}): RawRow => ({ row, cells: {
  name: "Budi Santoso", email, birthDate: "1995-04-12", gender: "Laki-laki", joinedAt: "2026-12-01",
  position: "supervisor", department: "OPERASIONAL", contractType: "kontrak", locations: "Semua", ...extra,
} });

// Dates
check(parseImportDate("2026-02-28") === "2026-02-28" && parseImportDate("28/02/2026") === "2026-02-28" && parseImportDate("28-2-2026") === "2026-02-28", "Tanggal: YYYY-MM-DD dan DD/MM/YYYY");
check(parseImportDate(new Date(Date.UTC(1995, 3, 12))) === "1995-04-12" && parseImportDate("46081") === "2026-02-28", "Tanggal: sel tanggal Excel dan nomor seri");
check(parseImportDate("2026-02-30") === null && parseImportDate("31/04/2026") === null && parseImportDate("besok") === null, "Tanggal tidak ada / teks ditolak");
check(columnLetter(1) === "A" && columnLetter(9) === "I" && columnLetter(27) === "AA", "Huruf kolom");
check(headerKey("Tanggal Lahir *") === headerKey("TANGGAL LAHIR"), "Judul kolom dicocokkan tanpa beda huruf/simbol");

// Valid rows: names normalised to Master Data spelling.
let result = validateImportRows([good(2, "budi@contoh.id"), good(3, "Sari@Contoh.id", { gender: "P", locations: "kantor pusat, Gudang Timur", contractType: "Harian Lepas" })], lookups);
check(result.errors.length === 0 && result.employees.length === 2, "2 baris valid", JSON.stringify(result.errors));
const [budi, sari] = result.employees;
check(budi.position === "Supervisor" && budi.department === "Operasional" && budi.contractType === "Kontrak" && budi.allLocations && budi.gender === "male", "Nama Jabatan/Divisi/Tipe mengikuti Master Data");
check(sari.email === "sari@contoh.id" && sari.gender === "female" && !sari.allLocations && sari.locationIds.join() === "loc-1,loc-2", "Email huruf kecil, lokasi tertentu");

// Duplicates: existing employee and between rows (both reported with row + column B).
result = validateImportRows([good(2, "ANDI@tepatwaktu.id"), good(3, "dup@contoh.id"), good(4, "dup@contoh.id")], lookups);
check(result.employees.length === 1 && result.errors.length === 2, "Duplikat → 2 error (baris 3 sendiri valid)", JSON.stringify(result.errors));
check(result.errors[0].row === 2 && result.errors[0].column === "B" && result.errors[0].message.includes("Andi Saputra"), "Duplikat dengan karyawan lama: baris 2 kolom B", JSON.stringify(result.errors[0]));
check(result.errors[1].row === 4 && result.errors[1].column === "B" && result.errors[1].message.includes("baris 3"), "Duplikat antar baris: baris 4 menyebut baris 3", JSON.stringify(result.errors[1]));

// Every mandatory column, with its letter.
result = validateImportRows([{ row: 7, cells: { name: "", email: "", birthDate: null, gender: "", joinedAt: "", position: "", department: "", contractType: "", locations: "" } }], lookups);
check(result.errors.length === 9 && result.errors.map((error) => error.column).join("") === "ABCDEFGHI" && result.errors.every((error) => error.row === 7 && error.message === "Wajib diisi."), "Semua kolom wajib: 9 error A–I di baris 7", JSON.stringify(result.errors));

// Wrong values.
result = validateImportRows([good(5, "x@contoh", { gender: "X", position: "Direktur", department: "Keuangan", contractType: "Freelance", locations: "Cabang Bali", birthDate: "2030-01-01" })], lookups);
const columns = result.errors.map((error) => error.column).join("");
check(columns === "BCDFGHI" && result.errors[6].message.includes('"Cabang Bali"'), "Salah format/nilai di B,C,D,F,G,H,I (tanpa error ganda di tgl mulai kerja)", columns + " " + JSON.stringify(result.errors.map((error) => error.message)));
result = validateImportRows([good(6, "y@contoh.id", { joinedAt: "1990-01-01" })], lookups);
check(result.errors[0]?.column === "E" && result.errors[0].message.includes("setelah tanggal lahir"), "Mulai kerja sebelum lahir ditolak");

// Columns in another order: the letters follow the uploaded file.
result = validateImportRows([good(2, "")], lookups, { email: "D" });
check(result.errors[0]?.column === "D", "Huruf kolom mengikuti file yang diupload");

// Account conflicts only when accounts are requested.
result = validateImportRows([good(2, "lain@pt.id")], { ...lookups, accountConflicts: new Map([["lain@pt.id", "Email ini sudah dipakai akun login di perusahaan lain."]]) });
check(result.errors[0]?.message.includes("perusahaan lain"), "Email akun perusahaan lain ditolak saat membuat akun");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
