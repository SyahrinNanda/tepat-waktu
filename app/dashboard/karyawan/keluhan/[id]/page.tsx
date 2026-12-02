import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ComplaintDetail } from "@/features/complaints/components/complaint-detail";
import { complaintContext, getComplaint } from "@/features/complaints/server/complaint-service";
import { uuidParam } from "@/lib/route-params";

export const metadata: Metadata = { title: "Detail Keluhan" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ baru?: string }> };

export default async function Page({ params, searchParams }: Props) {
  const context = await complaintContext();
  const [{ id: rawId }, query] = await Promise.all([params, searchParams]);
  const id = uuidParam(rawId);
  const complaint = await getComplaint(id, context);
  if (!complaint) notFound();
  return <ComplaintDetail complaint={complaint} justCreated={query.baru === "1"}/>;
}
