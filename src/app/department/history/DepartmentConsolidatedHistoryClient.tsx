"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { History, Search } from "lucide-react";
import { FilterPopover } from "@/components/ui/FilterPopover";
import { Badge, requestStatusTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { recordDepartmentDistribution } from "@/lib/supabase/mutations";
import type { DepartmentConsolidatedRequest } from "@/lib/types";

const statusOptions = ["All statuses", "Pending", "Approved", "Released", "Rejected"] as const;
const distributionOptions = ["All distribution states", "Not Started", "Partially Distributed", "Fully Distributed"] as const;
const periodOptions = ["All time", "This week", "This month", "This year"] as const;
const sortOptions = ["Newest first", "Oldest first", "Reference A–Z", "Reference Z–A"] as const;

type DistributionState = "Not Started" | "Partially Distributed" | "Fully Distributed";

function getDistributionState(request: DepartmentConsolidatedRequest): DistributionState {
  const approved = request.items.reduce((sum, item) => sum + item.qty, 0);
  const distributed = request.distributionLines.reduce((sum, line) => sum + line.qtyDistributed, 0);
  if (approved <= 0 || distributed <= 0) return "Not Started";
  if (distributed >= approved) return "Fully Distributed";
  return "Partially Distributed";
}

function isWithinPeriod(createdAt: string, period: (typeof periodOptions)[number]): boolean {
  if (period === "All time") return true;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return false;
  const now = new Date();
  if (period === "This year") return created.getFullYear() === now.getFullYear();
  if (period === "This month") {
    return created.getFullYear() === now.getFullYear() && created.getMonth() === now.getMonth();
  }

  const startOfWeek = new Date(now);
  startOfWeek.setHours(0, 0, 0, 0);
  const daysSinceMonday = (startOfWeek.getDay() + 6) % 7;
  startOfWeek.setDate(startOfWeek.getDate() - daysSinceMonday);
  return created >= startOfWeek && created <= now;
}

export function DepartmentConsolidatedHistoryClient({
  department,
  requests,
}: {
  department: string | null;
  requests: DepartmentConsolidatedRequest[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<(typeof statusOptions)[number]>("All statuses");
  const [distributionFilter, setDistributionFilter] = useState<(typeof distributionOptions)[number]>("All distribution states");
  const [periodFilter, setPeriodFilter] = useState<(typeof periodOptions)[number]>("All time");
  const [sort, setSort] = useState<(typeof sortOptions)[number]>("Newest first");
  const [distributionInputs, setDistributionInputs] = useState<Record<number, string>>({});
  const [actingLineId, setActingLineId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isPending, startTransition] = useTransition();

  const filteredRequests = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = requests.filter((request) => {
      const matchesSearch = !query || [
        request.risNo,
        request.purpose,
        ...request.sourceRequests.flatMap((source) => [source.refNo, source.requestedBy]),
      ].some((value) => value.toLowerCase().includes(query));
      const matchesStatus = statusFilter === "All statuses" || request.status === statusFilter;
      const distributionState = getDistributionState(request);
      const matchesDistribution = distributionFilter === "All distribution states" || distributionState === distributionFilter;
      return matchesSearch && matchesStatus && matchesDistribution && isWithinPeriod(request.createdAt, periodFilter);
    });

    return filtered.sort((a, b) => {
      if (sort === "Newest first") return b.createdAt.localeCompare(a.createdAt);
      if (sort === "Oldest first") return a.createdAt.localeCompare(b.createdAt);
      if (sort === "Reference A–Z") return a.risNo.localeCompare(b.risNo);
      return b.risNo.localeCompare(a.risNo);
    });
  }, [requests, search, statusFilter, distributionFilter, periodFilter, sort]);

  function recordDistribution(request: DepartmentConsolidatedRequest, sourceReleaseItemId: number, remaining: number) {
    const raw = distributionInputs[sourceReleaseItemId] ?? "";
    const quantity = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(quantity) || quantity <= 0 || quantity > remaining) {
      setError(`Enter a whole-number quantity from 1 to ${remaining}.`);
      setNotice("");
      return;
    }

    setError("");
    setNotice("");
    setActingLineId(sourceReleaseItemId);
    startTransition(async () => {
      const result = await recordDepartmentDistribution(request.id, sourceReleaseItemId, quantity);
      setActingLineId(null);
      if (result.error) {
        setError(result.error);
        return;
      }
      setDistributionInputs((previous) => ({ ...previous, [sourceReleaseItemId]: "" }));
      setNotice(`Distribution recorded for ${request.risNo}.`);
      router.refresh();
    });
  }

  if (!department) {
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
      {error && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-[12.5px] font-medium text-critical-text">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-[12.5px] font-medium text-ok-text">{notice}</p>}

      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3">
            <Search size={15} className="shrink-0 text-muted-2" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search DREQ, RIS, purpose, or faculty..."
              aria-label="Search consolidated requests"
              className="w-full min-w-0 bg-transparent text-[13px] outline-none placeholder:text-muted-2"
            />
          </label>
          <FilterPopover
            fields={[
              { key: "status", label: "Request status", type: "select", options: statusOptions.map((value) => ({ value, label: value })) },
              { key: "distribution", label: "Distribution", type: "select", options: distributionOptions.map((value) => ({ value, label: value })) },
              { key: "period", label: "Date range", type: "select", options: periodOptions.map((value) => ({ value, label: value })) },
              { key: "sort", label: "Sort by", type: "select", options: sortOptions.map((value) => ({ value, label: value })) },
            ]}
            values={{ status: statusFilter, distribution: distributionFilter, period: periodFilter, sort }}
            defaults={{ status: "All statuses", distribution: "All distribution states", period: "All time", sort: "Newest first" }}
            onApply={(next) => {
              setStatusFilter(next.status as (typeof statusOptions)[number]);
              setDistributionFilter(next.distribution as (typeof distributionOptions)[number]);
              setPeriodFilter(next.period as (typeof periodOptions)[number]);
              setSort(next.sort as (typeof sortOptions)[number]);
            }}
            description="Filter consolidated requests by status, distribution progress, or date."
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-3">
          <span className="text-xs text-muted-2">Showing {filteredRequests.length} of {requests.length} consolidated requests</span>
          {(search || statusFilter !== "All statuses" || distributionFilter !== "All distribution states" || periodFilter !== "All time" || sort !== "Newest first") && (
            <button
              type="button"
              onClick={() => { setSearch(""); setStatusFilter("All statuses"); setDistributionFilter("All distribution states"); setPeriodFilter("All time"); setSort("Newest first"); }}
              className="cursor-pointer text-xs font-semibold text-navy-text hover:underline"
            >
              Clear search &amp; filters
            </button>
          )}
        </div>
      </Card>

      <div className="flex flex-col gap-3">
        {filteredRequests.map((request) => (
          <ConsolidatedRequestCard
            key={request.id}
            request={request}
            distributionInputs={distributionInputs}
            setDistributionInputs={setDistributionInputs}
            isPending={isPending}
            actingLineId={actingLineId}
            onDistribute={(lineId, remaining) => recordDistribution(request, lineId, remaining)}
          />
        ))}
        {filteredRequests.length === 0 && (
          <Card>
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <History size={22} className="text-muted-2" />
              <p className="text-sm font-semibold">No consolidated requests found</p>
              <p className="text-xs text-muted-2">Try changing your search or filters.</p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

function ConsolidatedRequestCard({
  request,
  distributionInputs,
  setDistributionInputs,
  isPending,
  actingLineId,
  onDistribute,
}: {
  request: DepartmentConsolidatedRequest;
  distributionInputs: Record<number, string>;
  setDistributionInputs: (update: (previous: Record<number, string>) => Record<number, string>) => void;
  isPending: boolean;
  actingLineId: number | null;
  onDistribute: (lineId: number, remaining: number) => void;
}) {
  const totalApproved = request.items.reduce((sum, item) => sum + item.qty, 0);
  const totalDistributed = request.distributionLines.reduce((sum, line) => sum + line.qtyDistributed, 0);
  const distributionState = getDistributionState(request);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-[13px] font-bold">{request.risNo}</span>
          <span className="text-[11.5px] text-muted-2">{request.date || "Date not set"} · {request.sourceCount} original faculty request{request.sourceCount === 1 ? "" : "s"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={requestStatusTone(request.status)}>{request.status}</Badge>
          <Badge tone={distributionState === "Fully Distributed" ? "ok" : distributionState === "Partially Distributed" ? "gold" : "neutral"}>{distributionState}</Badge>
        </div>
      </div>

      {request.purpose && <p className="text-xs text-muted">Purpose: {request.purpose}</p>}
      {request.status === "Rejected" && request.remarks && (
        <div className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">
          <span className="font-bold">Rejection remarks: </span>{request.remarks}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-2">Included faculty requests</span>
        <div className="flex flex-wrap gap-1.5">
          {request.sourceRequests.map((source) => (
            <span key={source.refNo} className="rounded-md bg-background px-2 py-1 text-[11px] text-muted">{source.refNo} · {source.requestedBy}</span>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead><tr>{["Consolidated item", request.status === "Approved" || request.status === "Released" ? "Approved quantity" : "Requested quantity", "Unit"].map((heading) => <th key={heading} className="border-b border-border px-3 pb-2 text-left text-[10px] font-bold uppercase tracking-wider text-muted-2 first:pl-0">{heading}</th>)}</tr></thead>
          <tbody>
            {request.items.map((item, index) => (
              <tr key={`${item.itemName}-${index}`}>
                <td className="border-b border-border-soft px-3 py-2 pl-0 font-semibold">{item.itemName}</td>
                <td className="border-b border-border-soft px-3 py-2 font-bold">{item.qty}</td>
                <td className="border-b border-border-soft px-3 py-2 text-muted">{item.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {request.status !== "Released" ? (
        <p className="rounded-lg bg-background px-3 py-3 text-[12px] text-muted-2">
          Distribution will be enabled after the Supply Officer approves and releases this consolidated RIS.
        </p>
      ) : (
        <div className="flex flex-col gap-2 border-t border-border-soft pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-bold">Faculty Distribution</span>
            <Badge tone={distributionState === "Fully Distributed" ? "ok" : distributionState === "Partially Distributed" ? "gold" : "navy"}>{totalDistributed} / {totalApproved} approved units distributed</Badge>
          </div>
          {request.distributionLines.map((line) => {
            const maxDistributable = Math.min(line.qtyRemaining, line.qtyAvailableForItem);
            return (
              <div key={line.sourceReleaseItemId} className="flex flex-col gap-2 rounded-lg border border-border-soft p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[12.5px] font-semibold">{line.itemName} · {line.sourceRefNo}</span>
                  <span className="text-[11px] text-muted-2">{line.requestedBy} · Requested {line.qtyRequested} {line.unit} · Distributed {line.qtyDistributed} · Request balance {line.qtyRemaining}</span>
                  <span className="text-[10px] text-muted-2">Approved stock still available for this item: {line.qtyAvailableForItem} {line.unit}</span>
                </div>
                {line.qtyRemaining <= 0 ? (
                  <Badge tone="ok">Request complete</Badge>
                ) : maxDistributable > 0 ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={distributionInputs[line.sourceReleaseItemId] ?? ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === "" || /^\d+$/.test(value)) {
                          setDistributionInputs((previous) => ({ ...previous, [line.sourceReleaseItemId]: value }));
                        }
                      }}
                      aria-label={`Whole-number distribution quantity for ${line.itemName} to ${line.requestedBy}`}
                      placeholder={`Max ${maxDistributable}`}
                      className="input w-28"
                    />
                    <Button variant="outline" onClick={() => onDistribute(line.sourceReleaseItemId, maxDistributable)} disabled={isPending}>
                      {actingLineId === line.sourceReleaseItemId ? "Saving..." : "Record"}
                    </Button>
                  </div>
                ) : (
                  <Badge tone="gold">No approved stock remaining</Badge>
                )}
              </div>
            );
          })}
          {request.distributionLines.length === 0 && <p className="text-xs text-muted-2">No faculty item lines were found for this consolidated request.</p>}
        </div>
      )}
    </Card>
  );
}
