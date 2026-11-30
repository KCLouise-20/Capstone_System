"use client";

import { useMemo, useState } from "react";
import { Activity, ClipboardList, Package, PackageCheck, TrendingUp, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card, CardHeader } from "@/components/ui/Card";
import type {
  DepartmentAnalyticsMetric,
  DepartmentAnalyticsPeriod,
  DepartmentAnalyticsStatus,
  DepartmentSupplyAnalytics,
  DepartmentSupplyAnalyticsPeriod,
} from "@/lib/types";

const PERIOD_OPTIONS: { value: DepartmentAnalyticsPeriod; label: string; description: string }[] = [
  { value: "weekly", label: "Weekly", description: "Last 12 weeks" },
  { value: "monthly", label: "Monthly", description: "Last 12 months" },
  { value: "yearly", label: "Yearly", description: "Last 5 years" },
];

const STATUS_OPTIONS: {
  value: DepartmentAnalyticsStatus;
  label: string;
  tone: "low" | "navy" | "ok" | "critical" | "neutral";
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

function SummaryMetric({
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

function ToggleGroup<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
            value === option.value
              ? "bg-navy text-white shadow-sm"
              : "text-muted hover:bg-surface hover:text-foreground"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function TrendChart({
  analytics,
  metric,
}: {
  analytics: DepartmentSupplyAnalyticsPeriod;
  metric: DepartmentAnalyticsMetric;
}) {
  const chart = useMemo(() => {
    const width = 760;
    const height = 248;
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
    return { width, height, left, right, top, bottom, plotWidth, plotHeight, maxValue, coords, line, area };
  }, [analytics.points, metric]);

  const hasData = analytics.totalRequests > 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3 text-[10.5px] text-muted-2">
        <span>{metric === "requests" ? "Number of faculty requests" : "Number of requested item lines"}</span>
        <span>{hasData ? `Peak: ${formatNumber(Math.max(...chart.coords.map((point) => point.value), 0))}` : "No activity"}</span>
      </div>
      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          className="h-auto w-full"
          role="img"
          aria-label={`${metric === "requests" ? "Faculty request count" : "Requested item-line count"} trend chart`}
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

function TopRequestedItems({ analytics }: { analytics: DepartmentSupplyAnalyticsPeriod }) {
  const [rankBy, setRankBy] = useState<"quantity" | "requests">("quantity");
  const rankedItems = useMemo(
    () => [...analytics.topItems].sort((a, b) =>
      rankBy === "quantity"
        ? b.requestedQuantity - a.requestedQuantity || b.requestCount - a.requestCount
        : b.requestCount - a.requestCount || b.requestedQuantity - a.requestedQuantity,
    ).slice(0, 5),
    [analytics.topItems, rankBy],
  );
  const maxValue = Math.max(1, ...rankedItems.map((item) => rankBy === "quantity" ? item.requestedQuantity : item.requestCount));

  return (
    <Card className="h-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardHeader title="Most Requested Supplies" />
        <ToggleGroup
          value={rankBy}
          onChange={setRankBy}
          label="Rank supplies by"
          options={[{ value: "quantity", label: "Quantity" }, { value: "requests", label: "Requests" }]}
        />
      </div>
      <p className="-mt-2 text-[11px] text-muted-2">
        {rankBy === "quantity" ? "Ranked by total quantity requested per item." : "Ranked by how many faculty requests included each item."}
      </p>
      {rankedItems.length > 0 ? (
        <div className="flex flex-col gap-3">
          {rankedItems.map((item, index) => (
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
                  {formatNumber(item.requestedQuantity)} <span className="font-medium text-muted-2">{item.unit}</span>
                </span>
              </div>
              <div className="ml-8 h-1.5 overflow-hidden rounded-full bg-background">
                <div
                  className="h-full rounded-full bg-navy"
                  style={{ width: `${((rankBy === "quantity" ? item.requestedQuantity : item.requestCount) / maxValue) * 100}%` }}
                />
              </div>
              <div className="ml-8 text-[10px] text-muted-2">
                {formatNumber(item.distributedQuantity)} {item.unit} recorded as distributed
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="py-8 text-center text-[12px] text-muted-2">No item demand to rank for this period.</p>
      )}
    </Card>
  );
}

function RequestStatusBreakdown({ analytics }: { analytics: DepartmentSupplyAnalyticsPeriod }) {
  const total = analytics.totalRequests;

  return (
    <Card>
      <CardHeader title="Request Status Overview" />
      <p className="-mt-2 text-[11px] text-muted-2">Status of original faculty requests in the selected period.</p>
      {total > 0 ? (
        <div className="flex flex-col gap-3">
          {STATUS_OPTIONS.map((status) => {
            const count = analytics.statusCounts[status.value];
            const percent = (count / total) * 100;
            return (
              <div key={status.value} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-3">
                  <Badge tone={status.tone}>{status.label}</Badge>
                  <span className="text-[11.5px] font-semibold tabular-nums">{count} <span className="font-normal text-muted-2">({percent.toFixed(0)}%)</span></span>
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

export function DepartmentSupplyAnalytics({ data }: { data: DepartmentSupplyAnalytics }) {
  const [period, setPeriod] = useState<DepartmentAnalyticsPeriod>("monthly");
  const [metric, setMetric] = useState<DepartmentAnalyticsMetric>("requests");
  const analytics = data[period];
  const periodDescription = PERIOD_OPTIONS.find((option) => option.value === period)?.description ?? "";

  if (!data.available) {
    return (
      <Card>
        <CardHeader title="Department Supply Analytics" />
        <p className="text-[12px] leading-5 text-muted-2">
          Analytics data could not be loaded. Confirm that the Department Head database migration has been applied and that this account is assigned to an active department with the required permission.
        </p>
      </Card>
    );
  }

  return (
    <section className="flex flex-col gap-3.5" aria-label="Department supply analytics">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-[15px] font-bold text-foreground">Department Supply Analytics</h2>
          <p className="text-[11.5px] text-muted-2">Monitor faculty demand, frequently requested items, and recorded distribution.</p>
        </div>
        <div className="flex items-center gap-1.5 text-[10.5px] text-muted-2">
          <Activity size={13} />
          {periodDescription}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <SummaryMetric
          label="Faculty Requests"
          value={formatNumber(analytics.totalRequests)}
          hint={`${periodDescription.toLowerCase()} · excludes consolidated duplicate RIS records`}
          icon={ClipboardList}
        />
        <SummaryMetric
          label="Item Lines Requested"
          value={formatNumber(analytics.totalRequestLines)}
          hint="Item entries across faculty requests"
          icon={Package}
        />
        <SummaryMetric
          label="Fully Distributed Lines"
          value={formatNumber(analytics.fullyDistributedLines)}
          hint="Request item lines fully distributed"
          icon={PackageCheck}
        />
        <SummaryMetric
          label="Line Completion Rate"
          value={`${analytics.lineDistributionRate.toFixed(1)}%`}
          hint="Fully distributed lines ÷ requested item lines"
          icon={TrendingUp}
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
        <Card className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardHeader title="Supply Request Trend" />
              <p className="text-[10.5px] text-muted-2">Compare request volume or the number of requested item lines over time.</p>
            </div>
            <ToggleGroup
              value={period}
              onChange={setPeriod}
              label="Analytics time period"
              options={PERIOD_OPTIONS.map(({ value, label }) => ({ value, label }))}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              value={metric}
              onChange={setMetric}
              label="Trend metric"
              options={[
                { value: "requests", label: "Request count" },
                { value: "lines", label: "Item-line count" },
              ]}
            />
            <span className="text-[10px] text-muted-2">{periodDescription}</span>
          </div>
          <TrendChart analytics={analytics} metric={metric} />
        </Card>

        <div className="flex min-w-0 flex-col gap-3.5">
          <TopRequestedItems analytics={analytics} />
          <RequestStatusBreakdown analytics={analytics} />
        </div>
      </div>

      <p className="text-[10.5px] leading-4 text-muted-2">
        Analytics are based on original faculty supply requests and recorded Department Head distributions. Item quantities are compared per item using that item's own unit; unlike units are not added together. Request demand does not confirm actual consumption after supplies are received.
      </p>
    </section>
  );
}
