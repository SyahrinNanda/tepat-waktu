import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { companyMembers, employees, fileAssets } from "@/db/schema";
import { AttendanceError, authenticatedActor } from "@/features/attendance/server/attendance-service";
import { getPrivateObject } from "@/lib/object-storage";
import { getSubscriptionStatus, SUBSCRIPTION_EXPIRED_MESSAGE } from "@/features/subscriptions/server/subscription-status";
import { managerCanSeeEmployee } from "@/features/access/team-scope";
import { PURGED_IMAGE_PNG } from "@/features/storage/purged-placeholder";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await authenticatedActor(request);
    const { id } = await params;
    // A malformed id would make Postgres throw (500); it is simply a missing file.
    if (!z.uuid().safeParse(id).success) throw new AttendanceError("File tidak ditemukan.", 404);
    const [asset] = await db.select().from(fileAssets).where(eq(fileAssets.id, id)).limit(1);
    if (!asset) throw new AttendanceError("File tidak ditemukan.", 404);

    if (actor.platformRole !== "superadmin") {
      const [membership] = await db.select({ role: companyMembers.role }).from(companyMembers).where(and(eq(companyMembers.companyId, asset.companyId), eq(companyMembers.userId, actor.userId))).limit(1);
      if (!membership) throw new AttendanceError("Anda tidak memiliki akses ke file ini.", 403);
      // Admins keep file access (e.g. payment proofs) so they can renew; other members are locked out.
      if (!["admin", "owner"].includes(membership.role) && (await getSubscriptionStatus(asset.companyId)).state === "expired") throw new AttendanceError(SUBSCRIPTION_EXPIRED_MESSAGE, 402);
      if (asset.category === "announcement_image") {
        if (asset.purgedAt) return purgedResponse(asset.contentType);
        const object = await getPrivateObject(asset.bucket, asset.objectKey);
        return new Response(Buffer.from(object.bytes), {
          headers: { "content-type": object.contentType, "content-length": String(object.contentLength ?? object.bytes.byteLength), "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" },
        });
      }
      if (!["admin", "owner"].includes(membership.role) && asset.uploadedBy !== actor.userId) {
        const [employee] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, asset.companyId), eq(employees.userId, actor.userId))).limit(1);
        const canReviewDocument = asset.category === "employee_document" && ["general_manager", "hrd"].includes(membership.role);
        const managerOfOwner = membership.role === "manager" && ["visit_attachment", "attendance_photo"].includes(asset.category) && await managerCanSeeEmployee(asset.companyId, actor.userId, asset.ownerEmployeeId);
        const canReviewVisit = asset.category === "visit_attachment" && (["general_manager", "hrd"].includes(membership.role) || managerOfOwner);
        // Supervisors see the team's attendance records (web daily monitor, mobile team screen), so they need the proof photos too.
        const canReviewAttendance = asset.category === "attendance_photo" && (["general_manager", "hrd"].includes(membership.role) || managerOfOwner);
        if (!canReviewDocument && !canReviewVisit && !canReviewAttendance &&(!employee || employee.id !== asset.ownerEmployeeId)) throw new AttendanceError("Anda tidak memiliki akses ke file ini.", 403);
      }
    }

    if (asset.purgedAt) return purgedResponse(asset.contentType);
    const object = await getPrivateObject(asset.bucket, asset.objectKey);
    return new Response(Buffer.from(object.bytes), {
      headers: {
        "content-type": object.contentType,
        "content-length": String(object.contentLength ?? object.bytes.byteLength),
        "cache-control": "private, no-store",
        "content-disposition": `inline; filename="${asset.originalName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof AttendanceError) return NextResponse.json({ message: error.message }, { status: error.status });
    // The record exists but its object is gone from storage: a missing file, not a server fault.
    if ((error as { name?: string })?.name === "NoSuchKey") return NextResponse.json({ message: "File tidak ditemukan di penyimpanan." }, { status: 404 });
    console.error("Private file download error", error);
    return NextResponse.json({ message: "File belum dapat dimuat." }, { status: 500 });
  }
}

/**
 * The stored object was removed by a super admin's purge of old files (the record stays). Images get a
 * "File sudah dihapus" picture so every <img> and the mobile app show it; other files answer 410 with a message.
 */
function purgedResponse(contentType: string) {
  if (contentType.startsWith("image/")) {
    return new Response(new Uint8Array(PURGED_IMAGE_PNG), {
      headers: { "content-type": "image/png", "content-length": String(PURGED_IMAGE_PNG.byteLength), "cache-control": "private, max-age=3600", "x-file-purged": "1", "x-content-type-options": "nosniff" },
    });
  }
  return NextResponse.json({ message: "File ini sudah dihapus dari penyimpanan karena berumur lebih dari 3 bulan." }, { status: 410, headers: { "x-file-purged": "1" } });
}
