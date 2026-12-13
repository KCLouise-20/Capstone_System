"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, Eye, LockKeyhole, X, Search, CheckCircle2, Archive } from "lucide-react";
import { FilterPopover } from "@/components/ui/FilterPopover";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { advanceAnnualSupplyCycle, createAnnualSupplyCycle } from "@/lib/supabase/mutations";
import type { AnnualSupplyCycle, AnnualSupplyCycleStatus } from "@/lib/types";
import { getArchivedCycleItems, type ArchivedCycleItems } from "./archive-actions";

const ACTIVE_CYCLE_STATUSES: AnnualSupplyCycleStatus[] = ["open", "department_review", "supply_review"];
const labels: Record<AnnualSupplyCycleStatus, string> = {
  draft: "Draft", open: "Faculty submissions open", department_review: "Department Head review",
  supply_review: "Supply Office review", finalized: "Finalized", closed: "Closed / archived",
};

function parseAcademicYearRange(value: string): { startYear: number; endYear: number } | null {
  const match = value.trim().match(/^(\d{4})-(\d{4})$/);
  if (!match) return null;

  const startYear = Number(match[1]);
  const endYear = Number(match[2]);
  if (!Number.isInteger(startYear) || endYear !== startYear + 1) return null;

  return { startYear, endYear };
}

function isValidDateInput(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

type AnnualSupplyCyclesClientProps = {
  cycles: AnnualSupplyCycle[];
  canCreate: boolean;
  canFinalize: boolean;
};

export function AnnualSupplyCyclesClient({
  cycles,
  canCreate,
  canFinalize,
}: AnnualSupplyCyclesClientProps) {
  const router = useRouter();
  const [isCreating, startCreate] = useTransition();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [academicYear, setAcademicYear] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [deadline, setDeadline] = useState("");
  const academicYearRange = parseAcademicYearRange(academicYear);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [archivedCycleId, setArchivedCycleId] = useState<number | null>(null);
  const [cycleSearch, setCycleSearch] = useState("");
  const [cycleStatusFilter, setCycleStatusFilter] = useState("all");
  const archivedCycle = cycles.find((cycle) => cycle.cycleId === archivedCycleId && cycle.status === "closed");
  const visibleCycles = cycles.filter((cycle) => {
    const query = cycleSearch.trim().toLowerCase();
    const matchesSearch = !query || [cycle.academicYear, cycle.startsOn, cycle.endsOn, cycle.submissionDeadline ?? ""].some((value) => value.toLowerCase().includes(query));
    const matchesStatus = cycleStatusFilter === "all" || cycle.status === cycleStatusFilter;
    return matchesSearch && matchesStatus;
  });

  function createCycle() {
    setError(""); setNotice("");

    const yearRange = parseAcademicYearRange(academicYear);
    if (!yearRange) {
      setError("Enter a valid academic year using consecutive years, such as 2026-2027.");
      return;
    }
    if (!isValidDateInput(startsOn) || !isValidDateInput(endsOn)) {
      setError("Enter valid academic-year start and end dates.");
      return;
    }
    if (Number(startsOn.slice(0, 4)) !== yearRange.startYear) {
      setError(`The academic-year start date must fall within ${yearRange.startYear}.`);
      return;
    }
    if (Number(endsOn.slice(0, 4)) !== yearRange.endYear) {
      setError(`The academic-year end date must fall within ${yearRange.endYear}.`);
      return;
    }
    if (endsOn <= startsOn) {
      setError("The academic-year end date must be later than its start date.");
      return;
    }
    if (deadline && (!isValidDateInput(deadline) || deadline < startsOn || deadline > endsOn)) {
      setError("The submission deadline must fall between the academic-year start and end dates.");
      return;
    }

    startCreate(async () => {
      const result = await createAnnualSupplyCycle({ academicYear, startsOn, endsOn, submissionDeadline: deadline });
      if (result.error) { setError(result.error); return; }
      setAcademicYear(""); setStartsOn(""); setEndsOn(""); setDeadline("");
      setNotice("Academic-year cycle created. Faculty submissions and the Department Head and Supply Office review workflows are now open."); router.refresh();
    });
  }

  async function advance(cycle: AnnualSupplyCycle, next: AnnualSupplyCycleStatus) {
    if (cycle.status === "closed" || busyId !== null || isCreating) return;

    // Legacy drafts can only be activated by an Admin. Newly created cycles
    // start Open, so active planning uses one explicit Finalize action.
    if (cycle.status === "draft" && (next !== "open" || !canCreate)) return;
    if (ACTIVE_CYCLE_STATUSES.includes(cycle.status) && (next !== "finalized" || !canFinalize)) return;
    if (cycle.status === "finalized" && (next !== "closed" || !canCreate)) return;

    if (next === "finalized" && !window.confirm(
      `Finalize AY ${cycle.academicYear}? This ends the active planning phase for Faculty, Department Head, and Supply Office workflows. Existing submissions and review records will be preserved. The system will validate the cycle before finalizing it.`
    )) return;
    if (next === "closed" && !window.confirm(
      `Close and archive AY ${cycle.academicYear}? Its records will become view-only.`
    )) return;

    setBusyId(cycle.cycleId); setError(""); setNotice("");
    try {
      const result = await advanceAnnualSupplyCycle(cycle.cycleId, next);
      if (result.error) setError(result.error);
      else {
        setNotice(next === "finalized"
          ? `${cycle.academicYear} planning phase finalized.`
          : next === "closed"
            ? `${cycle.academicYear} closed and archived.`
            : `${cycle.academicYear} faculty submissions are now open.`);
        router.refresh();
      }
    } catch {
      setError("Could not update the planning cycle. Refresh and verify its current status before retrying.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs font-medium text-ok-text">{notice}</p>}
      {canCreate && (
      <Card>
        <CardHeader title="Create Academic-Year Cycle"/>
        <p className="text-xs text-muted-2">Create a separate planning record for each academic year. New cycles open immediately so Faculty submissions and Department Head and Supply Office reviews can proceed during the planning period. Use Finalize when the planning phase is ready to end.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Academic year (YYYY-YYYY)">
            <input
              value={academicYear}
              onChange={(event) => {
                const nextValue = event.target.value;
                const previousRange = parseAcademicYearRange(academicYear);
                const nextRange = parseAcademicYearRange(nextValue);
                setAcademicYear(nextValue);
                if (nextRange && (
                  previousRange?.startYear !== nextRange.startYear ||
                  previousRange?.endYear !== nextRange.endYear
                )) {
                  if (startsOn && Number(startsOn.slice(0, 4)) !== nextRange.startYear) setStartsOn("");
                  if (endsOn && Number(endsOn.slice(0, 4)) !== nextRange.endYear) setEndsOn("");
                  setDeadline("");
                }
              }}
              placeholder="2027-2028"
              inputMode="numeric"
              maxLength={9}
              aria-describedby="academic-year-date-help"
              className="input"
            />
          </Field>
          <Field label="Submission deadline">
            <input
              type="date"
              value={deadline}
              onChange={(event) => setDeadline(event.target.value)}
              min={startsOn || (academicYearRange ? `${academicYearRange.startYear}-01-01` : undefined)}
              max={endsOn || (academicYearRange ? `${academicYearRange.endYear}-12-31` : undefined)}
              disabled={!academicYearRange}
              className="input disabled:cursor-not-allowed disabled:opacity-50"
            />
          </Field>
          <Field label="Academic year starts">
            <input
              type="date"
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
              min={academicYearRange ? `${academicYearRange.startYear}-01-01` : undefined}
              max={academicYearRange ? `${academicYearRange.startYear}-12-31` : undefined}
              disabled={!academicYearRange}
              className="input disabled:cursor-not-allowed disabled:opacity-50"
            />
          </Field>
          <Field label="Academic year ends">
            <input
              type="date"
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
              min={academicYearRange ? `${academicYearRange.endYear}-01-01` : undefined}
              max={academicYearRange ? `${academicYearRange.endYear}-12-31` : undefined}
              disabled={!academicYearRange}
              className="input disabled:cursor-not-allowed disabled:opacity-50"
            />
          </Field>
        </div>
        <p id="academic-year-date-help" className="text-[11px] text-muted-2">
          {academicYearRange
            ? `For AY ${academicYearRange.startYear}-${academicYearRange.endYear}, the start date must be in ${academicYearRange.startYear} and the end date must be in ${academicYearRange.endYear}.`
            : "Enter a valid academic year first (for example, 2026-2027) to enable the date fields."}
        </p>
        <div className="flex justify-end"><Button onClick={createCycle} disabled={!canCreate || isCreating || busyId !== null}><CalendarPlus size={14}/>{isCreating ? "Creating..." : "Create Planning Cycle"}</Button></div>
      </Card>
      )}

      <Card>
        <CardHeader title="Academic-Year Planning History"/>
        <p className="text-xs text-muted-2">New cycles open immediately for Faculty submissions and the Department Head and Supply Office review workflows. Use Finalize to end the active planning phase; closing a finalized cycle preserves its records as a view-only archive.</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="relative min-w-0 flex-1">
            <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-2"/>
            <input value={cycleSearch} onChange={(event) => setCycleSearch(event.target.value)} placeholder="Search academic year or dates..." aria-label="Search academic-year cycles" className="input w-full pl-9"/>
          </label>
          <FilterPopover
            fields={[
              {
                key: "status",
                label: "Cycle status",
                type: "select",
                options: [
                  { value: "all", label: "All statuses" },
                  ...Object.entries(labels).map(([value, label]) => ({ value, label })),
                ],
              },
            ]}
            values={{ status: cycleStatusFilter }}
            defaults={{ status: "all" }}
            onApply={(next) => setCycleStatusFilter(next.status)}
            description="Show planning cycles at a selected workflow stage."
          />
        </div>
        <p className="text-xs text-muted-2">Showing {visibleCycles.length} of {cycles.length} cycle(s).</p>
        <div className="flex flex-col divide-y divide-border-soft">
          {visibleCycles.map((cycle) => {
            const isActive = ACTIVE_CYCLE_STATUSES.includes(cycle.status);
            return (
              <div key={cycle.cycleId} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-col gap-1"><span className="text-sm font-bold">AY {cycle.academicYear}</span><span className="text-xs text-muted-2">{cycle.startsOn} to {cycle.endsOn} · Deadline: {cycle.submissionDeadline ?? "Not set"}</span><div><Badge tone={cycle.status === "open" ? "ok" : cycle.status === "closed" || cycle.status === "finalized" ? "neutral" : "gold"}>{labels[cycle.status]}</Badge></div></div>
                {cycle.status === "draft" ? (
                  <Button variant="outline" className="h-8 px-3 text-xs" disabled={!canCreate || busyId !== null || isCreating} onClick={() => advance(cycle, "open")}>
                    {busyId === cycle.cycleId ? "Updating..." : "Open Faculty Submissions"}
                  </Button>
                ) : isActive ? (
                  <Button variant="dark" className="h-8 px-3 text-xs" disabled={!canFinalize || busyId !== null || isCreating} onClick={() => advance(cycle, "finalized")}>
                    {busyId === cycle.cycleId ? "Finalizing..." : <><CheckCircle2 size={14}/> Finalize</>}
                  </Button>
                ) : cycle.status === "finalized" ? (
                  <Button variant="outline" className="h-8 px-3 text-xs" disabled={!canCreate || busyId !== null || isCreating} onClick={() => advance(cycle, "closed")}>
                    {busyId === cycle.cycleId ? "Archiving..." : <><Archive size={14}/> Close &amp; Archive</>}
                  </Button>
                ) : (
                  <Button variant="outline" className="h-8 px-3 text-xs" onClick={() => setArchivedCycleId(cycle.cycleId)} aria-label={`View archived academic year ${cycle.academicYear}`}><Eye size={14}/> View Only</Button>
                )}
              </div>
            );
          })}
          {visibleCycles.length === 0 && <p className="py-8 text-center text-sm text-muted-2">{cycles.length === 0 ? "No academic-year planning cycles have been created." : "No cycles match your search or filters."}</p>}
        </div>
      </Card>
      {archivedCycle && <ArchivedCycleDialog key={archivedCycle.cycleId} cycle={archivedCycle} onClose={() => setArchivedCycleId(null)} />}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-muted">{label}{children}</label>; }


function ArchivedCycleDialog({ cycle, onClose }: { cycle: AnnualSupplyCycle; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ArchivedCycleItems | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<"plans" | "needs">("plans");
  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");

  useEffect(() => {
    let cancelled = false;
    getArchivedCycleItems(cycle.cycleId).then((result) => {
      if (cancelled) return;
      setData(result.data ?? null);
      setLoadError(result.error ?? "");
      setLoading(false);
    }).catch(() => {
      if (cancelled) return;
      setLoadError("Unable to load archived supply items. Please retry.");
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [cycle.cycleId, attempt]);

  const plans = data?.plans ?? [];
  const needs = data?.needs ?? [];
  const items = data?.items ?? [];
  const departmentName = (row: { departments: { dept_name: string } | null }) => row.departments?.dept_name ?? "Unknown department";
  const departments = Array.from(new Set([...plans, ...needs].map(departmentName))).sort();
  const planById = new Map(plans.map((plan) => [plan.plan_id, plan]));
  const matches = (department: string, ...values: (string | null)[]) =>
    (!departmentFilter || department === departmentFilter) &&
    [department, ...values].some((value) => (value ?? "").toLowerCase().includes(search.trim().toLowerCase()));
  const visibleItems = items.filter((item) => {
    const plan = planById.get(item.plan_id);
    return plan && matches(departmentName(plan), plan.plan_ref, item.item_name, item.specifications, item.category_name);
  });
  const visibleNeeds = needs.filter((need) => matches(departmentName(need), need.item_name, need.specifications, need.category_name));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  const details = [
    ["Academic year", cycle.academicYear],
    ["Start date", cycle.startsOn],
    ["End date", cycle.endsOn],
    ["Submission deadline", cycle.submissionDeadline ?? "Not set"],
    ["Created on", cycle.createdAt ? new Date(cycle.createdAt).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" }) : "—"],
    ["Status", labels[cycle.status]],
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="archived-cycle-title"
      aria-describedby="archived-cycle-description"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-6xl overflow-y-auto rounded-xl border border-border-soft bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
        <div>
          <h2 id="archived-cycle-title" className="text-base font-bold">Archived Academic-Year Cycle</h2>
          <p className="mt-1 text-xs text-muted">AY {cycle.academicYear}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close archived cycle details" className="rounded-lg p-2 text-muted hover:bg-background"><X size={17}/></button>
      </div>
      <div className="flex flex-col gap-4 px-5 py-4">
        <div className="flex items-center gap-2 rounded-lg border border-border-soft bg-background p-3">
          <LockKeyhole size={16} className="shrink-0 text-muted"/>
          <p id="archived-cycle-description" className="text-xs text-muted">This cycle is archived. Its planning details are read-only and cannot be changed from this view.</p>
          <Badge tone="neutral" className="shrink-0">View Only</Badge>
        </div>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          {details.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[10px] font-bold uppercase tracking-wide text-muted">{label}</dt>
              <dd className="mt-1 break-words text-sm font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        <section aria-label="Archived supply items" className="flex flex-col gap-3 border-t border-border-soft pt-4">
          <div>
            <h3 className="text-sm font-bold">Supply Items Recorded in This Cycle</h3>
            <p className="mt-1 text-xs text-muted">Review consolidated plans and original submissions separately to avoid counting the same requirements twice.</p>
          </div>
          {loading ? <p role="status" className="py-8 text-center text-xs text-muted">Loading archived items...</p> : loadError ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-critical-border bg-critical-bg p-3 text-xs text-critical-text">
              <span>{loadError}</span><Button variant="outline" onClick={() => { setLoading(true); setLoadError(""); setAttempt((v) => v + 1); }}>Retry</Button>
            </div>
          ) : data && (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[["Departmental plans", plans.length], ["Consolidated item lines", items.length], ["Original submissions", needs.length]].map(([label, count]) => (
                  <div key={label} className="rounded-lg border border-border-soft p-3"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-xl font-bold">{count}</p></div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2" aria-label="Archive item views">
                  <Button variant={view === "plans" ? "dark" : "outline"} aria-pressed={view === "plans"} onClick={() => setView("plans")}>Departmental Plan Items ({items.length})</Button>
                  <Button variant={view === "needs" ? "dark" : "outline"} aria-pressed={view === "needs"} onClick={() => setView("needs")}>Original Submissions ({needs.length})</Button>
                </div>
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                  <label className="relative min-w-0 flex-1 sm:w-64">
                    <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-2"/>
                    <input className="input w-full pl-9" aria-label="Search archived items" placeholder="Search item or specification..." value={search} onChange={(e) => setSearch(e.target.value)}/>
                  </label>
                  <FilterPopover
                    fields={[
                      { key: "department", label: "Department", type: "select", options: [{ value: "", label: "All archived departments" }, ...departments.map((value) => ({ value, label: value }))] },
                    ]}
                    values={{ department: departmentFilter }}
                    defaults={{ department: "" }}
                    onApply={(next) => setDepartmentFilter(next.department)}
                    description="Filter archived items by their original department."
                  />
                </div>
              </div>
              <p role="status" className="text-xs text-muted">{view === "plans" ? visibleItems.length : visibleNeeds.length} matching item record(s)</p>
              <div className="overflow-x-auto rounded-lg border border-border-soft" tabIndex={0} role="region" aria-label="Archived items table">
                {view === "plans" ? (
                  <table className="w-full min-w-[950px] text-left text-xs">
                    <thead className="bg-background text-[10px] uppercase tracking-wide text-muted"><tr>{["Item / Specifications", "Department / Plan", "Requested", "Stock at review", "Approved", "Review outcome", "Remarks"].map((heading) => <th key={heading} scope="col" className="px-3 py-3 font-bold">{heading}</th>)}</tr></thead>
                    <tbody>{visibleItems.map((item) => {
                      const plan = planById.get(item.plan_id)!;
                      return <tr key={item.plan_item_id} className="border-t border-border-soft align-top">
                        <td className="px-3 py-3"><div className="font-semibold">{item.item_name}</div><div className="mt-1 text-muted">{item.specifications || "—"}</div><div className="mt-1 text-[10px] text-muted">{item.category_name || "—"}</div></td>
                        <td className="px-3 py-3">{departmentName(plan)}<div className="mt-1 text-[10px] text-muted">{plan.plan_ref ?? `PLAN-${plan.plan_id}`}</div><div className="text-[10px] text-muted">{prettyStatus(plan.status)}</div></td>
                        <td className="px-3 py-3">{item.department_requested_quantity} {item.unit}</td>
                        <td className="px-3 py-3">{item.available_stock_snapshot} {item.unit}</td>
                        <td className="px-3 py-3 font-bold">{item.approved_quantity === null ? "—" : `${item.approved_quantity} ${item.unit}`}</td>
                        <td className="px-3 py-3"><Badge tone={archiveTone(item.review_status)}>{prettyStatus(item.review_status)}</Badge></td>
                        <td className="whitespace-pre-wrap break-words px-3 py-3 text-muted">{item.review_remarks || "—"}</td>
                      </tr>;
                    })}{visibleItems.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-muted">{items.length ? "No items match your filters." : "No departmental plan items were recorded for this cycle."}</td></tr>}</tbody>
                  </table>
                ) : (
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead className="bg-background text-[10px] uppercase tracking-wide text-muted"><tr>{["Item / Specifications", "Department", "Requested", "Submission status", "Remarks"].map((heading) => <th key={heading} scope="col" className="px-3 py-3 font-bold">{heading}</th>)}</tr></thead>
                    <tbody>{visibleNeeds.map((need) => <tr key={need.need_id} className="border-t border-border-soft align-top">
                      <td className="px-3 py-3"><div className="font-semibold">{need.item_name}</div><div className="mt-1 text-muted">{need.specifications || "—"}</div><div className="mt-1 text-[10px] text-muted">{need.category_name || "—"}</div></td>
                      <td className="px-3 py-3">{departmentName(need)}</td>
                      <td className="px-3 py-3">{need.requested_quantity} {need.unit}</td>
                      <td className="px-3 py-3"><Badge tone={archiveTone(need.status)}>{prettyStatus(need.status)}</Badge></td>
                      <td className="whitespace-pre-wrap break-words px-3 py-3 text-muted">{need.review_remarks || "—"}</td>
                    </tr>)}{visibleNeeds.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-muted">{needs.length ? "No submissions match your filters." : "No original submissions are visible for this cycle. If submissions exist, verify that the archived-submissions read policy is installed."}</td></tr>}</tbody>
                  </table>
                )}
              </div>
              <p className="text-xs text-muted">Historical stock figures are snapshots from review, not the current inventory balance. Inactive departments remain visible here for historical accuracy.</p>
            </>
          )}
        </section>
      </div>
      <div className="flex justify-end border-t border-border-soft px-5 py-3">
        <Button variant="outline" onClick={onClose}>Close</Button>
      </div>
    </dialog>
  );
}

function prettyStatus(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function archiveTone(status: string): "ok" | "low" | "critical" | "neutral" {
  if (["approved", "endorsed", "included"].includes(status)) return "ok";
  if (["rejected", "not_recommended"].includes(status)) return "critical";
  if (["partially_approved", "pending", "returned", "deferred", "submitted"].includes(status)) return "low";
  return "neutral";
}
