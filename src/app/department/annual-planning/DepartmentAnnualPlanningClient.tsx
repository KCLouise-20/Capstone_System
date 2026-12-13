"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck, MessageSquareText, Send, Users } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { createDepartmentAnnualSupplyPlan, reviewAnnualSupplyNeed } from "@/lib/supabase/mutations";
import type { AnnualSupplyNeed, DepartmentAnnualSupplyPlanningData } from "@/lib/types";

function pretty(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()); }
function tone(status: AnnualSupplyNeed["status"]) {
  if (status === "endorsed" || status === "included") return "ok" as const;
  if (status === "rejected") return "critical" as const;
  if (status === "returned") return "gold" as const;
  return "low" as const;
}

export function DepartmentAnnualPlanningClient({ data }: { data: DepartmentAnnualSupplyPlanningData }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [isCreating, startCreate] = useTransition();
  const [remarks, setRemarks] = useState<Record<number, string>>({});
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [purpose, setPurpose] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const submitted = data.needs.filter((need) => need.status === "submitted").length;
  const endorsed = data.needs.filter((need) => need.status === "endorsed").length;
  const returned = data.needs.filter((need) => need.status === "returned").length;
  const endorsedIds = useMemo(
    () => data.needs.filter((need) => need.status === "endorsed").map((need) => need.needId),
    [data.needs],
  );
  const selectedEndorsed = useMemo(() => data.needs.filter((need) => selectedIds.has(need.needId) && need.status === "endorsed"), [data.needs, selectedIds]);
  const allEndorsedSelected = endorsedIds.length > 0 && endorsedIds.every((id) => selectedIds.has(id));
  const unresolved = data.needs.some((need) => need.status === "submitted" || need.status === "returned");
  // Department Head review and consolidation remain available throughout the active cycle.
  const canConsolidate = data.cycle?.status === "open" || data.cycle?.status === "department_review";

  function toggleNeed(id: number) {
    setSelectedIds((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function toggleAllEndorsed() {
    setSelectedIds((previous) => {
      const allSelected = endorsedIds.length > 0 && endorsedIds.every((id) => previous.has(id));
      const next = new Set(previous);
      endorsedIds.forEach((id) => {
        if (allSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  }

  async function review(need: AnnualSupplyNeed, decision: "return" | "endorse" | "reject") {
    setBusyId(need.needId); setError(""); setNotice("");
    const result = await reviewAnnualSupplyNeed(need.needId, decision, remarks[need.needId] ?? "");
    if (result.error) setError(result.error);
    else { setNotice(`${need.itemName} was ${decision === "return" ? "returned for revision" : decision === "endorse" ? "endorsed" : "rejected"}.`); setSelectedIds((previous) => { const next = new Set(previous); next.delete(need.needId); return next; }); router.refresh(); }
    setBusyId(null);
  }

  function createPlan() {
    if (!data.cycle) return;
    if (!selectedEndorsed.length) { setError("Select the endorsed requirements to consolidate."); return; }
    if (selectedEndorsed.length !== endorsed) { setError("Include every endorsed requirement in the single annual departmental plan."); return; }
    if (unresolved) { setError("Review all submitted or returned requirements before submitting the departmental plan."); return; }
    setError(""); setNotice("");
    startCreate(async () => {
      const result = await createDepartmentAnnualSupplyPlan(data.cycle!.cycleId, selectedEndorsed.map((need) => need.needId), purpose);
      if (result.error) { setError(result.error); return; }
      setNotice(`Departmental annual supply plan ${result.data?.planRef ?? ""} was submitted to the Supply Office.`);
      setSelectedIds(new Set()); setPurpose(""); router.refresh();
    });
  }

  if (!data.department) return <Card><p className="text-sm text-muted-2">Your Department Head account has no assigned department. Ask the System Administrator to assign your department.</p></Card>;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Faculty Requirements" value={data.needs.length} hint="submitted for this academic year" icon={Users}/>
        <StatCard label="Awaiting Review" value={submitted} hint="need a Department Head decision" icon={MessageSquareText}/>
        <StatCard label="Endorsed" value={endorsed} hint="ready for consolidation" icon={ClipboardCheck}/>
      </div>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-1"><CardHeader title={`Department Supply Planning — ${data.department}`}/><p className="text-xs text-muted-2">Review justified faculty requirements and consolidate matching items into one departmental annual plan.</p></div>
          {data.cycle ? <Badge tone={data.cycle.status === "department_review" ? "ok" : "gold"}>AY {data.cycle.academicYear} · {pretty(data.cycle.status)}</Badge> : <Badge tone="neutral">No active department cycle</Badge>}
        </div>
        {!data.cycle && <p className="rounded-lg bg-background p-3 text-sm text-muted-2">There is no active academic-year cycle. The Administrator must create an open cycle before Faculty / Staff and the Department Head can process annual supply requirements.</p>}
      </Card>

      {error && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs font-medium text-ok-text">{notice}</p>}

      {data.cycle && !data.plan && (data.cycle.status === "open" || data.cycle.status === "department_review") && (
        <Card>
          <CardHeader title="Faculty Requirements" action={<span className="text-xs text-muted-2">{returned} returned for revision</span>}/>
          <p className="text-xs text-muted-2">Endorse only requirements with a clear institutional purpose and reasonable quantity basis. Return incomplete submissions or reject unjustified requests with a reason.</p>
          <div className="flex flex-col divide-y divide-border-soft">
            {data.needs.map((need) => (
              <div key={need.needId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    {need.status === "endorsed" && canConsolidate && <input aria-label={`Select ${need.itemName}`} type="checkbox" checked={selectedIds.has(need.needId)} onChange={() => toggleNeed(need.needId)} className="mt-1 size-4 accent-[#17174b]"/>}
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-semibold">{need.itemName} · {need.requestedQuantity} {need.unit}</span>
                      <span className="text-xs text-muted-2">{need.requestedBy} · {need.createdAt.slice(0, 10)} · {need.categoryName || "Uncategorized"}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2"><Badge tone={tone(need.status)}>{pretty(need.status)}</Badge>{need.priority !== "normal" && <Badge tone={need.priority === "critical" ? "critical" : "gold"}>{pretty(need.priority)} priority</Badge>}</div>
                </div>
                <div className="grid grid-cols-1 gap-2 rounded-lg bg-background p-3 text-xs sm:grid-cols-2">
                  <p><strong>Specifications:</strong> {need.specifications}</p>
                  <p><strong>Expected usage:</strong> {need.expectedUsagePeriod}</p>
                  <p><strong>Intended use:</strong> {need.intendedUse}</p>
                  <p><strong>Quantity basis:</strong> {need.quantityBasis}</p>
                  <p className="sm:col-span-2"><strong>Justification:</strong> {need.justification}</p>
                  {need.priorityJustification && <p className="sm:col-span-2"><strong>Priority reason:</strong> {need.priorityJustification}</p>}
                </div>
                {need.reviewRemarks && <p className="text-xs text-muted-2">Previous remarks: {need.reviewRemarks}</p>}
                {need.status === "submitted" && (
                  <>
                    <textarea rows={2} value={remarks[need.needId] ?? ""} onChange={(event) => setRemarks((previous) => ({ ...previous, [need.needId]: event.target.value }))} placeholder="Remarks (required when returning or rejecting)" className="input h-auto resize-y py-2 text-xs"/>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="outline" className="h-8 px-2.5 text-xs" disabled={busyId === need.needId} onClick={() => review(need, "return")}>Return for revision</Button>
                      <Button variant="outline" className="h-8 px-2.5 text-xs border-critical-border text-critical-text" disabled={busyId === need.needId} onClick={() => review(need, "reject")}>Reject</Button>
                      <Button variant="dark" className="h-8 px-2.5 text-xs" disabled={busyId === need.needId} onClick={() => review(need, "endorse")}>Endorse</Button>
                    </div>
                  </>
                )}
                {need.status === "returned" && <p className="text-xs text-gold-text">Waiting for the requester to revise and resubmit this requirement.</p>}
              </div>
            ))}
            {data.needs.length === 0 && <p className="py-8 text-center text-sm text-muted-2">No annual supply requirements have been submitted by your department for this cycle.</p>}
          </div>
        </Card>
      )}

      {canConsolidate && !data.plan && (
        <Card>
          <CardHeader title="Consolidate Department Requirements"/>
          <p className="text-xs text-muted-2">Select endorsed requirements only. Matching item, specification, and unit combinations are combined, while the original faculty submissions remain linked for traceability.</p>
          {unresolved && <p className="rounded-md border border-gold-border bg-gold-bg px-3 py-2 text-xs text-gold-text">Review all submitted or returned requirements before submitting the annual departmental plan.</p>}
          <div className="flex items-center justify-between text-xs text-muted-2">
            <span>{selectedEndorsed.length} endorsed requirement(s) selected</span>
            <button
              type="button"
              aria-pressed={allEndorsedSelected}
              disabled={endorsedIds.length === 0}
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[#17174b]/25 bg-[#17174b]/5 px-3 py-2 text-xs font-semibold text-[#17174b] shadow-sm transition-colors hover:cursor-pointer hover:border-[#17174b]/50 hover:bg-[#17174b]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#17174b]/30 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={toggleAllEndorsed}
            >
              {allEndorsedSelected ? "Deselect all endorsed" : "Select all endorsed"}
            </button>
          </div>
          <textarea rows={2} value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="Department-wide purpose or consolidation remarks (optional)" className="input h-auto resize-y py-2 text-xs"/>
          <div className="flex justify-end">
            <Button
              variant="dark"
              className="h-11 min-w-[240px] justify-center gap-2 rounded-lg px-5 text-sm font-bold shadow-md transition-all hover:cursor-pointer hover:brightness-110 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#17174b]/30 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={createPlan}
              disabled={isCreating || !selectedEndorsed.length || selectedEndorsed.length !== endorsed || unresolved}
            >
              <Send size={16}/>
              {isCreating ? "Submitting plan..." : "Submit Annual Department Plan"}
            </Button>
          </div>
        </Card>
      )}

      {data.cycle?.status === "supply_review" && !data.plan && <Card><p className="text-sm text-muted-2">This academic-year cycle is now with the Supply Office. No departmental plan was created for this department in this cycle.</p></Card>}

      {data.plan && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2"><CardHeader title={`Annual Department Supply Plan · ${data.plan.planRef}`}/><Badge tone={data.plan.status === "finalized" ? "ok" : "gold"}>{data.plan.approvalOutcome ? pretty(data.plan.approvalOutcome) : pretty(data.plan.status)}</Badge></div>
          <p className="text-xs text-muted-2">AY {data.plan.academicYear} · {data.plan.department} · Submitted {data.plan.submittedAt.slice(0, 10)}</p>
          <div className="overflow-x-auto"><table className="w-full border-collapse text-xs"><thead><tr>{["Item", "Specifications", "Faculty demand", "Available stock", "Supply decision", "Approved qty", "Received", "Remaining"].map((heading) => <th key={heading} className="border-b border-border px-2 pb-2 text-left text-[10px] font-bold uppercase text-muted-2">{heading}</th>)}</tr></thead><tbody>{data.plan.items.map((item) => <tr key={item.planItemId}><td className="border-b border-border-soft px-2 py-2 font-semibold">{item.itemName}<div className="text-[10px] text-muted-2">{item.sourceCount} source request(s)</div></td><td className="border-b border-border-soft px-2 py-2 text-muted">{item.specifications}</td><td className="border-b border-border-soft px-2 py-2">{item.departmentRequestedQuantity} {item.unit}</td><td className="border-b border-border-soft px-2 py-2">{item.availableStock}</td><td className="border-b border-border-soft px-2 py-2">{pretty(item.reviewStatus)}</td><td className="border-b border-border-soft px-2 py-2">{item.approvedQuantity ?? "—"}</td><td className="border-b border-border-soft px-2 py-2">{item.receivedQuantity ?? 0}</td><td className="border-b border-border-soft px-2 py-2">{item.remainingQuantity ?? "—"}</td></tr>)}</tbody></table></div>
          <p className="text-xs text-muted-2">The plan is now handled by the Supply Office. You can review the outcome here after the Supply Officer finalizes it.</p>
        </Card>
      )}
    </div>
  );
}
