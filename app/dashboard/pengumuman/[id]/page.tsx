import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { db } from "@/db";
import { announcements } from "@/db/schema";
import { LinkifiedText } from "@/components/linkified-text";
import { requireCompany } from "@/lib/current-company";

export const metadata: Metadata = { title: "Detail Pemberitahuan" };
type Props = { params: Promise<{ id: string }> };

/** One announcement in full: links written in the description open in a new tab. */
export default async function Page({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const context = await requireCompany();
  const canManage = ["admin", "owner", "general_manager", "hrd"].includes(context.role);
  const [row] = await db.select().from(announcements).where(and(eq(announcements.id, id), eq(announcements.companyId, context.companyId))).limit(1);
  if (!row || (!canManage && row.status !== "published")) notFound();
  const date = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: context.timezone }).format(row.createdAt);
  return <>
    <div className="announcement-page-head"><span>Pemberitahuan</span><h1>{row.title}</h1></div>
    <article className="announcement-detail">
      <Link className="btn btn-outline btn-compact announcement-detail-back" href="/dashboard/pengumuman"><ArrowLeft size={15}/> Kembali</Link>
      {row.imageAssetId ? <Image className="announcement-detail-image" src={`/api/files/${row.imageAssetId}`} alt="" width={960} height={420} unoptimized /> : null}
      <small className="announcement-detail-date">{date}</small>
      <p className="announcement-detail-summary"><LinkifiedText text={row.summary}/></p>
      <div className="announcement-detail-content"><LinkifiedText text={row.content}/></div>
    </article>
  </>;
}
