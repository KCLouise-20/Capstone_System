import { createClient } from "@/lib/supabase/server";
import type {
  AnnualPlanOrderOption,
  AnnualSupplyCycle,
  DeliveriesWorkspaceData,
  DeliveryInspectionRecord,
  DeliveryReceiptItemRecord,
  DeliveryReceiptRecord,
  PurchaseOrderItemRecord,
  PurchaseOrderRecord,
  SupplierRecord,
  SupplementalInventoryItemOption,
} from "@/lib/types";

function numberOrZero(value: number | string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function requireRows<T>(data: unknown, error: { message: string } | null, label: string): T[] {
  if (error) throw new Error(`Unable to load ${label}: ${error.message}`);
  return (data ?? []) as T[];
}

type SupplierDbRow = {
  supplier_id: number; supplier_name: string; contact_person: string | null; email: string | null;
  phone: string | null; address: string | null; tin: string | null; is_active: boolean; notes: string | null;
};
type CycleDbRow = {
  cycle_id: number; academic_year: string; starts_on: string; ends_on: string;
  submission_deadline: string | null; status: string; created_at: string;
};
type PurchaseOrderDbRow = {
  purchase_order_id: number; po_number: string; cycle_id: number | null; order_source: string;
  procurement_reference: string | null; supplemental_reason: string | null; supplier_id: number;
  supplier_name_snapshot: string | null; order_date: string; status: string; remarks: string | null;
  acceptance_date: string | null; closed_at: string | null; created_at: string;
};
type DeliveryDbRow = {
  delivery_id: number; ref_no: string; po_number: string | null; purchase_order_id: number | null;
  delivery_date: string; supplier: string; received_by_name: string | null; remarks: string | null;
  invoice_dr_number: string | null; warehouse_location: string; receipt_status: string;
  submitted_for_inspection_at: string | null; posted_at: string | null; voided_at: string | null;
  reversed_at: string | null; created_at: string;
};
type PurchaseOrderItemDbRow = {
  purchase_order_item_id: number; purchase_order_id: number; plan_item_id: number | null; item_id: number;
  item_name_snapshot: string; selected_item_name_snapshot: string; specifications_snapshot: string;
  unit_snapshot: string; ordered_quantity: number; unit_cost: number;
};
type ReceiptItemDbRow = {
  receipt_item_id: number; delivery_id: number; purchase_order_item_id: number;
  supplier_offer_name: string | null; delivered_quantity: number; accepted_quantity: number;
  rejected_quantity: number; unit_cost: number; remarks: string | null;
};
type InspectionDbRow = {
  inspection_id: number; delivery_id: number; inspection_status: "approved" | "partially_approved" | "rejected";
  inspection_date: string; inspector_name: string; inspector_designation: string | null;
  reference_number: string | null; remarks: string | null;
};
type WaiverDbRow = {
  waiver_id: number; purchase_order_item_id: number; quantity: number; reason: string; waived_at: string;
};
type PlanDbRow = {
  plan_id: number; plan_ref: string | null; cycle_id: number; department_id: number; status: string;
};
type PlanItemDbRow = {
  plan_item_id: number; plan_id: number; item_id: number | null; item_name: string; specifications: string;
  unit: string; approved_quantity: number | null; estimated_unit_cost: number | null; review_status: string;
};
type DepartmentDbRow = { dept_id: number; dept_name: string };
type InventoryDbRow = { item_id: number; item_name: string; status: string };
type SupplementalInventoryDbRow = {
  item_id: number; item_code: string; item_name: string; description: string | null;
  unit: string; stock_quantity: number | string; unit_cost: number | string | null; status: string;
};
type AnnualSupplyProgressDbRow = { plan_item_id: number; accepted_quantity: number | string | null };
type LegacyDeliveryItemDbRow = {
  annual_supply_plan_item_id: number | null;
  quantity: number;
  deliveries: { purchase_order_id: number | null } | null;
};

export async function getDeliveriesWorkspace(): Promise<DeliveriesWorkspaceData> {
  const supabase = await createClient();
  const [supplierResult, cycleResult, poResult, deliveryResult] = await Promise.all([
    supabase.from("suppliers")
      .select("supplier_id, supplier_name, contact_person, email, phone, address, tin, is_active, notes")
      .order("is_active", { ascending: false }).order("supplier_name"),
    supabase.from("annual_supply_cycles")
      .select("cycle_id, academic_year, starts_on, ends_on, submission_deadline, status, created_at")
      .order("starts_on", { ascending: false }),
    supabase.from("purchase_orders")
      .select("purchase_order_id, po_number, cycle_id, order_source, procurement_reference, supplemental_reason, supplier_id, supplier_name_snapshot, order_date, status, remarks, acceptance_date, closed_at, created_at")
      .order("created_at", { ascending: false }),
    supabase.from("deliveries")
      .select("delivery_id, ref_no, po_number, purchase_order_id, delivery_date, supplier, received_by_name, remarks, invoice_dr_number, warehouse_location, receipt_status, submitted_for_inspection_at, posted_at, voided_at, reversed_at, created_at")
      .not("purchase_order_id", "is", null).order("delivery_date", { ascending: false }),
  ]);

  const supplierRows = requireRows<SupplierDbRow>(supplierResult.data, supplierResult.error, "suppliers");
  const cycleRows = requireRows<CycleDbRow>(cycleResult.data, cycleResult.error, "annual supply cycles");
  const poRows = requireRows<PurchaseOrderDbRow>(poResult.data, poResult.error, "purchase orders");
  const deliveryRows = requireRows<DeliveryDbRow>(deliveryResult.data, deliveryResult.error, "delivery receipts");

  const suppliers: SupplierRecord[] = supplierRows.map((row) => ({
    supplierId: Number(row.supplier_id), supplierName: row.supplier_name, contactPerson: row.contact_person,
    email: row.email, phone: row.phone, address: row.address, tin: row.tin,
    isActive: Boolean(row.is_active), notes: row.notes,
  }));
  const cycles: AnnualSupplyCycle[] = cycleRows.map((row) => ({
    cycleId: Number(row.cycle_id), academicYear: row.academic_year, startsOn: row.starts_on,
    endsOn: row.ends_on, submissionDeadline: row.submission_deadline,
    status: row.status as AnnualSupplyCycle["status"], createdAt: row.created_at,
  }));

  const poIds = poRows.map((row) => Number(row.purchase_order_id));
  const deliveryIds = deliveryRows.map((row) => Number(row.delivery_id));
  const finalizedCycleIds = cycles.filter((cycle) => ["finalized", "closed"].includes(cycle.status)).map((cycle) => cycle.cycleId);

  const [poItemsResult, receiptItemsResult, inspectionResult, waiverResult, planRowsResult] = await Promise.all([
    poIds.length
      ? supabase.from("purchase_order_items")
          .select("purchase_order_item_id, purchase_order_id, plan_item_id, item_id, item_name_snapshot, selected_item_name_snapshot, specifications_snapshot, unit_snapshot, ordered_quantity, unit_cost")
          .in("purchase_order_id", poIds)
      : Promise.resolve({ data: [], error: null }),
    deliveryIds.length
      ? supabase.from("delivery_receipt_items")
          .select("receipt_item_id, delivery_id, purchase_order_item_id, supplier_offer_name, delivered_quantity, accepted_quantity, rejected_quantity, unit_cost, remarks")
          .in("delivery_id", deliveryIds)
      : Promise.resolve({ data: [], error: null }),
    deliveryIds.length
      ? supabase.from("delivery_inspections")
          .select("inspection_id, delivery_id, inspection_status, inspection_date, inspector_name, inspector_designation, reference_number, remarks")
          .in("delivery_id", deliveryIds)
      : Promise.resolve({ data: [], error: null }),
    poIds.length
      ? supabase.from("purchase_order_item_waivers")
          .select("waiver_id, purchase_order_item_id, quantity, reason, waived_at")
      : Promise.resolve({ data: [], error: null }),
    finalizedCycleIds.length
      ? supabase.from("department_supply_plans")
          .select("plan_id, plan_ref, cycle_id, department_id, status")
          .eq("status", "finalized").in("cycle_id", finalizedCycleIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const poItemRows = requireRows<PurchaseOrderItemDbRow>(poItemsResult.data, poItemsResult.error, "Purchase Order items");
  const receiptItemRows = requireRows<ReceiptItemDbRow>(receiptItemsResult.data, receiptItemsResult.error, "receipt item lines");
  const inspectionRows = requireRows<InspectionDbRow>(inspectionResult.data, inspectionResult.error, "inspection records");
  const waiverRows = requireRows<WaiverDbRow>(waiverResult.data, waiverResult.error, "Purchase Order waivers");
  const planRows = requireRows<PlanDbRow>(planRowsResult.data, planRowsResult.error, "finalized departmental plans");

  const planIds = Array.from(new Set(planRows.map((row) => Number(row.plan_id))));
  const allPlanItemIdsFromPo = Array.from(new Set(
    poItemRows.flatMap((row) => row.plan_item_id == null ? [] : [Number(row.plan_item_id)]),
  ));
  const [planItemResult, departmentResult] = await Promise.all([
    planIds.length
      ? supabase.from("department_supply_plan_items")
          .select("plan_item_id, plan_id, item_id, item_name, specifications, unit, approved_quantity, estimated_unit_cost, review_status")
          .in("plan_id", planIds)
      : Promise.resolve({ data: [], error: null }),
    planRows.length
      ? supabase.from("departments").select("dept_id, dept_name").in("dept_id", Array.from(new Set(planRows.map((row) => Number(row.department_id)))))
      : Promise.resolve({ data: [], error: null }),
  ]);
  const allPlanItems = requireRows<PlanItemDbRow>(planItemResult.data, planItemResult.error, "annual supply plan items");
  const departmentRows = requireRows<DepartmentDbRow>(departmentResult.data, departmentResult.error, "departments");
  const allPlanItemIds = Array.from(new Set([...allPlanItems.map((row) => Number(row.plan_item_id)), ...allPlanItemIdsFromPo]));
  const allInventoryIds = Array.from(new Set([
    ...allPlanItems.flatMap((row) => row.item_id == null ? [] : [Number(row.item_id)]),
    ...poItemRows.map((row) => Number(row.item_id)),
  ]));

  const [inventoryResult, progressResult, legacyResult, supplementalInventoryResult] = await Promise.all([
    allInventoryIds.length
      ? supabase.from("items").select("item_id, item_name, status").in("item_id", allInventoryIds)
      : Promise.resolve({ data: [] as InventoryDbRow[], error: null }),
    allPlanItemIds.length
      ? supabase.rpc("get_annual_supply_plan_delivery_progress", { p_plan_item_ids: allPlanItemIds })
      : Promise.resolve({ data: [] as AnnualSupplyProgressDbRow[], error: null }),
    allPlanItemIds.length
      ? supabase.from("delivery_items")
          .select("annual_supply_plan_item_id, quantity, deliveries!inner(purchase_order_id)")
          .in("annual_supply_plan_item_id", allPlanItemIds)
          .is("deliveries.purchase_order_id", null)
      : Promise.resolve({ data: [] as LegacyDeliveryItemDbRow[], error: null }),
    supabase.from("items")
      .select("item_id, item_code, item_name, description, unit, stock_quantity, unit_cost, status")
      .eq("status", "active")
      .order("item_name"),
  ]);
  const inventoryRows = requireRows<InventoryDbRow>(inventoryResult.data, inventoryResult.error, "inventory item references");
  const supplementalInventoryRows = requireRows<SupplementalInventoryDbRow>(
    supplementalInventoryResult.data, supplementalInventoryResult.error, "active inventory items for supplemental Purchase Orders",
  );
  if (progressResult.error) {
    throw new Error(`Unable to load accepted annual supply quantities: ${progressResult.error.message}. Apply the annual supply progress access patch included with this source package.`);
  }
  const progressRows = (progressResult.data ?? []) as unknown as AnnualSupplyProgressDbRow[];
  const legacyRows = requireRows<LegacyDeliveryItemDbRow>(legacyResult.data, legacyResult.error, "legacy accepted delivery quantities");

  const cycleById = new Map(cycles.map((row) => [row.cycleId, row]));
  const supplierById = new Map(suppliers.map((row) => [row.supplierId, row]));
  const planItemById = new Map(allPlanItems.map((row) => [Number(row.plan_item_id), row]));
  const planById = new Map(planRows.map((row) => [Number(row.plan_id), row]));
  const departmentById = new Map(departmentRows.map((row) => [Number(row.dept_id), row.dept_name]));
  const inventoryById = new Map(inventoryRows.map((row) => [Number(row.item_id), row]));
  const acceptedByPlanItem = new Map<number, number>(progressRows.map((row): [number, number] => [
    Number(row.plan_item_id), numberOrZero(row.accepted_quantity),
  ]));
  const legacyAcceptedByPlanItem = new Map<number, number>();
  for (const row of legacyRows) {
    if (row.annual_supply_plan_item_id == null) continue;
    const id = Number(row.annual_supply_plan_item_id);
    legacyAcceptedByPlanItem.set(id, (legacyAcceptedByPlanItem.get(id) ?? 0) + numberOrZero(row.quantity));
  }

  const poStatusById = new Map(poRows.map((row) => [Number(row.purchase_order_id), String(row.status)]));
  const waivedByPoItem = new Map<number, number>();
  for (const row of waiverRows) {
    const id = Number(row.purchase_order_item_id);
    waivedByPoItem.set(id, (waivedByPoItem.get(id) ?? 0) + numberOrZero(row.quantity));
  }
  const poItemsById = new Map(poItemRows.map((row) => [Number(row.purchase_order_item_id), row]));
  const deliveriesById = new Map(deliveryRows.map((row) => [Number(row.delivery_id), row]));

  const inspectionByDelivery = new Map<number, DeliveryInspectionRecord>();
  for (const row of inspectionRows) {
    inspectionByDelivery.set(Number(row.delivery_id), {
      inspectionId: Number(row.inspection_id), inspectionStatus: row.inspection_status,
      inspectionDate: row.inspection_date, inspectorName: row.inspector_name,
      inspectorDesignation: row.inspector_designation, referenceNumber: row.reference_number, remarks: row.remarks,
    });
  }

  const receiptItemsByDelivery = new Map<number, DeliveryReceiptItemRecord[]>();
  const deliveredByPoItem = new Map<number, number>();
  const acceptedPostedByPoItem = new Map<number, number>();
  const acceptedReservedByPoItem = new Map<number, number>();
  const pendingByPoItem = new Map<number, number>();
  for (const row of receiptItemRows) {
    const delivery = deliveriesById.get(Number(row.delivery_id));
    const poItem = poItemsById.get(Number(row.purchase_order_item_id));
    if (!delivery || !poItem || ["voided", "reversed"].includes(String(delivery.receipt_status))) continue;
    const poItemId = Number(row.purchase_order_item_id);
    const delivered = numberOrZero(row.delivered_quantity);
    const accepted = numberOrZero(row.accepted_quantity);
    const rejected = numberOrZero(row.rejected_quantity);
    deliveredByPoItem.set(poItemId, (deliveredByPoItem.get(poItemId) ?? 0) + delivered);
    if (delivery.receipt_status === "posted") acceptedPostedByPoItem.set(poItemId, (acceptedPostedByPoItem.get(poItemId) ?? 0) + accepted);
    if (["inspection_recorded", "posted"].includes(String(delivery.receipt_status))) acceptedReservedByPoItem.set(poItemId, (acceptedReservedByPoItem.get(poItemId) ?? 0) + accepted);
    if (["draft", "submitted_for_inspection"].includes(String(delivery.receipt_status))) pendingByPoItem.set(poItemId, (pendingByPoItem.get(poItemId) ?? 0) + Math.max(0, delivered - accepted - rejected));
    const list = receiptItemsByDelivery.get(Number(row.delivery_id)) ?? [];
    list.push({
      receiptItemId: Number(row.receipt_item_id), purchaseOrderItemId: poItemId,
      itemName: poItem.item_name_snapshot, selectedItemName: poItem.selected_item_name_snapshot,
      specifications: poItem.specifications_snapshot, unit: poItem.unit_snapshot,
      supplierOfferName: row.supplier_offer_name, deliveredQuantity: delivered,
      acceptedQuantity: accepted, rejectedQuantity: rejected, unitCost: numberOrZero(row.unit_cost), remarks: row.remarks,
    });
    receiptItemsByDelivery.set(Number(row.delivery_id), list);
  }

  const receipts: DeliveryReceiptRecord[] = deliveryRows.map((row) => ({
    deliveryId: Number(row.delivery_id), refNo: row.ref_no, purchaseOrderId: Number(row.purchase_order_id),
    poNumber: row.po_number ?? "—", supplierName: row.supplier, deliveryDate: row.delivery_date,
    invoiceDrNumber: row.invoice_dr_number, warehouseLocation: row.warehouse_location,
    receiptStatus: row.receipt_status as DeliveryReceiptRecord["receiptStatus"],
    receivedByName: row.received_by_name, remarks: row.remarks,
    submittedForInspectionAt: row.submitted_for_inspection_at, postedAt: row.posted_at,
    voidedAt: row.voided_at, reversedAt: row.reversed_at,
    items: (receiptItemsByDelivery.get(Number(row.delivery_id)) ?? []).sort((a, b) => a.itemName.localeCompare(b.itemName)),
    inspection: inspectionByDelivery.get(Number(row.delivery_id)) ?? null,
  }));
  const receiptsByPoId = new Map<number, DeliveryReceiptRecord[]>();
  for (const receipt of receipts) {
    const list = receiptsByPoId.get(receipt.purchaseOrderId) ?? [];
    list.push(receipt);
    receiptsByPoId.set(receipt.purchaseOrderId, list);
  }

  const purchaseOrders: PurchaseOrderRecord[] = poRows.map((row) => {
    const poId = Number(row.purchase_order_id);
    const items: PurchaseOrderItemRecord[] = poItemRows
      .filter((line) => Number(line.purchase_order_id) === poId)
      .map((line) => {
        const lineId = Number(line.purchase_order_item_id);
        const planItem = line.plan_item_id == null ? undefined : planItemById.get(Number(line.plan_item_id));
        const plan = planItem ? planById.get(Number(planItem.plan_id)) : undefined;
        const waived = waivedByPoItem.get(lineId) ?? 0;
        const accepted = acceptedPostedByPoItem.get(lineId) ?? 0;
        const reservedAccepted = acceptedReservedByPoItem.get(lineId) ?? 0;
        const pending = pendingByPoItem.get(lineId) ?? 0;
        const ordered = numberOrZero(line.ordered_quantity);
        return {
          purchaseOrderItemId: lineId, planItemId: line.plan_item_id == null ? null : Number(line.plan_item_id), itemId: Number(line.item_id),
          itemName: line.item_name_snapshot, selectedItemName: line.selected_item_name_snapshot,
          specifications: line.specifications_snapshot, unit: line.unit_snapshot,
          department: line.plan_item_id == null
            ? "Supplemental / Unplanned"
            : plan ? departmentById.get(Number(plan.department_id)) ?? "—" : "—",
          planRef: line.plan_item_id == null ? "Supplemental Purchase" : plan?.plan_ref ?? `PLAN-${planItem?.plan_id ?? "—"}`,
          orderedQuantity: ordered, unitCost: numberOrZero(line.unit_cost),
          deliveredQuantity: deliveredByPoItem.get(lineId) ?? 0, acceptedQuantity: accepted,
          waivedQuantity: waived, pendingQuantity: pending,
          remainingToReceive: Math.max(0, ordered - reservedAccepted - waived - pending),
        };
      });
    const supplier = supplierById.get(Number(row.supplier_id));
    return {
      purchaseOrderId: poId, poNumber: row.po_number,
      cycleId: row.cycle_id == null ? null : Number(row.cycle_id),
      orderSource: row.order_source === "supplemental" ? "supplemental" : "annual_plan",
      academicYear: row.cycle_id == null ? "Supplemental / Unplanned" : cycleById.get(Number(row.cycle_id))?.academicYear ?? "—",
      procurementReference: row.procurement_reference,
      supplementalReason: row.supplemental_reason,
      supplierId: Number(row.supplier_id), supplierName: row.supplier_name_snapshot || supplier?.supplierName || "—",
      orderDate: row.order_date, status: row.status as PurchaseOrderRecord["status"], remarks: row.remarks,
      acceptanceDate: row.acceptance_date, closedAt: row.closed_at, items,
      receipts: receiptsByPoId.get(poId) ?? [],
      totalQuantity: items.reduce((sum, item) => sum + item.orderedQuantity, 0),
      totalValue: items.reduce((sum, item) => sum + item.orderedQuantity * item.unitCost, 0),
      acceptedQuantity: items.reduce((sum, item) => sum + item.acceptedQuantity, 0),
      waivedQuantity: items.reduce((sum, item) => sum + item.waivedQuantity, 0),
    };
  });

  const orderedByPlanItem = new Map<number, number>();
  for (const line of poItemRows) {
    if (line.plan_item_id == null) continue;
    if (poStatusById.get(Number(line.purchase_order_id)) === "cancelled") continue;
    const id = Number(line.plan_item_id);
    orderedByPlanItem.set(id, (orderedByPlanItem.get(id) ?? 0) + numberOrZero(line.ordered_quantity));
  }
  const waivedByPlanItem = new Map<number, number>();
  for (const waiver of waiverRows) {
    const poItem = poItemsById.get(Number(waiver.purchase_order_item_id));
    if (!poItem || poItem.plan_item_id == null || poStatusById.get(Number(poItem.purchase_order_id)) === "cancelled") continue;
    const id = Number(poItem.plan_item_id);
    waivedByPlanItem.set(id, (waivedByPlanItem.get(id) ?? 0) + numberOrZero(waiver.quantity));
  }
  const orderOptions: AnnualPlanOrderOption[] = allPlanItems.flatMap((row) => {
    const plan = planById.get(Number(row.plan_id));
    const inventory = row.item_id == null ? null : inventoryById.get(Number(row.item_id));
    if (!plan || !inventory || inventory.status !== "active" || !["approved", "partially_approved"].includes(row.review_status)) return [];
    const planItemId = Number(row.plan_item_id);
    const approved = numberOrZero(row.approved_quantity);
    const ordered = orderedByPlanItem.get(planItemId) ?? 0;
    const waived = waivedByPlanItem.get(planItemId) ?? 0;
    const legacyAccepted = legacyAcceptedByPlanItem.get(planItemId) ?? 0;
    const remainingToOrder = Math.max(0, approved - legacyAccepted - (ordered - waived));
    if (approved <= 0 || remainingToOrder <= 0) return [];
    return [{
      planItemId, cycleId: Number(plan.cycle_id), planRef: plan.plan_ref ?? `PLAN-${plan.plan_id}`,
      academicYear: cycleById.get(Number(plan.cycle_id))?.academicYear ?? "—",
      department: departmentById.get(Number(plan.department_id)) ?? "—",
      itemId: Number(row.item_id), itemName: row.item_name, selectedItemName: inventory.item_name,
      specifications: row.specifications ?? "", unit: row.unit, approvedQuantity: approved,
      acceptedQuantity: acceptedByPlanItem.get(planItemId) ?? 0, orderedQuantity: ordered,
      waivedQuantity: waived, remainingToOrder, estimatedUnitCost: numberOrZero(row.estimated_unit_cost),
    }];
  });

  const inventoryItems: SupplementalInventoryItemOption[] = supplementalInventoryRows.map((row) => ({
    itemId: Number(row.item_id),
    itemCode: row.item_code,
    itemName: row.item_name,
    description: row.description,
    unit: row.unit,
    stockQuantity: numberOrZero(row.stock_quantity),
    unitCost: row.unit_cost == null ? null : numberOrZero(row.unit_cost),
  }));

  return { suppliers, cycles, orderOptions, inventoryItems, purchaseOrders };
}
