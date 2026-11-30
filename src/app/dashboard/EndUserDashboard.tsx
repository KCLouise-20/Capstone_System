import Link from "next/link";
import { ClipboardList, Clock, PackageCheck, CalendarDays } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { Badge, requestStatusTone } from "@/components/ui/Badge";
import type { AnnualSupplyNeed, SupplyRequest } from "@/lib/types";

function formatAnnualNeedStatus(status: string): string {
  return status.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

function annualNeedStatusTone(status: AnnualSupplyNeed["status"]): "ok" | "critical" | "gold" | "low" {
  if (status === "endorsed" || status === "included") return "ok";
  if (status === "rejected" || status === "withdrawn") return "critical";
  if (status === "returned") return "gold";
  return "low";
}

/**
 * Faculty/Staff's own dashboard — separate from the shared Officer/Admin
 * one in page.tsx. The old shared dashboard showed the same operational
 * widgets (Total Items, Low Stock, a "Manage Inventory" table) to every
 * role, which doesn't match Faculty/Staff's actual Use Case Diagram
 * scope (Request Supplies / View My Request Status / View Released
 * Items) — an end user has no use for stock-management metrics they
 * can't act on. This mirrors that scope instead: their own requests and
 * annual supply-planning submissions.
 */
export function EndUserDashboard({
  myRequests,
  annualNeeds,
}: {
  myRequests: SupplyRequest[];
  annualNeeds: AnnualSupplyNeed[];
}) {
  const pending = myRequests.filter((r) => r.status === "Pending" || r.status === "Draft").length;
  const fulfilled = myRequests.filter((r) => r.status === "Released").length;
  const annualNeedCount = annualNeeds.filter((need) => need.status !== "withdrawn").length;
  // getMyAnnualSupplyNeeds() returns only the signed-in user's records,
  // newest first. Keep the dashboard preview intentionally short; the
  // Open planning link leads to the complete submission history.
  const recentAnnualNeeds = annualNeeds.slice(0, 2);

  const recentRequests = myRequests.slice(0, 5);

  const recentlyReleased = myRequests
    .filter((r) => r.status === "Released")
    .slice(0, 6)
    .flatMap((r) => r.items.map((item) => ({ refNo: r.refNo, date: r.date, ...item })));

  return (
    <>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="My Requests"
          value={myRequests.length}
          hint="total submitted"
          icon={ClipboardList}
          href="/request-supplies"
        />
        <StatCard
          label="Awaiting Approval"
          value={pending}
          hint="pending or draft"
          icon={Clock}
          href="/request-supplies"
        />
        <StatCard
          label="Released to Me"
          value={fulfilled}
          hint="requests fulfilled"
          icon={PackageCheck}
          href="/request-supplies"
        />
        <StatCard
          label="Annual Supply Needs"
          value={annualNeedCount}
          hint="your academic-year requirements"
          icon={CalendarDays}
          href="/annual-supply-planning"
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="My Recent Requests"
            action={
              <Link href="/request-supplies" className="text-xs font-semibold text-muted hover:text-foreground">
                View All
              </Link>
            }
          />
          <div className="flex flex-col">
            {recentRequests.map((r, i) => (
              <div
                key={r.refNo}
                className={`flex items-center justify-between py-2.5 ${
                  i !== recentRequests.length - 1 ? "border-b border-border-soft" : ""
                }`}
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-[13px] font-semibold">{r.refNo}</span>
                  <span className="text-[11.5px] text-muted-2">
                    {r.date} &middot; {r.itemCount} item{r.itemCount === 1 ? "" : "s"}
                  </span>
                </div>
                <Badge tone={requestStatusTone(r.status)}>{r.status}</Badge>
              </div>
            ))}
            {recentRequests.length === 0 && (
              <p className="py-6 text-center text-[12.5px] text-muted-2">
                You haven&apos;t submitted any requests yet.
              </p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="My Recent Annual Supply Submissions"
            action={
              <Link href="/annual-supply-planning" className="text-xs font-semibold text-muted hover:text-foreground">
                Open planning
              </Link>
            }
          />
          <p className="text-[11.5px] text-muted-2">Your two most recent submissions across academic years.</p>
          <div className="flex flex-col divide-y divide-border-soft">
            {recentAnnualNeeds.map((need) => (
              <div key={need.needId} className="flex flex-col gap-1.5 py-3 first:pt-1 last:pb-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[13px] font-semibold">{need.itemName}</span>
                    <span className="text-[11.5px] text-muted-2">
                      {need.requestedQuantity} {need.unit} · AY {need.academicYear} · {need.createdAt.slice(0, 10)}
                    </span>
                  </div>
                  <Badge tone={annualNeedStatusTone(need.status)}>
                    {formatAnnualNeedStatus(need.status)}
                  </Badge>
                </div>
                {need.reviewRemarks && (
                  <p className="rounded-md bg-background px-2.5 py-2 text-[11.5px] text-muted">
                    <strong>Department Head:</strong> {need.reviewRemarks}
                  </p>
                )}
                {need.supplyDecision && (
                  <p className="text-[11.5px] text-muted-2">
                    <strong>Supply Office:</strong> {formatAnnualNeedStatus(need.supplyDecision)}
                    {need.approvedQuantity !== null && need.approvedQuantity !== undefined
                      ? ` · Approved quantity: ${need.approvedQuantity} ${need.unit}`
                      : ""}
                    {need.supplyRemarks ? ` · ${need.supplyRemarks}` : ""}
                  </p>
                )}
              </div>
            ))}
            {recentAnnualNeeds.length === 0 && (
              <p className="py-6 text-center text-[12.5px] text-muted-2">
                You have not submitted any annual supply requirements yet.
              </p>
            )}
          </div>
          {annualNeeds.length > 2 && (
            <p className="border-t border-border-soft pt-2 text-[11px] text-muted-2">
              Showing 2 of your {annualNeeds.length} submissions. Open planning to view your full history.
            </p>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Recently Released to You" />
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                {["RIS/REQ No.", "Item", "Qty", "Date"].map((h) => (
                  <th
                    key={h}
                    className="border-b border-border px-3 pb-2 text-left text-[11px] font-bold uppercase tracking-wider text-muted-2 first:pl-0"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {recentlyReleased.map((row, i) => (
                <tr key={`${row.refNo}-${row.itemName}-${i}`}>
                  <td
                    className={`px-3 py-2.5 pl-0 text-muted ${
                      i !== recentlyReleased.length - 1 ? "border-b border-border-soft" : ""
                    }`}
                  >
                    {row.refNo}
                  </td>
                  <td
                    className={`px-3 py-2.5 font-semibold ${
                      i !== recentlyReleased.length - 1 ? "border-b border-border-soft" : ""
                    }`}
                  >
                    {row.itemName}
                  </td>
                  <td
                    className={`px-3 py-2.5 font-bold ${
                      i !== recentlyReleased.length - 1 ? "border-b border-border-soft" : ""
                    }`}
                  >
                    {row.qty}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-muted ${
                      i !== recentlyReleased.length - 1 ? "border-b border-border-soft" : ""
                    }`}
                  >
                    {row.date}
                  </td>
                </tr>
              ))}
              {recentlyReleased.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-center text-muted-2">
                    Nothing released to you yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
