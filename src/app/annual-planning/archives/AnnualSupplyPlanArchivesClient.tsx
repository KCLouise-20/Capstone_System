"use client";

import { useMemo, useState } from "react";
import { Archive, Search } from "lucide-react";
import { FilterPopover } from "@/components/ui/FilterPopover";
import { Card, CardHeader } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { Badge } from "@/components/ui/Badge";
import type { DepartmentAnnualSupplyPlan } from "@/lib/types";

function pretty(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()); }

export function AnnualSupplyPlanArchivesClient({ plans }: { plans: DepartmentAnnualSupplyPlan[] }) {
  const [search, setSearch] = useState("");
  const [academicYear, setAcademicYear] = useState("All academic years");
  const years = useMemo(() => ["All academic years", ...Array.from(new Set(plans.map((plan) => plan.academicYear)))], [plans]);
  const filtered = useMemo(() => plans.filter((plan) => {
    const matchesYear = academicYear === "All academic years" || plan.academicYear === academicYear;
    const haystack = `${plan.planRef} ${plan.department} ${plan.academicYear} ${plan.items.map((item) => item.itemName).join(" ")}`.toLowerCase();
    return matchesYear && haystack.includes(search.toLowerCase().trim());
  }), [plans, academicYear, search]);
  const totalApproved = plans.reduce((sum, plan) => sum + plan.items.reduce((inner, item) => inner + (item.approvedQuantity ?? 0), 0), 0);
  const totalRequested = plans.reduce((sum, plan) => sum + plan.items.reduce((inner, item) => inner + item.departmentRequestedQuantity, 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Finalized Plans" value={plans.length} hint="archived departmental plans" icon={Archive}/>
        <StatCard label="Requested Quantity" value={totalRequested.toLocaleString()} hint="all finalized plan lines"/>
        <StatCard label="Approved Quantity" value={totalApproved.toLocaleString()} hint="validated by the Supply Office"/>
      </div>
      <Card>
        <CardHeader title="Archived Annual Plans"/>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3">
            <Search size={15} className="shrink-0 text-muted-2" aria-hidden="true"/>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search plan, department, or item..." aria-label="Search archived annual plans" className="w-full min-w-0 bg-transparent text-[13px] outline-none placeholder:text-muted-2"/>
          </label>
          <FilterPopover
            fields={[
              { key: "year", label: "Academic year", type: "select", options: years.map((value) => ({ value, label: value })) },
            ]}
            values={{ year: academicYear }}
            defaults={{ year: "All academic years" }}
            onApply={(next) => setAcademicYear(next.year)}
            description="Show finalized annual plans from a selected academic year."
          />
        </div>
        <p className="text-xs text-muted-2">Showing {filtered.length} of {plans.length} finalized annual plans. Archived records are read-only.</p>
      </Card>
      {filtered.map((plan) => (
        <Card key={plan.planId}>
          <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex flex-col gap-1"><CardHeader title={`${plan.planRef} — ${plan.department}`}/><p className="text-xs text-muted-2">AY {plan.academicYear} · Finalized {plan.submittedAt.slice(0, 10)}</p></div><Badge tone={plan.approvalOutcome === "approved" ? "ok" : plan.approvalOutcome === "partially_approved" ? "gold" : "critical"}>{pretty(plan.approvalOutcome ?? "finalized")}</Badge></div>
          {plan.purpose && <p className="text-xs text-muted">Department remarks: {plan.purpose}</p>}
          <div className="overflow-x-auto"><table className="w-full border-collapse text-xs"><thead><tr>{["Item", "Specifications", "Requested", "Available stock", "Approved", "Received", "Remaining", "Outcome", "Remarks"].map((heading) => <th key={heading} className="border-b border-border px-2 pb-2 text-left text-[10px] font-bold uppercase text-muted-2">{heading}</th>)}</tr></thead><tbody>{plan.items.map((item) => <tr key={item.planItemId}><td className="border-b border-border-soft px-2 py-2 font-semibold">{item.itemName}<div className="text-[10px] text-muted-2">{item.sourceCount} original submission(s)</div></td><td className="border-b border-border-soft px-2 py-2 text-muted">{item.specifications}</td><td className="border-b border-border-soft px-2 py-2">{item.departmentRequestedQuantity} {item.unit}</td><td className="border-b border-border-soft px-2 py-2">{item.availableStock}</td><td className="border-b border-border-soft px-2 py-2 font-bold">{item.approvedQuantity ?? 0} {item.unit}</td><td className="border-b border-border-soft px-2 py-2">{item.receivedQuantity ?? 0} {item.unit}</td><td className="border-b border-border-soft px-2 py-2">{item.remainingQuantity ?? 0} {item.unit}</td><td className="border-b border-border-soft px-2 py-2"><Badge tone={item.reviewStatus === "approved" || item.reviewStatus === "partially_approved" ? "ok" : "gold"}>{pretty(item.reviewStatus)}</Badge></td><td className="border-b border-border-soft px-2 py-2 text-muted">{item.reviewRemarks ?? "—"}</td></tr>)}</tbody></table></div>
        </Card>
      ))}
      {filtered.length === 0 && <Card><p className="py-8 text-center text-sm text-muted-2">No finalized annual supply plans match the selected filters.</p></Card>}
    </div>
  );
}
