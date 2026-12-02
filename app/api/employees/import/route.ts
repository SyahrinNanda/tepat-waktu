import { revalidatePath } from "next/cache";
import { dateInTimeZone, requireCompany } from "@/lib/current-company";
import { MAX_IMPORT_BYTES } from "@/features/employees/employee-import-rules";
import { buildEmployeeImportTemplate, importEmployees } from "@/features/employees/server/employee-import";

export const runtime = "nodejs";
const FORBIDDEN = { ok: false, message: "Import data karyawan hanya dapat dilakukan oleh Super Admin.", errors: [] };

/** Employee import is a Super Admin tool (inside a tenant chosen on /superadmin). */
async function superAdminContext() {
  const context = await requireCompany();
  return context.isSuperAdmin ? context : null;
}

/** GET: the Excel template (mandatory columns + the company's Jabatan / Divisi / Lokasi lists). */
export async function GET() {
  const context = await superAdminContext();
  if (!context) return Response.json(FORBIDDEN, { status: 403 });
  try {
    const bytes = await buildEmployeeImportTemplate(context.companyId);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="template-import-karyawan.xlsx"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("EMPLOYEE IMPORT TEMPLATE ERROR:", error);
    return Response.json({ error: "Template belum dapat dibuat." }, { status: 500 });
  }
}

/** POST (multipart: file, createAccount=on): imports all rows or none; errors carry row and column. */
export async function POST(request: Request) {
  const context = await superAdminContext();
  if (!context) return Response.json(FORBIDDEN, { status: 403 });
  try {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || !file.size) return Response.json({ ok: false, message: "Pilih file Excel (.xlsx) terlebih dahulu.", errors: [] }, { status: 400 });
    if (file.size > MAX_IMPORT_BYTES) return Response.json({ ok: false, message: `Ukuran file maksimal ${MAX_IMPORT_BYTES / 1024 / 1024} MB.`, errors: [] }, { status: 400 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    // .xlsx is a ZIP archive ("PK" header); .xls / .csv are not supported.
    if (!file.name.toLowerCase().endsWith(".xlsx") || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return Response.json({ ok: false, message: "Format file harus .xlsx (Excel). Unduh template import lalu isi datanya.", errors: [] }, { status: 400 });
    const result = await importEmployees({
      companyId: context.companyId, today: dateInTimeZone(context.timezone), bytes,
      createAccount: form?.get("createAccount") === "on", actor: { id: context.session.user.id, name: context.session.user.name },
    });
    if (result.ok) {
      revalidatePath("/dashboard/karyawan");
      revalidatePath("/dashboard");
      if (result.accounts) revalidatePath("/dashboard/pengaturan/users");
    }
    return Response.json(result, { status: result.ok ? 200 : 422 });
  } catch (error) {
    console.error("EMPLOYEE IMPORT ERROR:", error);
    return Response.json({ ok: false, message: "Import belum dapat diproses. Coba lagi.", errors: [] }, { status: 500 });
  }
}
