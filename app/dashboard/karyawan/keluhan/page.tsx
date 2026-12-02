import type { Metadata } from "next";
import { ComplaintCharts } from "@/features/complaints/components/complaint-charts";
import { ComplaintHeader, ComplaintTable, OwnComplaintList } from "@/features/complaints/components/complaint-lists";
import { complaintContext, complaintStats, listCompanyComplaints, listOwnComplaints } from "@/features/complaints/server/complaint-service";
import { dateInTimeZone } from "@/lib/current-company";

export const metadata: Metadata = { title: "Keluhan Karyawan" };

export default async function Page() {
  const context = await complaintContext();
  if (!context.canHandle) {
    const rows = await listOwnComplaints(context.companyId, context.reporterKey);
    return <>
      <ComplaintHeader title="Keluhan Karyawan" description="Laporkan perlakuan tidak pantas di tempat kerja secara aman. Anda boleh melapor tanpa nama."/>
      <OwnComplaintList rows={rows}/>
    </>;
  }
  const rows = await listCompanyComplaints(context.companyId);
  const today = dateInTimeZone(context.timezone);
  const stats = complaintStats(rows, today);
  return <>
    <ComplaintHeader title="Keluhan Karyawan" canReport={context.canReport} description={context.isSuperAdmin
      ? "Mode Super Admin: Anda dapat menindaklanjuti laporan untuk membantu Admin dan HRD perusahaan. Super Admin tidak dapat membuat laporan."
      : "Rekap dan penanganan laporan keluhan. Hanya Admin dan HRD yang dapat membuka halaman ini."}/>
    <ComplaintCharts stats={stats}/>
    <ComplaintTable rows={rows} timeZone={context.timezone} today={today}/>
  </>;
}
