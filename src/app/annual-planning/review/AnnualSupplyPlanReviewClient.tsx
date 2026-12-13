"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardCheck, FileCheck2, PackageSearch } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { finalizeDepartmentAnnualSupplyPlan, reviewAnnualSupplyPlanItem } from "@/lib/supabase/mutations";
import type { AnnualSupplyPlanItem, DepartmentAnnualSupplyPlan } from "@/lib/types";
import { todayPh } from "@/lib/datetime";

type Draft = { decision: AnnualSupplyPlanItem["reviewStatus"]; quantity: number; remarks: string };
function pretty(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()); }

export function AnnualSupplyPlanReviewClient({ plans }: { plans: DepartmentAnnualSupplyPlan[] }) {
  const router = useRouter();
  const [busyItem, setBusyItem] = useState<number | null>(null);
  const [busyPlan, setBusyPlan] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [finalRemarks, setFinalRemarks] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isPending, startTransition] = useTransition();

  const totalItems = plans.reduce((sum, plan) => sum + plan.items.length, 0);
  const pendingItems = plans.reduce((sum, plan) => sum + plan.items.filter((item) => item.reviewStatus === "pending").length, 0);

  function draftFor(item: AnnualSupplyPlanItem): Draft {
    return drafts[item.planItemId] ?? {
      decision: "approved",
      quantity: item.departmentRequestedQuantity,
      remarks: "",
    };
  }

  function updateDraft(item: AnnualSupplyPlanItem, patch: Partial<Draft>) {
    setDrafts((previous) => ({ ...previous, [item.planItemId]: { ...draftFor(item), ...patch } }));
  }

  async function saveDecision(item: AnnualSupplyPlanItem, plan: DepartmentAnnualSupplyPlan) {
    if (plan.submissionDeadline && plan.submissionDeadline < todayPh()) {
      setError("The academic-year submission deadline has passed. This cycle is now read-only.");
      return;
    }
    const draft = draftFor(item);
    setBusyItem(item.planItemId); setError(""); setNotice("");
    const result = await reviewAnnualSupplyPlanItem(item.planItemId, draft.decision as Exclude<AnnualSupplyPlanItem["reviewStatus"], "pending">, draft.quantity, draft.remarks);
    if (result.error) setError(result.error);
    else { setNotice(`${item.itemName}: ${pretty(draft.decision)} decision saved.`); router.refresh(); }
    setBusyItem(null);
  }

  function finalize(plan: DepartmentAnnualSupplyPlan) {
    if (plan.submissionDeadline && plan.submissionDeadline < todayPh()) {
      setError("The academic-year submission deadline has passed. The cycle must be finalized by the Admin or authorized Supply Officer.");
      return;
    }
    if (plan.items.some((item) => item.reviewStatus === "pending")) { setError("Review every item in the plan before finalizing it."); return; }
    setError(""); setNotice("");
    startTransition(async () => {
      setBusyPlan(plan.planId);
      const result = await finalizeDepartmentAnnualSupplyPlan(plan.planId, finalRemarks[plan.planId] ?? "");
      if (result.error) setError(result.error);
      else { setNotice(`${plan.planRef} was finalized: ${pretty(result.data?.outcome ?? "finalized")}.`); router.refresh(); }
      setBusyPlan(null);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Plans for Review" value={plans.length} hint="departmental annual plans" icon={ClipboardCheck}/>
        <StatCard label="Plan Items" value={totalItems} hint="consolidated item lines" icon={PackageSearch}/>
        <StatCard label="Awaiting Decision" value={pendingItems} hint="item lines not yet reviewed" icon={FileCheck2}/>
      </div>
      {error && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs font-medium text-ok-text">{notice}</p>}
      {plans.length > 0 && <p className="rounded-lg border border-border-soft bg-background px-3 py-2 text-xs text-muted-2">Available stock and unit cost are read from the current inventory during review. Pending purchase orders are not represented as a separate record in the current database, so verify any expected incoming deliveries before final approval.</p>}
      {plans.map((plan) => {
        const deadlinePassed = Boolean(plan.submissionDeadline && plan.submissionDeadline < todayPh());
        return (
        <Card key={plan.planId}>
          <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex flex-col gap-1"><CardHeader title={`${plan.planRef} — ${plan.department}`}/><p className="text-xs text-muted-2">AY {plan.academicYear} · Submitted {plan.submittedAt.slice(0, 10)} · Deadline {plan.submissionDeadline ?? "Not set"}</p></div><Badge tone={deadlinePassed ? "neutral" : "gold"}>{deadlinePassed ? "Deadline passed — read-only" : "Awaiting Supply Office review"}</Badge></div>
          {deadlinePassed && <p className="rounded-md border border-gold-border bg-gold-bg px-3 py-2 text-xs text-gold-text">The planning deadline has passed. This plan is visible for reference, but no further Supply Office decisions can be saved. The Admin or authorized Supply Officer may finalize the overall cycle.</p>}
          {plan.purpose && <p className="text-xs text-muted">Department remarks: {plan.purpose}</p>}
          <div className="flex flex-col gap-3">
            {plan.items.map((item) => {
              const draft = draftFor(item);
              return (
                <div key={item.planItemId} className="rounded-lg border border-border-soft p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div className="flex flex-col gap-1"><span className="text-sm font-bold">{item.itemName} · {item.departmentRequestedQuantity} {item.unit}</span><span className="text-xs text-muted-2">{item.specifications} · {item.sourceCount || "Multiple / linked"} source requirement(s)</span></div><Badge tone={item.reviewStatus === "pending" ? "low" : item.reviewStatus === "approved" || item.reviewStatus === "partially_approved" ? "ok" : "gold"}>{pretty(item.reviewStatus)}</Badge></div>
                  <div className="grid grid-cols-2 gap-3 rounded-md bg-background p-3 text-xs sm:grid-cols-3"><p><strong>Available stock:</strong> {item.availableStock} {item.unit}</p><p><strong>Estimated unit cost:</strong> {item.estimatedUnitCost == null ? "Not available" : `₱${item.estimatedUnitCost.toLocaleString()}`}</p><p><strong>Department demand:</strong> {item.departmentRequestedQuantity} {item.unit}</p><p><strong>Estimated remaining need:</strong> {Math.max(0, item.departmentRequestedQuantity - item.availableStock)} {item.unit}</p></div>
                  {item.reviewStatus === "pending" && !deadlinePassed ? (
                    <>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_150px]">
                        <Field label="Supply Office decision"><select value={draft.decision} onChange={(event) => { const decision = event.target.value as Draft["decision"]; updateDraft(item, { decision, quantity: decision === "approved" ? item.departmentRequestedQuantity : decision === "partially_approved" ? Math.max(1, Math.floor(item.departmentRequestedQuantity / 2)) : 0 }); }} className="input"><option value="approved">Approve full quantity</option><option value="partially_approved" disabled={item.departmentRequestedQuantity <= 1}>Partially approve</option><option value="deferred">Defer</option><option value="not_recommended">Not recommended</option></select></Field>
                        <Field label="Approved quantity"><input type="text" inputMode="numeric" pattern="[0-9]*" value={draft.quantity} disabled={draft.decision === "deferred" || draft.decision === "not_recommended"} onChange={(event) => { const value = event.target.value; if (value === "") updateDraft(item, { quantity: 0 }); else if (/^\d+$/.test(value)) updateDraft(item, { quantity: Number(value) }); }} className="input"/></Field>
                      </div>
                      <Field label="Review remarks"><textarea rows={2} value={draft.remarks} onChange={(event) => updateDraft(item, { remarks: event.target.value })} placeholder="Explain quantity adjustments, deferral, or non-recommendation." className="input h-auto resize-y py-2"/></Field>
                      <div className="flex justify-end"><Button variant="dark" className="h-8 px-3 text-xs" disabled={busyItem === item.planItemId} onClick={() => saveDecision(item, plan)}><CheckCircle2 size={14}/>{busyItem === item.planItemId ? "Saving..." : "Save decision"}</Button></div>
                    </>
                  ) : (
                    <p className="text-xs text-muted">Decision: <strong>{pretty(item.reviewStatus)}</strong> · Approved quantity: <strong>{item.approvedQuantity ?? 0}</strong>{item.reviewRemarks ? ` · ${item.reviewRemarks}` : ""}</p>
                  )}
                </div>
              );
            })}
          </div>
          {deadlinePassed ? (
            <p className="text-xs text-muted-2">Department plan review is read-only because the cycle deadline has passed.</p>
          ) : (
            <>
              <Field label="Final plan remarks"><textarea rows={2} value={finalRemarks[plan.planId] ?? ""} onChange={(event) => setFinalRemarks((previous) => ({ ...previous, [plan.planId]: event.target.value }))} placeholder="Optional overall Supply Office remarks" className="input h-auto resize-y py-2"/></Field>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3"><span className="text-xs text-muted-2">{plan.items.filter((item) => item.reviewStatus !== "pending").length} of {plan.items.length} item decisions completed</span><Button onClick={() => finalize(plan)} disabled={isPending || busyPlan === plan.planId || plan.items.some((item) => item.reviewStatus === "pending")}><CheckCircle2 size={14}/>{busyPlan === plan.planId ? "Finalizing..." : "Finalize Department Plan"}</Button></div>
            </>
          )}
        </Card>
      ); })}
      {plans.length === 0 && <Card><p className="py-8 text-center text-sm text-muted-2">No departmental annual supply plans are awaiting review. Plans appear here as soon as Department Heads submit them during an active academic-year cycle.</p></Card>}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-muted">{label}{children}</label>; }
