import type { Metadata } from "next";
import { LeaveRulesForm } from "@/features/leave-reports/components/leave-rules-form";
import { SpecialLeaveTypesPanel } from "@/features/leave-requests/components/special-leave-types-panel";
import { getLeaveRules } from "@/features/leave-requests/server/annual-balance";
import { listSpecialLeaveTypes } from "@/features/leave-requests/server/special-types";
import { requireCompanyRole } from "@/lib/current-company";

export const metadata: Metadata = { title: "Aturan Cuti" };

/** Master Data → Aturan Cuti: Cuti Tahunan rules and the company's kinds of Cuti Khusus. */
export default async function Page() {
  const context = await requireCompanyRole(["admin", "general_manager", "hrd"]);
  const [rules, specialTypes] = await Promise.all([getLeaveRules(context.companyId), listSpecialLeaveTypes(context.companyId)]);
  return <>
    <div className="master-page-head"><span>Master Data</span><h1>Aturan Cuti</h1><p>Beranda / Master Data / Aturan Cuti</p></div>
    <div className="leave-rules-grid">
      <section className="leave-rules-card"><h2 className="leave-rules-section-title">Cuti Tahunan</h2><LeaveRulesForm rules={rules}/></section>
      <section className="leave-rules-card"><h2 className="leave-rules-section-title">Jenis Cuti Khusus</h2><SpecialLeaveTypesPanel initialKinds={specialTypes}/></section>
    </div>
  </>;
}
