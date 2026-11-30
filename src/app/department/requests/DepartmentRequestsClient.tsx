"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, History, PackageCheck, Send, Users } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { todayPh } from "@/lib/datetime";
import { createDepartmentConsolidatedRequest } from "@/lib/supabase/mutations";
import type { DepartmentHeadData } from "@/lib/types";

export function DepartmentRequestsClient({ data }: { data: DepartmentHeadData }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set<number>());
  const [dateNeeded, setDateNeeded] = useState(() => todayPh());
  const [purpose, setPurpose] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedRequests = useMemo(
    () => data.facultyRequests.filter((request) => selectedIds.has(request.releaseId)),
    [data.facultyRequests, selectedIds],
  );

  const selectedItems = useMemo(() => {
    const grouped = new Map<number, { itemId: number; itemName: string; unit: string; qty: number }>();
    for (const request of selectedRequests) {
      for (const line of request.items) {
        const current = grouped.get(line.itemId);
        if (current) current.qty += line.qty;
        else grouped.set(line.itemId, { itemId: line.itemId, itemName: line.itemName, unit: line.unit, qty: line.qty });
      }
    }
    return Array.from(grouped.values()).sort((a, b) => a.itemName.localeCompare(b.itemName));
  }, [selectedRequests]);

  function toggleRequest(releaseId: number) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(releaseId)) next.delete(releaseId);
      else next.add(releaseId);
      return next;
    });
    setFormError("");
    setNotice("");
  }

  function toggleAll() {
    if (selectedIds.size === data.facultyRequests.length) setSelectedIds(new Set<number>());
    else setSelectedIds(new Set(data.facultyRequests.map((request) => request.releaseId)));
    setFormError("");
    setNotice("");
  }

  function submitConsolidatedRequest() {
    if (selectedRequests.length === 0) {
      setFormError("Select at least one faculty request.");
      return;
    }
    if (!dateNeeded) {
      setFormError("Choose the date needed.");
      return;
    }

    setFormError("");
    setNotice("");
    startTransition(async () => {
      const result = await createDepartmentConsolidatedRequest(
        selectedRequests.map((request) => request.releaseId),
        dateNeeded,
        purpose,
      );
      if (result.error) {
        setFormError(result.error);
        return;
      }
      setSelectedIds(new Set<number>());
      setPurpose("");
      setNotice(`Consolidated request ${result.data?.refNo ?? ""} was submitted for Supply Officer review.`);
      router.refresh();
    });
  }


  if (!data.department) {
    return (
      <Card>
        <p className="text-sm text-muted-2">
          Your account does not have a department assigned. Ask the System Administrator to assign your Department Head account to the correct department.
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryCard icon={Users} label="Faculty Requests" value={data.facultyRequests.length} hint="awaiting consolidation" />
        <SummaryCard icon={ClipboardList} label="Consolidated Requests" value={data.consolidatedRequests.length} hint="submitted to Supply Office" />
        <SummaryCard
          icon={PackageCheck}
          label="Ready for Distribution"
          value={data.consolidatedRequests.filter((request) => request.status === "Released").length}
          hint="released by Supply Officer"
        />
      </div>

      {formError && (
        <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-[12.5px] font-medium text-critical-text">
          {formError}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-[12.5px] font-medium text-ok-text">
          {notice}
        </p>
      )}

      <Card>
        <CardHeader
          title={`Faculty Requests — ${data.department}`}
          action={
            <button onClick={toggleAll} className="text-xs font-semibold text-muted hover:text-foreground">
              {selectedIds.size === data.facultyRequests.length && data.facultyRequests.length > 0 ? "Clear selection" : "Select all"}
            </button>
          }
        />
        <p className="text-xs text-muted-2">
          Select pending faculty requests from your department. Requests already included in a consolidated request are removed from this list.
        </p>
        <div className="flex flex-col divide-y divide-border-soft">
          {data.facultyRequests.map((request) => (
            <label key={request.releaseId} className="flex cursor-pointer items-start gap-3 py-3">
              <input
                type="checkbox"
                checked={selectedIds.has(request.releaseId)}
                onChange={() => toggleRequest(request.releaseId)}
                className="mt-1 size-4 accent-[#17174b]"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
                  {request.refNo}
                  <span className="font-normal text-muted-2">{request.requestedBy}</span>
                </span>
                <span className="text-[11.5px] text-muted-2">
                  Date needed: {request.date || "—"} · {request.items.length} item{request.items.length === 1 ? "" : "s"}
                </span>
                <span className="text-[12px] text-muted">
                  {request.items.map((line) => `${line.itemName}: ${line.qty} ${line.unit}`.trim()).join(" · ") || "No request items"}
                </span>
                {request.purpose && <span className="text-[11.5px] text-muted-2">Purpose: {request.purpose}</span>}
              </span>
              <Badge tone="low">Pending</Badge>
            </label>
          ))}
          {data.facultyRequests.length === 0 && (
            <p className="py-8 text-center text-[12.5px] text-muted-2">There are no pending faculty requests available for consolidation.</p>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Consolidate Selected Requests" />
        <p className="text-xs text-muted-2">
          Matching inventory items are combined into one quantity. The original faculty requests remain linked for distribution and tracking.
        </p>
        {selectedRequests.length === 0 ? (
          <p className="rounded-lg bg-background px-3 py-5 text-center text-[12px] text-muted-2">
            Select one or more faculty requests above to preview the consolidated quantities.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12.5px]">
                <thead>
                  <tr>
                    { ["Item", "Total quantity", "Unit"].map((heading) => (
                      <th key={heading} className="border-b border-border px-3 pb-2 text-left text-[10.5px] font-bold uppercase tracking-wider text-muted-2 first:pl-0">{heading}</th>
                    ) )}
                  </tr>
                </thead>
                <tbody>
                  {selectedItems.map((item) => (
                    <tr key={item.itemId}>
                      <td className="border-b border-border-soft px-3 py-2.5 pl-0 font-semibold">{item.itemName}</td>
                      <td className="border-b border-border-soft px-3 py-2.5 font-bold">{item.qty}</td>
                      <td className="border-b border-border-soft px-3 py-2.5 text-muted">{item.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Date needed">
                <input type="date" min={todayPh()} value={dateNeeded} onChange={(event) => setDateNeeded(event.target.value)} className="input" />
              </Field>
              <Field label="Purpose / remarks">
                <input value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="Optional purpose" className="input" />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3">
              <span className="text-xs text-muted-2">{selectedRequests.length} faculty request{selectedRequests.length === 1 ? "" : "s"} selected</span>
              <Button onClick={submitConsolidatedRequest} disabled={isPending}>
                <Send size={14} />
                {isPending ? "Submitting..." : "Submit Consolidated Request"}
              </Button>
            </div>
          </>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Consolidated Request History"
          action={
            <Link
              href="/department/history"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-foreground"
            >
              <History size={14} />
              View history
            </Link>
          }
        />
        <p className="text-xs text-muted-2">
          Review previous consolidated requests, check their approval status, and record faculty distribution after supplies are released.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background px-3 py-2.5">
          <span className="text-xs font-medium text-muted">{data.consolidatedRequests.length} consolidated request{data.consolidatedRequests.length === 1 ? "" : "s"} recorded</span>
          <Link href="/department/history" className="text-xs font-semibold text-foreground underline underline-offset-2">
            Open Consolidated History
          </Link>
        </div>
      </Card>
    </div>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof ClipboardList;
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <Card className="gap-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-2">{label}</span>
        <Icon size={16} className="text-muted-2" />
      </div>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      <span className="text-[11px] text-muted-2">{hint}</span>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-muted">
      {label}
      {children}
    </label>
  );
}
