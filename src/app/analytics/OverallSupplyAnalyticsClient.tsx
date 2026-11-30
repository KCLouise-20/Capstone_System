"use client";

import { useMemo, useState } from "react";
import {
  Building2,
  ClipboardList,
  Package,
  TrendingUp,
  Download,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card, CardHeader } from "@/components/ui/Card";
import type {
  DepartmentAnalyticsMetric,
  DepartmentAnalyticsStatus,
  DepartmentSupplyAnalyticsPeriod,
  DepartmentTopRequestedItem,
  OverallDepartmentSupplyMetric,
  OverallSupplyAnalytics,
} from "@/lib/types";

type Period = "weekly" | "monthly" | "yearly";

const PERIODS: { value: Period; label: string; description: string }[] = [
  { value: "weekly", label: "Weekly", description: "Last 12 weeks" },
  { value: "monthly", label: "Monthly", description: "Last 12 months" },
  { value: "yearly", label: "Yearly", description: "Last 5 years" },
];

const STATUS_ITEMS: {
  value: DepartmentAnalyticsStatus;
  label: string;
  tone: "low" | "navy" | "ok" | "critical";
  color: string;
}[] = [
  { value: "Pending", label: "Pending", tone: "low", color: "#b45309" },
  { value: "Consolidated", label: "Consolidated", tone: "navy", color: "#1b1667" },
  { value: "Approved", label: "Approved", tone: "ok", color: "#15803d" },
  { value: "Released", label: "Released", tone: "ok", color: "#0f766e" },
  { value: "Rejected", label: "Rejected", tone: "critical", color: "#b91c1c" },
];

const numberFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });

function formatNumber(value: number): string {
  return numberFormat.format(value);
}

function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: LucideIcon;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-semibold text-muted">{label}</span>
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-background text-muted">
          <Icon size={15} strokeWidth={1.8} />
        </span>
      </div>
      <span className="text-[23px] font-extrabold tracking-tight text-foreground">{value}</span>
      <span className="text-[10.5px] leading-4 text-muted-2">{hint}</span>
    </div>
  );
}

function PeriodSelector({
  value,
  onChange,
}: {
  value: Period;
  onChange: (value: Period) => void;
}) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Analytics time period">
      {PERIODS.map((period) => (
        <button
          key={period.value}
          type="button"
          onClick={() => onChange(period.value)}
          aria-pressed={value === period.value}
          className={`rounded-md px-3 py-1.5 text-[11px] font-semibold transition-colors ${
            value === period.value
              ? "bg-navy text-white shadow-sm"
              : "text-muted hover:bg-surface hover:text-foreground"
          }`}
        >
          {period.label}
        </button>
      ))}
    </div>
  );
}

function TrendChart({
  analytics,
  metric,
  scopeLabel,
}: {
  analytics: DepartmentSupplyAnalyticsPeriod;
  metric: DepartmentAnalyticsMetric;
  scopeLabel: string;
}) {
  const chart = useMemo(() => {
    const width = 780;
    const height = 250;
    const left = 48;
    const right = 18;
    const top = 18;
    const bottom = 42;
    const plotWidth = width - left - right;
    const plotHeight = height - top - bottom;
    const values = analytics.points.map((point) =>
      metric === "requests" ? point.requestCount : point.requestLineCount,
    );
    const highest = Math.max(0, ...values);
    const maxValue = highest === 0 ? 4 : Math.max(4, Math.ceil(highest / 4) * 4);
    const coords = values.map((value, index) => ({
      x: left + (analytics.points.length <= 1 ? plotWidth / 2 : (index / (analytics.points.length - 1)) * plotWidth),
      y: top + plotHeight - (value / maxValue) * plotHeight,
      value,
    }));
    const line = coords.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
    const area = coords.length
      ? `${line} L${coords[coords.length - 1].x},${top + plotHeight} L${coords[0].x},${top + plotHeight} Z`
      : "";
    return { width, height, left, right, top, plotHeight, maxValue, coords, line, area };
  }, [analytics.points, metric]);

  const hasData = analytics.totalRequests > 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-muted-2">
        <span>{metric === "requests" ? "Original faculty requests" : "Requested item lines"} · {scopeLabel}</span>
        <span>{hasData ? `Peak: ${formatNumber(Math.max(...chart.coords.map((point) => point.value), 0))}` : "No activity in this period"}</span>
      </div>
      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          className="h-auto w-full"
          role="img"
          aria-label={`${metric === "requests" ? "Faculty request count" : "Requested item-line count"} trend for ${scopeLabel}`}
        >
          {[0, 1, 2, 3, 4].map((step) => {
            const y = chart.top + (chart.plotHeight / 4) * step;
            const value = chart.maxValue - (chart.maxValue / 4) * step;
            return (
              <g key={step}>
                <line x1={chart.left} y1={y} x2={chart.width - chart.right} y2={y} stroke="#e4e4e7" strokeDasharray="3 5" />
                <text x={chart.left - 9} y={y + 3.5} textAnchor="end" fill="#71717a" fontSize="10">
                  {formatNumber(value)}
                </text>
              </g>
            );
          })}
          {hasData && <path d={chart.area} fill="#1b1667" opacity="0.08" />}
          {hasData && <path d={chart.line} fill="none" stroke="#1b1667" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
          {hasData && chart.coords.map((point, index) => (
            <g key={analytics.points[index].key}>
              <circle cx={point.x} cy={point.y} r="4" fill="#ffffff" stroke="#1b1667" strokeWidth="2.5">
                <title>{`${analytics.points[index].label}: ${formatNumber(point.value)}`}</title>
              </circle>
            </g>
          ))}
          {analytics.points.map((point, index) => {
            const x = chart.coords[index]?.x ?? chart.left;
            const showLabel = analytics.points.length <= 6 || index % 2 === 0 || index === analytics.points.length - 1;
            return showLabel ? (
              <text key={point.key} x={x} y={chart.height - 12} textAnchor="middle" fill="#71717a" fontSize="10">
                {point.label}
              </text>
            ) : null;
          })}
        </svg>
      </div>
      {!hasData && (
        <p className="rounded-lg bg-background px-3 py-4 text-center text-[12px] text-muted-2">
          No faculty supply requests have been recorded for this period yet. The chart will populate as requests are submitted.
        </p>
      )}
    </div>
  );
}

function TopItems({
  items,
  title,
  scopeLabel,
}: {
  items: DepartmentTopRequestedItem[];
  title: string;
  scopeLabel: string;
}) {
  const [rankBy, setRankBy] = useState<"quantity" | "requests" | "distributed">("quantity");
  const ranked = useMemo(
    () => [...items].sort((a, b) => {
      if (rankBy === "requests") return b.requestCount - a.requestCount || b.requestedQuantity - a.requestedQuantity;
      if (rankBy === "distributed") return b.distributedQuantity - a.distributedQuantity || b.requestCount - a.requestCount;
      return b.requestedQuantity - a.requestedQuantity || b.requestCount - a.requestCount;
    }).slice(0, 8),
    [items, rankBy],
  );
  const maxValue = Math.max(1, ...ranked.map((item) =>
    rankBy === "requests" ? item.requestCount : rankBy === "distributed" ? item.distributedQuantity : item.requestedQuantity,
  ));

  return (
    <Card className="h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardHeader title={title} />
        <span className="text-[10px] text-muted-2">{scopeLabel}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {([
          ["quantity", "Requested qty"],
          ["requests", "Request count"],
          ["distributed", "Distributed qty"],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setRankBy(value)}
            aria-pressed={rankBy === value}
            className={`rounded-md border px-2 py-1 text-[10px] font-semibold ${
              rankBy === value ? "border-navy bg-navy text-white" : "border-border text-muted hover:bg-background"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-[10.5px] text-muted-2">
        {rankBy === "quantity"
          ? "Ranked by total quantity requested per item."
          : rankBy === "requests"
            ? "Ranked by how many original faculty requests included each item."
            : "Ranked by quantities recorded in Department Head distribution entries."}
      </p>
      {ranked.length > 0 ? (
        <div className="flex flex-col gap-3">
          {ranked.map((item, index) => {
            const value = rankBy === "requests"
              ? item.requestCount
              : rankBy === "distributed"
                ? item.distributedQuantity
                : item.requestedQuantity;
            return (
              <div key={item.itemId} className="flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-background text-[10px] font-bold text-muted">
                      {index + 1}
                    </span>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-[12.5px] font-semibold text-foreground">{item.itemName}</span>
                      <span className="text-[10.5px] text-muted-2">{item.requestCount} request{item.requestCount === 1 ? "" : "s"}</span>
                    </div>
                  </div>
                  <span className="shrink-0 text-right text-[12px] font-bold tabular-nums">
                    {formatNumber(value)} <span className="font-medium text-muted-2">{rankBy === "requests" ? "requests" : item.unit}</span>
                  </span>
                </div>
                <div className="ml-8 h-1.5 overflow-hidden rounded-full bg-background">
                  <div className="h-full rounded-full bg-navy" style={{ width: `${(value / maxValue) * 100}%` }} />
                </div>
                <div className="ml-8 text-[10px] text-muted-2">
                  Requested: {formatNumber(item.requestedQuantity)} {item.unit} · Distributed: {formatNumber(item.distributedQuantity)} {item.unit}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="py-8 text-center text-[12px] text-muted-2">No item demand to rank for this selection.</p>
      )}
    </Card>
  );
}

function StatusBreakdown({ analytics }: { analytics: DepartmentSupplyAnalyticsPeriod }) {
  const total = analytics.totalRequests;
  return (
    <Card>
      <CardHeader title="Request Status Overview" />
      <p className="-mt-2 text-[11px] text-muted-2">Status of original faculty requests, not duplicate consolidated RIS records.</p>
      {total > 0 ? (
        <div className="flex flex-col gap-3">
          {STATUS_ITEMS.map((status) => {
            const count = analytics.statusCounts[status.value];
            const percent = (count / total) * 100;
            return (
              <div key={status.value} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-3">
                  <Badge tone={status.tone}>{status.label}</Badge>
                  <span className="text-[11.5px] font-semibold tabular-nums">
                    {count} <span className="font-normal text-muted-2">({percent.toFixed(0)}%)</span>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-background">
                  <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: status.color }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="py-6 text-center text-[12px] text-muted-2">Status statistics will appear after faculty submit requests.</p>
      )}
    </Card>
  );
}

function DepartmentComparison({
  departments,
  selectedDepartment,
  onSelectDepartment,
}: {
  departments: OverallDepartmentSupplyMetric[];
  selectedDepartment: string;
  onSelectDepartment: (department: string) => void;
}) {
  const active = departments.filter((department) => department.totalRequests > 0);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardHeader title="Department Demand Comparison" />
        <span className="text-[10.5px] text-muted-2">{active.length} department{active.length === 1 ? "" : "s"} with request activity</span>
      </div>
      <p className="-mt-2 text-[11px] text-muted-2">
        Select a department to inspect its trend, request status, and most requested supplies.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr>
              {["Department", "Faculty requests", "Item lines", "Fully distributed", "Completion", "Top requested item"].map((heading) => (
                <th key={heading} className="border-b border-border px-3 pb-2 text-left text-[10px] font-bold uppercase tracking-wider text-muted-2 first:pl-0 last:pr-0">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {departments.map((department) => {
              const selected = selectedDepartment === department.department;
              const topItem = department.topItems[0];
              return (
                <tr
                  key={department.department}
                  className={`transition-colors hover:bg-background/70 ${selected ? "bg-background" : ""}`}
                  aria-selected={selected}
                >
                  <td className="border-b border-border-soft py-2.5 pr-3 pl-0">
                    <button
                      type="button"
                      onClick={() => onSelectDepartment(selected ? "all" : department.department)}
                      aria-pressed={selected}
                      className="text-left"
                    >
                      <span className="font-semibold text-foreground">{department.department}</span>
                      {selected && <span className="ml-2 text-[9px] font-bold uppercase text-navy">Selected</span>}
                    </button>
                  </td>
                  <td className="border-b border-border-soft px-3 py-2.5 font-semibold tabular-nums">{formatNumber(department.totalRequests)}</td>
                  <td className="border-b border-border-soft px-3 py-2.5 tabular-nums">{formatNumber(department.totalRequestLines)}</td>
                  <td className="border-b border-border-soft px-3 py-2.5 tabular-nums">{formatNumber(department.fullyDistributedLines)}</td>
                  <td className="border-b border-border-soft px-3 py-2.5">
                    <Badge tone={department.lineDistributionRate >= 80 ? "ok" : department.lineDistributionRate >= 40 ? "low" : "neutral"}>
                      {department.lineDistributionRate.toFixed(1)}%
                    </Badge>
                  </td>
                  <td className="border-b border-border-soft py-2.5 pl-3 pr-0 text-muted">
                    {topItem ? `${topItem.itemName} (${topItem.unit})` : "No requests"}
                  </td>
                </tr>
              );
            })}
            {departments.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-2">No departments were returned.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {selectedDepartment !== "all" && (
        <button type="button" onClick={() => onSelectDepartment("all")} className="self-start text-[11px] font-semibold text-navy hover:underline">
          Clear department selection
        </button>
      )}
    </Card>
  );
}

function exportDepartmentCsv(
  departments: OverallDepartmentSupplyMetric[],
  periodLabel: string,
) {
  const header = ["Department", "Faculty Requests", "Item Lines", "Fully Distributed Lines", "Distribution Completion Rate", "Top Requested Item"].join(",");
  const rows = departments.map((department) => {
    const top = department.topItems[0];
    return [
      department.department,
      department.totalRequests,
      department.totalRequestLines,
      department.fullyDistributedLines,
      `${department.lineDistributionRate.toFixed(1)}%`,
      top ? `${top.itemName} (${top.unit})` : "",
    ].map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",");
  });
  const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `department-supply-analytics-${periodLabel.toLowerCase()}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function OverallSupplyAnalyticsClient({ data }: { data: OverallSupplyAnalytics }) {
  const [period, setPeriod] = useState<Period>("monthly");
  const [metric, setMetric] = useState<DepartmentAnalyticsMetric>("requests");
  const [selectedDepartment, setSelectedDepartment] = useState("all");

  const analytics = data[period];
  const selected = useMemo(
    () => analytics.departments.find((department) => department.department === selectedDepartment) ?? null,
    [analytics.departments, selectedDepartment],
  );
  const scoped: DepartmentSupplyAnalyticsPeriod = selected ?? analytics;
  const scopeLabel = selected ? selected.department : "All departments";
  const periodDescription = PERIODS.find((option) => option.value === period)?.description ?? "";
  const activeDepartmentCount = analytics.departments.filter((department) => department.totalRequests > 0).length;
  const itemSource = selected?.topItems ?? analytics.topItems;

  if (!data.available) {
    return (
      <Card>
        <CardHeader title="Overall Department Supply Analytics" />
        <p className="text-[12px] leading-5 text-muted-2">
          Analytics could not be loaded. Confirm that the signed-in account is an Admin or Supply Officer and that its Supabase policies allow reading department requests and distribution records.
        </p>
      </Card>
    );
  }

  return (
    <section className="flex flex-col gap-4" aria-label="Overall department supply analytics">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[15px] font-bold text-foreground">Overall Department Supply Analytics</h2>
          <p className="text-[11.5px] text-muted-2">
            Compare supply demand and recorded distribution across every department.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodSelector value={period} onChange={setPeriod} />
          <button
            type="button"
            onClick={() => exportDepartmentCsv(analytics.departments, period)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[11px] font-semibold text-foreground hover:bg-background"
          >
            <Download size={13} /> Export CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2.5">
        <label htmlFor="analytics-department" className="text-[11px] font-semibold text-muted">Department focus</label>
        <select
          id="analytics-department"
          value={selectedDepartment}
          onChange={(event) => setSelectedDepartment(event.target.value)}
          className="h-8 min-w-48 rounded-md border border-border bg-background px-2.5 text-[11px] text-foreground outline-none focus:border-navy"
        >
          <option value="all">All departments</option>
          {analytics.departments.map((department) => (
            <option key={department.department} value={department.department}>{department.department}</option>
          ))}
        </select>
        {selectedDepartment !== "all" && (
          <button type="button" onClick={() => setSelectedDepartment("all")} className="text-[10.5px] font-semibold text-navy hover:underline">
            Clear
          </button>
        )}
        <span className="ml-auto text-[10px] text-muted-2">{periodDescription} · Philippine time</span>
      </div>

      <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <MetricCard
          label="Faculty Requests"
          value={formatNumber(scoped.totalRequests)}
          hint={`${scopeLabel} · original faculty requests`}
          icon={ClipboardList}
        />
        <MetricCard
          label="Requested Item Lines"
          value={formatNumber(scoped.totalRequestLines)}
          hint="Item entries across faculty requests"
          icon={Package}
        />
        <MetricCard
          label="Departments with Activity"
          value={formatNumber(selected ? (selected.totalRequests > 0 ? 1 : 0) : activeDepartmentCount)}
          hint={selected ? "Selected department" : `Of ${analytics.departments.length} departments`}
          icon={Building2}
        />
        <MetricCard
          label="Distribution Completion"
          value={`${scoped.lineDistributionRate.toFixed(1)}%`}
          hint={`${formatNumber(scoped.fullyDistributedLines)} fully distributed item lines`}
          icon={TrendingUp}
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
        <Card className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardHeader title="Supply Request Trend" />
              <p className="text-[10.5px] text-muted-2">Weekly, monthly, and yearly comparison of request activity.</p>
            </div>
            <div className="inline-flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Trend metric">
              {([
                ["requests", "Request count"],
                ["lines", "Item lines"],
              ] as const).map(([value, label]) => (
                <button key={value} type="button" onClick={() => setMetric(value)} aria-pressed={metric === value}
                  className={`rounded-md px-2.5 py-1.5 text-[10.5px] font-semibold ${metric === value ? "bg-navy text-white" : "text-muted hover:bg-surface"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <TrendChart analytics={scoped} metric={metric} scopeLabel={scopeLabel} />
        </Card>

        <div className="flex min-w-0 flex-col gap-3.5">
          <TopItems items={itemSource} title="Most Requested / Distributed Supplies" scopeLabel={scopeLabel} />
          <StatusBreakdown analytics={scoped} />
        </div>
      </div>

      <DepartmentComparison
        departments={analytics.departments}
        selectedDepartment={selectedDepartment}
        onSelectDepartment={setSelectedDepartment}
      />

      <p className="text-[10.5px] leading-4 text-muted-2">
        Demand is calculated from original faculty REQ records to avoid double-counting consolidated department requests. Distribution figures come from Department Head distribution entries. The system currently records distribution, not actual post-distribution consumption; these figures should not be described as confirmed usage.
      </p>
    </section>
  );
}
