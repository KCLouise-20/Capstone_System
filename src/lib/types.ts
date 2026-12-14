export type StockStatus = "OK" | "Low" | "Critical";

export type RequestStatus = "Draft" | "Pending" | "Approved" | "Rejected" | "Released" | "Consolidated";

export type UserRole = "Admin" | "Supply Officer" | "Department Head" | "Faculty" | "Staff";

export type AccountStatus = "Active" | "Inactive";

export interface InventoryItem {
  itemId: number;
  itemCode: string;
  itemName: string;
  /** Brand/variant/color detail (e.g. "INPLAY COLOR BLACK") — the legacy COA Stock Card form's separate "Description" line under Item. */
  description: string | null;
  category: string;
  unit: string;
  onHand: number;
  unitCost?: number | null;
  reorderLevel: number;
  status: StockStatus;
  imageUrl: string | null;
}

export interface DeliveryItemLine {
  itemName: string;
  qty: number;
  unitCost: number;
  unit: string;
}

export interface DeliveryRecord {
  refNo: string;
  supplier: string;
  date: string;
  itemCount: number;
  items: DeliveryItemLine[];
  totalCost: number;
  poNumber?: string;
  receivedBy?: string;
  remarks?: string;
}

export interface RisItemLine {
  itemName: string;
  /** Quantity currently recorded on the official RIS (after Supply Officer allocation, this is the approved quantity). */
  qtyRequested: number;
  /** Original quantity requested by the department/requester, preserved when the Supply Officer allocates a smaller amount. */
  qtyOriginallyRequested?: number;
  stockOnHand: number;
  lowStock: boolean;
}

/**
 * A material someone has flagged as wanted but not (yet) in the inventory
 * catalog — not tied to an item_id. `departments` is only ever populated
 * server-side for an Officer/Admin viewer (see getWishListItems); a
 * Faculty/Staff viewer gets undefined here regardless of what the DB row
 * actually holds, so identity/department never reaches their browser at
 * all, not just hidden by the UI.
 */
export interface WishListItem {
  wishId: number;
  itemName: string;
  description: string | null;
  category: string | null;
  status: "open" | "fulfilled";
  createdAt: string;
  confirmCount: number;
  confirmedByMe: boolean;
  isMine: boolean;
  departments?: string[];
}

export interface RisRecord {
  risNo: string;
  department: string;
  date: string;
  status: RequestStatus;
  scio: string;
  purpose: string;
  items: RisItemLine[];
  requestedBy?: string;
  requestedByDesignation?: string;
  approvedBy?: string;
  approvedByDesignation?: string;
  approvedAt?: string;
  releasedAt?: string;
  issuedBy?: string;
  issuedByDesignation?: string;
  rejectedAt?: string;
  remarks?: string;
  /** True when this RIS was created from several linked faculty requests. */
  isDepartmentConsolidated?: boolean;
}


export interface SupplyRequestItem {
  itemName: string;
  qty: number;
  unit?: string;
  stockOnHand?: number;
}

export interface SupplyRequest {
  refNo: string;
  date: string;
  /** Original request record creation timestamp; not draft promotion time. */
  createdAt?: string;
  itemCount: number;
  status: RequestStatus;
  items: SupplyRequestItem[];
  approvedBy?: string;
  /** The approver's role name, used as the RIS Designation. */
  approvedByDesignation?: string;
  approvedOn?: string;
  remarks?: string;
  /** Reference number of the consolidated request that contains this faculty request. */
  consolidatedRefNo?: string;
}

export interface DepartmentFacultyRequest {
  releaseId: number;
  refNo: string;
  date: string;
  purpose: string;
  requestedBy: string;
  createdAt: string;
  items: {
    releaseItemId: number;
    itemId: number;
    itemName: string;
    qty: number;
    unit: string;
  }[];
}

export interface DepartmentDistributionLine {
  sourceReleaseItemId: number;
  sourceRefNo: string;
  requestedBy: string;
  itemName: string;
  unit: string;
  qtyRequested: number;
  qtyDistributed: number;
  qtyRemaining: number;
  /** Remaining quantity approved by the Supply Officer for this item across the consolidated RIS. */
  qtyAvailableForItem: number;
}

export interface DepartmentConsolidatedRequest {
  id: number;
  risNo: string;
  date: string;
  status: RequestStatus;
  purpose: string;
  remarks?: string;
  createdAt: string;
  sourceCount: number;
  sourceRequests: { refNo: string; requestedBy: string }[];
  items: { itemName: string; qty: number; unit: string }[];
  distributionLines: DepartmentDistributionLine[];
}

export interface DepartmentHeadData {
  department: string | null;
  facultyRequests: DepartmentFacultyRequest[];
  consolidatedRequests: DepartmentConsolidatedRequest[];
}

export type DepartmentAnalyticsPeriod = "weekly" | "monthly" | "yearly";
export type DepartmentAnalyticsMetric = "requests" | "lines";
export type DepartmentAnalyticsStatus =
  | "Pending"
  | "Consolidated"
  | "Approved"
  | "Released"
  | "Rejected";

export interface DepartmentSupplyTrendPoint {
  key: string;
  label: string;
  requestCount: number;
  requestLineCount: number;
  fullyDistributedLineCount: number;
}

export interface DepartmentTopRequestedItem {
  itemId: number;
  itemName: string;
  unit: string;
  requestCount: number;
  requestedQuantity: number;
  distributedQuantity: number;
}

export interface DepartmentSupplyAnalyticsPeriod {
  points: DepartmentSupplyTrendPoint[];
  totalRequests: number;
  totalRequestLines: number;
  fullyDistributedLines: number;
  lineDistributionRate: number;
  topItems: DepartmentTopRequestedItem[];
  statusCounts: Record<DepartmentAnalyticsStatus, number>;
}

export interface DepartmentSupplyAnalytics {
  available: boolean;
  weekly: DepartmentSupplyAnalyticsPeriod;
  monthly: DepartmentSupplyAnalyticsPeriod;
  yearly: DepartmentSupplyAnalyticsPeriod;
}

/** Cross-department comparison for the Supply Officer/Admin Analytics page. */
export interface OverallDepartmentSupplyMetric extends DepartmentSupplyAnalyticsPeriod {
  department: string;
}

/** Overall figures plus the same figures broken down by department. */
export interface OverallSupplyAnalyticsPeriod extends DepartmentSupplyAnalyticsPeriod {
  departments: OverallDepartmentSupplyMetric[];
}

export interface OverallSupplyAnalytics {
  available: boolean;
  weekly: OverallSupplyAnalyticsPeriod;
  monthly: OverallSupplyAnalyticsPeriod;
  yearly: OverallSupplyAnalyticsPeriod;
}

export type AnnualSupplyCycleStatus =
  | "draft"
  | "open"
  | "department_review"
  | "supply_review"
  | "finalized"
  | "closed";

export type AnnualSupplyNeedStatus =
  | "submitted"
  | "returned"
  | "endorsed"
  | "rejected"
  | "included"
  | "withdrawn";

export type AnnualSupplyPlanItemStatus =
  | "pending"
  | "approved"
  | "partially_approved"
  | "deferred"
  | "not_recommended";

export interface AnnualSupplyCycle {
  cycleId: number;
  academicYear: string;
  startsOn: string;
  endsOn: string;
  submissionDeadline: string | null;
  status: AnnualSupplyCycleStatus;
  createdAt: string;
}

export interface AnnualSupplyNeedInput {
  cycleId: number;
  itemId: number | null;
  itemName: string;
  specifications: string;
  categoryName: string;
  unit: string;
  requestedQuantity: number;
  intendedUse: string;
  justification: string;
  quantityBasis: string;
  expectedUsagePeriod: string;
  priority: "normal" | "high" | "critical";
  priorityJustification: string;
}

export interface AnnualSupplyNeed extends AnnualSupplyNeedInput {
  needId: number;
  academicYear: string;
  requestedBy: string;
  department: string;
  status: AnnualSupplyNeedStatus;
  reviewRemarks: string | null;
  supplyDecision?: AnnualSupplyPlanItemStatus;
  approvedQuantity?: number | null;
  supplyRemarks?: string | null;
  createdAt: string;
}

export interface AnnualSupplyPlanItem {
  planItemId: number;
  itemId: number | null;
  itemName: string;
  specifications: string;
  categoryName: string | null;
  unit: string;
  departmentRequestedQuantity: number;
  availableStock: number;
  estimatedUnitCost: number | null;
  approvedQuantity: number | null;
  receivedQuantity?: number;
  remainingQuantity?: number | null;
  reviewStatus: AnnualSupplyPlanItemStatus;
  reviewRemarks: string | null;
  sourceCount: number;
}

export interface DepartmentAnnualSupplyPlan {
  planId: number;
  planRef: string;
  cycleId: number;
  academicYear: string;
  department: string;
  /** Submission cutoff inherited from the parent academic-year cycle. */
  submissionDeadline?: string | null;
  status: "submitted" | "finalized";
  approvalOutcome: "approved" | "partially_approved" | "not_recommended" | null;
  purpose: string | null;
  submittedAt: string;
  items: AnnualSupplyPlanItem[];
}

export interface DepartmentAnnualSupplyPlanningData {
  department: string | null;
  cycle: AnnualSupplyCycle | null;
  needs: AnnualSupplyNeed[];
  plan: DepartmentAnnualSupplyPlan | null;
}

export interface AnnualSupplyDeliveryOption {
  planItemId: number;
  planRef: string;
  academicYear: string;
  department: string;
  itemName: string;
  unit: string;
  approvedQuantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
}

export type PurchaseOrderStatus =
  | "draft"
  | "issued"
  | "partially_received"
  | "for_inspection"
  | "awaiting_acceptance"
  | "partially_accepted"
  | "partially_waived"
  | "completed"
  | "closed_with_waiver"
  | "cancelled";

export type DeliveryReceiptStatus =
  | "legacy_posted"
  | "draft"
  | "submitted_for_inspection"
  | "inspection_recorded"
  | "posted"
  | "voided"
  | "reversed";

export interface SupplierRecord {
  supplierId: number;
  supplierName: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  tin: string | null;
  isActive: boolean;
  notes: string | null;
}

export interface AnnualPlanOrderOption {
  planItemId: number;
  cycleId: number;
  planRef: string;
  academicYear: string;
  department: string;
  itemId: number;
  itemName: string;
  selectedItemName: string;
  specifications: string;
  unit: string;
  approvedQuantity: number;
  acceptedQuantity: number;
  orderedQuantity: number;
  waivedQuantity: number;
  remainingToOrder: number;
  estimatedUnitCost: number;
}

export type PurchaseOrderSource = "annual_plan" | "supplemental";

export interface SupplementalInventoryItemOption {
  itemId: number;
  itemCode: string;
  itemName: string;
  description: string | null;
  unit: string;
  stockQuantity: number;
  unitCost: number | null;
}

export interface PurchaseOrderItemRecord {
  purchaseOrderItemId: number;
  planItemId: number | null;
  itemId: number;
  itemName: string;
  selectedItemName: string;
  specifications: string;
  unit: string;
  department: string;
  planRef: string;
  orderedQuantity: number;
  unitCost: number;
  deliveredQuantity: number;
  acceptedQuantity: number;
  waivedQuantity: number;
  pendingQuantity: number;
  remainingToReceive: number;
}

export interface DeliveryInspectionRecord {
  inspectionId: number;
  inspectionStatus: "approved" | "partially_approved" | "rejected";
  inspectionDate: string;
  inspectorName: string;
  inspectorDesignation: string | null;
  referenceNumber: string | null;
  remarks: string | null;
}

export interface DeliveryReceiptItemRecord {
  receiptItemId: number;
  purchaseOrderItemId: number;
  itemName: string;
  selectedItemName: string;
  specifications: string;
  unit: string;
  supplierOfferName: string | null;
  deliveredQuantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  unitCost: number;
  remarks: string | null;
}

export interface DeliveryReceiptRecord {
  deliveryId: number;
  refNo: string;
  purchaseOrderId: number;
  poNumber: string;
  supplierName: string;
  deliveryDate: string;
  invoiceDrNumber: string | null;
  warehouseLocation: string;
  receiptStatus: DeliveryReceiptStatus;
  receivedByName: string | null;
  remarks: string | null;
  submittedForInspectionAt: string | null;
  postedAt: string | null;
  voidedAt: string | null;
  reversedAt: string | null;
  items: DeliveryReceiptItemRecord[];
  inspection: DeliveryInspectionRecord | null;
}

export interface PurchaseOrderRecord {
  purchaseOrderId: number;
  poNumber: string;
  cycleId: number | null;
  orderSource: PurchaseOrderSource;
  academicYear: string;
  procurementReference: string | null;
  supplementalReason: string | null;
  supplierId: number;
  supplierName: string;
  orderDate: string;
  status: PurchaseOrderStatus;
  remarks: string | null;
  acceptanceDate: string | null;
  closedAt: string | null;
  items: PurchaseOrderItemRecord[];
  receipts: DeliveryReceiptRecord[];
  totalQuantity: number;
  totalValue: number;
  acceptedQuantity: number;
  waivedQuantity: number;
}

export interface DeliveriesWorkspaceData {
  suppliers: SupplierRecord[];
  cycles: AnnualSupplyCycle[];
  orderOptions: AnnualPlanOrderOption[];
  inventoryItems: SupplementalInventoryItemOption[];
  purchaseOrders: PurchaseOrderRecord[];
}


export interface SystemUser {
  fullName: string;
  initials: string;
  email: string;
  role: UserRole;
  department: string;
  status: AccountStatus;
}

export interface RoleDefinition {
  name: string;
  description: string;
  userCount: number;
  permissions: Record<string, boolean>;
}

export interface LogEntry {
  timestamp: string;
  user: string;
  action: "Create" | "Login" | "Update" | "Delete";
  module: string;
  description: string;
}

export interface CategoryStock {
  name: string;
  value: number;
  /** % of this category's items that are OK stock (not Low/Critical) — drives the Dashboard bar color. */
  healthPercent: number;
}

export interface PendingRequestSummary {
  refNo: string;
  itemName: string;
  department: string;
  qty: string;
  status: RequestStatus;
}

export interface StockCardLedgerRow {
  date: string;
  reference: string;
  receiptQty: number | null;
  /** Unit cost on a receipt row — the legacy Stock Card form's "Unit Cost" column, meaningless on an issue row. */
  unitCost: number | null;
  issueQty: number | null;
  /** Who/where the issue went to on an issue row — the legacy form's "Office" column under Issue. */
  office: string | null;
  balance: number;
  /** Estimated days until this balance is exhausted at the item's historical average daily issue rate — null when there isn't enough issue history to estimate (see computeDaysToConsume in queries.ts). The legacy form's "No. of Days to Consume" column. */
  daysToConsume: number | null;
}

/**
 * One row of the "Stock Summary List" — the master list of every item at a
 * glance (item code, name, current stock, average price), printed
 * separately from the per-item Stock Card ledger above. avgUnitCost is
 * averaged across every delivery this item has ever received, not just its
 * latest one — a school's supplier prices genuinely move between orders,
 * so "the" unit cost isn't a single fixed number the way it would be for a
 * catalog price.
 */
export interface StockSummaryRow {
  itemCode: string;
  itemName: string;
  unit: string;
  onHand: number;
  /** null when this item has never been delivered — nothing to average. */
  avgUnitCost: number | null;
}
