import { createClient } from "@/lib/supabase/server";
import { formatPhDateTime } from "@/lib/datetime";
import type {
  AccountStatus,
  AnnualSupplyCycle,
  AnnualSupplyCycleStatus,
  AnnualSupplyNeed,
  AnnualSupplyPlanItem,
  AnnualSupplyDeliveryOption,
  DepartmentAnnualSupplyPlan,
  DepartmentAnnualSupplyPlanningData,
  CategoryStock,
  DepartmentConsolidatedRequest,
  DepartmentFacultyRequest,
  DepartmentHeadData,
  DepartmentSupplyAnalytics,
  OverallSupplyAnalytics,
  OverallSupplyAnalyticsPeriod,
  OverallDepartmentSupplyMetric,
  DepartmentAnalyticsStatus,
  DeliveryItemLine,
  DeliveryRecord,
  InventoryItem,
  LogEntry,
  PendingRequestSummary,
  RequestStatus,
  RisItemLine,
  RisRecord,
  RoleDefinition,
  StockCardLedgerRow,
  StockStatus,
  StockSummaryRow,
  SupplyRequest,
  SupplyRequestItem,
  SystemUser,
  UserRole,
  WishListItem,
} from "@/lib/types";

// ---------------------------------------------------------------------
// Real Supabase query helpers, shaped to mirror src/lib/mock-data.ts's
// exports as closely as possible so swapping a page from
// `import { inventoryItems } from "@/lib/mock-data"` to
// `import { getInventoryItems } from "@/lib/supabase/queries"` (+ making
// the enclosing component async) is close to a drop-in change.
//
// Reads only — every mutation (create/update/approve/etc.) lives in the
// sibling src/lib/supabase/mutations.ts instead, because Next.js requires
// a Server Action a Client Component imports and calls directly to live in
// a module with a file-level "use server" directive, and that directive
// requires every export to be an async function. This file's reads don't
// fit that constraint (computeStockStatus is sync, and none of them are
// meant to be called as Server Actions), so splitting was the only way to
// let Client Component modals import mutations without pulling this whole
// read-only module (and its use of next/headers) into the client bundle.
// ---------------------------------------------------------------------

/**
 * OK/Low/Critical is NOT stored — items.status in the DB is the item's
 * lifecycle flag (active/inactive/discontinued, see migration 04), not a
 * stock badge. This computes the badge fresh every read so it can never
 * drift out of sync with stock_quantity/reorder_level. Thresholds are a
 * judgment call (below reorder = Low, below half of reorder = Critical) —
 * the old mock-data.ts values were hand-set per row and not perfectly
 * consistent with any single rule, so expect a few items to show a
 * slightly different badge than they did under mock data.
 */

export function computeStockStatus(stockQuantity: number, reorderLevel: number): StockStatus {
  if (stockQuantity <= 0) return "Critical";
  if (reorderLevel > 0 && stockQuantity < reorderLevel) {
    return stockQuantity < reorderLevel * 0.5 ? "Critical" : "Low";
  }
  return "OK";
}

function mapReleaseStatus(status: string): RequestStatus {
  switch (status) {
    case "draft":
      return "Draft";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    case "released":
      return "Released";
    default:
      return "Pending";
  }
}

function initialsOf(fullName: string): string {
  return fullName
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/**
 * Turns a 1-indexed page number + page size into the inclusive [from, to]
 * pair Supabase's `.range()` expects. Shared by the *Page() query
 * functions below (Inventory, Manage Users, System Logs) — none of the
 * existing full-list reads (getInventoryItems etc.) use this, since those
 * still need to return every row for item-picker use elsewhere in the app.
 */
function pageRange(page: number, pageSize: number): [number, number] {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const safePage = Math.max(1, Math.floor(page));
  const from = (safePage - 1) * safeSize;
  return [from, from + safeSize - 1];
}

// ---------------------------------------------------------------------
// Current user / profile
// ---------------------------------------------------------------------

export interface CurrentUserProfile {
  fullName: string;
  initials: string;
  role: UserRole | string;
  department: string | null;
  departmentId: number | null;
  username: string;
  email: string;
  /** This role's actual granted permissions (from Manage Roles) — Sidebar nav is built from this, not a hardcoded per-role list, so it stays correct after an admin re-configures a role. */
  permissions: Record<string, boolean>;
}

export async function getCurrentUserProfile(): Promise<CurrentUserProfile | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from("users")
    .select(
      "full_name, department_id, departments(dept_name), username, email, roles(name, role_permissions(permission_key, allowed))",
    )
    .eq("id", user.id)
    .single<{
      full_name: string;
      department_id: number | null;
      departments: { dept_name: string } | null;
      username: string;
      email: string;
      roles: { name: string; role_permissions: { permission_key: string; allowed: boolean }[] } | null;
    }>();

  if (!data) return null;

  const permissions = Object.fromEntries(
    (data.roles?.role_permissions ?? []).map((p) => [p.permission_key, p.allowed]),
  );

  return {
    fullName: data.full_name,
    initials: initialsOf(data.full_name),
    role: data.roles?.name ?? "Faculty / Staff",
    department: data.departments?.dept_name ?? null,
    departmentId: data.department_id,
    username: data.username,
    email: data.email,
    permissions,
  };
}

// ---------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------

interface InventoryRow {
  item_id: number;
  item_code: string;
  item_name: string;
  description: string | null;
  unit: string;
  stock_quantity: number;
  unit_cost: number | null;
  reorder_level: number;
  image_url: string | null;
  categories: { category_name: string } | null;
}


export async function getInventoryItems() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("items")
    .select("item_id, item_code, item_name, description, unit, stock_quantity, unit_cost, reorder_level, image_url, categories(category_name)")
    .order("item_code")
    .returns<InventoryRow[]>();

  return (data ?? []).map((row) => ({
    itemId: Number(row.item_id),
    itemCode: row.item_code,
    itemName: row.item_name,
    description: row.description,
    category: row.categories?.category_name ?? "Uncategorized",
    unit: row.unit,
    onHand: Number(row.stock_quantity),
    reorderLevel: Number(row.reorder_level),
    unitCost: row.unit_cost == null ? null : Number(row.unit_cost),
    status: computeStockStatus(Number(row.stock_quantity), Number(row.reorder_level)),
    imageUrl: row.image_url,
  }));
}

/**
 * Paginated counterpart to getInventoryItems(), for the Inventory screen's
 * table (which currently renders every row with decorative, non-functional
 * prev/next buttons). getInventoryItems() itself is left untouched — it's
 * also used as the full item-picker source on Deliveries/Releases/Request
 * Supplies, which all need the complete list, never a page of it. `page`
 * is 1-indexed. Uses `{ count: "exact" }` alongside `.range()` so the page
 * of rows and the total row count come back in one round trip.
 */
export async function getInventoryItemsPage(
  page: number,
  pageSize: number,
): Promise<{ items: InventoryItem[]; totalCount: number }> {
  const supabase = await createClient();
  const [from, to] = pageRange(page, pageSize);

  const { data, count } = await supabase
    .from("items")
    .select(
      "item_id, item_code, item_name, description, unit, stock_quantity, unit_cost, reorder_level, image_url, categories(category_name)",
      { count: "exact" },
    )
    .order("item_code")
    .range(from, to)
    .returns<InventoryRow[]>();

  const items: InventoryItem[] = (data ?? []).map((row) => ({
    itemId: Number(row.item_id),
    itemCode: row.item_code,
    itemName: row.item_name,
    description: row.description,
    category: row.categories?.category_name ?? "Uncategorized",
    unit: row.unit,
    onHand: Number(row.stock_quantity),
    reorderLevel: Number(row.reorder_level),
    unitCost: row.unit_cost == null ? null : Number(row.unit_cost),
    status: computeStockStatus(Number(row.stock_quantity), Number(row.reorder_level)),
    imageUrl: row.image_url,
  }));

  return { items, totalCount: count ?? 0 };
}

export async function getLowStockItems(limit = 5) {
  const items = await getInventoryItems();
  return items.filter((item) => item.status !== "OK").slice(0, limit);
}

/**
 * items.status (active/inactive/discontinued) — the lifecycle flag, not
 * the OK/Low/Critical stock badge getInventoryItems() computes. Keyed by
 * item_code for the Inventory edit modal's separate lifecycle control.
 */
export async function getItemLifecycleStatuses(): Promise<
  Record<string, "active" | "inactive" | "discontinued">
> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("items")
    .select("item_code, status")
    .returns<{ item_code: string; status: "active" | "inactive" | "discontinued" }[]>();

  const map: Record<string, "active" | "inactive" | "discontinued"> = {};
  for (const row of data ?? []) {
    map[row.item_code] = row.status;
  }
  return map;
}

/**
 * Real per-item stock card, for the Reports screen's "stock card" tab.
 * items.stock_quantity is the one authoritative running total — there's no
 * separate ledger/opening-balance table, and stock can also move via a
 * direct "Edit item" quantity change (updateInventoryItem), which leaves
 * no transaction row at all. So this can't assume the tracked
 * deliveries/releases fully explain the current balance; instead it works
 * backward from the authoritative current stock_quantity to back out
 * what the balance must have been before the earliest tracked
 * transaction, then walks forward from there — the same "Opening
 * balance" row shape the thesis mockup uses, just computed instead of
 * hand-set. Only releases with status in ('approved', 'released') count
 * as issues, matching apply_release_stock_effect (migration 06) exactly.
 */
function daysBetween(a: string, b: string): number {
  const start = new Date(a).getTime();
  const end = new Date(b).getTime();
  return Math.max(1, Math.round((end - start) / 86400000));
}

/**
 * Estimates the legacy Stock Card form's "No. of Days to Consume" column:
 * at this item's own historical average daily issue rate (total issued so
 * far ÷ days since the ledger's first event), how long would the given
 * balance last? Returns null — printed as "—" — when there isn't enough
 * history to estimate from yet (no issues recorded, or this is the very
 * first event), rather than a misleading number. A zero/negative balance
 * is always 0 days, regardless of rate, since there's nothing left to
 * consume.
 */
function computeDaysToConsume(balance: number, cumulativeIssued: number, firstDate: string, asOfDate: string): number | null {
  if (balance <= 0) return 0;
  if (cumulativeIssued <= 0) return null;
  const elapsedDays = daysBetween(firstDate, asOfDate);
  const avgDailyIssueRate = cumulativeIssued / elapsedDays;
  if (avgDailyIssueRate <= 0) return null;
  return Math.round(balance / avgDailyIssueRate);
}

export async function getStockCardLedger(itemCode: string): Promise<StockCardLedgerRow[]> {
  const supabase = await createClient();

    const { data: item } = await supabase
    .from("items")
    .select("item_id, stock_quantity, item_code, item_name, unit, reorder_level, image_url")
    .eq("item_code", itemCode)
    .maybeSingle<{
      item_id: number;
      stock_quantity: number;
      item_code: string;
      item_name: string;
      unit: string;
      reorder_level: number;
      image_url: string | null;
    }>();

  if (!item) return [];

  const [{ data: receipts }, { data: issues }] = await Promise.all([
    supabase
      .from("delivery_items")
      .select("quantity, unit_cost, deliveries(ref_no, delivery_date)")
      .eq("item_id", item.item_id)
      .returns<
        { quantity: number; unit_cost: number | null; deliveries: { ref_no: string; delivery_date: string } | null }[]
      >(),
    supabase
      .from("release_items")
      .select("quantity, releases!inner(ris_number, release_date, status, department)")
      .eq("item_id", item.item_id)
      .not("releases.ris_number", "like", "REQ-%")
      .in("releases.status", ["approved", "released"])
      .returns<
        {
          quantity: number;
          releases: { ris_number: string; release_date: string | null; status: string; department: string | null };
        }[]
      >(),
  ]);

  type Event = {
    date: string;
    reference: string;
    receiptQty: number | null;
    unitCost: number | null;
    issueQty: number | null;
    office: string | null;
  };
  const events: Event[] = [
    ...(receipts ?? [])
      .filter((r) => r.deliveries)
      .map((r) => ({
        date: r.deliveries!.delivery_date,
        reference: r.deliveries!.ref_no,
        receiptQty: Number(r.quantity),
        unitCost: r.unit_cost !== null ? Number(r.unit_cost) : null,
        issueQty: null,
        office: null,
      })),
    ...(issues ?? [])
      .filter((r) => r.releases.release_date)
      .map((r) => ({
        date: r.releases.release_date!,
        reference: r.releases.ris_number,
        receiptQty: null,
        unitCost: null,
        issueQty: Number(r.quantity),
        office: r.releases.department,
      })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const netTracked = events.reduce((sum, e) => sum + (e.receiptQty ?? 0) - (e.issueQty ?? 0), 0);
  const rawOpening = Number(item.stock_quantity) - netTracked;
  const firstDate = events[0]?.date ?? "—";

  const rows: StockCardLedgerRow[] = [];
  let cumulativeIssued = 0;

  if (rawOpening < 0) {
    // Tracked deliveries/releases alone don't reconcile with the item's
    // current stock_quantity — most likely a direct "Quantity on hand"
    // correction via Edit item (updateInventoryItem lets that happen
    // independent of any delivery/release row, e.g. after a physical
    // recount). A negative "Opening balance" is never a sensible number
    // for a stock card, so start from 0 and reconcile with a trailing
    // "Stock count adjustment" line instead of a leading one — every
    // tracked-event balance stays non-negative this way, and the ledger
    // still ends exactly at the item's real current stock_quantity,
    // whichever direction the correction went.
    let running = 0;
    rows.push({
      date: firstDate,
      reference: "Opening balance",
      receiptQty: null,
      unitCost: null,
      issueQty: null,
      office: null,
      balance: 0,
      daysToConsume: null,
    });
    for (const e of events) {
      running += (e.receiptQty ?? 0) - (e.issueQty ?? 0);
      cumulativeIssued += e.issueQty ?? 0;
      rows.push({
        date: e.date,
        reference: e.reference,
        receiptQty: e.receiptQty,
        unitCost: e.unitCost,
        issueQty: e.issueQty,
        office: e.office,
        balance: running,
        daysToConsume: computeDaysToConsume(running, cumulativeIssued, firstDate, e.date),
      });
    }
    const adjustment = Number(item.stock_quantity) - running;
    rows.push({
      date: new Date().toISOString().slice(0, 10),
      reference: "Stock count adjustment",
      receiptQty: adjustment > 0 ? adjustment : null,
      unitCost: null,
      issueQty: adjustment < 0 ? Math.abs(adjustment) : null,
      office: null,
      balance: Number(item.stock_quantity),
      daysToConsume: computeDaysToConsume(Number(item.stock_quantity), cumulativeIssued, firstDate, new Date().toISOString().slice(0, 10)),
    });
    return rows;
  }

  let running = rawOpening;
  rows.push({
    date: firstDate,
    reference: "Opening balance",
    receiptQty: null,
    unitCost: null,
    issueQty: null,
    office: null,
    balance: running,
    daysToConsume: null,
  });
  for (const e of events) {
    running += (e.receiptQty ?? 0) - (e.issueQty ?? 0);
    cumulativeIssued += e.issueQty ?? 0;
    rows.push({
      date: e.date,
      reference: e.reference,
      receiptQty: e.receiptQty,
      unitCost: e.unitCost,
      issueQty: e.issueQty,
      office: e.office,
      balance: running,
      daysToConsume: computeDaysToConsume(running, cumulativeIssued, firstDate, e.date),
    });
  }
  return rows;
}

/**
 * The "Stock Summary List" — every item at a glance (code, name, current
 * stock, average price), printed as the separate master-list companion to
 * a single item's own getStockCardLedger() above. avgUnitCost is averaged
 * in JS across every delivery_items row for that item rather than via a
 * SQL AVG()/GROUP BY, since Supabase-js's query builder doesn't expose
 * aggregates without a raw-SQL RPC — two flat queries plus an in-memory
 * average is simpler here and this table is never large enough for it to
 * matter.
 */
export async function getStockSummary(): Promise<StockSummaryRow[]> {
  const supabase = await createClient();
  const [{ data: items }, { data: deliveryLines }] = await Promise.all([
    supabase
      .from("items")
      .select("item_id, item_code, item_name, unit, stock_quantity, reorder_level, image_url")
      .order("item_code")
      .returns<{ item_id: number; item_code: string; item_name: string; unit: string; stock_quantity: number }[]>(),
    supabase
      .from("delivery_items")
      .select("item_id, unit_cost")
      .returns<{ item_id: number; unit_cost: number }[]>(),
  ]);

  const costsByItem = new Map<number, number[]>();
  for (const line of deliveryLines ?? []) {
    const list = costsByItem.get(line.item_id) ?? [];
    list.push(Number(line.unit_cost));
    costsByItem.set(line.item_id, list);
  }

  return (items ?? []).map((item) => {
    const costs = costsByItem.get(item.item_id);
    return {
      itemCode: item.item_code,
      itemName: item.item_name,
      unit: item.unit,
      onHand: Number(item.stock_quantity),
      avgUnitCost: costs && costs.length > 0 ? costs.reduce((a, b) => a + b, 0) / costs.length : null,
    };
  });
}

// ---------------------------------------------------------------------
// Reports (remaining tabs on src/app/reports/page.tsx). The "Stock card"
// tab is getStockCardLedger() above. "RIS / release form" is deliberately
// NOT given a dedicated query here — it's a print-one-record view, and
// getRisRecords()/getMyRequests() already return every field a printable
// RIS needs (ris no., department, date, status, scio, purpose, full item
// list with qty/stock) — a new function would just be a thin, redundant
// wrapper around one of those two.
// ---------------------------------------------------------------------

export interface ItemTransactionRow {
  date: string;
  type: "Receipt" | "Issue";
  reference: string;
  qty: number;
  balance: number;
}

/**
 * "Transaction history per item" tab. This is the same chronological
 * receipts/issues getStockCardLedger() already computes (see that
 * function for the opening-balance/running-total logic) — wrapped rather
 * than reimplemented, per an explicit "receipt or issue" type flag and an
 * optional date-range filter, and with the synthetic "Opening balance" row
 * dropped since this tab is meant to read as a plain transaction list, not
 * a ledger.
 */
export async function getItemTransactionHistory(
  itemCode: string,
  from?: string,
  to?: string,
): Promise<ItemTransactionRow[]> {
  const ledger = await getStockCardLedger(itemCode);

  return ledger
    .filter((row) => row.reference !== "Opening balance")
    .filter((row) => (!from || row.date >= from) && (!to || row.date <= to))
    .map((row) => ({
      date: row.date,
      type: row.receiptQty !== null ? "Receipt" : "Issue",
      reference: row.reference,
      qty: row.receiptQty ?? row.issueQty ?? 0,
      balance: row.balance,
    }));
}

export type ReportPeriodType = "monthly" | "quarterly" | "yearly";

export interface PeriodSummaryRow {
  /** Sortable key: "2026-08" (monthly), "2026-Q3" (quarterly), "2026" (yearly). */
  period: string;
  periodLabel: string;
  deliveriesCount: number;
  deliveriesValue: number;
  releasesCount: number;
  releasesValue: number;
}

export interface PeriodCategoryTotal {
  name: string;
  qty: number;
}

export interface PeriodSummaryReport {
  periodType: ReportPeriodType;
  from: string;
  to: string;
  rows: PeriodSummaryRow[];
  /** Top 5 categories by combined delivered + released quantity across the whole range. */
  topCategories: PeriodCategoryTotal[];
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function periodKeyOf(dateStr: string, periodType: ReportPeriodType): string {
  const [year, month] = dateStr.split("-");
  if (periodType === "yearly") return year;
  if (periodType === "quarterly") return `${year}-Q${Math.ceil(Number(month) / 3)}`;
  return `${year}-${month}`;
}

function periodLabelOf(key: string, periodType: ReportPeriodType): string {
  if (periodType === "yearly") return key;
  if (periodType === "quarterly") return key.replace("-Q", " Q");
  const [year, month] = key.split("-");
  return `${MONTH_NAMES[Number(month) - 1]} ${year}`;
}

/**
 * Monthly/Quarterly/Yearly summary tab. Aggregates delivery_items and
 * release_items (the same line-item tables getStockCardLedger reads) into
 * one row per period within [from, to] (inclusive, yyyy-mm-dd). Only
 * releases with status in ('approved', 'released') count as an actual
 * release, matching apply_release_stock_effect (migration 06) exactly —
 * a still-pending or rejected request never moved stock, so it shouldn't
 * count as a "release" in a period summary either.
 *
 * release_items.unit_cost has no default and nothing currently writes it
 * (see insertReleaseRequest in mutations.ts), so it's null for every row
 * today; releasesValue falls back to the item's current unit_cost in that
 * case rather than silently reporting zero.
 */
export async function getPeriodSummaryReport(
  periodType: ReportPeriodType,
  from: string,
  to: string,
): Promise<PeriodSummaryReport> {
  const supabase = await createClient();

  const [{ data: deliveryRows }, { data: releaseRows }] = await Promise.all([
    supabase
      .from("delivery_items")
      .select("quantity, unit_cost, items(unit_cost, categories(category_name)), deliveries!inner(delivery_date)")
      .gte("deliveries.delivery_date", from)
      .lte("deliveries.delivery_date", to)
      .returns<
        {
          quantity: number;
          unit_cost: number;
          items: { unit_cost: number; categories: { category_name: string } | null } | null;
          deliveries: { delivery_date: string };
        }[]
      >(),
    supabase
      .from("release_items")
      .select(
        "quantity, unit_cost, items(unit_cost, categories(category_name)), releases!inner(ris_number, release_date, status)",
      )
      .not("releases.ris_number", "like", "REQ-%")
      .in("releases.status", ["approved", "released"])
      .gte("releases.release_date", from)
      .lte("releases.release_date", to)
      .returns<
        {
          quantity: number;
          unit_cost: number | null;
          items: { unit_cost: number; categories: { category_name: string } | null } | null;
          releases: { release_date: string | null; status: string };
        }[]
      >(),
  ]);

  const periodMap = new Map<string, PeriodSummaryRow>();
  function rowFor(key: string): PeriodSummaryRow {
    let row = periodMap.get(key);
    if (!row) {
      row = { period: key, periodLabel: periodLabelOf(key, periodType), deliveriesCount: 0, deliveriesValue: 0, releasesCount: 0, releasesValue: 0 };
      periodMap.set(key, row);
    }
    return row;
  }

  const categoryTotals = new Map<string, number>();
  function addCategoryQty(name: string, qty: number) {
    categoryTotals.set(name, (categoryTotals.get(name) ?? 0) + qty);
  }

  for (const d of deliveryRows ?? []) {
    const row = rowFor(periodKeyOf(d.deliveries.delivery_date, periodType));
    row.deliveriesCount += 1;
    row.deliveriesValue += Number(d.quantity) * Number(d.unit_cost);
    addCategoryQty(d.items?.categories?.category_name ?? "Uncategorized", Number(d.quantity));
  }

  for (const r of releaseRows ?? []) {
    if (!r.releases.release_date) continue;
    const row = rowFor(periodKeyOf(r.releases.release_date, periodType));
    row.releasesCount += 1;
    const unitCost = r.unit_cost ?? r.items?.unit_cost ?? 0;
    row.releasesValue += Number(r.quantity) * Number(unitCost);
    addCategoryQty(r.items?.categories?.category_name ?? "Uncategorized", Number(r.quantity));
  }

  const rows = Array.from(periodMap.values()).sort((a, b) => a.period.localeCompare(b.period));
  const topCategories = Array.from(categoryTotals.entries())
    .map(([name, qty]) => ({ name, qty }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 5);

  return { periodType, from, to, rows, topCategories };
}

export interface ScioItemTotal {
  itemName: string;
  qty: number;
}

export interface ScioReportRow {
  scio: string;
  releaseCount: number;
  totalValue: number;
  items: ScioItemTotal[];
}

/**
 * Per-SCIO report: releases grouped by the `scio` column (migration 06,
 * populated by the Releases/Request Supplies forms). Only releases with
 * status in ('approved', 'released') are counted — same reasoning as
 * getPeriodSummaryReport. Rows with no scio set are grouped under
 * "Unspecified" rather than dropped, so nothing silently disappears from
 * the report.
 */
export async function getScioReport(): Promise<{ rows: ScioReportRow[] }> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("releases")
    .select("scio, release_items(quantity, unit_cost, items(item_name, unit_cost))")
    .not("ris_number", "like", "REQ-%")
    .in("status", ["approved", "released"])
    .returns<
      {
        scio: string | null;
        release_items:
          | { quantity: number; unit_cost: number | null; items: { item_name: string; unit_cost: number } | null }[]
          | null;
      }[]
    >();

  const byScio = new Map<string, { releaseCount: number; totalValue: number; items: Map<string, number> }>();

  for (const release of data ?? []) {
    const scioName = release.scio?.trim() || "Unspecified";
    let entry = byScio.get(scioName);
    if (!entry) {
      entry = { releaseCount: 0, totalValue: 0, items: new Map() };
      byScio.set(scioName, entry);
    }
    entry.releaseCount += 1;

    for (const line of release.release_items ?? []) {
      const unitCost = line.unit_cost ?? line.items?.unit_cost ?? 0;
      entry.totalValue += Number(line.quantity) * Number(unitCost);
      const itemName = line.items?.item_name ?? "—";
      entry.items.set(itemName, (entry.items.get(itemName) ?? 0) + Number(line.quantity));
    }
  }

  const rows: ScioReportRow[] = Array.from(byScio.entries())
    .map(([scio, entry]) => ({
      scio,
      releaseCount: entry.releaseCount,
      totalValue: entry.totalValue,
      items: Array.from(entry.items.entries()).map(([itemName, qty]) => ({ itemName, qty })),
    }))
    .sort((a, b) => b.releaseCount - a.releaseCount);

  return { rows };
}

export async function getDashboardMetrics() {
  const supabase = await createClient();

  // StatCard's own label says "received this month" (dashboard/page.tsx) --
  // this needs a matching date filter, or the number is really a lifetime
  // total that happens to be captioned otherwise.
  const now = new Date();
  const startOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

  const [itemCount, items, deliveryCount, risCount] = await Promise.all([
    supabase.from("items").select("item_id", { count: "exact", head: true }),
    getInventoryItems(),
    supabase
      .from("deliveries")
      .select("delivery_id", { count: "exact", head: true })
      .gte("delivery_date", startOfMonth),
    supabase
      .from("releases")
      .select("release_id", { count: "exact", head: true })
      .not("ris_number", "like", "REQ-%")
      .in("status", ["approved", "released"]),
  ]);

  return {
    totalItems: itemCount.count ?? 0,
    lowStock: items.filter((item) => item.status !== "OK").length,
    deliveries: deliveryCount.count ?? 0,
    risProcessed: risCount.count ?? 0,
  };
}

export async function getStockByCategory(): Promise<CategoryStock[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("items")
    .select("stock_quantity, reorder_level, categories(category_name)")
    .returns<
      { stock_quantity: number; reorder_level: number; categories: { category_name: string } | null }[]
    >();

  const totals = new Map<string, number>();
  const healthyCounts = new Map<string, number>();
  const itemCounts = new Map<string, number>();
  for (const row of data ?? []) {
    const name = row.categories?.category_name ?? "Uncategorized";
    totals.set(name, (totals.get(name) ?? 0) + Number(row.stock_quantity));
    itemCounts.set(name, (itemCounts.get(name) ?? 0) + 1);
    if (computeStockStatus(Number(row.stock_quantity), Number(row.reorder_level)) === "OK") {
      healthyCounts.set(name, (healthyCounts.get(name) ?? 0) + 1);
    }
  }

  return Array.from(totals.entries()).map(([name, value]) => ({
    name,
    value,
    healthPercent: Math.round(((healthyCounts.get(name) ?? 0) / (itemCounts.get(name) ?? 1)) * 100),
  }));
}

export async function getCategories() {
  const supabase = await createClient();
  const { data } = await supabase.from("categories").select("category_name, status").order("category_name");
  return (data ?? []).map((row) => ({ name: row.category_name, active: row.status === "active" }));
}

/** The real DEPARTMENTS entity (migration 20) — backs the Manage Departments card on System Settings, and every department dropdown (Manage Users, Officer's RIS form). */
export async function getDepartments() {
  const supabase = await createClient();
  const { data } = await supabase.from("departments").select("dept_name, description, status").order("dept_name");
  return (data ?? []).map((row) => ({
    name: row.dept_name,
    description: row.description,
    active: row.status === "active",
  }));
}

export async function getUnitsOfMeasure() {
  const supabase = await createClient();
  const { data } = await supabase.from("units_of_measure").select("name, abbreviation").order("name");
  return data ?? [];
}

// ---------------------------------------------------------------------
// System Settings (read) — see mutations.ts for updateSystemSettings.
// ---------------------------------------------------------------------

export interface SystemSettings {
  institutionName: string;
  systemTitle: string;
  fiscalYearStart: string;
  currency: string;
  lowStockThresholdPercent: number;
  categoryHealthRedMax: number;
  categoryHealthYellowMax: number;
  categoryHealthBlueMax: number;
  /** Printed-document letterhead fields (migration 23) — e.g. "Supply and Property Management Office". */
  officeName: string;
  address: string;
  contactInfo: string;
  /** COA accounting classification (migration 25) — printed on the Stock Card only, matching the legacy government form's "Fund Cluster" field (e.g. "IGI"). */
  fundCluster: string;
  deliveryUnit: string;
  responsibilityCenterCode: string;
  poNo: string;
}

/**
 * No read function existed for the general-settings panel (categories and
 * units of measure already had getCategories/getUnitsOfMeasure) — the mock
 * form just hardcoded defaultValue text that happened to match the seed
 * row. Added here so the Edit form has something real to pre-fill from.
 */
export async function getSystemSettings(): Promise<SystemSettings | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("system_settings")
        .select(
      "institution_name, system_title, fiscal_year_start, currency, low_stock_threshold_percent, category_health_red_max, category_health_yellow_max, category_health_blue_max, office_name, address, contact_info, fund_cluster, delivery_unit, responsibility_center_code, po_no",
    )
    .eq("id", true)
    .maybeSingle<{
      institution_name: string | null;
      system_title: string | null;
      fiscal_year_start: string | null;
      currency: string | null;
      low_stock_threshold_percent: number | null;
      category_health_red_max: number | null;
      category_health_yellow_max: number | null;
      category_health_blue_max: number | null;
      office_name: string | null;
      address: string | null;
      contact_info: string | null;
      fund_cluster: string | null;
      delivery_unit: string | null;
      responsibility_center_code: string | null;
      po_no: string | null;
    }>();


  if (!data) return null;
  return {
    institutionName: data.institution_name ?? "",
    systemTitle: data.system_title ?? "",
    fiscalYearStart: data.fiscal_year_start ?? "",
    currency: data.currency ?? "",
    lowStockThresholdPercent: Number(data.low_stock_threshold_percent ?? 0),
    categoryHealthRedMax: Number(data.category_health_red_max ?? 25),
    categoryHealthYellowMax: Number(data.category_health_yellow_max ?? 50),
    categoryHealthBlueMax: Number(data.category_health_blue_max ?? 75),
    officeName: data.office_name ?? "",
    address: data.address ?? "",
    contactInfo: data.contact_info ?? "",
    fundCluster: data.fund_cluster ?? "",
    deliveryUnit: data.delivery_unit ?? "",
    responsibilityCenterCode: data.responsibility_center_code ?? "",
    poNo: data.po_no ?? "",
  };
}

// ---------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------

interface DeliveryRow {
  ref_no: string;
  po_number: string | null;
  supplier: string;
  delivery_date: string;
  remarks: string | null;
  received_by_name: string | null;
  receiver: { full_name: string } | null;
  delivery_items: { quantity: number; unit_cost: number; items: { item_name: string; unit: string } | null }[] | null;
}

export async function getDeliveries(): Promise<DeliveryRecord[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("deliveries")
    .select(
      "ref_no, po_number, supplier, delivery_date, remarks, received_by_name, receiver:received_by(full_name), delivery_items(quantity, unit_cost, items(item_name, unit))",
    )
    .order("delivery_date", { ascending: false })
    .returns<DeliveryRow[]>();

  return (data ?? []).map((row) => {
    const items: DeliveryItemLine[] = (row.delivery_items ?? []).map((line) => ({
      itemName: line.items?.item_name ?? "—",
      qty: Number(line.quantity),
      unitCost: Number(line.unit_cost),
      unit: line.items?.unit ?? "",
    }));

    return {
      refNo: row.ref_no,
      supplier: row.supplier,
      date: row.delivery_date,
      itemCount: items.length,
      items,
      totalCost: items.reduce((sum, line) => sum + line.qty * line.unitCost, 0),
      poNumber: row.po_number ?? undefined,
      // Live join first (shows a since-corrected name for an account that
      // still exists), falling back to the permanent snapshot (migration
      // 24) once the account itself has been deleted and the join goes null.
      receivedBy: row.receiver?.full_name ?? row.received_by_name ?? undefined,
      remarks: row.remarks ?? undefined,
    };
  });
}

// ---------------------------------------------------------------------
// Releases (unified RIS + Requests — see migration 06)
// ---------------------------------------------------------------------

interface ReleaseRow {
  release_id: number;
  ris_number: string;
  department: string | null;
  release_date: string | null;
  status: string;
  scio: string | null;
  purpose: string | null;
  remarks: string | null;
  approved_at: string | null;
  released_at: string | null;
  rejected_at: string | null;
  requested_by_name: string | null;
  requested_by_designation: string | null;
  approved_by_name: string | null;
  approved_by_designation: string | null;
  released_by_name: string | null;
  released_by_designation: string | null;
  
  release_items:
    | {
        quantity: number;
        items: { item_name: string; stock_quantity: number; reorder_level: number; unit?: string } | null;
      }[]
    | null;
  approver: { full_name: string; roles: { name: string } | null } | null;
  requester?: { full_name: string; roles: { name: string } | null } | null;
}


/**
 * Officer-facing view: every release/RIS record, newest first. Excludes
 * *other people's* 'draft' rows — a draft is still being assembled by its
 * requester (Officer and Faculty/Staff both use the same draft/pending
 * lifecycle, see migration 13/14) and isn't something to review/act on
 * yet, even though RLS itself lets an Officer see it if they went
 * looking. The signed-in Officer's own drafts (from their own "New RIS
 * form") still need to show up here, though — this is also where they'd
 * find and submit one — so the exclusion only applies to drafts that
 * aren't theirs.
 */
export async function getRisRecords(): Promise<RisRecord[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data }, { data: linkedSources }, { data: consolidatedRows }] = await Promise.all([
    supabase
    .from("releases")
    .select(
      "release_id, ris_number, department, release_date, status, scio, purpose, remarks, requested_by_name, requested_by_designation, approved_by_name, approved_by_designation, approved_at, released_at, rejected_at, released_by_name, released_by_designation, release_items(quantity, items(item_name, stock_quantity, reorder_level)), requester:requested_by(full_name, roles(name)), approver:approved_by(full_name, roles(name))",
    )
    .not("ris_number", "like", "REQ-%")
    .or(`status.neq.draft${user ? `,requested_by.eq.${user.id}` : ""}`)
    .order("created_at", { ascending: false })
      .returns<ReleaseRow[]>(),
    supabase.from("department_request_sources").select("source_release_id").eq("is_active", true),
    supabase.from("department_consolidated_requests").select("consolidated_release_id"),
  ]);

  // The original faculty requests remain intact for traceability, but are
  // hidden from the Supply Officer's actionable RIS list once included in
  // a consolidated request. This prevents the same quantities being
  // approved and deducted twice.
  const linkedSourceIds = new Set((linkedSources ?? []).map((row) => row.source_release_id));
  const consolidatedReleaseIds = new Set((consolidatedRows ?? []).map((row) => row.consolidated_release_id));


  return (data ?? []).filter((row) => !linkedSourceIds.has(row.release_id)).map((row) => {
    const items: RisItemLine[] = (row.release_items ?? []).map((line) => ({
      itemName: line.items?.item_name ?? "—",
      qtyRequested: Number(line.quantity),
      stockOnHand: Number(line.items?.stock_quantity ?? 0),
      lowStock: Number(line.items?.stock_quantity ?? 0) < Number(line.items?.reorder_level ?? 0),
    }));

    return {
      risNo: row.ris_number,
      department: row.department ?? "—",
      date: row.release_date ?? "",
      status: mapReleaseStatus(row.status),
      scio: row.scio ?? "",
      purpose: row.purpose ?? "",
      items,
      // Live join first, permanent snapshot (migration 24) as fallback once
      // the account is deleted and the join goes null — same pattern as
      // getDeliveries' receivedBy.
      requestedBy: row.requester?.full_name ?? row.requested_by_name ?? undefined,
      requestedByDesignation: row.requester?.roles?.name ?? row.requested_by_designation ?? undefined,
      approvedBy: row.approver?.full_name ?? row.approved_by_name ?? undefined,
      approvedByDesignation: row.approver?.roles?.name ?? row.approved_by_designation ?? undefined,
      approvedAt: row.approved_at ?? undefined,
      releasedAt: row.released_at ?? undefined,
      issuedBy: row.released_by_name ?? undefined,
      issuedByDesignation: row.released_by_designation ?? undefined,
      rejectedAt: row.rejected_at ?? undefined,
      remarks: row.remarks ?? undefined,
      isDepartmentConsolidated: consolidatedReleaseIds.has(row.release_id),

    };
  });
}

/** Faculty/Staff-facing view: only the signed-in user's own requests (RLS enforces this too). */
export async function getMyRequests(): Promise<SupplyRequest[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data } = await supabase
    .from("releases")
    .select(
      "release_id, ris_number, release_date, status, remarks, approved_by_name, approved_at, released_at, rejected_at, release_items(quantity, items(item_name, unit, stock_quantity)), approver:approved_by(full_name, roles(name))",
    )
    .eq("requested_by", user.id)
    .order("created_at", { ascending: false })
    .returns<ReleaseRow[]>();

  const releaseIds = (data ?? []).map((row) => row.release_id);
  const { data: sourceLinks } = releaseIds.length
    ? await supabase
        .from("department_request_sources")
        .select("source_release_id, consolidated_ris_number")
        .eq("is_active", true)
        .in("source_release_id", releaseIds)
        .returns<{ source_release_id: number; consolidated_ris_number: string }[]>()
    : { data: [] as { source_release_id: number; consolidated_ris_number: string }[] };
  const consolidatedRefBySource = new Map(
    (sourceLinks ?? []).map((row) => [row.source_release_id, row.consolidated_ris_number]),
  );

    return (data ?? []).map((row) => {
    const items: SupplyRequestItem[] = (row.release_items ?? []).map((line) => ({
      itemName: line.items?.item_name ?? "—",
      qty: Number(line.quantity),
      unit: line.items?.unit,
      stockOnHand: Number(line.items?.stock_quantity ?? 0),
    }));

    return {
      refNo: row.ris_number,
      date: row.release_date ?? "",
      itemCount: items.length,
      status: consolidatedRefBySource.has(row.release_id) ? "Consolidated" : mapReleaseStatus(row.status),
      items,
      consolidatedRefNo: consolidatedRefBySource.get(row.release_id),
      approvedBy: row.approver?.full_name ?? row.approved_by_name ?? undefined,
      approvedByDesignation: row.approver?.roles?.name ?? undefined,

      // The date the Officer actually acted, NOT release_date (which is the
      // date needed). Released rows report their hand-over date; approved
      // rows their approval date; anything else (pending/rejected/draft)
      // reports nothing, so the receipt shows no date line at all.
          approvedOn:
      row.status === "released"
        ? (row.released_at ?? undefined)
        : row.status === "approved"
          ? (row.approved_at ?? undefined)
          : row.status === "rejected"
            ? (row.rejected_at ?? undefined)
            : undefined,
      remarks: row.remarks ?? undefined,
    };
  });
}

/**
 * Department Head workspace. The migration's RLS policies limit the
 * source requests and consolidation records to the signed-in user's own
 * department; the permission check here is a second, page-level guard.
 */
export async function getDepartmentHeadData(): Promise<DepartmentHeadData> {
  const empty: DepartmentHeadData = { department: null, facultyRequests: [], consolidatedRequests: [] };
  const profile = await getCurrentUserProfile();
  if (!profile?.permissions["Manage department requests"] || !profile.department) return empty;

  const supabase = await createClient();
  if (profile.departmentId === null) return { ...empty, department: profile.department };

  const [{ data: pendingRows }, { data: parentRows }] = await Promise.all([
    supabase
      .from("releases")
      .select(
        "release_id, ris_number, release_date, purpose, created_at, requested_by_name, release_items(release_item_id, item_id, quantity, items(item_name, unit))",
      )
      .eq("department", profile.department)
      .eq("status", "pending")
      .like("ris_number", "REQ-%")
      .order("created_at", { ascending: false })
      .returns<{
        release_id: number;
        ris_number: string;
        release_date: string | null;
        purpose: string | null;
        created_at: string;
        requested_by_name: string | null;
        release_items: {
          release_item_id: number;
          item_id: number;
          quantity: number;
          items: { item_name: string; unit: string } | null;
        }[] | null;
      }[]>(),
    supabase
      .from("department_consolidated_requests")
      .select("id, consolidated_release_id, created_at")
      .eq("department_id", profile.departmentId)
      .order("created_at", { ascending: false })
      .returns<{ id: number; consolidated_release_id: number; created_at: string }[]>(),
  ]);

  const parents = parentRows ?? [];
  const parentIds = parents.map((row) => row.id);
  const consolidatedReleaseIds = parents.map((row) => row.consolidated_release_id);

  const { data: sourceRows } = parentIds.length
    ? await supabase
        .from("department_request_sources")
        .select("consolidated_request_id, source_release_id, source_ris_number, source_requested_by_name, is_active")
        .in("consolidated_request_id", parentIds)
        .returns<{
          consolidated_request_id: number;
          source_release_id: number | null;
          source_ris_number: string;
          source_requested_by_name: string;
          is_active: boolean;
        }[]>()
    : { data: [] as {
        consolidated_request_id: number;
        source_release_id: number | null;
        source_ris_number: string;
        source_requested_by_name: string;
        is_active: boolean;
      }[] };

  const sources = sourceRows ?? [];
  const sourceReleaseIds = sources
    .map((row) => row.source_release_id)
    .filter((releaseId): releaseId is number => releaseId !== null);
  const activeSourceIds = new Set(
    sources.filter((row) => row.is_active && row.source_release_id !== null).map((row) => row.source_release_id as number),
  );
  const allReleaseIds = [...new Set([...consolidatedReleaseIds, ...sourceReleaseIds])];

  const [{ data: releaseRows }, { data: distributionRows }] = await Promise.all([
    allReleaseIds.length
      ? supabase
          .from("releases")
          .select(
            "release_id, ris_number, release_date, status, purpose, remarks, requested_by_name, release_items(release_item_id, item_id, quantity, items(item_name, unit))",
          )
          .in("release_id", allReleaseIds)
          .returns<{
            release_id: number;
            ris_number: string;
            release_date: string | null;
            status: string;
            purpose: string | null;
            remarks: string | null;
            requested_by_name: string | null;
            release_items: {
              release_item_id: number;
              item_id: number;
              quantity: number;
              items: { item_name: string; unit: string } | null;
            }[] | null;
          }[]>()
      : Promise.resolve({ data: [] as {
          release_id: number;
          ris_number: string;
          release_date: string | null;
          status: string;
          purpose: string | null;
          remarks: string | null;
          requested_by_name: string | null;
          release_items: {
            release_item_id: number;
            item_id: number;
            quantity: number;
            items: { item_name: string; unit: string } | null;
          }[] | null;
        }[] }),
    parentIds.length
      ? supabase
          .from("department_distributions")
          .select("consolidated_request_id, source_release_item_id, quantity")
          .in("consolidated_request_id", parentIds)
          .returns<{ consolidated_request_id: number; source_release_item_id: number; quantity: number }[]>()
      : Promise.resolve({ data: [] as { consolidated_request_id: number; source_release_item_id: number; quantity: number }[] }),
  ]);

  const releaseById = new Map((releaseRows ?? []).map((row) => [row.release_id, row]));
  const distributedBySourceLine = new Map<number, number>();
  for (const row of distributionRows ?? []) {
    distributedBySourceLine.set(
      row.source_release_item_id,
      (distributedBySourceLine.get(row.source_release_item_id) ?? 0) + Number(row.quantity),
    );
  }

  const facultyRequests: DepartmentFacultyRequest[] = (pendingRows ?? [])
    .filter((row) => !activeSourceIds.has(row.release_id))
    .map((row) => ({
      releaseId: row.release_id,
      refNo: row.ris_number,
      date: row.release_date ?? "",
      purpose: row.purpose ?? "",
      requestedBy: row.requested_by_name ?? "Faculty / Staff",
      createdAt: row.created_at,
      items: (row.release_items ?? []).map((line) => ({
        releaseItemId: line.release_item_id,
        itemId: line.item_id,
        itemName: line.items?.item_name ?? "Unknown item",
        qty: Number(line.quantity),
        unit: line.items?.unit ?? "",
      })),
    }));

  const consolidatedRequests: DepartmentConsolidatedRequest[] = parents.flatMap((parent) => {
    const release = releaseById.get(parent.consolidated_release_id);
    if (!release) return [];
    const requestSources = sources.filter((source) => source.consolidated_request_id === parent.id);
    const distributionLines = requestSources.flatMap((source) => {
      if (source.source_release_id === null) return [];
      const sourceRelease = releaseById.get(source.source_release_id);
      return (sourceRelease?.release_items ?? []).map((line) => {
        const qtyRequested = Number(line.quantity);
        const qtyDistributed = distributedBySourceLine.get(line.release_item_id) ?? 0;
        return {
          sourceReleaseItemId: line.release_item_id,
          sourceRefNo: source.source_ris_number,
          requestedBy: source.source_requested_by_name,
          itemName: line.items?.item_name ?? "Unknown item",
          unit: line.items?.unit ?? "",
          qtyRequested,
          qtyDistributed,
          qtyRemaining: Math.max(0, qtyRequested - qtyDistributed),
        };
      });
    });

    return [{
      id: parent.id,
      risNo: release.ris_number,
      date: release.release_date ?? "",
      status: mapReleaseStatus(release.status),
      purpose: release.purpose ?? "",
      remarks: release.remarks ?? undefined,
      createdAt: parent.created_at,
      sourceCount: requestSources.length,
      sourceRequests: requestSources.map((source) => ({
        refNo: source.source_ris_number,
        requestedBy: source.source_requested_by_name,
      })),
      items: (release.release_items ?? []).map((line) => ({
        itemName: line.items?.item_name ?? "Unknown item",
        qty: Number(line.quantity),
        unit: line.items?.unit ?? "",
      })),
      distributionLines,
    }];
  });

  return {
    department: profile.department,
    facultyRequests,
    consolidatedRequests,
  };
}

/**
 * Department Head dashboard analytics. The source of demand is the original
 * faculty REQ rows (not the consolidated DREQ rows), so consolidating several
 * faculty requests never double-counts the same demand. Distribution totals
 * come from the department_distributions ledger and are attributed back to
 * the original request's date and item.
 */
type DepartmentAnalyticsRequestRow = {
  release_id: number;
  ris_number: string;
  department: string | null;
  created_at: string;
  status: string;
  release_items: {
    release_item_id: number;
    item_id: number;
    quantity: number;
    items: { item_name: string; unit: string } | null;
  }[] | null;
};

type DepartmentAnalyticsBucket = {
  key: string;
  label: string;
  start: Date;
};

function phCalendarDate(value: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const year = Number(parts.find((part) => part.type === "year")?.value ?? 0);
  const month = Number(parts.find((part) => part.type === "month")?.value ?? 1);
  const day = Number(parts.find((part) => part.type === "day")?.value ?? 1);
  // UTC is used as a timezone-neutral calendar container after extracting
  // the Philippine calendar date above.
  return new Date(Date.UTC(year, month - 1, day));
}

function calendarDateKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function startOfPhWeek(date: Date): Date {
  const start = new Date(date);
  const daysSinceMonday = (start.getUTCDay() + 6) % 7;
  start.setUTCDate(start.getUTCDate() - daysSinceMonday);
  return start;
}

function buildDepartmentAnalyticsBuckets(
  period: "weekly" | "monthly" | "yearly",
  today: Date,
): DepartmentAnalyticsBucket[] {
  const count = period === "yearly" ? 5 : 12;
  let first: Date;

  if (period === "weekly") {
    first = startOfPhWeek(today);
    first.setUTCDate(first.getUTCDate() - (count - 1) * 7);
  } else if (period === "monthly") {
    first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    first.setUTCMonth(first.getUTCMonth() - (count - 1));
  } else {
    first = new Date(Date.UTC(today.getUTCFullYear() - (count - 1), 0, 1));
  }

  return Array.from({ length: count }, (_, index) => {
    const start = new Date(first);
    if (period === "weekly") start.setUTCDate(start.getUTCDate() + index * 7);
    if (period === "monthly") start.setUTCMonth(start.getUTCMonth() + index);
    if (period === "yearly") start.setUTCFullYear(start.getUTCFullYear() + index);

    const year = start.getUTCFullYear();
    const month = start.getUTCMonth() + 1;
    const key = period === "weekly"
      ? calendarDateKey(start)
      : period === "monthly"
        ? `${year}-${String(month).padStart(2, "0")}`
        : String(year);
    const label = period === "weekly"
      ? start.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric" })
      : period === "monthly"
        ? start.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short" })
        : String(year);
    return { key, label, start };
  });
}

function departmentAnalyticsBucketKey(
  createdAt: string,
  period: "weekly" | "monthly" | "yearly",
): string {
  const date = phCalendarDate(new Date(createdAt));
  if (period === "weekly") return calendarDateKey(startOfPhWeek(date));
  if (period === "monthly") {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  return String(date.getUTCFullYear());
}

function departmentRequestAnalyticsStatus(
  status: string,
  isConsolidated: boolean,
): DepartmentAnalyticsStatus {
  if (isConsolidated) return "Consolidated";
  switch (status.toLowerCase()) {
    case "approved": return "Approved";
    case "released": return "Released";
    case "rejected": return "Rejected";
    default: return "Pending";
  }
}

function buildDepartmentSupplyAnalyticsPeriod(
  period: "weekly" | "monthly" | "yearly",
  requests: DepartmentAnalyticsRequestRow[],
  activeSourceIds: Set<number>,
  distributedBySourceLine: Map<number, number>,
): DepartmentSupplyAnalytics["weekly"] {
  const buckets = buildDepartmentAnalyticsBuckets(period, phCalendarDate(new Date()));
  const points = buckets.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    requestCount: 0,
    requestLineCount: 0,
    fullyDistributedLineCount: 0,
  }));
  const pointByKey = new Map(points.map((point) => [point.key, point]));
  const statusCounts: Record<DepartmentAnalyticsStatus, number> = {
    Pending: 0,
    Consolidated: 0,
    Approved: 0,
    Released: 0,
    Rejected: 0,
  };
  const itemTotals = new Map<number, {
    itemId: number;
    itemName: string;
    unit: string;
    requestIds: Set<number>;
    requestedQuantity: number;
    distributedQuantity: number;
  }>();

  for (const request of requests) {
    const point = pointByKey.get(departmentAnalyticsBucketKey(request.created_at, period));
    if (!point) continue;

    point.requestCount += 1;
    const consolidated = activeSourceIds.has(request.release_id);
    statusCounts[departmentRequestAnalyticsStatus(request.status, consolidated)] += 1;

    for (const line of request.release_items ?? []) {
      const quantity = Number(line.quantity) || 0;
      const distributed = distributedBySourceLine.get(line.release_item_id) ?? 0;
      point.requestLineCount += 1;
      if (quantity > 0 && distributed + 0.000001 >= quantity) {
        point.fullyDistributedLineCount += 1;
      }

      const existing = itemTotals.get(line.item_id);
      if (existing) {
        existing.requestIds.add(request.release_id);
        existing.requestedQuantity += quantity;
        existing.distributedQuantity += distributed;
      } else {
        itemTotals.set(line.item_id, {
          itemId: line.item_id,
          itemName: line.items?.item_name ?? "Unknown item",
          unit: line.items?.unit ?? "",
          requestIds: new Set([request.release_id]),
          requestedQuantity: quantity,
          distributedQuantity: distributed,
        });
      }
    }
  }

  const totalRequests = points.reduce((sum, point) => sum + point.requestCount, 0);
  const totalRequestLines = points.reduce((sum, point) => sum + point.requestLineCount, 0);
  const fullyDistributedLines = points.reduce((sum, point) => sum + point.fullyDistributedLineCount, 0);
  const topItems = Array.from(itemTotals.values())
    .map((item) => ({
      itemId: item.itemId,
      itemName: item.itemName,
      unit: item.unit,
      requestCount: item.requestIds.size,
      requestedQuantity: item.requestedQuantity,
      distributedQuantity: item.distributedQuantity,
    }))
    .sort((a, b) => b.requestedQuantity - a.requestedQuantity || b.requestCount - a.requestCount);

  return {
    points,
    totalRequests,
    totalRequestLines,
    fullyDistributedLines,
    lineDistributionRate: totalRequestLines > 0
      ? (fullyDistributedLines / totalRequestLines) * 100
      : 0,
    topItems,
    statusCounts,
  };
}

export async function getDepartmentSupplyAnalytics(): Promise<DepartmentSupplyAnalytics> {
  const profile = await getCurrentUserProfile();
  const emptyRequests: DepartmentAnalyticsRequestRow[] = [];
  const emptySources = new Set<number>();
  const emptyDistributions = new Map<number, number>();
  const empty = (): DepartmentSupplyAnalytics => ({
    available: false,
    weekly: buildDepartmentSupplyAnalyticsPeriod("weekly", emptyRequests, emptySources, emptyDistributions),
    monthly: buildDepartmentSupplyAnalyticsPeriod("monthly", emptyRequests, emptySources, emptyDistributions),
    yearly: buildDepartmentSupplyAnalyticsPeriod("yearly", emptyRequests, emptySources, emptyDistributions),
  });

  if (!profile?.permissions["Manage department requests"] || profile.departmentId === null || !profile.department) {
    return empty();
  }

  const supabase = await createClient();
  const today = phCalendarDate(new Date());
  const yearlyBuckets = buildDepartmentAnalyticsBuckets("yearly", today);
  const earliest = yearlyBuckets[0]?.start ?? new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  // The query boundary is Philippine midnight converted to UTC.
  const createdAtFrom = new Date(earliest.getTime() - 8 * 60 * 60 * 1000).toISOString();

  const requests: DepartmentAnalyticsRequestRow[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("releases")
      .select("release_id, ris_number, department, created_at, status, release_items(release_item_id, item_id, quantity, items(item_name, unit))")
      .eq("department", profile.department)
      .like("ris_number", "REQ-%")
      .neq("status", "draft")
      .gte("created_at", createdAtFrom)
      .order("created_at", { ascending: true })
      .range(offset, offset + pageSize - 1)
      .returns<DepartmentAnalyticsRequestRow[]>();

    if (error) return empty();
    const batch = data ?? [];
    requests.push(...batch);
    if (batch.length < pageSize) break;
  }

  const parentRows: { id: number }[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("department_consolidated_requests")
      .select("id")
      .eq("department_id", profile.departmentId)
      .gte("created_at", createdAtFrom)
      .range(offset, offset + pageSize - 1)
      .returns<{ id: number }[]>();

    if (error) return empty();
    const batch = data ?? [];
    parentRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  const parentIds = parentRows.map((row) => row.id);
  const activeSourceIds = new Set<number>();
  const distributedBySourceLine = new Map<number, number>();

  if (parentIds.length > 0) {
    const sourceRows: { source_release_id: number | null; is_active: boolean }[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("department_request_sources")
        .select("source_release_id, is_active")
        .in("consolidated_request_id", parentIds)
        .range(offset, offset + pageSize - 1)
        .returns<{ source_release_id: number | null; is_active: boolean }[]>();

      if (error) return empty();
      const batch = data ?? [];
      sourceRows.push(...batch);
      if (batch.length < pageSize) break;
    }
    for (const source of sourceRows) {
      if (source.is_active && source.source_release_id !== null) activeSourceIds.add(source.source_release_id);
    }

    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("department_distributions")
        .select("source_release_item_id, quantity")
        .in("consolidated_request_id", parentIds)
        .range(offset, offset + pageSize - 1)
        .returns<{ source_release_item_id: number; quantity: number }[]>();

      if (error) return empty();
      const batch = data ?? [];
      for (const distribution of batch) {
        distributedBySourceLine.set(
          distribution.source_release_item_id,
          (distributedBySourceLine.get(distribution.source_release_item_id) ?? 0) + Number(distribution.quantity),
        );
      }
      if (batch.length < pageSize) break;
    }
  }

  return {
    available: true,
    weekly: buildDepartmentSupplyAnalyticsPeriod("weekly", requests, activeSourceIds, distributedBySourceLine),
    monthly: buildDepartmentSupplyAnalyticsPeriod("monthly", requests, activeSourceIds, distributedBySourceLine),
    yearly: buildDepartmentSupplyAnalyticsPeriod("yearly", requests, activeSourceIds, distributedBySourceLine),
  };
}


/**
 * Cross-department supply analytics for Admin and Supply Officer.
 *
 * Uses original faculty REQ-* records as demand (not the consolidated
 * department RIS, which would double-count the same demand) and the
 * department distribution ledger as the fulfillment measure. This data
 * represents recorded distribution, not confirmed end-user consumption.
 */
export async function getOverallSupplyAnalytics(): Promise<OverallSupplyAnalytics> {
  const emptyRequests: DepartmentAnalyticsRequestRow[] = [];
  const emptySources = new Set<number>();
  const emptyDistributions = new Map<number, number>();
  const emptyPeriod = (period: "weekly" | "monthly" | "yearly"): OverallSupplyAnalyticsPeriod => ({
    ...buildDepartmentSupplyAnalyticsPeriod(period, emptyRequests, emptySources, emptyDistributions),
    departments: [],
  });
  const empty = (): OverallSupplyAnalytics => ({
    available: false,
    weekly: emptyPeriod("weekly"),
    monthly: emptyPeriod("monthly"),
    yearly: emptyPeriod("yearly"),
  });

  const profile = await getCurrentUserProfile();
  if (!profile || !(profile.role === "Admin" || profile.role === "Supply Officer")) return empty();

  const supabase = await createClient();
  const today = phCalendarDate(new Date());
  const yearlyBuckets = buildDepartmentAnalyticsBuckets("yearly", today);
  const earliest = yearlyBuckets[0]?.start ?? new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  // Convert Philippine midnight to UTC for timestamp-with-time-zone columns.
  const createdAtFrom = new Date(earliest.getTime() - 8 * 60 * 60 * 1000).toISOString();
  const pageSize = 1000;

  const { data: departmentRows, error: departmentError } = await supabase
    .from("departments")
    .select("dept_name")
    .order("dept_name")
    .returns<{ dept_name: string }[]>();
  if (departmentError) return empty();

  const requests: DepartmentAnalyticsRequestRow[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("releases")
      .select("release_id, ris_number, department, created_at, status, release_items(release_item_id, item_id, quantity, items(item_name, unit))")
      .like("ris_number", "REQ-%")
      .neq("status", "draft")
      .gte("created_at", createdAtFrom)
      .order("created_at", { ascending: true })
      .range(offset, offset + pageSize - 1)
      .returns<DepartmentAnalyticsRequestRow[]>();

    if (error) return empty();
    const batch = data ?? [];
    requests.push(...batch);
    if (batch.length < pageSize) break;
  }

  const parentRows: { id: number }[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("department_consolidated_requests")
      .select("id")
      .gte("created_at", createdAtFrom)
      .order("created_at", { ascending: true })
      .range(offset, offset + pageSize - 1)
      .returns<{ id: number }[]>();

    if (error) return empty();
    const batch = data ?? [];
    parentRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  const parentIds = parentRows.map((row) => row.id);
  const activeSourceIds = new Set<number>();
  const distributedBySourceLine = new Map<number, number>();

  // Chunk parent IDs to keep PostgREST URL/query sizes reasonable on
  // campuses with a large multi-year request history.
  const idChunks: number[][] = [];
  for (let index = 0; index < parentIds.length; index += 400) {
    idChunks.push(parentIds.slice(index, index + 400));
  }

  for (const ids of idChunks) {
    const sourceRows: { source_release_id: number | null; is_active: boolean }[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("department_request_sources")
        .select("source_release_id, is_active")
        .in("consolidated_request_id", ids)
        .range(offset, offset + pageSize - 1)
        .returns<{ source_release_id: number | null; is_active: boolean }[]>();

      if (error) return empty();
      const batch = data ?? [];
      sourceRows.push(...batch);
      if (batch.length < pageSize) break;
    }
    for (const source of sourceRows) {
      if (source.is_active && source.source_release_id !== null) activeSourceIds.add(source.source_release_id);
    }

    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from("department_distributions")
        .select("source_release_item_id, quantity")
        .in("consolidated_request_id", ids)
        .range(offset, offset + pageSize - 1)
        .returns<{ source_release_item_id: number; quantity: number }[]>();

      if (error) return empty();
      const batch = data ?? [];
      for (const distribution of batch) {
        distributedBySourceLine.set(
          distribution.source_release_item_id,
          (distributedBySourceLine.get(distribution.source_release_item_id) ?? 0) + Number(distribution.quantity),
        );
      }
      if (batch.length < pageSize) break;
    }
  }

  const departmentNames = new Set<string>(
    (departmentRows ?? []).map((row) => row.dept_name.trim()).filter(Boolean),
  );
  for (const request of requests) {
    departmentNames.add(request.department?.trim() || "Unassigned");
  }

  const buildOverallPeriod = (
    period: "weekly" | "monthly" | "yearly",
  ): OverallSupplyAnalyticsPeriod => {
    const overall = buildDepartmentSupplyAnalyticsPeriod(
      period,
      requests,
      activeSourceIds,
      distributedBySourceLine,
    );

    const departments: OverallDepartmentSupplyMetric[] = Array.from(departmentNames)
      .map((department) => {
        const departmentRequests = requests.filter(
          (request) => (request.department?.trim() || "Unassigned") === department,
        );
        const metrics = buildDepartmentSupplyAnalyticsPeriod(
          period,
          departmentRequests,
          activeSourceIds,
          distributedBySourceLine,
        );
        return { department, ...metrics };
      })
      .sort((a, b) =>
        b.totalRequests - a.totalRequests ||
        a.department.localeCompare(b.department),
      );

    return { ...overall, departments };
  };

  return {
    available: true,
    weekly: buildOverallPeriod("weekly"),
    monthly: buildOverallPeriod("monthly"),
    yearly: buildOverallPeriod("yearly"),
  };
}

/** Dashboard widget — excludes drafts and original faculty requests already linked to a consolidated RIS. */
export async function getPendingRequests(limit = 10): Promise<PendingRequestSummary[]> {
  const supabase = await createClient();
  const [{ data }, { data: linkedSources }] = await Promise.all([
    supabase
      .from("releases")
      .select("release_id, ris_number, department, status, release_items(quantity, items(item_name, unit))")
      .not("ris_number", "like", "REQ-%")
      .neq("status", "draft")
      .order("created_at", { ascending: false })
      .returns<
      {
        release_id: number;
        ris_number: string;
        department: string | null;
        status: string;
        release_items: { quantity: number; items: { item_name: string; unit: string } | null }[] | null;
      }[]
      >(),
    supabase.from("department_request_sources").select("source_release_id").eq("is_active", true),
  ]);

  const linkedIds = new Set((linkedSources ?? []).map((row) => row.source_release_id));

  return (data ?? []).filter((row) => !linkedIds.has(row.release_id)).slice(0, limit).map((row) => {
    const first = row.release_items?.[0];
    return {
      refNo: row.ris_number,
      itemName: first?.items?.item_name ?? "—",
      department: row.department ?? "—",
      qty: first ? `${first.quantity} ${first.items?.unit ?? ""}`.trim() : "—",
      status: mapReleaseStatus(row.status),
    };
  });
}

// ---------------------------------------------------------------------
// Annual Supply Needs Planning
// ---------------------------------------------------------------------

type AnnualSupplyCycleRow = {
  cycle_id: number;
  academic_year: string;
  starts_on: string;
  ends_on: string;
  submission_deadline: string | null;
  status: string;
  created_at: string;
};

function mapAnnualSupplyCycle(row: AnnualSupplyCycleRow): AnnualSupplyCycle {
  return {
    cycleId: Number(row.cycle_id),
    academicYear: row.academic_year,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    submissionDeadline: row.submission_deadline,
    status: row.status as AnnualSupplyCycleStatus,
    createdAt: row.created_at,
  };
}

export async function getAnnualSupplyCycles(): Promise<AnnualSupplyCycle[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("annual_supply_cycles")
    .select("cycle_id, academic_year, starts_on, ends_on, submission_deadline, status, created_at")
    .order("starts_on", { ascending: false })
    .returns<AnnualSupplyCycleRow[]>();
  return (data ?? []).map(mapAnnualSupplyCycle);
}

type AnnualSupplyNeedRow = {
  need_id: number;
  cycle_id: number;
  requested_by: string;
  department_id: number;
  item_id: number | null;
  item_name: string;
  specifications: string;
  category_name: string | null;
  unit: string;
  requested_quantity: number;
  intended_use: string;
  justification: string;
  quantity_basis: string;
  expected_usage_period: string;
  priority: string;
  priority_justification: string | null;
  status: string;
  review_remarks: string | null;
  created_at: string;
  users?: { full_name: string } | null;
  departments?: { dept_name: string } | null;
};

function mapAnnualSupplyNeed(row: AnnualSupplyNeedRow, academicYear: string): AnnualSupplyNeed {
  return {
    needId: Number(row.need_id),
    cycleId: Number(row.cycle_id),
    academicYear,
    itemId: row.item_id === null ? null : Number(row.item_id),
    itemName: row.item_name,
    specifications: row.specifications,
    categoryName: row.category_name ?? "",
    unit: row.unit,
    requestedQuantity: Number(row.requested_quantity),
    intendedUse: row.intended_use,
    justification: row.justification,
    quantityBasis: row.quantity_basis,
    expectedUsagePeriod: row.expected_usage_period,
    priority: (row.priority === "high" || row.priority === "critical" ? row.priority : "normal"),
    priorityJustification: row.priority_justification ?? "",
    requestedBy: row.users?.full_name ?? "Faculty / Staff",
    department: row.departments?.dept_name ?? "—",
    status: row.status as AnnualSupplyNeed["status"],
    reviewRemarks: row.review_remarks,
    createdAt: row.created_at,
  };
}

export async function getMyAnnualSupplyNeeds(): Promise<AnnualSupplyNeed[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const [{ data: needs }, cycles] = await Promise.all([
    supabase
      .from("annual_supply_needs")
      .select("need_id, cycle_id, requested_by, department_id, item_id, item_name, specifications, category_name, unit, requested_quantity, intended_use, justification, quantity_basis, expected_usage_period, priority, priority_justification, status, review_remarks, created_at")
      .eq("requested_by", user.id)
      .order("created_at", { ascending: false })
      .returns<AnnualSupplyNeedRow[]>(),
    getAnnualSupplyCycles(),
  ]);
  const rows = needs ?? [];
  const needIds = rows.map((row) => row.need_id);
  const { data: sourceRows } = needIds.length
    ? await supabase.from("department_supply_plan_sources").select("need_id, plan_item_id").in("need_id", needIds).returns<{ need_id: number; plan_item_id: number }[]>()
    : { data: [] as { need_id: number; plan_item_id: number }[] };
  const planItemIds = Array.from(new Set((sourceRows ?? []).map((row) => row.plan_item_id)));
  const { data: decisionRows } = planItemIds.length
    ? await supabase.from("department_supply_plan_items").select("plan_item_id, review_status, approved_quantity, review_remarks").in("plan_item_id", planItemIds).returns<{ plan_item_id: number; review_status: string; approved_quantity: number | null; review_remarks: string | null }[]>()
    : { data: [] as { plan_item_id: number; review_status: string; approved_quantity: number | null; review_remarks: string | null }[] };
  const sourceByNeed = new Map((sourceRows ?? []).map((row) => [row.need_id, row.plan_item_id]));
  const decisionsByItem = new Map((decisionRows ?? []).map((row) => [row.plan_item_id, row]));
  const years = new Map(cycles.map((cycle) => [cycle.cycleId, cycle.academicYear]));
  return rows.map((row) => {
    const mapped = mapAnnualSupplyNeed(row, years.get(row.cycle_id) ?? "—");
    const decision = decisionsByItem.get(sourceByNeed.get(row.need_id) ?? -1);
    return decision ? {
      ...mapped,
      supplyDecision: decision.review_status as AnnualSupplyNeed["supplyDecision"],
      approvedQuantity: decision.approved_quantity === null ? null : Number(decision.approved_quantity),
      supplyRemarks: decision.review_remarks,
    } : mapped;
  });
}

export async function getDepartmentAnnualSupplyPlanningData(): Promise<DepartmentAnnualSupplyPlanningData> {
  const empty: DepartmentAnnualSupplyPlanningData = { department: null, cycle: null, needs: [], plan: null };
  const profile = await getCurrentUserProfile();
  if (profile?.role !== "Department Head" || !profile.permissions["Manage department requests"] || !profile.department || profile.departmentId === null) return empty;
  const supabase = await createClient();
  const cycles = await getAnnualSupplyCycles();
  const cycle = cycles.find((entry) => ["open", "department_review", "supply_review", "finalized"].includes(entry.status)) ?? null;
  if (!cycle) return { ...empty, department: profile.department };

  const [{ data: needRows }, { data: planRow }] = await Promise.all([
    supabase
      .from("annual_supply_needs")
      .select("need_id, cycle_id, requested_by, department_id, item_id, item_name, specifications, category_name, unit, requested_quantity, intended_use, justification, quantity_basis, expected_usage_period, priority, priority_justification, status, review_remarks, created_at, users!annual_supply_needs_requested_by_fkey(full_name), departments(dept_name)")
      .eq("cycle_id", cycle.cycleId)
      .eq("department_id", profile.departmentId)
      .order("created_at", { ascending: false })
      .returns<AnnualSupplyNeedRow[]>(),
    supabase
      .from("department_supply_plans")
      .select("plan_id, plan_ref, cycle_id, department_id, status, approval_outcome, purpose, submitted_at")
      .eq("cycle_id", cycle.cycleId)
      .eq("department_id", profile.departmentId)
      .maybeSingle<{
        plan_id: number; plan_ref: string; cycle_id: number; department_id: number;
        status: "submitted" | "finalized"; approval_outcome: DepartmentAnnualSupplyPlan["approvalOutcome"];
        purpose: string | null; submitted_at: string;
      }>(),
  ]);

  let plan: DepartmentAnnualSupplyPlan | null = null;
  if (planRow) {
    const [{ data: planItems }, { data: sources }] = await Promise.all([
      supabase
        .from("department_supply_plan_items")
        .select("plan_item_id, item_id, item_name, specifications, category_name, unit, department_requested_quantity, available_stock_snapshot, estimated_unit_cost, approved_quantity, review_status, review_remarks")
        .eq("plan_id", planRow.plan_id)
        .order("item_name")
        .returns<{
          plan_item_id: number; item_id: number | null; item_name: string; specifications: string;
          category_name: string | null; unit: string; department_requested_quantity: number;
          available_stock_snapshot: number; estimated_unit_cost: number | null; approved_quantity: number | null;
          review_status: string; review_remarks: string | null;
        }[]>(),
      supabase
        .from("department_supply_plan_sources")
        .select("plan_item_id")
        .returns<{ plan_item_id: number }[]>(),
    ]);
    const sourceCounts = new Map<number, number>();
    for (const source of sources ?? []) sourceCounts.set(source.plan_item_id, (sourceCounts.get(source.plan_item_id) ?? 0) + 1);
    const planItemIds = (planItems ?? []).map((row) => row.plan_item_id);
    const { data: deliveryRows } = planItemIds.length
      ? await supabase.from("delivery_items").select("annual_supply_plan_item_id, quantity").in("annual_supply_plan_item_id", planItemIds).returns<{ annual_supply_plan_item_id: number | null; quantity: number }[]>()
      : { data: [] as { annual_supply_plan_item_id: number | null; quantity: number }[] };
    const receivedByPlanItem = new Map<number, number>();
    for (const delivery of deliveryRows ?? []) {
      if (delivery.annual_supply_plan_item_id !== null) receivedByPlanItem.set(delivery.annual_supply_plan_item_id, (receivedByPlanItem.get(delivery.annual_supply_plan_item_id) ?? 0) + Number(delivery.quantity));
    }
    const items: AnnualSupplyPlanItem[] = (planItems ?? []).map((row) => {
      const receivedQuantity = receivedByPlanItem.get(Number(row.plan_item_id)) ?? 0;
      const approvedQuantity = row.approved_quantity === null ? null : Number(row.approved_quantity);
      return ({
      planItemId: Number(row.plan_item_id),
      itemId: row.item_id === null ? null : Number(row.item_id),
      itemName: row.item_name,
      specifications: row.specifications,
      categoryName: row.category_name,
      unit: row.unit,
      departmentRequestedQuantity: Number(row.department_requested_quantity),
      availableStock: Number(row.available_stock_snapshot),
      estimatedUnitCost: row.estimated_unit_cost === null ? null : Number(row.estimated_unit_cost),
      approvedQuantity,
      receivedQuantity,
      remainingQuantity: approvedQuantity === null ? null : Math.max(0, approvedQuantity - receivedQuantity),
      reviewStatus: row.review_status as AnnualSupplyPlanItem["reviewStatus"],
      reviewRemarks: row.review_remarks,
      sourceCount: sourceCounts.get(Number(row.plan_item_id)) ?? 0,
    });
    });
    plan = {
      planId: Number(planRow.plan_id),
      planRef: planRow.plan_ref,
      cycleId: Number(planRow.cycle_id),
      academicYear: cycle.academicYear,
      department: profile.department,
      status: planRow.status,
      approvalOutcome: planRow.approval_outcome,
      purpose: planRow.purpose,
      submittedAt: planRow.submitted_at,
      items,
    };
  }

  return {
    department: profile.department,
    cycle,
    needs: (needRows ?? []).map((row) => mapAnnualSupplyNeed(row, cycle.academicYear)),
    plan,
  };
}

export async function getAnnualSupplyPlansForReview(): Promise<DepartmentAnnualSupplyPlan[]> {
  const profile = await getCurrentUserProfile();
  if (!profile || !(profile.role === "Admin" || profile.permissions["Review annual supply plans"])) return [];
  const supabase = await createClient();
  const [{ data: planRows }, cycles] = await Promise.all([
    supabase
      .from("department_supply_plans")
      .select("plan_id, plan_ref, cycle_id, department_id, status, approval_outcome, purpose, submitted_at")
      .eq("status", "submitted")
      .order("submitted_at", { ascending: true })
      .returns<{
        plan_id: number; plan_ref: string; cycle_id: number; department_id: number;
        status: "submitted" | "finalized"; approval_outcome: DepartmentAnnualSupplyPlan["approvalOutcome"];
        purpose: string | null; submitted_at: string;
      }[]>(),
    getAnnualSupplyCycles(),
  ]);
  const eligibleCycles = new Map(cycles.filter((cycle) => cycle.status === "supply_review").map((cycle) => [cycle.cycleId, cycle]));
  const rows = (planRows ?? []).filter((row) => eligibleCycles.has(row.cycle_id));
  if (!rows.length) return [];

  const planIds = rows.map((row) => row.plan_id);
  const deptIds = Array.from(new Set(rows.map((row) => row.department_id)));
  const [{ data: planItems }, { data: departments }] = await Promise.all([
    supabase
      .from("department_supply_plan_items")
      .select("plan_item_id, plan_id, item_id, item_name, specifications, category_name, unit, department_requested_quantity, available_stock_snapshot, estimated_unit_cost, approved_quantity, review_status, review_remarks")
      .in("plan_id", planIds)
      .order("item_name")
      .returns<{
        plan_item_id: number; plan_id: number; item_id: number | null; item_name: string; specifications: string;
        category_name: string | null; unit: string; department_requested_quantity: number;
        available_stock_snapshot: number; estimated_unit_cost: number | null; approved_quantity: number | null;
        review_status: string; review_remarks: string | null;
      }[]>(),
    supabase.from("departments").select("dept_id, dept_name").in("dept_id", deptIds).returns<{ dept_id: number; dept_name: string }[]>(),
  ]);
  const planItemIds = (planItems ?? []).map((item) => item.plan_item_id);
  const inventoryItemIds = Array.from(new Set((planItems ?? []).flatMap((item) => item.item_id === null ? [] : [item.item_id])));
  const [{ data: sourceRows }, { data: currentInventoryRows }] = await Promise.all([
    planItemIds.length
      ? supabase.from("department_supply_plan_sources").select("plan_item_id").in("plan_item_id", planItemIds).returns<{ plan_item_id: number }[]>()
      : Promise.resolve({ data: [] as { plan_item_id: number }[] }),
    inventoryItemIds.length
      ? supabase.from("items").select("item_id, stock_quantity, unit_cost").in("item_id", inventoryItemIds).returns<{ item_id: number; stock_quantity: number; unit_cost: number | null }[]>()
      : Promise.resolve({ data: [] as { item_id: number; stock_quantity: number; unit_cost: number | null }[] }),
  ]);
  const sourceCounts = new Map<number, number>();
  for (const source of sourceRows ?? []) sourceCounts.set(source.plan_item_id, (sourceCounts.get(source.plan_item_id) ?? 0) + 1);
  const currentInventory = new Map((currentInventoryRows ?? []).map((row) => [row.item_id, row]));
  const deptNames = new Map((departments ?? []).map((row) => [row.dept_id, row.dept_name]));
  const grouped = new Map<number, AnnualSupplyPlanItem[]>();
  for (const row of planItems ?? []) {
    const list = grouped.get(row.plan_id) ?? [];
    list.push({
      planItemId: Number(row.plan_item_id), itemId: row.item_id === null ? null : Number(row.item_id),
      itemName: row.item_name, specifications: row.specifications, categoryName: row.category_name,
      unit: row.unit, departmentRequestedQuantity: Number(row.department_requested_quantity),
      availableStock: Number(currentInventory.get(row.item_id ?? -1)?.stock_quantity ?? row.available_stock_snapshot),
      estimatedUnitCost: currentInventory.get(row.item_id ?? -1)?.unit_cost == null
        ? (row.estimated_unit_cost === null ? null : Number(row.estimated_unit_cost))
        : Number(currentInventory.get(row.item_id ?? -1)?.unit_cost),
      approvedQuantity: row.approved_quantity === null ? null : Number(row.approved_quantity),
      reviewStatus: row.review_status as AnnualSupplyPlanItem["reviewStatus"],
      reviewRemarks: row.review_remarks, sourceCount: sourceCounts.get(Number(row.plan_item_id)) ?? 0,
    });
    grouped.set(row.plan_id, list);
  }

  return rows.map((row) => ({
    planId: Number(row.plan_id), planRef: row.plan_ref ?? `PLAN-${row.plan_id}`,
    cycleId: Number(row.cycle_id), academicYear: eligibleCycles.get(row.cycle_id)?.academicYear ?? "—",
    department: deptNames.get(row.department_id) ?? "—", status: row.status,
    approvalOutcome: row.approval_outcome, purpose: row.purpose, submittedAt: row.submitted_at,
    items: grouped.get(row.plan_id) ?? [],
  }));
}

export async function getAnnualSupplyPlanArchives(): Promise<DepartmentAnnualSupplyPlan[]> {
  const profile = await getCurrentUserProfile();
  if (!profile || !(profile.role === "Admin" || profile.permissions["Review annual supply plans"] || profile.permissions["Manage department requests"])) return [];
  const supabase = await createClient();
  let planQuery = supabase
    .from("department_supply_plans")
    .select("plan_id, plan_ref, cycle_id, department_id, status, approval_outcome, purpose, submitted_at")
    .eq("status", "finalized")
    .order("submitted_at", { ascending: false });
  if (profile.permissions["Manage department requests"] && !profile.permissions["Review annual supply plans"] && profile.role !== "Admin" && profile.departmentId !== null) {
    planQuery = planQuery.eq("department_id", profile.departmentId);
  }
  const [{ data: rows }, cycles] = await Promise.all([
    planQuery.returns<{
      plan_id: number; plan_ref: string; cycle_id: number; department_id: number;
      status: "submitted" | "finalized"; approval_outcome: DepartmentAnnualSupplyPlan["approvalOutcome"];
      purpose: string | null; submitted_at: string;
    }[]>(),
    getAnnualSupplyCycles(),
  ]);
  if (!rows?.length) return [];
  const planIds = rows.map((row) => row.plan_id);
  const deptIds = Array.from(new Set(rows.map((row) => row.department_id)));
  const [{ data: planItems }, { data: departments }] = await Promise.all([
    supabase.from("department_supply_plan_items")
      .select("plan_item_id, plan_id, item_id, item_name, specifications, category_name, unit, department_requested_quantity, available_stock_snapshot, estimated_unit_cost, approved_quantity, review_status, review_remarks")
      .in("plan_id", planIds).order("item_name")
      .returns<{
        plan_item_id: number; plan_id: number; item_id: number | null; item_name: string; specifications: string;
        category_name: string | null; unit: string; department_requested_quantity: number;
        available_stock_snapshot: number; estimated_unit_cost: number | null; approved_quantity: number | null;
        review_status: string; review_remarks: string | null;
      }[]>(),
    supabase.from("departments").select("dept_id, dept_name").in("dept_id", deptIds).returns<{ dept_id: number; dept_name: string }[]>(),
  ]);
  const itemIds = (planItems ?? []).map((item) => item.plan_item_id);
  const [{ data: sourceRows }, { data: deliveryRows }] = await Promise.all([
    itemIds.length
      ? supabase.from("department_supply_plan_sources").select("plan_item_id").in("plan_item_id", itemIds).returns<{ plan_item_id: number }[]>()
      : Promise.resolve({ data: [] as { plan_item_id: number }[] }),
    itemIds.length
      ? supabase.from("delivery_items").select("annual_supply_plan_item_id, quantity").in("annual_supply_plan_item_id", itemIds).returns<{ annual_supply_plan_item_id: number | null; quantity: number }[]>()
      : Promise.resolve({ data: [] as { annual_supply_plan_item_id: number | null; quantity: number }[] }),
  ]);
  const sourceCounts = new Map<number, number>();
  for (const source of sourceRows ?? []) sourceCounts.set(source.plan_item_id, (sourceCounts.get(source.plan_item_id) ?? 0) + 1);
  const receivedByPlanItem = new Map<number, number>();
  for (const delivery of deliveryRows ?? []) {
    if (delivery.annual_supply_plan_item_id !== null) receivedByPlanItem.set(delivery.annual_supply_plan_item_id, (receivedByPlanItem.get(delivery.annual_supply_plan_item_id) ?? 0) + Number(delivery.quantity));
  }
  const grouped = new Map<number, AnnualSupplyPlanItem[]>();
  for (const row of planItems ?? []) {
    const list = grouped.get(row.plan_id) ?? [];
    const receivedQuantity = receivedByPlanItem.get(Number(row.plan_item_id)) ?? 0;
    const approvedQuantity = row.approved_quantity === null ? null : Number(row.approved_quantity);
    list.push({
      planItemId: Number(row.plan_item_id), itemId: row.item_id === null ? null : Number(row.item_id),
      itemName: row.item_name, specifications: row.specifications, categoryName: row.category_name,
      unit: row.unit, departmentRequestedQuantity: Number(row.department_requested_quantity),
      availableStock: Number(row.available_stock_snapshot),
      estimatedUnitCost: row.estimated_unit_cost === null ? null : Number(row.estimated_unit_cost),
      approvedQuantity, receivedQuantity,
      remainingQuantity: approvedQuantity === null ? null : Math.max(0, approvedQuantity - receivedQuantity),
      reviewStatus: row.review_status as AnnualSupplyPlanItem["reviewStatus"],
      reviewRemarks: row.review_remarks, sourceCount: sourceCounts.get(Number(row.plan_item_id)) ?? 0,
    });
    grouped.set(row.plan_id, list);
  }
  const deptNames = new Map((departments ?? []).map((row) => [row.dept_id, row.dept_name]));
  const cycleYears = new Map(cycles.map((cycle) => [cycle.cycleId, cycle.academicYear]));
  return rows.map((row) => ({
    planId: Number(row.plan_id), planRef: row.plan_ref ?? `PLAN-${row.plan_id}`,
    cycleId: Number(row.cycle_id), academicYear: cycleYears.get(row.cycle_id) ?? "—",
    department: deptNames.get(row.department_id) ?? "—", status: row.status,
    approvalOutcome: row.approval_outcome, purpose: row.purpose, submittedAt: row.submitted_at,
    items: grouped.get(row.plan_id) ?? [],
  }));
}

export async function getAnnualSupplyDeliveryOptions(): Promise<AnnualSupplyDeliveryOption[]> {
  const profile = await getCurrentUserProfile();
  if (!profile || !(profile.role === "Admin" || profile.permissions["Record deliveries"])) return [];
  const supabase = await createClient();
  const [{ data: plans }, cycles] = await Promise.all([
    supabase
      .from("department_supply_plans")
      .select("plan_id, plan_ref, cycle_id, department_id")
      .eq("status", "finalized")
      .returns<{ plan_id: number; plan_ref: string; cycle_id: number; department_id: number }[]>(),
    getAnnualSupplyCycles(),
  ]);
  if (!plans?.length) return [];
  const cycleById = new Map(cycles.map((cycle) => [cycle.cycleId, cycle]));
  const eligiblePlans = plans.filter((plan) => cycleById.get(plan.cycle_id)?.status === "finalized");
  if (!eligiblePlans.length) return [];
  const planIds = eligiblePlans.map((plan) => plan.plan_id);
  const deptIds = Array.from(new Set(eligiblePlans.map((plan) => plan.department_id)));
  const [{ data: planItems }, { data: departments }] = await Promise.all([
    supabase
      .from("department_supply_plan_items")
      .select("plan_item_id, plan_id, item_name, unit, approved_quantity, review_status")
      .in("plan_id", planIds)
      .in("review_status", ["approved", "partially_approved"])
      .returns<{ plan_item_id: number; plan_id: number; item_name: string; unit: string; approved_quantity: number | null; review_status: string }[]>(),
    supabase.from("departments").select("dept_id, dept_name").in("dept_id", deptIds).returns<{ dept_id: number; dept_name: string }[]>(),
  ]);
  if (!planItems?.length) return [];
  const itemIds = planItems.map((item) => item.plan_item_id);
  const { data: deliveredRows } = await supabase
    .from("delivery_items")
    .select("annual_supply_plan_item_id, quantity")
    .in("annual_supply_plan_item_id", itemIds)
    .returns<{ annual_supply_plan_item_id: number | null; quantity: number }[]>();
  const delivered = new Map<number, number>();
  for (const row of deliveredRows ?? []) {
    if (row.annual_supply_plan_item_id !== null) delivered.set(row.annual_supply_plan_item_id, (delivered.get(row.annual_supply_plan_item_id) ?? 0) + Number(row.quantity));
  }
  const planById = new Map(eligiblePlans.map((plan) => [plan.plan_id, plan]));
  const deptNames = new Map((departments ?? []).map((row) => [row.dept_id, row.dept_name]));
  return planItems.flatMap((item) => {
    const plan = planById.get(item.plan_id);
    const approvedQuantity = Number(item.approved_quantity ?? 0);
    const receivedQuantity = delivered.get(item.plan_item_id) ?? 0;
    const remainingQuantity = Math.max(0, approvedQuantity - receivedQuantity);
    if (!plan || remainingQuantity <= 0) return [];
    return [{
      planItemId: Number(item.plan_item_id), planRef: plan.plan_ref ?? `PLAN-${plan.plan_id}`,
      academicYear: cycleById.get(plan.cycle_id)?.academicYear ?? "—",
      department: deptNames.get(plan.department_id) ?? "—", itemName: item.item_name,
      unit: item.unit, approvedQuantity, receivedQuantity, remainingQuantity,
    }];
  });
}

/**
 * The material wishlist — every flagged material, newest first, with how
 * many people want it and whether the current viewer already confirmed
 * it. `includeDepartments` should only ever be true for an Officer/Admin
 * caller (see src/app/wishlist/page.tsx) — this is what keeps department
 * (and, by extension, any hint of who asked) out of a Faculty/Staff
 * viewer's response entirely, not just hidden by the component that
 * renders it.
 */
export async function getWishListItems(includeDepartments: boolean): Promise<WishListItem[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data: items }, { data: confirmations }] = await Promise.all([
    supabase
      .from("wishlist_items")
      .select("wish_id, item_name, description, category_name, department, requested_by, status, created_at")
      .order("created_at", { ascending: false })
      .returns<
        {
          wish_id: number;
          item_name: string;
          description: string | null;
          category_name: string | null;
          department: string | null;
          requested_by: string;
          status: string;
          created_at: string;
        }[]
      >(),
    supabase
      .from("wishlist_confirmations")
      .select("wish_id, user_id, department")
      .returns<{ wish_id: number; user_id: string; department: string | null }[]>(),
  ]);

  return (items ?? []).map((item) => {
    const confirms = (confirmations ?? []).filter((c) => c.wish_id === item.wish_id);
    let departments: string[] | undefined;
    if (includeDepartments) {
      const set = new Set<string>();
      if (item.department) set.add(item.department);
      for (const c of confirms) if (c.department) set.add(c.department);
      departments = Array.from(set);
    }

    return {
      wishId: item.wish_id,
      itemName: item.item_name,
      description: item.description,
      category: item.category_name,
      status: item.status === "fulfilled" ? "fulfilled" : "open",
      createdAt: item.created_at,
      confirmCount: confirms.length + 1, // +1 for the poster's own implicit want
      confirmedByMe: user ? confirms.some((c) => c.user_id === user.id) : false,
      isMine: user ? item.requested_by === user.id : false,
      departments,
    };
  });
}

// ---------------------------------------------------------------------
// Users / Roles / Logs (admin screens)
// ---------------------------------------------------------------------

interface UserRow {
  full_name: string;
  email: string;
  departments: { dept_name: string } | null;
  status: string;
  roles: { name: string } | null;
}

/** Every role name, for the Manage Users role picker — includes any custom role an admin created on Manage Roles, not just the 3 seeded ones. */
export async function getRoleNames(): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("roles").select("name").order("name");
  return (data ?? []).map((r) => r.name);
}

export async function getSystemUsers(): Promise<SystemUser[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("users")
    .select("full_name, email, departments(dept_name), status, roles(name)")
    .order("full_name")
    .returns<UserRow[]>();

  return (data ?? []).map((row) => ({
    fullName: row.full_name,
    initials: initialsOf(row.full_name),
    email: row.email,
    role: (row.roles?.name ?? "Faculty / Staff") as UserRole,
    department: row.departments?.dept_name ?? "—",
    status: (row.status === "active" ? "Active" : "Inactive") as AccountStatus,
  }));
}

/**
 * Paginated counterpart to getSystemUsers(), for the Manage Users screen
 * (which currently has no pagination UI at all — every row renders at
 * once). `page` is 1-indexed; see pageRange() above.
 */
export async function getSystemUsersPage(
  page: number,
  pageSize: number,
): Promise<{ users: SystemUser[]; totalCount: number }> {
  const supabase = await createClient();
  const [from, to] = pageRange(page, pageSize);

  const { data, count } = await supabase
    .from("users")
    .select("full_name, email, departments(dept_name), status, roles(name)", { count: "exact" })
    .order("full_name")
    .range(from, to)
    .returns<UserRow[]>();

  const users: SystemUser[] = (data ?? []).map((row) => ({
    fullName: row.full_name,
    initials: initialsOf(row.full_name),
    email: row.email,
    role: (row.roles?.name ?? "Faculty / Staff") as UserRole,
    department: row.departments?.dept_name ?? "—",
    status: (row.status === "active" ? "Active" : "Inactive") as AccountStatus,
  }));

  return { users, totalCount: count ?? 0 };
}

export async function getRoleDefinitions(): Promise<RoleDefinition[]> {
  const supabase = await createClient();

  const [{ data: roles }, { data: permissions }, { data: users }] = await Promise.all([
    supabase.from("roles").select("role_id, name, description").returns<{ role_id: number; name: string; description: string | null }[]>(),
    supabase.from("role_permissions").select("role_id, permission_key, allowed").returns<{ role_id: number; permission_key: string; allowed: boolean }[]>(),
    supabase.from("users").select("role_id").returns<{ role_id: number }[]>(),
  ]);

  return (roles ?? []).map((role) => {
    const rolePermissions = (permissions ?? [])
      .filter((p) => p.role_id === role.role_id)
      .reduce<Record<string, boolean>>((acc, p) => {
        acc[p.permission_key] = p.allowed;
        return acc;
      }, {});

    return {
      name: role.name,
      description: role.description ?? "",
      userCount: (users ?? []).filter((u) => u.role_id === role.role_id).length,
      permissions: rolePermissions,
    };
  });
}

export async function getSystemLogs(limit = 200): Promise<LogEntry[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("system_logs")
    .select("created_at, action, module, description, user_name, users(full_name)")
    .order("created_at", { ascending: false })
    .limit(limit)
    .returns<
      {
        created_at: string;
        action: string;
        module: string;
        description: string | null;
        user_name: string | null;
        users: { full_name: string } | null;
      }[]
    >();

  return (data ?? []).map((row) => ({
    timestamp: formatPhDateTime(row.created_at),
    // Live join first, permanent snapshot (migration 24) as fallback once
    // the account is deleted and the join goes null — same pattern as
    // getDeliveries' receivedBy.
    user: row.users?.full_name ?? row.user_name ?? "System",
    action: (row.action.charAt(0).toUpperCase() + row.action.slice(1)) as LogEntry["action"],
    module: row.module,
    description: row.description ?? "",
  }));
}

/**
 * Paginated counterpart to getSystemLogs(), for the System Logs screen
 * (which currently has a decorative prev/next control with no onClick).
 * `page` is 1-indexed; see pageRange() above.
 */
export async function getSystemLogsPage(
  page: number,
  pageSize: number,
): Promise<{ logs: LogEntry[]; totalCount: number }> {
  const supabase = await createClient();
  const [from, to] = pageRange(page, pageSize);

  const { data, count } = await supabase
    .from("system_logs")
    .select("created_at, action, module, description, user_name, users(full_name)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to)
    .returns<
      {
        created_at: string;
        action: string;
        module: string;
        description: string | null;
        user_name: string | null;
        users: { full_name: string } | null;
      }[]
    >();

  const logs: LogEntry[] = (data ?? []).map((row) => ({
    timestamp: formatPhDateTime(row.created_at),
    user: row.users?.full_name ?? row.user_name ?? "System",
    action: (row.action.charAt(0).toUpperCase() + row.action.slice(1)) as LogEntry["action"],
    module: row.module,
    description: row.description ?? "",
  }));

  return { logs, totalCount: count ?? 0 };
}
