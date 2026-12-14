"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Package,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Truck,
  X,
  type LucideIcon,
} from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { FilterPopover } from "@/components/ui/FilterPopover";
import { Button } from "@/components/ui/Button";
import { PrintHeader, PrintTable, SignatureBlock } from "@/components/reports/DocumentModals";
import { todayPh } from "@/lib/datetime";
import type {
  AnnualPlanOrderOption,
  AnnualSupplyCycle,
  DeliveriesWorkspaceData,
  DeliveryReceiptRecord,
  PurchaseOrderRecord,
  SupplierRecord,
  SupplementalInventoryItemOption,
} from "@/lib/types";
import type { DocumentLetterhead } from "@/lib/letterhead";
import {
  cancelPurchaseOrder,
  createDeliveryReceipt,
  createPurchaseOrders,
  createSupplementalPurchaseOrder,
  createSupplementalInventoryCatalogItem,
  finalizeDeliveryAcceptance,
  recordDeliveryInspection,
  reverseAcceptedDelivery,
  saveSupplier,
  submitDeliveryReceiptForInspection,
  voidDeliveryReceipt,
  waivePurchaseOrderItemBalance,
} from "@/lib/supabase/mutations";
import type {
  CreatePurchaseOrdersInput,
  CreateSupplementalPurchaseOrderInput,
  SupplierInput,
} from "@/lib/supabase/mutations";

const PHP = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 });

function money(value: number) {
  return PHP.format(Number.isFinite(value) ? value : 0);
}

function dateLabel(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "2-digit" });
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    draft: "Draft",
    issued: "Issued",
    partially_received: "Partially received",
    for_inspection: "For inspection",
    awaiting_acceptance: "Awaiting acceptance",
    partially_accepted: "Partially accepted",
    partially_waived: "Partially waived",
    completed: "Completed / accepted",
    closed_with_waiver: "Closed with waiver",
    cancelled: "Cancelled",
    legacy_posted: "Legacy record",
    submitted_for_inspection: "Submitted for inspection",
    inspection_recorded: "Inspection recorded",
    posted: "Finalized / posted",
    voided: "Voided",
    reversed: "Reversed",
    approved: "Approved",
    partially_approved: "Partially approved",
    rejected: "Rejected",
  };
  return labels[status] ?? status.replaceAll("_", " ");
}

function StatusBadge({ status }: { status: string }) {
  const color = ["completed", "posted", "approved"].includes(status)
    ? "border-ok-border bg-ok-bg text-ok-text"
    : ["for_inspection", "submitted_for_inspection", "awaiting_acceptance", "inspection_recorded"].includes(status)
      ? "border-blue-200 bg-blue-50 text-blue-800"
      : ["closed_with_waiver", "partially_waived", "partially_received", "partially_accepted", "draft", "issued"].includes(status)
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : ["cancelled", "voided", "reversed", "rejected"].includes(status)
          ? "border-critical-border bg-critical-bg text-critical-text"
          : "border-border bg-background text-muted";
  return <span className={`inline-flex max-w-full items-center rounded-full border px-2.5 py-1 text-[10.5px] font-bold ${color}`}>{statusLabel(status)}</span>;
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-muted ${className}`}>
      {label}
      {children}
    </label>
  );
}

function ModalShell({ title, subtitle, onClose, children, wide = false }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={title} className={`my-4 flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl ${wide ? "max-w-5xl" : "max-w-2xl"}`}>
        <header className="flex items-start justify-between gap-4 border-b border-border-soft px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-foreground">{title}</h2>
            {subtitle && <p className="mt-1 text-xs leading-5 text-muted">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-background hover:text-foreground"><X size={17}/></button>
        </header>
        <div className="min-h-0 overflow-y-auto p-4 sm:p-5">{children}</div>
      </section>
    </div>
  );
}

type ActionConfirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  tone?: "default" | "danger";
};

/** Reusable confirmation prompt for actions that save or change delivery records. */
function useActionConfirmation() {
  const [pending, setPending] = useState<{
    details: ActionConfirmation;
    action: () => void | Promise<void>;
  } | null>(null);

  function requestConfirmation(details: ActionConfirmation, action: () => void | Promise<void>) {
    setPending({ details, action });
  }

  function cancelConfirmation() {
    setPending(null);
  }

  function acceptConfirmation() {
    const action = pending?.action;
    setPending(null);
    if (action) void action();
  }

  const confirmationDialog = pending ? (
    <ConfirmationDialog
      {...pending.details}
      onCancel={cancelConfirmation}
      onConfirm={acceptConfirmation}
    />
  ) : null;

  return { requestConfirmation, confirmationDialog };
}

function ConfirmationDialog({ title, message, confirmLabel, tone = "default", onCancel, onConfirm }: ActionConfirmation & {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delivery-action-confirm-title"
        aria-describedby="delivery-action-confirm-message"
        className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <span className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full ${tone === "danger" ? "bg-critical-bg text-critical-text" : "bg-background text-foreground"}`}>
            <AlertTriangle size={18}/>
          </span>
          <div className="min-w-0">
            <h3 id="delivery-action-confirm-title" className="text-sm font-bold text-foreground">{title}</h3>
            <p id="delivery-action-confirm-message" className="mt-1.5 text-xs leading-5 text-muted">{message}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button
            variant="dark"
            className={tone === "danger" ? "bg-critical-text hover:opacity-90" : ""}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </section>
    </div>
  );
}

function StatCard({ label, value, detail, icon: Icon }: { label: string; value: string | number; detail: string; icon: LucideIcon }) {
  return (
    <Card className="gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted">{label}</span>
        <span className="flex size-8 items-center justify-center rounded-lg bg-background text-muted"><Icon size={16}/></span>
      </div>
      <div className="text-2xl font-extrabold tracking-tight text-foreground">{value}</div>
      <p className="text-[11px] text-muted-2">{detail}</p>
    </Card>
  );
}

export function DeliveriesClient({
  workspace,
  receivedByName,
  letterhead,
  canManageInventory,
  inventoryCategories,
  unitsOfMeasure,
}: {
  workspace: DeliveriesWorkspaceData;
  receivedByName: string;
  letterhead: DocumentLetterhead;
  canManageInventory: boolean;
  inventoryCategories: string[];
  unitsOfMeasure: string[];
}) {
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);
  const [selectedPoId, setSelectedPoId] = useState<number | null>(null);
  const [selectedReceiptId, setSelectedReceiptId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [cycleFilter, setCycleFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inspectionFeedback, setInspectionFeedback] = useState<{ receiptId: number; type: "success" | "error"; message: string } | null>(null);
  const [showCreatePo, setShowCreatePo] = useState(false);
  const [showSuppliers, setShowSuppliers] = useState(false);
  const [receivingPoId, setReceivingPoId] = useState<number | null>(null);
  const [inspectionReceiptId, setInspectionReceiptId] = useState<number | null>(null);
  const [waiverLineId, setWaiverLineId] = useState<number | null>(null);
  const [reasonAction, setReasonAction] = useState<{ type: "void" | "reverse" | "cancel"; id: number; label: string } | null>(null);
  const [printTarget, setPrintTarget] = useState<{ type: "po"; id: number } | { type: "receipt"; id: number } | null>(null);

  const selectedPo = workspace.purchaseOrders.find((po) => po.purchaseOrderId === selectedPoId) ?? null;
  const selectedReceipt = selectedPo?.receipts.find((receipt) => receipt.deliveryId === selectedReceiptId) ?? null;
  const allReceipts = workspace.purchaseOrders.flatMap((po) => po.receipts);

  const filteredOrders = useMemo(() => workspace.purchaseOrders.filter((po) => {
    const matchesSearch = !search.trim() || [po.poNumber, po.supplierName, po.academicYear, po.procurementReference ?? "", po.supplementalReason ?? ""].some((value) => value.toLowerCase().includes(search.trim().toLowerCase()));
    const matchesStatus = statusFilter === "all" || po.status === statusFilter;
    const matchesCycle = cycleFilter === "all" || (po.cycleId != null && String(po.cycleId) === cycleFilter);
    const matchesSource = sourceFilter === "all" || po.orderSource === sourceFilter;
    return matchesSearch && matchesStatus && matchesCycle && matchesSource;
  }), [workspace.purchaseOrders, search, statusFilter, cycleFilter, sourceFilter]);

  const stats = useMemo(() => ({
    total: workspace.purchaseOrders.length,
    active: workspace.purchaseOrders.filter((po) => !["completed", "closed_with_waiver", "cancelled"].includes(po.status)).length,
    inspection: workspace.purchaseOrders.filter((po) => ["for_inspection", "awaiting_acceptance"].includes(po.status)).length,
    completed: workspace.purchaseOrders.filter((po) => po.status === "completed").length,
  }), [workspace.purchaseOrders]);

  function refresh(message?: string) {
    if (message) setNotice(message);
    setError("");
    router.refresh();
  }

  async function handleCreatePurchaseOrders(input: CreatePurchaseOrdersInput) {
    setError("");
    setIsPending(true);
    try {
      const result = await createPurchaseOrders(input);
      if (result.data?.purchaseOrders.length) {
        setShowCreatePo(false);
        setSelectedPoId(result.data.purchaseOrders[0].purchaseOrderId);
        setNotice(`${result.data.purchaseOrders.length} Purchase Order(s) created: ${result.data.purchaseOrders.map((po) => po.poNumber).join(", ")}.`);
        router.refresh();
      }
      if (result.error) setError(result.error);
      return result.error ?? null;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Purchase Orders could not be created.";
      setError(message);
      return message;
    } finally {
      setIsPending(false);
    }
  }

  async function handleCreateSupplementalPurchaseOrder(input: CreateSupplementalPurchaseOrderInput) {
    setError("");
    setIsPending(true);
    try {
      const result = await createSupplementalPurchaseOrder(input);
      if (result.data) {
        setShowCreatePo(false);
        setSelectedPoId(result.data.purchaseOrderId);
        setSelectedReceiptId(null);
        setNotice(`Supplemental Purchase Order ${result.data.poNumber} created successfully. It will follow the same delivery and Inspection Department workflow.`);
        router.refresh();
      }
      if (result.error) setError(result.error);
      return result.error ?? null;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Supplemental Purchase Order could not be created.";
      setError(message);
      return message;
    } finally {
      setIsPending(false);
    }
  }

  async function handleSaveSupplier(input: SupplierInput) {
    setIsPending(true);
    try {
      const result = await saveSupplier(input);
      if (result.error) return result.error;
      setNotice(input.supplierId ? "Supplier details updated." : "Supplier added successfully.");
      setError("");
      router.refresh();
      return null;
    } catch (caught) {
      return caught instanceof Error ? caught.message : "Supplier details could not be saved.";
    } finally {
      setIsPending(false);
    }
  }

  async function handleCreateReceipt(input: Parameters<typeof createDeliveryReceipt>[0]) {
    setIsPending(true);
    try {
      const result = await createDeliveryReceipt(input);
      if (result.error) return result.error;
      setReceivingPoId(null);
      setSelectedReceiptId(result.data?.deliveryId ?? null);
      setNotice(`Receiving record ${result.data?.refNo ?? ""} saved. Print it and submit it to the Inspection Department.`);
      router.refresh();
      return null;
    } catch (caught) {
      return caught instanceof Error ? caught.message : "The receiving record could not be saved.";
    } finally {
      setIsPending(false);
    }
  }

  function runAction(action: () => Promise<{ error?: string }>, success: string, close?: () => void) {
    setError("");
    setIsPending(true);
    void action().then((result) => {
      if (result.error) {
        setError(result.error);
        return;
      }
      close?.();
      setNotice(success);
      router.refresh();
    }).catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : "The requested action could not be completed.");
    }).finally(() => setIsPending(false));
  }

  async function handleSubmitInspection(receiptId: number) {
    setError("");
    setNotice("");
    setInspectionFeedback(null);
    setIsPending(true);
    try {
      const result = await submitDeliveryReceiptForInspection(receiptId);
      if (result.error) {
        setInspectionFeedback({ receiptId, type: "error", message: result.error });
        return;
      }
      setInspectionFeedback({
        receiptId,
        type: "success",
        message: "Delivery receipt marked as submitted to the Inspection Department.",
      });
      router.refresh();
    } catch (caught) {
      setInspectionFeedback({
        receiptId,
        type: "error",
        message: caught instanceof Error ? caught.message : "The receipt could not be submitted for inspection.",
      });
    } finally {
      setIsPending(false);
    }
  }

  function openPo(poId: number) {
    const po = workspace.purchaseOrders.find((order) => order.purchaseOrderId === poId);
    const activeReceipt = po?.receipts.find((receipt) =>
      ["draft", "submitted_for_inspection", "inspection_recorded"].includes(receipt.receiptStatus),
    );
    setSelectedPoId(poId);
    setSelectedReceiptId(activeReceipt?.deliveryId ?? null);
    setError("");
    setNotice("");
    setInspectionFeedback(null);
  }

  if (printTarget) {
    const printPo = workspace.purchaseOrders.find((po) => po.purchaseOrderId === printTarget.id) ?? null;
    const printReceipt = printTarget.type === "receipt" ? allReceipts.find((receipt) => receipt.deliveryId === printTarget.id) ?? null : null;
    return (
      <div className="mx-auto w-full max-w-5xl">
        <Card className="document-panel">
          <div className="no-print flex items-center justify-between border-b border-border-soft pb-3">
            <button type="button" onClick={() => setPrintTarget(null)} className="inline-flex items-center gap-2 text-xs font-semibold text-muted hover:text-foreground"><ArrowLeft size={15}/> Back to Deliveries</button>
            <Button variant="dark" onClick={() => window.print()}><Printer size={14}/> Print document</Button>
          </div>
          {printTarget.type === "po" && printPo && <PurchaseOrderPrint po={printPo} letterhead={letterhead} />}
          {printTarget.type === "receipt" && printReceipt && <ReceivingReceiptPrint receipt={printReceipt} purchaseOrder={workspace.purchaseOrders.find((po) => po.purchaseOrderId === printReceipt.purchaseOrderId) ?? null} letterhead={letterhead} />}
          {!printPo && !printReceipt && <p className="py-10 text-center text-sm text-muted">The selected document is no longer available.</p>}
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-foreground">Purchase Orders & Deliveries</h1>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">Create annual-plan or supplemental supplier orders, record deliveries, and monitor physical inspection and final acceptance.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setShowSuppliers(true)}><Building2 size={14}/> Suppliers</Button>
          <Button variant="dark" onClick={() => setShowCreatePo(true)} disabled={isPending}><Plus size={15}/> Create Purchase Order</Button>
        </div>
      </div>

      {notice && <div role="status" className="flex items-start gap-2 rounded-lg border border-ok-border bg-ok-bg px-3 py-2.5 text-xs font-medium text-ok-text"><CheckCircle2 size={15} className="mt-0.5 shrink-0"/>{notice}<button type="button" onClick={() => setNotice("")} className="ml-auto text-ok-text" aria-label="Dismiss message"><X size={14}/></button></div>}
      {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-critical-border bg-critical-bg px-3 py-2.5 text-xs font-medium text-critical-text"><AlertTriangle size={15} className="mt-0.5 shrink-0"/>{error}<button type="button" onClick={() => setError("")} className="ml-auto" aria-label="Dismiss error"><X size={14}/></button></div>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard label="Purchase Orders" value={stats.total} detail="All supplier orders" icon={FileText}/>
        <StatCard label="Open Orders" value={stats.active} detail="Awaiting completion or closure" icon={Package}/>
        <StatCard label="For Inspection" value={stats.inspection} detail="Inspection or final acceptance pending" icon={ClipboardCheck}/>
        <StatCard label="Completed" value={stats.completed} detail="Fully accepted orders" icon={CheckCircle2}/>
      </div>

      <Card className="gap-3">
          <CardHeader title="Purchase Order Register" action={<span className="text-[11px] text-muted">{filteredOrders.length} record(s)</span>}/>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="relative min-w-0 flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-2"/>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search PO number, supplier, or procurement reference" className="input w-full pl-9" aria-label="Search purchase orders"/>
            </label>
            <FilterPopover
              fields={[
                {
                  key: "cycle",
                  label: "Annual cycle",
                  type: "select",
                  options: [
                    { value: "all", label: "All annual cycles" },
                    ...workspace.cycles
                      .filter((cycle) => ["finalized", "closed"].includes(cycle.status))
                      .map((cycle) => ({ value: String(cycle.cycleId), label: cycle.academicYear })),
                  ],
                },
                {
                  key: "source",
                  label: "Purchase Order source",
                  type: "select",
                  options: [
                    { value: "all", label: "All sources" },
                    { value: "annual_plan", label: "Annual Supply Plan" },
                    { value: "supplemental", label: "Supplemental / Unplanned" },
                  ],
                },
                {
                  key: "status",
                  label: "Purchase Order status",
                  type: "select",
                  options: [
                    { value: "all", label: "All statuses" },
                    ...["issued", "partially_received", "for_inspection", "awaiting_acceptance", "partially_accepted", "partially_waived", "completed", "closed_with_waiver", "cancelled"]
                      .map((value) => ({ value, label: statusLabel(value) })),
                  ],
                },
              ]}
              values={{ cycle: cycleFilter, status: statusFilter, source: sourceFilter }}
              defaults={{ cycle: "all", status: "all", source: "all" }}
              onApply={(next) => { setCycleFilter(next.cycle); setStatusFilter(next.status); setSourceFilter(next.source); }}
              description="Narrow purchase orders by annual cycle, source, and receiving status."
            />
          </div>
          <div className="overflow-x-auto rounded-lg border border-border-soft">
            <table className="w-full min-w-[850px] border-collapse text-left text-xs">
              <thead className="bg-background text-[10.5px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-3 font-bold">Purchase Order</th>
                  <th className="px-3 py-3 font-bold">Supplier</th>
                  <th className="px-3 py-3 font-bold">Source / cycle</th>
                  <th className="px-3 py-3 text-right font-bold">Items / Qty</th>
                  <th className="px-3 py-3 text-right font-bold">Order value</th>
                  <th className="px-3 py-3 font-bold">Status</th>
                  <th className="px-3 py-3 text-right font-bold">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((po) => (
                  <tr key={po.purchaseOrderId} className="border-t border-border-soft hover:bg-background/70">
                    <td className="px-3 py-3"><span className="font-bold text-foreground">{po.poNumber}</span><span className="mt-0.5 block text-[10.5px] text-muted-2">{dateLabel(po.orderDate)}</span></td>
                    <td className="px-3 py-3 font-medium text-foreground">{po.supplierName}</td>
                    <td className="px-3 py-3 text-muted">
                      <span className={`inline-flex rounded-full px-2 py-1 text-[10px] font-bold ${po.orderSource === "supplemental" ? "bg-blue-50 text-blue-800" : "bg-background text-muted"}`}>
                        {po.orderSource === "supplemental" ? "Supplemental" : "Annual plan"}
                      </span>
                      <span className="mt-1 block text-[10px] text-muted-2">{po.orderSource === "supplemental" ? "Unplanned purchase" : po.academicYear}</span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{po.items.length} line(s) / {po.totalQuantity}</td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">{money(po.totalValue)}</td>
                    <td className="px-3 py-3"><StatusBadge status={po.status}/></td>
                    <td className="px-3 py-3 text-right"><Button variant="outline" onClick={() => openPo(po.purchaseOrderId)}>View details</Button></td>
                  </tr>
                ))}
                {filteredOrders.length === 0 && <tr><td colSpan={7} className="px-4 py-12 text-center"><div className="mx-auto mb-2 flex size-10 items-center justify-center rounded-full bg-background text-muted-2"><FileText size={18}/></div><p className="text-sm font-semibold text-foreground">No Purchase Orders found</p><p className="mt-1 text-xs text-muted">Create an Annual Supply Plan PO or a Supplemental / Unplanned PO, or adjust your filters.</p></td></tr>}
              </tbody>
            </table>
          </div>
      </Card>

      {selectedPo && (
        <ModalShell
          title="Purchase Order Details"
          subtitle={`${selectedPo.poNumber} · ${selectedPo.supplierName} · ${selectedPo.orderSource === "supplemental" ? "Supplemental / Unplanned Purchase" : `Academic Year ${selectedPo.academicYear}`}`}
          onClose={() => { setSelectedPoId(null); setSelectedReceiptId(null); setError(""); setNotice(""); setInspectionFeedback(null); }}
          wide
        >
          {error && <p role="alert" className="mb-3 rounded-lg border border-critical-border bg-critical-bg p-3 text-xs text-critical-text">{error}</p>}
          {notice && <p role="status" className="mb-3 rounded-lg border border-ok-border bg-ok-bg p-3 text-xs text-ok-text">{notice}</p>}
          <PurchaseOrderDetail
            po={selectedPo}
            onPrint={() => setPrintTarget({ type: "po", id: selectedPo.purchaseOrderId })}
            onReceive={() => setReceivingPoId(selectedPo.purchaseOrderId)}
            onSelectReceipt={(id) => { setSelectedReceiptId(id); setInspectionFeedback(null); }}
            selectedReceipt={selectedReceipt}
            inspectionFeedback={inspectionFeedback}
            onDismissInspectionFeedback={() => setInspectionFeedback(null)}
            onPrintReceipt={(id) => setPrintTarget({ type: "receipt", id })}
            onSubmitInspection={handleSubmitInspection}
            onRecordInspection={(id) => { setError(""); setNotice(""); setInspectionReceiptId(id); }}
            onFinalize={(id) => runAction(() => finalizeDeliveryAcceptance(id), "Inspection-approved quantities have been accepted and posted to inventory.")}
            onVoid={(id, label) => setReasonAction({ type: "void", id, label })}
            onReverse={(id, label) => setReasonAction({ type: "reverse", id, label })}
            onWaive={(id) => setWaiverLineId(id)}
            onCancel={(id, label) => setReasonAction({ type: "cancel", id, label })}
            canManageInventory={canManageInventory}
            isPending={isPending}
          />
        </ModalShell>
      )}

      {showCreatePo && <CreatePurchaseOrderModal
        cycles={workspace.cycles}
        options={workspace.orderOptions}
        inventoryItems={workspace.inventoryItems}
        suppliers={workspace.suppliers.filter((supplier) => supplier.isActive)}
        isPending={isPending}
        canManageInventory={canManageInventory}
        inventoryCategories={inventoryCategories}
        unitsOfMeasure={unitsOfMeasure}
        onInventoryItemCreated={() => router.refresh()}
        onClose={() => setShowCreatePo(false)}
        onManageSuppliers={() => setShowSuppliers(true)}
        onCreateAnnual={handleCreatePurchaseOrders}
        onCreateSupplemental={handleCreateSupplementalPurchaseOrder}
      />}
      {showSuppliers && <SupplierModal suppliers={workspace.suppliers} isPending={isPending} onClose={() => setShowSuppliers(false)} onSave={handleSaveSupplier}/>}
      {receivingPoId !== null && workspace.purchaseOrders.find((po) => po.purchaseOrderId === receivingPoId) && <ReceivingModal po={workspace.purchaseOrders.find((po) => po.purchaseOrderId === receivingPoId)!} receivedByName={receivedByName} isPending={isPending} onClose={() => setReceivingPoId(null)} onCreate={handleCreateReceipt}/>}
      {inspectionReceiptId !== null && allReceipts.find((receipt) => receipt.deliveryId === inspectionReceiptId) && <InspectionModal receipt={allReceipts.find((receipt) => receipt.deliveryId === inspectionReceiptId)!} isPending={isPending} serverError={error} onClose={() => { setInspectionReceiptId(null); setError(""); }} onSubmit={(input) => runAction(() => recordDeliveryInspection(input), "Inspection results recorded. Review the receipt and finalize Supply Officer acceptance.", () => setInspectionReceiptId(null))}/>}
      {waiverLineId !== null && selectedPo && selectedPo.items.find((item) => item.purchaseOrderItemId === waiverLineId) && <WaiverModal item={selectedPo.items.find((item) => item.purchaseOrderItemId === waiverLineId)!} isPending={isPending} onClose={() => setWaiverLineId(null)} onSubmit={(quantity, reason) => runAction(() => waivePurchaseOrderItemBalance(waiverLineId, quantity, reason), "Official waiver recorded. The waived quantity was not added to inventory.", () => setWaiverLineId(null))}/>}
      {reasonAction && <ReasonModal title={reasonAction.type === "void" ? "Void receiving record" : reasonAction.type === "reverse" ? "Reverse accepted delivery" : "Cancel Purchase Order"} subtitle={reasonAction.label} isPending={isPending} confirmLabel={reasonAction.type === "void" ? "Void receipt" : reasonAction.type === "reverse" ? "Reverse accepted stock" : "Cancel Purchase Order"} onClose={() => setReasonAction(null)} onSubmit={(reason) => {
        const current = reasonAction;
        const action = current.type === "void" ? () => voidDeliveryReceipt(current.id, reason) : current.type === "reverse" ? () => reverseAcceptedDelivery(current.id, reason) : () => cancelPurchaseOrder(current.id, reason);
        runAction(action, current.type === "void" ? "Receiving record voided." : current.type === "reverse" ? "Accepted stock reversal recorded." : "Purchase Order cancelled.", () => setReasonAction(null));
      }}/>}
    </div>
  );
}

function PurchaseOrderDetail({
  po, onPrint, onReceive, onSelectReceipt, selectedReceipt, inspectionFeedback, onDismissInspectionFeedback, onPrintReceipt,
  onSubmitInspection, onRecordInspection, onFinalize, onVoid, onReverse, onWaive, onCancel,
  canManageInventory, isPending,
}: {
  po: PurchaseOrderRecord;
  onPrint: () => void;
  onReceive: () => void;
  onSelectReceipt: (id: number | null) => void;
  selectedReceipt: DeliveryReceiptRecord | null;
  inspectionFeedback: { receiptId: number; type: "success" | "error"; message: string } | null;
  onDismissInspectionFeedback: () => void;
  onPrintReceipt: (id: number) => void;
  onSubmitInspection: (id: number) => void;
  onRecordInspection: (id: number) => void;
  onFinalize: (id: number) => void;
  onVoid: (id: number, label: string) => void;
  onReverse: (id: number, label: string) => void;
  onWaive: (id: number) => void;
  onCancel: (id: number, label: string) => void;
  canManageInventory: boolean;
  isPending: boolean;
}) {
  const hasOpenReceipt = po.receipts.some((receipt) => ["draft", "submitted_for_inspection", "inspection_recorded"].includes(receipt.receiptStatus));
  const canReceive = !["completed", "closed_with_waiver", "cancelled"].includes(po.status) && !hasOpenReceipt && po.items.some((item) => item.remainingToReceive > 0);
  const canCancel = !["completed", "closed_with_waiver", "cancelled"].includes(po.status) && po.receipts.every((receipt) => ["voided", "reversed"].includes(receipt.receiptStatus));

  return (
    <div className="flex flex-col gap-3.5">
      <Card className="gap-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Purchase Order Number</p>
            <h2 className="mt-0.5 break-all text-xl font-extrabold text-foreground">{po.poNumber}</h2>
            <p className="mt-1 text-xs text-muted">Supplier: {po.supplierName}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={po.status}/>
            <Button variant="outline" onClick={onPrint}><Printer size={14}/> Print PO</Button>
            <Button variant="dark" className="disabled:cursor-not-allowed disabled:opacity-45" onClick={onReceive} disabled={!canReceive || isPending}><Plus size={14}/> Record delivery</Button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border-soft pt-3 sm:grid-cols-3 xl:grid-cols-4">
          <Info label="Supplier" value={po.supplierName}/>
          <Info label="Order source" value={po.orderSource === "supplemental" ? "Supplemental / Unplanned" : `Annual Supply Plan · ${po.academicYear}`}/>
          {po.orderSource === "supplemental" && <Info label="Procurement reference" value={po.procurementReference || "—"}/>}
          <Info label="Purchase Order date" value={dateLabel(po.orderDate)}/>
          <Info label="Total order value" value={money(po.totalValue)}/>
          <Info label="Ordered quantity" value={String(po.totalQuantity)}/>
          <Info label="Physically delivered" value={String(po.items.reduce((sum, item) => sum + item.deliveredQuantity, 0))}/>
          <Info label="Accepted quantity" value={String(po.acceptedQuantity)}/>
          <Info label="Waived quantity" value={String(po.waivedQuantity)}/>
          <Info label="Remaining to receive" value={String(po.items.reduce((sum, item) => sum + item.remainingToReceive, 0))}/>
          {po.acceptanceDate && <Info label="Final acceptance date" value={dateLabel(po.acceptanceDate)}/>}
        </div>
        {po.orderSource === "supplemental" && po.supplementalReason && <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5"><p className="text-[10px] font-bold uppercase tracking-wide text-blue-800">Reason for supplemental purchase</p><p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-blue-950">{po.supplementalReason}</p></div>}
        {po.remarks && <div className="rounded-lg border border-border-soft bg-background/70 px-3 py-2.5"><p className="text-[10px] font-bold uppercase tracking-wide text-muted-2">General remarks</p><p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-foreground">{po.remarks}</p></div>}
        {po.acceptanceDate && <p className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs font-semibold text-ok-text">This Purchase Order was fully accepted on {dateLabel(po.acceptanceDate)}.</p>}
        {hasOpenReceipt && <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"><AlertTriangle size={14} className="mt-0.5 shrink-0"/>A receiving record is open. Continue with Inspection Department Review below before recording another delivery or waiving quantities.</p>}
        {canCancel && <div className="flex justify-end border-t border-border-soft pt-2"><Button variant="outline" onClick={() => onCancel(po.purchaseOrderId, `Cancel ${po.poNumber}. This is allowed only when no active receipt exists.`)}><Ban size={14}/> Cancel PO</Button></div>}
      </Card>

      <Card className="gap-3">
        <CardHeader title="Ordered Items" action={<span className="text-[11px] text-muted">{po.items.length} line(s)</span>}/>
        <div className="overflow-x-auto rounded-lg border border-border-soft">
          <table className="w-full min-w-[1180px] text-left text-xs">
            <thead className="bg-background text-[10px] uppercase tracking-wide text-muted"><tr><th className="px-3 py-2.5">Item / specifications</th><th className="px-3 py-2.5">Department / plan</th><th className="px-3 py-2.5 text-right">Ordered</th><th className="px-3 py-2.5 text-right">Unit cost</th><th className="px-3 py-2.5 text-right">Amount</th><th className="px-3 py-2.5 text-right">Delivered</th><th className="px-3 py-2.5 text-right">Accepted</th><th className="px-3 py-2.5 text-right">Waived</th><th className="px-3 py-2.5 text-right">To receive</th><th className="px-3 py-2.5">Action</th></tr></thead>
            <tbody>{po.items.map((item) => {
              const waiverAvailable = Math.max(0, item.orderedQuantity - item.acceptedQuantity - item.waivedQuantity);
              return <tr key={item.purchaseOrderItemId} className="border-t border-border-soft">
                <td className="px-3 py-3"><span className="font-semibold text-foreground">{item.itemName}</span>{item.specifications && <span className="mt-0.5 block max-w-[250px] text-[10.5px] text-muted">{item.specifications}</span>}<span className="mt-0.5 block text-[10px] text-muted-2">Inventory: {item.selectedItemName}</span></td>
                <td className="px-3 py-3 text-muted">{item.department}<span className="mt-0.5 block text-[10px] text-muted-2">{item.planRef}</span></td>
                <td className="px-3 py-3 text-right tabular-nums">{item.orderedQuantity} {item.unit}</td>
                <td className="px-3 py-3 text-right tabular-nums">{money(item.unitCost)}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{money(item.orderedQuantity * item.unitCost)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{item.deliveredQuantity}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{item.acceptedQuantity}</td>
                <td className="px-3 py-3 text-right tabular-nums">{item.waivedQuantity}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{item.remainingToReceive}</td>
                <td className="px-3 py-3">{waiverAvailable > 0 && !hasOpenReceipt && !["completed", "closed_with_waiver", "cancelled"].includes(po.status) ? <Button variant="outline" onClick={() => onWaive(item.purchaseOrderItemId)}>Waive balance</Button> : <span className="text-[10px] text-muted-2">—</span>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <p className="text-[10.5px] leading-5 text-muted-2">Waived quantities close supplier obligations only. They are never counted as accepted stock. A PO with any waiver is marked Closed with waiver rather than Completed / accepted.</p>
      </Card>

      <Card className="gap-3">
        <CardHeader title="Delivery Receipts & Inspection Department Review" action={<span className="text-[11px] text-muted">{po.receipts.length} receipt(s)</span>}/>
        <p className="text-xs leading-5 text-muted">Print the receipt for physical inspection. Record the signed results when the document is returned, then finalize acceptance to post approved quantities to inventory.</p>
        {po.receipts.length === 0 ? <div className="rounded-lg border border-dashed border-border p-7 text-center"><Truck size={22} className="mx-auto text-muted-2"/><p className="mt-2 text-xs font-semibold text-foreground">No deliveries recorded</p><p className="mt-1 text-[11px] text-muted">Record the first supplier delivery against this Purchase Order.</p></div> : (
          <div className="flex flex-col gap-2">{po.receipts.map((receipt) => <div key={receipt.deliveryId} className={`rounded-xl border p-3 ${selectedReceipt?.deliveryId === receipt.deliveryId ? "border-foreground/40 bg-background" : "border-border-soft"}`}>
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <button type="button" onClick={() => onSelectReceipt(selectedReceipt?.deliveryId === receipt.deliveryId ? null : receipt.deliveryId)} aria-expanded={selectedReceipt?.deliveryId === receipt.deliveryId} className="min-w-0 cursor-pointer text-left hover:underline"><span className="font-bold text-foreground">{receipt.refNo}</span><span className="ml-2 text-[10.5px] text-muted">{dateLabel(receipt.deliveryDate)}</span><span className="mt-1 block text-[10.5px] text-muted">{receipt.items.length} line(s) · {receipt.items.reduce((sum, item) => sum + item.deliveredQuantity, 0)} physically delivered</span></button>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={receipt.receiptStatus}/>
                <Button variant="outline" onClick={() => onPrintReceipt(receipt.deliveryId)}><Printer size={13}/> Print receipt</Button>
                <Button variant={selectedReceipt?.deliveryId === receipt.deliveryId ? "outline" : "dark"} aria-expanded={selectedReceipt?.deliveryId === receipt.deliveryId} onClick={() => onSelectReceipt(selectedReceipt?.deliveryId === receipt.deliveryId ? null : receipt.deliveryId)}>
                  {selectedReceipt?.deliveryId === receipt.deliveryId ? "Hide details" : ["draft", "submitted_for_inspection", "inspection_recorded"].includes(receipt.receiptStatus) ? "Continue inspection" : "View receipt details"}
                </Button>
              </div>
            </div>
            {selectedReceipt?.deliveryId === receipt.deliveryId && <ReceiptDetail receipt={receipt} actionFeedback={inspectionFeedback?.receiptId === receipt.deliveryId ? inspectionFeedback : null} onDismissActionFeedback={onDismissInspectionFeedback} onSubmitInspection={() => onSubmitInspection(receipt.deliveryId)} onRecordInspection={() => onRecordInspection(receipt.deliveryId)} onFinalize={() => onFinalize(receipt.deliveryId)} onVoid={() => onVoid(receipt.deliveryId, `Void receipt ${receipt.refNo}. A reason will be recorded in the audit trail.`)} onReverse={() => onReverse(receipt.deliveryId, `Reverse accepted receipt ${receipt.refNo}. This requires Manage inventory permission and sufficient current stock.`)} canManageInventory={canManageInventory} isPending={isPending}/>}
          </div>)}</div>
        )}
      </Card>
    </div>
  );
}

function ReceiptDetail({ receipt, actionFeedback, onDismissActionFeedback, onSubmitInspection, onRecordInspection, onFinalize, onVoid, onReverse, canManageInventory, isPending }: {
  receipt: DeliveryReceiptRecord;
  actionFeedback: { type: "success" | "error"; message: string } | null;
  onDismissActionFeedback: () => void;
  onSubmitInspection: () => void;
  onRecordInspection: () => void;
  onFinalize: () => void;
  onVoid: () => void;
  onReverse: () => void;
  canManageInventory: boolean;
  isPending: boolean;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const nextStep = receipt.receiptStatus === "draft"
    ? "Print the receipt and physically submit it with the delivered goods. Mark it as submitted only after handover."
    : receipt.receiptStatus === "submitted_for_inspection"
      ? "Wait for the signed inspection document to return, then encode the actual findings."
      : receipt.receiptStatus === "inspection_recorded"
        ? "Review the recorded findings. Finalize acceptance only after confirming the official inspection results."
        : receipt.receiptStatus === "posted"
          ? "This receipt has been finalized. Only approved quantities were posted to stock."
          : "This receipt is no longer awaiting inspection.";
  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-border-soft pt-3">
      <div className="rounded-lg border border-border-soft bg-surface p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-bold text-foreground"><ClipboardCheck size={16}/> Inspection Department Review</h3>
          <StatusBadge status={receipt.receiptStatus}/>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted">{nextStep}</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Info label="Submitted to inspection" value={receipt.submittedForInspectionAt ? new Date(receipt.submittedForInspectionAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" }) : "Not yet submitted"}/>
          <Info label="Returned results" value={receipt.inspection ? "Recorded" : "Not yet recorded"}/>
          <Info label="Final acceptance" value={receipt.receiptStatus === "posted" ? "Finalized" : receipt.receiptStatus === "reversed" ? "Reversed" : receipt.receiptStatus === "voided" ? "Voided" : "Not finalized"}/>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Info label="Invoice / D.R. No." value={receipt.invoiceDrNumber || "—"}/>
        <Info label="Warehouse" value={receipt.warehouseLocation}/>
        <Info label="Received by" value={receipt.receivedByName || "—"}/>
        <Info label="Posted date" value={receipt.postedAt ? new Date(receipt.postedAt).toLocaleDateString("en-PH") : "Not posted"}/>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border-soft"><table className="w-full min-w-[650px] text-left text-[11px]"><thead className="bg-background text-[10px] uppercase text-muted"><tr><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Delivered</th><th className="px-3 py-2 text-right">Accepted</th><th className="px-3 py-2 text-right">Rejected</th><th className="px-3 py-2 text-right">Unit cost</th></tr></thead><tbody>{receipt.items.map((item) => <tr key={item.receiptItemId} className="border-t border-border-soft"><td className="px-3 py-2"><span className="font-semibold">{item.itemName}</span>{item.supplierOfferName && <span className="block text-muted-2">Supplier offer: {item.supplierOfferName}</span>}</td><td className="px-3 py-2 text-right tabular-nums">{item.deliveredQuantity} {item.unit}</td><td className="px-3 py-2 text-right tabular-nums">{item.acceptedQuantity}</td><td className="px-3 py-2 text-right tabular-nums">{item.rejectedQuantity}</td><td className="px-3 py-2 text-right tabular-nums">{money(item.unitCost)}</td></tr>)}</tbody></table></div>
      {receipt.inspection && <div className="rounded-lg border border-border-soft bg-background p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-bold text-foreground">Inspection result</span><StatusBadge status={receipt.inspection.inspectionStatus}/></div><div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3"><Info label="Inspection date" value={dateLabel(receipt.inspection.inspectionDate)}/><Info label="Inspector" value={receipt.inspection.inspectorName}/><Info label="Designation" value={receipt.inspection.inspectorDesignation || "—"}/><Info label="Reference no." value={receipt.inspection.referenceNumber || "—"}/></div>{receipt.inspection.remarks && <p className="mt-2 text-[11px] text-muted">Remarks: {receipt.inspection.remarks}</p>}</div>}
      {receipt.remarks && <p className="text-[11px] text-muted">Receiving remarks: {receipt.remarks}</p>}
      {actionFeedback && <div role={actionFeedback.type === "error" ? "alert" : "status"} aria-live="polite" className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs font-medium ${actionFeedback.type === "success" ? "border-ok-border bg-ok-bg text-ok-text" : "border-critical-border bg-critical-bg text-critical-text"}`}>
        {actionFeedback.type === "success" ? <CheckCircle2 size={15} className="mt-0.5 shrink-0"/> : <AlertTriangle size={15} className="mt-0.5 shrink-0"/>}
        <span className="min-w-0 flex-1">{actionFeedback.message}</span>
        <button type="button" onClick={onDismissActionFeedback} className="shrink-0" aria-label="Dismiss inspection message"><X size={14}/></button>
      </div>}
      <div className="flex flex-wrap justify-end gap-2">
        {receipt.receiptStatus === "draft" && <Button variant="dark" disabled={isPending} onClick={() => requestConfirmation({ title: "Submit receipt for inspection?", message: `You are about to mark ${receipt.refNo} as submitted to the Inspection Department. Continue only after the printed receipt and delivered goods have been handed over for physical inspection.`, confirmLabel: "Yes, submit receipt" }, onSubmitInspection)}><ClipboardCheck size={14}/> Mark as submitted to Inspection</Button>}
        {receipt.receiptStatus === "submitted_for_inspection" && <Button variant="dark" disabled={isPending} onClick={onRecordInspection}><ClipboardCheck size={14}/> Record returned inspection results</Button>}
        {receipt.receiptStatus === "inspection_recorded" && <Button variant="dark" disabled={isPending} onClick={() => requestConfirmation({ title: "Finalize delivery acceptance?", message: receipt.inspection?.inspectionStatus === "rejected" ? `You are about to finalize ${receipt.refNo} as rejected. No stock will be added to inventory. This will close the inspection workflow for this receipt.` : `You are about to finalize ${receipt.refNo}. Only the accepted quantities recorded in the inspection results will be posted to inventory. Please verify the quantities before continuing.`, confirmLabel: receipt.inspection?.inspectionStatus === "rejected" ? "Yes, finalize rejection" : "Yes, finalize and post stock" }, onFinalize)}><ShieldCheck size={14}/> {receipt.inspection?.inspectionStatus === "rejected" ? "Finalize rejected inspection (no stock)" : "Finalize acceptance & post accepted stock"}</Button>}
        {["draft", "submitted_for_inspection", "inspection_recorded"].includes(receipt.receiptStatus) && <Button variant="outline" disabled={isPending} onClick={onVoid}><Ban size={14}/> Void receipt</Button>}
        {receipt.receiptStatus === "posted" && canManageInventory && <Button variant="outline" disabled={isPending} onClick={onReverse}><AlertTriangle size={14}/> Reverse accepted stock</Button>}
      </div>
      {confirmationDialog}
    </div>
  );
}

function CreatePurchaseOrderModal({
  cycles,
  options,
  inventoryItems,
  suppliers,
  isPending,
  canManageInventory,
  inventoryCategories,
  unitsOfMeasure,
  onInventoryItemCreated,
  onClose,
  onManageSuppliers,
  onCreateAnnual,
  onCreateSupplemental,
}: {
  cycles: AnnualSupplyCycle[];
  options: AnnualPlanOrderOption[];
  inventoryItems: SupplementalInventoryItemOption[];
  suppliers: SupplierRecord[];
  isPending: boolean;
  canManageInventory: boolean;
  inventoryCategories: string[];
  unitsOfMeasure: string[];
  onInventoryItemCreated: () => void;
  onClose: () => void;
  onManageSuppliers: () => void;
  onCreateAnnual: (input: CreatePurchaseOrdersInput) => Promise<string | null>;
  onCreateSupplemental: (input: CreateSupplementalPurchaseOrderInput) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<"annual" | "supplemental">("annual");

  return (
    <ModalShell
      title="Create Purchase Order"
      subtitle="Choose whether this order comes from an approved Annual Supply Plan or is a separately authorized supplemental purchase."
      onClose={onClose}
      wide
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="tablist" aria-label="Purchase Order source">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "annual"}
            onClick={() => setMode("annual")}
            className={`rounded-xl border p-3 text-left transition ${mode === "annual" ? "border-foreground bg-background shadow-sm" : "border-border-soft bg-surface hover:bg-background"}`}
          >
            <span className="block text-xs font-bold text-foreground">From Annual Supply Plan</span>
            <span className="mt-1 block text-[10.5px] leading-4 text-muted">Use finalized departmental requirements and approved quantities.</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "supplemental"}
            onClick={() => setMode("supplemental")}
            className={`rounded-xl border p-3 text-left transition ${mode === "supplemental" ? "border-blue-300 bg-blue-50 shadow-sm" : "border-border-soft bg-surface hover:bg-background"}`}
          >
            <span className="block text-xs font-bold text-foreground">Supplemental / Unplanned Purchase</span>
            <span className="mt-1 block text-[10.5px] leading-4 text-muted">Record an additional authorized purchase outside the annual plan.</span>
          </button>
        </div>

        {mode === "annual" ? (
          <AnnualPurchaseOrderForm
            cycles={cycles}
            options={options}
            suppliers={suppliers}
            isPending={isPending}
            onClose={onClose}
            onManageSuppliers={onManageSuppliers}
            onCreate={onCreateAnnual}
          />
        ) : (
          <SupplementalPurchaseOrderForm
            inventoryItems={inventoryItems}
            suppliers={suppliers}
            isPending={isPending}
            canManageInventory={canManageInventory}
            inventoryCategories={inventoryCategories}
            unitsOfMeasure={unitsOfMeasure}
            onInventoryItemCreated={onInventoryItemCreated}
            onClose={onClose}
            onManageSuppliers={onManageSuppliers}
            onCreate={onCreateSupplemental}
          />
        )}
      </div>
    </ModalShell>
  );
}

function AnnualPurchaseOrderForm({ cycles, options, suppliers, isPending, onClose, onManageSuppliers, onCreate }: {
  cycles: AnnualSupplyCycle[];
  options: AnnualPlanOrderOption[];
  suppliers: SupplierRecord[];
  isPending: boolean;
  onClose: () => void;
  onManageSuppliers: () => void;
  onCreate: (input: CreatePurchaseOrdersInput) => Promise<string | null>;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const eligibleCycles = cycles.filter((cycle) => ["finalized", "closed"].includes(cycle.status));
  // Prefer the newest finalized cycle that actually has approved quantities
  // available to order. A newer closed cycle may have no remaining plan items.
  const defaultCycle =
    eligibleCycles.find((cycle) =>
      options.some((option) => option.cycleId === cycle.cycleId && option.remainingToOrder > 0),
    ) ?? eligibleCycles[0];
  const [cycleId, setCycleId] = useState(String(defaultCycle?.cycleId ?? ""));
  const [orderDate, setOrderDate] = useState(todayPh());
  const [remarks, setRemarks] = useState("");
  const [selected, setSelected] = useState<Record<number, { supplierId: string; quantity: string; unitCost: string }>>({});
  const [localError, setLocalError] = useState("");
  const visibleOptions = options.filter((option) => String(option.cycleId) === cycleId);
  const selectedLines = visibleOptions.filter((option) => Boolean(selected[option.planItemId]));

  function updateLine(option: AnnualPlanOrderOption, patch: Partial<{ supplierId: string; quantity: string; unitCost: string }>) {
    setSelected((previous) => ({
      ...previous,
      [option.planItemId]: {
        supplierId: previous[option.planItemId]?.supplierId ?? "",
        quantity: previous[option.planItemId]?.quantity ?? String(option.remainingToOrder),
        unitCost: previous[option.planItemId]?.unitCost ?? String(option.estimatedUnitCost),
        ...patch,
      },
    }));
  }

  async function submit() {
    setLocalError("");
    if (!cycleId) return setLocalError("Select a finalized annual supply cycle.");
    if (!selectedLines.length) return setLocalError("Select at least one approved annual plan item.");
    const grouped = new Map<number, { planItemId: number; quantity: number; unitCost: number }[]>();
    for (const option of selectedLines) {
      const line = selected[option.planItemId];
      const supplierId = Number(line.supplierId);
      const quantity = Number(line.quantity);
      const unitCost = Number(line.unitCost);
      if (!supplierId || !Number.isInteger(quantity) || quantity <= 0 || quantity > option.remainingToOrder || !Number.isFinite(unitCost) || unitCost < 0) {
        return setLocalError(`Check supplier, quantity, and unit cost for ${option.itemName} (${option.department}).`);
      }
      const group = grouped.get(supplierId) ?? [];
      group.push({ planItemId: option.planItemId, quantity, unitCost });
      grouped.set(supplierId, group);
    }
    const input: CreatePurchaseOrdersInput = {
      cycleId: Number(cycleId),
      orderDate,
      remarks,
      groups: Array.from(grouped.entries()).map(([supplierId, items]) => ({ supplierId, items })),
    };
    requestConfirmation({
      title: "Create Annual Supply Plan Purchase Order(s)?",
      message: `You are about to create ${input.groups.length} supplier Purchase Order(s) from the selected finalized annual plan. Review the selected items, quantities, suppliers, and costs before continuing.`,
      confirmLabel: "Yes, create PO(s)",
    }, async () => {
      const error = await onCreate(input);
      if (error) setLocalError(error);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {suppliers.length === 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Add at least one active supplier before creating a Purchase Order.
          <button type="button" onClick={onManageSuppliers} className="ml-1 cursor-pointer font-bold underline">Manage suppliers</button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Finalized annual supply cycle">
          <select className="input" value={cycleId} onChange={(event) => { setCycleId(event.target.value); setSelected({}); }}>
            <option value="">Select cycle</option>
            {eligibleCycles.map((cycle) => {
              const availableCount = options.filter((option) => option.cycleId === cycle.cycleId && option.remainingToOrder > 0).length;
              return <option key={cycle.cycleId} value={cycle.cycleId}>{cycle.academicYear} ({cycle.status}) · {availableCount} available item(s)</option>;
            })}
          </select>
        </Field>
        <Field label="Purchase Order date">
          <input className="input" type="date" value={orderDate} onChange={(event) => setOrderDate(event.target.value)}/>
        </Field>
        <Field label="General remarks">
          <input className="input" value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Optional remarks"/>
        </Field>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-bold text-foreground">Approved annual plan items</h3>
          <p className="mt-0.5 text-[10.5px] text-muted">Available quantities exclude legacy accepted quantities and quantities already committed to other POs, net of official waivers.</p>
        </div>
        <span className="shrink-0 rounded-full bg-background px-2.5 py-1 text-[10px] font-bold text-muted">{selectedLines.length} selected</span>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border-soft">
        <table className="w-full min-w-[1080px] text-left text-[11px]">
          <thead className="bg-background text-[9.5px] uppercase tracking-wide text-muted">
            <tr>
              <th className="px-2.5 py-2.5">Select</th>
              <th className="px-2.5 py-2.5">Annual plan item</th>
              <th className="px-2.5 py-2.5">Department</th>
              <th className="px-2.5 py-2.5 text-right">Approved</th>
              <th className="px-2.5 py-2.5 text-right">Accepted</th>
              <th className="px-2.5 py-2.5 text-right">Available to order</th>
              <th className="px-2.5 py-2.5">Supplier</th>
              <th className="px-2.5 py-2.5">Order qty</th>
              <th className="px-2.5 py-2.5">Unit cost (₱)</th>
            </tr>
          </thead>
          <tbody>
            {visibleOptions.map((option) => {
              const line = selected[option.planItemId];
              return (
                <tr key={option.planItemId} className="border-t border-border-soft align-middle">
                  <td className="px-2.5 py-2.5">
                    <input type="checkbox" checked={Boolean(line)} onChange={(event) => {
                      if (!event.target.checked) setSelected((previous) => {
                        const next = { ...previous };
                        delete next[option.planItemId];
                        return next;
                      });
                      else updateLine(option, {});
                    }} aria-label={`Select ${option.itemName}`}/>
                  </td>
                  <td className="px-2.5 py-2.5">
                    <span className="font-semibold text-foreground">{option.itemName}</span>
                    <span className="block max-w-[220px] text-[10px] text-muted-2">{option.specifications || option.selectedItemName}</span>
                    <span className="block text-[9.5px] text-muted-2">{option.planRef}</span>
                  </td>
                  <td className="px-2.5 py-2.5 text-muted">{option.department}</td>
                  <td className="px-2.5 py-2.5 text-right tabular-nums">{option.approvedQuantity}</td>
                  <td className="px-2.5 py-2.5 text-right tabular-nums">{option.acceptedQuantity}</td>
                  <td className="px-2.5 py-2.5 text-right font-bold tabular-nums">{option.remainingToOrder} {option.unit}</td>
                  <td className="px-2.5 py-2.5">
                    <select disabled={!line} value={line?.supplierId ?? ""} onChange={(event) => updateLine(option, { supplierId: event.target.value })} className="input min-w-[160px]">
                      <option value="">Choose supplier</option>
                      {suppliers.map((supplier) => <option key={supplier.supplierId} value={supplier.supplierId}>{supplier.supplierName}</option>)}
                    </select>
                  </td>
                  <td className="px-2.5 py-2.5">
                    <input disabled={!line} type="number" min="1" max={option.remainingToOrder} step="1" value={line?.quantity ?? ""} onChange={(event) => updateLine(option, { quantity: event.target.value })} className="input w-24" aria-label={`Order quantity for ${option.itemName}`}/>
                  </td>
                  <td className="px-2.5 py-2.5">
                    <input disabled={!line} type="number" min="0" step="0.01" value={line?.unitCost ?? ""} onChange={(event) => updateLine(option, { unitCost: event.target.value })} className="input w-28" aria-label={`Unit cost for ${option.itemName}`}/>
                  </td>
                </tr>
              );
            })}
            {visibleOptions.length === 0 && <tr><td colSpan={9} className="px-3 py-10 text-center text-xs text-muted">No eligible approved items remain for this cycle. Choose another finalized cycle with available items, or check the Annual Supply Plan approval and PO commitments.</td></tr>}
          </tbody>
        </table>
      </div>
      {localError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">{localError}</p>}
      <div className="flex flex-col-reverse justify-between gap-2 border-t border-border-soft pt-3 sm:flex-row sm:items-center">
        <p className="text-[10.5px] text-muted">The database validates the remaining approved quantity again before each supplier PO is created.</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="dark" disabled={isPending || !selectedLines.length || !suppliers.length} onClick={submit}>
            {isPending ? "Creating..." : `Create ${new Set(selectedLines.map((option) => selected[option.planItemId]?.supplierId).filter(Boolean)).size} supplier PO(s)`}
          </Button>
        </div>
      </div>
      {confirmationDialog}
    </div>
  );
}

function SupplementalPurchaseOrderForm({ inventoryItems, suppliers, isPending, canManageInventory, inventoryCategories, unitsOfMeasure, onInventoryItemCreated, onClose, onManageSuppliers, onCreate }: {
  inventoryItems: SupplementalInventoryItemOption[];
  suppliers: SupplierRecord[];
  isPending: boolean;
  canManageInventory: boolean;
  inventoryCategories: string[];
  unitsOfMeasure: string[];
  onInventoryItemCreated: () => void;
  onClose: () => void;
  onManageSuppliers: () => void;
  onCreate: (input: CreateSupplementalPurchaseOrderInput) => Promise<string | null>;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  type DraftLine = {
    itemId: number;
    itemCode: string;
    itemName: string;
    description: string | null;
    unit: string;
    quantity: string;
    unitCost: string;
  };

  const [supplierId, setSupplierId] = useState("");
  const [orderDate, setOrderDate] = useState(todayPh());
  const [procurementReference, setProcurementReference] = useState("");
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [draftItemId, setDraftItemId] = useState("");
  const [draftQuantity, setDraftQuantity] = useState("1");
  const [draftUnitCost, setDraftUnitCost] = useState("0.00");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [localError, setLocalError] = useState("");
  const [catalogItems, setCatalogItems] = useState(inventoryItems);
  const [newItemModalOpen, setNewItemModalOpen] = useState(false);

  const selectedItem = catalogItems.find((item) => String(item.itemId) === draftItemId) ?? null;
  const matchingItems = catalogItems.filter((item) =>
    [item.itemCode, item.itemName, item.description ?? ""].some((value) => value.toLowerCase().includes(itemSearch.trim().toLowerCase())),
  ).slice(0, 100);
  const totalValue = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);

  function chooseItem(value: string) {
    setDraftItemId(value);
    const item = catalogItems.find((entry) => String(entry.itemId) === value);
    setDraftUnitCost(item?.unitCost == null ? "0.00" : Number(item.unitCost).toFixed(2));
  }

  function addItem() {
    setLocalError("");
    if (!selectedItem) return setLocalError("Search for and select an active inventory item.");
    if (lines.some((line) => line.itemId === selectedItem.itemId)) return setLocalError("This item is already in the order. Update its quantity in the selected-items table.");
    const quantity = Number(draftQuantity);
    const unitCost = Number(draftUnitCost);
    if (!Number.isInteger(quantity) || quantity <= 0) return setLocalError("Order quantity must be a positive whole number.");
    if (!Number.isFinite(unitCost) || unitCost < 0) return setLocalError("Enter a valid non-negative unit cost.");
    setLines((previous) => [...previous, {
      itemId: selectedItem.itemId,
      itemCode: selectedItem.itemCode,
      itemName: selectedItem.itemName,
      description: selectedItem.description,
      unit: selectedItem.unit,
      quantity: String(quantity),
      unitCost: unitCost.toFixed(2),
    }]);
    setDraftItemId("");
    setDraftQuantity("1");
    setDraftUnitCost("0.00");
  }

  function updateLine(itemId: number, patch: Partial<Pick<DraftLine, "quantity" | "unitCost">>) {
    setLines((previous) => previous.map((line) => line.itemId === itemId ? { ...line, ...patch } : line));
  }

  async function submit() {
    setLocalError("");
    if (!supplierId) return setLocalError("Select an active supplier.");
    if (!procurementReference.trim()) return setLocalError("Enter the procurement reference or authorization number.");
    if (!reason.trim()) return setLocalError("Explain why this purchase was not included in the Annual Supply Plan.");
    if (!lines.length) return setLocalError("Add at least one inventory item.");
    const invalidLine = lines.find((line) => {
      const quantity = Number(line.quantity);
      const unitCost = Number(line.unitCost);
      return !Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(unitCost) || unitCost < 0;
    });
    if (invalidLine) return setLocalError(`Check the quantity and unit cost for ${invalidLine.itemName}.`);
    const input: CreateSupplementalPurchaseOrderInput = {
      supplierId: Number(supplierId),
      orderDate,
      procurementReference,
      reason,
      remarks,
      items: lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity), unitCost: Number(line.unitCost) })),
    };
    const supplierName = suppliers.find((supplier) => supplier.supplierId === input.supplierId)?.supplierName ?? "the selected supplier";
    requestConfirmation({
      title: "Create Supplemental Purchase Order?",
      message: `You are about to create a supplemental / unplanned Purchase Order for ${supplierName} with ${input.items.length} item line(s). This creates the order only; it does not add stock to inventory. Continue?`,
      confirmLabel: "Yes, create supplemental PO",
    }, async () => {
      const error = await onCreate(input);
      if (error) setLocalError(error);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-[11px] leading-5 text-blue-900">
        Use this option only for an additional purchase with a valid procurement authorization. This PO will not consume or change any Annual Supply Plan allocation.
      </div>

      {suppliers.length === 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Add at least one active supplier before creating a supplemental Purchase Order.
          <button type="button" onClick={onManageSuppliers} className="ml-1 cursor-pointer font-bold underline">Manage suppliers</button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Supplier *">
          <select className="input" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
            <option value="">Select supplier</option>
            {suppliers.map((supplier) => <option key={supplier.supplierId} value={supplier.supplierId}>{supplier.supplierName}</option>)}
          </select>
        </Field>
        <Field label="Purchase Order date *">
          <input className="input" type="date" value={orderDate} onChange={(event) => setOrderDate(event.target.value)}/>
        </Field>
        <Field label="Procurement reference / authorization no. *">
          <input className="input" value={procurementReference} onChange={(event) => setProcurementReference(event.target.value)} placeholder="e.g. approved purchase request / authority reference"/>
        </Field>
        <Field label="General remarks">
          <input className="input" value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Optional remarks"/>
        </Field>
      </div>

      <Field label="Reason for supplemental purchase *">
        <textarea className="input min-h-20 resize-y" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain why the item is needed urgently or why it was not included in the Annual Supply Plan."/>
      </Field>

      <div className="border-t border-border-soft pt-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-foreground">Add inventory items</h3>
            <p className="mt-0.5 text-[10.5px] text-muted">Choose an active catalog item, or register a new item if it has never been recorded in Inventory.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-background px-2.5 py-1 text-[10px] font-bold text-muted">{catalogItems.length} active catalog item(s)</span>
            {canManageInventory && (
              <Button
                variant="outline"
                className="h-8 text-[11px]"
                onClick={() => setNewItemModalOpen(true)}
                disabled={!inventoryCategories.length || !unitsOfMeasure.length}
                title={!inventoryCategories.length || !unitsOfMeasure.length ? "Add an active category and unit of measure first." : "Register a new zero-stock inventory catalog item."}
              >
                <Plus size={13}/> Register new item
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Search inventory">
            <input className="input" value={itemSearch} onChange={(event) => setItemSearch(event.target.value)} placeholder="Search item code, name, or description"/>
          </Field>
          <Field label="Select inventory item *">
            <select className="input" value={draftItemId} onChange={(event) => chooseItem(event.target.value)}>
              <option value="">Choose an inventory item</option>
              {matchingItems.map((item) => <option key={item.itemId} value={item.itemId}>{item.itemName} · {item.itemCode}</option>)}
            </select>
          </Field>
        </div>

        {selectedItem && (
          <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-border-soft bg-background p-3 sm:grid-cols-4">
            <Info label="Item code" value={selectedItem.itemCode}/>
            <Info label="Current on-hand" value={`${selectedItem.stockQuantity} ${selectedItem.unit}`}/>
            <Info label="Unit" value={selectedItem.unit}/>
            <Info label="Catalog unit cost" value={selectedItem.unitCost == null ? "Not set" : money(selectedItem.unitCost)}/>
          </div>
        )}

        <div className="mt-3 grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <Field label="Order quantity *">
            <input className="input" type="number" min="1" step="1" value={draftQuantity} onChange={(event) => setDraftQuantity(event.target.value)} disabled={!selectedItem}/>
          </Field>
          <Field label="Estimated unit cost (₱) *">
            <input className="input" type="number" min="0" step="0.01" value={draftUnitCost} onChange={(event) => setDraftUnitCost(event.target.value)} disabled={!selectedItem}/>
          </Field>
          <Button variant="dark" onClick={addItem} disabled={!selectedItem || isPending}><Plus size={14}/> Add item</Button>
        </div>
      </div>

      <div className="border-t border-border-soft pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-foreground">Selected Purchase Order items</h3>
          <span className="rounded-full bg-background px-2.5 py-1 text-[10px] font-bold text-muted">{lines.length} line(s) · {lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0)} unit(s)</span>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border-soft">
          <table className="w-full min-w-[760px] text-left text-[11px]">
            <thead className="bg-background text-[9.5px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5 text-right">Quantity</th>
                <th className="px-3 py-2.5 text-right">Unit cost</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.itemId} className="border-t border-border-soft">
                  <td className="px-3 py-2.5">
                    <span className="font-semibold text-foreground">{line.itemName}</span>
                    <span className="mt-0.5 block text-[10px] text-muted-2">{line.itemCode}{line.description ? ` · ${line.description}` : ""}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <input className="input ml-auto w-24 text-right" type="number" min="1" step="1" value={line.quantity} onChange={(event) => updateLine(line.itemId, { quantity: event.target.value })}/>
                    <span className="mt-1 block text-[9.5px] text-muted">{line.unit}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <input className="input ml-auto w-28 text-right" type="number" min="0" step="0.01" value={line.unitCost} onChange={(event) => updateLine(line.itemId, { unitCost: event.target.value })}/>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money((Number(line.quantity) || 0) * (Number(line.unitCost) || 0))}</td>
                  <td className="px-3 py-2.5 text-right">
                    <button type="button" className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-critical-text hover:bg-critical-bg" aria-label={`Remove ${line.itemName}`} onClick={() => setLines((previous) => previous.filter((entry) => entry.itemId !== line.itemId))}><X size={14}/></button>
                  </td>
                </tr>
              ))}
              {lines.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-xs text-muted">No items added yet. Search the inventory catalog and add an item above.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex justify-end">
          <div className="rounded-lg bg-background px-4 py-2 text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Estimated total</p>
            <p className="text-base font-extrabold tabular-nums text-foreground">{money(totalValue)}</p>
          </div>
        </div>
      </div>

      {localError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">{localError}</p>}

      <div className="flex flex-col-reverse justify-between gap-2 border-t border-border-soft pt-3 sm:flex-row sm:items-center">
        <p className="max-w-xl text-[10.5px] leading-5 text-muted">After creation, this PO follows the same delivery receipt, physical inspection, Inspection Department review, and final inventory acceptance process as annual-plan POs.</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="dark" disabled={isPending || !suppliers.length || !lines.length} onClick={submit}>{isPending ? "Creating..." : "Create Supplemental PO"}</Button>
        </div>
      </div>

      {confirmationDialog}

      {newItemModalOpen && canManageInventory && (
        <SupplementalNewInventoryItemModal
          categories={inventoryCategories}
          units={unitsOfMeasure}
          onClose={() => setNewItemModalOpen(false)}
          onCreated={(item) => {
            setCatalogItems((previous) => [...previous.filter((entry) => entry.itemId !== item.itemId), item].sort((a, b) => a.itemName.localeCompare(b.itemName)));
            setItemSearch(item.itemName);
            setDraftItemId(String(item.itemId));
            setDraftQuantity("1");
            setDraftUnitCost("0.00");
            setLocalError("");
            setNewItemModalOpen(false);
            onInventoryItemCreated();
          }}
        />
      )}
    </div>
  );
}

function SupplementalNewInventoryItemModal({ categories, units, onClose, onCreated }: {
  categories: string[];
  units: string[];
  onClose: () => void;
  onCreated: (item: SupplementalInventoryItemOption) => void;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const [form, setForm] = useState({ itemName: "", description: "", category: categories[0] ?? "", unit: units[0] ?? "", reorderLevel: "0" });
  const [error, setError] = useState("");
  const [isSaving, startSaving] = useTransition();

  function submit() {
    setError("");
    const itemName = form.itemName.trim();
    const reorderLevel = Number(form.reorderLevel);
    if (!itemName) return setError("Enter an item name.");
    if (!form.category) return setError("Select an active category.");
    if (!form.unit) return setError("Select a unit of measure.");
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) return setError("Reorder level must be a non-negative whole number.");

    const input = {
        itemName,
        description: form.description.trim(),
        category: form.category,
        unit: form.unit,
        reorderLevel,
    };

    requestConfirmation({
      title: "Register this inventory item?",
      message: `You are about to add ${itemName} to the inventory catalog under ${form.category}. Its initial on-hand stock will remain zero; this action will not record a delivery or increase inventory quantity.`,
      confirmLabel: "Yes, register item",
    }, () => {
      startSaving(async () => {
        const result = await createSupplementalInventoryCatalogItem(input);
        if (result.error) {
          setError(result.error);
          return;
        }
        if (!result.data) {
          setError("The new inventory item was not returned. Refresh and check Inventory before retrying.");
          return;
        }
        onCreated(result.data);
      });
    });
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-3 sm:p-5" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !isSaving) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label="Register new inventory item" className="relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-2xl">
        <div className="mb-1 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-foreground">Register New Inventory Item</h3>
            <p className="mt-1 text-[11px] leading-5 text-muted">Create a catalog record for an item that is not yet registered in Inventory.</p>
          </div>
          <button type="button" onClick={onClose} disabled={isSaving} aria-label="Close item registration" className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-background hover:text-foreground disabled:cursor-not-allowed"><X size={16}/></button>
        </div>

        <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-[11px] leading-5 text-blue-900">
          This only registers the item in the catalog. Initial on-hand stock is <strong>0</strong>. Stock will increase only after the delivered quantity passes physical inspection and is officially accepted.
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Item name *" className="sm:col-span-2">
            <input className="input" autoFocus value={form.itemName} onChange={(event) => setForm((previous) => ({ ...previous, itemName: event.target.value }))} placeholder="e.g. Epson Projector" maxLength={120}/>
          </Field>
          <Field label="Category *">
            <select className="input" value={form.category} onChange={(event) => setForm((previous) => ({ ...previous, category: event.target.value }))}>
              <option value="">Select category</option>
              {categories.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </Field>
          <Field label="Unit of measure *">
            <select className="input" value={form.unit} onChange={(event) => setForm((previous) => ({ ...previous, unit: event.target.value }))}>
              <option value="">Select unit</option>
              {units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
            </select>
          </Field>
          <Field label="Specifications / description (optional)" className="sm:col-span-2">
            <input className="input" value={form.description} onChange={(event) => setForm((previous) => ({ ...previous, description: event.target.value }))} placeholder="Brand, model, size, color, or other identifying details" maxLength={240}/>
          </Field>
          <Field label="Reorder level">
            <input className="input" type="number" min="0" step="1" value={form.reorderLevel} onChange={(event) => setForm((previous) => ({ ...previous, reorderLevel: event.target.value }))}/>
          </Field>
          <div className="flex flex-col justify-end gap-1.5 text-xs font-semibold text-muted">
            Initial on-hand quantity
            <div className="flex h-9.5 items-center rounded-lg border border-border-soft bg-background px-3 text-sm font-bold text-foreground">0</div>
          </div>
        </div>

        {error && <p role="alert" className="mt-3 rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">{error}</p>}

        <div className="mt-5 flex flex-col-reverse justify-end gap-2 border-t border-border-soft pt-3 sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={isSaving}>Cancel</Button>
          <Button variant="dark" onClick={submit} disabled={isSaving || !categories.length || !units.length}>
            {isSaving ? "Registering..." : "Register Item"}
          </Button>
        </div>
        {confirmationDialog}
      </section>
    </div>
  );
}

function SupplierModal({ suppliers, isPending, onClose, onSave }: {
  suppliers: SupplierRecord[];
  isPending: boolean;
  onClose: () => void;
  onSave: (input: SupplierInput) => Promise<string | null>;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const emptyForm = { supplierName: "", contactPerson: "", email: "", phone: "", address: "", tin: "", notes: "", isActive: true };
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | undefined>();
  const [localError, setLocalError] = useState("");
  function submit() {
    setLocalError("");
    if (!form.supplierName.trim()) return setLocalError("Enter the supplier name.");
    const input = { ...form, supplierName: form.supplierName.trim(), supplierId: editingId };
    requestConfirmation({
      title: editingId ? "Save supplier changes?" : "Add this supplier?",
      message: editingId
        ? `You are about to update the supplier record for ${input.supplierName}. Continue?`
        : `You are about to add ${input.supplierName} to the supplier directory. Continue?`,
      confirmLabel: editingId ? "Yes, save changes" : "Yes, add supplier",
    }, async () => {
      const error = await onSave(input);
      if (error) setLocalError(error);
      else { setForm(emptyForm); setEditingId(undefined); setLocalError(""); }
    });
  }
  function edit(supplier: SupplierRecord) {
    setEditingId(supplier.supplierId);
    setForm({ supplierName: supplier.supplierName, contactPerson: supplier.contactPerson ?? "", email: supplier.email ?? "", phone: supplier.phone ?? "", address: supplier.address ?? "", tin: supplier.tin ?? "", notes: supplier.notes ?? "", isActive: supplier.isActive });
  }
  return (
    <ModalShell title="Supplier Directory" subtitle="Maintain the supplier list used when generating annual Purchase Orders. Suppliers with existing orders should be deactivated, not deleted." onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="flex flex-col gap-3 rounded-xl border border-border-soft p-3">
          <h3 className="text-xs font-bold text-foreground">{editingId ? "Edit supplier" : "Add supplier"}</h3>
          <Field label="Supplier name *"><input className="input" value={form.supplierName} onChange={(event) => setForm((previous) => ({ ...previous, supplierName: event.target.value }))} placeholder="Registered supplier name"/></Field>
          <Field label="Contact person"><input className="input" value={form.contactPerson} onChange={(event) => setForm((previous) => ({ ...previous, contactPerson: event.target.value }))}/></Field>
          <div className="grid grid-cols-2 gap-2"><Field label="Email"><input className="input" type="email" value={form.email} onChange={(event) => setForm((previous) => ({ ...previous, email: event.target.value }))}/></Field><Field label="Phone"><input className="input" value={form.phone} onChange={(event) => setForm((previous) => ({ ...previous, phone: event.target.value }))}/></Field></div>
          <Field label="TIN"><input className="input" value={form.tin} onChange={(event) => setForm((previous) => ({ ...previous, tin: event.target.value }))}/></Field>
          <Field label="Address"><textarea className="input min-h-16 resize-y" value={form.address} onChange={(event) => setForm((previous) => ({ ...previous, address: event.target.value }))}/></Field>
          <Field label="Notes"><textarea className="input min-h-16 resize-y" value={form.notes} onChange={(event) => setForm((previous) => ({ ...previous, notes: event.target.value }))}/></Field>
          <label className="flex items-center gap-2 text-xs font-medium text-muted"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm((previous) => ({ ...previous, isActive: event.target.checked }))}/> Active supplier (available for new POs)</label>
          {localError && <p role="alert" className="text-xs text-critical-text">{localError}</p>}
          <div className="flex gap-2"><Button variant="dark" disabled={isPending || !form.supplierName.trim()} onClick={submit}>{isPending ? "Saving..." : editingId ? "Save changes" : "Add supplier"}</Button>{editingId && <Button variant="outline" onClick={() => requestConfirmation({ title: "Clear supplier form?", message: "This will discard the unsaved edits currently shown in the supplier form.", confirmLabel: "Yes, clear form", tone: "danger" }, () => { setEditingId(undefined); setForm(emptyForm); setLocalError(""); })}>Clear</Button>}</div>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-bold text-foreground">Existing suppliers ({suppliers.length})</h3>
          <div className="max-h-[520px] overflow-y-auto rounded-xl border border-border-soft">
            {suppliers.map((supplier) => <div key={supplier.supplierId} className="flex items-center justify-between gap-3 border-b border-border-soft px-3 py-3 last:border-b-0"><div className="min-w-0"><p className="truncate text-xs font-semibold text-foreground">{supplier.supplierName}</p><p className="mt-0.5 truncate text-[10.5px] text-muted">{supplier.contactPerson || supplier.email || supplier.phone || "No contact details"}</p><span className={`mt-1 inline-block text-[9.5px] font-bold ${supplier.isActive ? "text-ok-text" : "text-muted-2"}`}>{supplier.isActive ? "ACTIVE" : "INACTIVE"}</span></div><Button variant="outline" onClick={() => edit(supplier)}>Edit</Button></div>)}
            {suppliers.length === 0 && <p className="p-6 text-center text-xs text-muted">No suppliers added yet.</p>}
          </div>
        </div>
        {confirmationDialog}
      </div>
    </ModalShell>
  );
}

function ReceivingModal({ po, receivedByName, isPending, onClose, onCreate }: {
  po: PurchaseOrderRecord;
  receivedByName: string;
  isPending: boolean;
  onClose: () => void;
  onCreate: (input: Parameters<typeof createDeliveryReceipt>[0]) => Promise<string | null>;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const [deliveryDate, setDeliveryDate] = useState(todayPh());
  const [invoice, setInvoice] = useState("");
  const [warehouse, setWarehouse] = useState("USTP-Villanueva");
  const [remarks, setRemarks] = useState("");
  const [lines, setLines] = useState<Record<number, { offer: string; quantity: string; unitCost: string }>>({});
  const [localError, setLocalError] = useState("");
  const availableLines = po.items.filter((item) => item.remainingToReceive > 0);
  function update(itemId: number, patch: Partial<{ offer: string; quantity: string; unitCost: string }>, item: PurchaseOrderRecord["items"][number]) {
    setLines((previous) => ({ ...previous, [itemId]: { offer: previous[itemId]?.offer ?? item.selectedItemName, quantity: previous[itemId]?.quantity ?? "", unitCost: previous[itemId]?.unitCost ?? (item.unitCost > 0 ? String(item.unitCost) : ""), ...patch } }));
  }
  async function submit() {
    setLocalError("");
    const items = availableLines.flatMap((item) => {
      const line = lines[item.purchaseOrderItemId];
      if (!line?.quantity) return [];
      return [{ purchaseOrderItemId: item.purchaseOrderItemId, supplierOfferName: line.offer, deliveredQuantity: Number(line.quantity), unitCost: Number(line.unitCost) }];
    });
    if (!items.length) return setLocalError("Enter a delivered quantity for at least one Purchase Order line.");
    for (const line of items) {
      const original = availableLines.find((item) => item.purchaseOrderItemId === line.purchaseOrderItemId);
      if (!Number.isInteger(line.deliveredQuantity) || line.deliveredQuantity <= 0 || line.deliveredQuantity > (original?.remainingToReceive ?? 0) || !Number.isFinite(line.unitCost) || line.unitCost <= 0) {
        return setLocalError(`Check the delivered quantity and actual unit cost for ${original?.itemName ?? "the selected item"}.`);
      }
    }
    const input = { purchaseOrderId: po.purchaseOrderId, deliveryDate, invoiceDrNumber: invoice, warehouseLocation: warehouse, remarks, items };
    const deliveredCount = items.reduce((sum, item) => sum + item.deliveredQuantity, 0);
    requestConfirmation({
      title: "Save this receiving record?",
      message: `You are about to record ${deliveredCount} physically delivered unit(s) for ${po.poNumber}. This creates a delivery receipt only; inventory will not increase until the Inspection Department results are recorded and final acceptance is completed.`,
      confirmLabel: "Yes, save receiving record",
    }, async () => {
      const error = await onCreate(input);
      if (error) setLocalError(error);
    });
  }
  return (
    <ModalShell title={`Record delivery · ${po.poNumber}`} subtitle="Record only the quantities physically received in this delivery. Inventory will not change until inspection and final acceptance." onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><Info label="Supplier" value={po.supplierName}/><Info label="Annual cycle" value={po.academicYear}/><Info label="Purchase Order" value={po.poNumber}/></div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Date delivered *"><input className="input" type="date" value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)}/></Field><Field label="Invoice / Delivery Receipt No."><input className="input" value={invoice} onChange={(event) => setInvoice(event.target.value)} placeholder="Supplier invoice or DR number"/></Field><Field label="Warehouse location *"><input className="input" value={warehouse} onChange={(event) => setWarehouse(event.target.value)}/></Field><Field label="Received by"><input className="input" readOnly value={receivedByName}/></Field></div>
        <Field label="Receiving remarks"><textarea className="input min-h-16 resize-y" value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder="Optional receiving notes"/></Field>
        <div><h3 className="text-xs font-bold text-foreground">Items delivered in this batch</h3><p className="mt-1 text-[10.5px] text-muted">A Purchase Order can have multiple receiving records. Quantities cannot exceed the remaining receivable balance.</p></div>
        <div className="overflow-x-auto rounded-lg border border-border-soft"><table className="w-full min-w-[950px] text-left text-[11px]"><thead className="bg-background text-[9.5px] uppercase text-muted"><tr><th className="px-2.5 py-2.5">Ordered item</th><th className="px-2.5 py-2.5 text-right">Ordered</th><th className="px-2.5 py-2.5 text-right">Remaining to receive</th><th className="px-2.5 py-2.5">Supplier offer / actual name</th><th className="px-2.5 py-2.5">Delivered qty</th><th className="px-2.5 py-2.5">Actual unit cost (₱)</th></tr></thead><tbody>{availableLines.map((item) => { const line = lines[item.purchaseOrderItemId]; return <tr key={item.purchaseOrderItemId} className="border-t border-border-soft"><td className="px-2.5 py-2.5"><span className="font-semibold text-foreground">{item.itemName}</span><span className="block text-[10px] text-muted">{item.specifications || item.selectedItemName}</span></td><td className="px-2.5 py-2.5 text-right">{item.orderedQuantity} {item.unit}</td><td className="px-2.5 py-2.5 text-right font-bold">{item.remainingToReceive}</td><td className="px-2.5 py-2.5"><input className="input min-w-[190px]" value={line?.offer ?? item.selectedItemName} onFocus={() => update(item.purchaseOrderItemId, {}, item)} onChange={(event) => update(item.purchaseOrderItemId, { offer: event.target.value }, item)} aria-label={`Supplier offered name for ${item.itemName}`}/></td><td className="px-2.5 py-2.5"><input className="input w-24" type="number" min="0" max={item.remainingToReceive} step="1" value={line?.quantity ?? ""} onChange={(event) => update(item.purchaseOrderItemId, { quantity: event.target.value }, item)} aria-label={`Delivered quantity for ${item.itemName}`}/></td><td className="px-2.5 py-2.5"><input className="input w-28" type="number" min="0.01" step="0.01" value={line?.unitCost ?? (item.unitCost > 0 ? String(item.unitCost) : "")} onChange={(event) => update(item.purchaseOrderItemId, { unitCost: event.target.value }, item)} aria-label={`Actual unit cost for ${item.itemName}`}/></td></tr>; })}{availableLines.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-xs text-muted">No outstanding quantities are available for receiving.</td></tr>}</tbody></table></div>
        {localError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">{localError}</p>}
        <div className="flex justify-end gap-2 border-t border-border-soft pt-3"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="dark" disabled={isPending || !availableLines.length} onClick={submit}>{isPending ? "Saving receipt..." : "Save receiving record"}</Button></div>
        {confirmationDialog}
      </div>
    </ModalShell>
  );
}

function InspectionModal({ receipt, isPending, serverError, onClose, onSubmit }: {
  receipt: DeliveryReceiptRecord;
  isPending: boolean;
  serverError: string;
  onClose: () => void;
  onSubmit: (input: Parameters<typeof recordDeliveryInspection>[0]) => void;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const [inspectionDate, setInspectionDate] = useState(todayPh());
  const [inspectorName, setInspectorName] = useState("");
  const [designation, setDesignation] = useState("");
  const [reference, setReference] = useState("");
  const [remarks, setRemarks] = useState("");
  const [results, setResults] = useState<Record<number, { accepted: string; rejected: string }>>(() => Object.fromEntries(receipt.items.map((item) => [item.receiptItemId, { accepted: "", rejected: "" }])));
  const [localError, setLocalError] = useState("");
  function update(id: number, patch: Partial<{ accepted: string; rejected: string }>) { setResults((previous) => ({ ...previous, [id]: { ...previous[id], ...patch } })); }
  function submit() {
    if (!inspectionDate) return setLocalError("Enter the inspection date from the signed document.");
    if (!receipt.items.length || receipt.items.some((item) => !results[item.receiptItemId]?.accepted.trim() || !results[item.receiptItemId]?.rejected.trim())) {
      return setLocalError("Enter both accepted and rejected quantities for every item, including zero where applicable.");
    }
    const mapped = receipt.items.map((item) => ({ receiptItemId: item.receiptItemId, acceptedQuantity: Number(results[item.receiptItemId]?.accepted), rejectedQuantity: Number(results[item.receiptItemId]?.rejected) }));
    const invalid = mapped.find((line, index) => !Number.isInteger(line.acceptedQuantity) || !Number.isInteger(line.rejectedQuantity) || line.acceptedQuantity < 0 || line.rejectedQuantity < 0 || line.acceptedQuantity + line.rejectedQuantity !== receipt.items[index].deliveredQuantity);
    if (invalid) return setLocalError("For every line, accepted quantity plus rejected quantity must equal the physically delivered quantity.");
    if (!inspectorName.trim()) return setLocalError("Enter the Inspector's name from the inspection document.");
    setLocalError("");
    const input = { deliveryId: receipt.deliveryId, inspectionDate, inspectorName, inspectorDesignation: designation, referenceNumber: reference, remarks, results: mapped };
    const acceptedTotal = mapped.reduce((sum, line) => sum + line.acceptedQuantity, 0);
    const rejectedTotal = mapped.reduce((sum, line) => sum + line.rejectedQuantity, 0);
    requestConfirmation({
      title: "Save the returned inspection results?",
      message: `You are about to record the official inspection results for ${receipt.refNo}: ${acceptedTotal} accepted and ${rejectedTotal} rejected unit(s). Please verify these figures against the signed Inspection Department document.`,
      confirmLabel: "Yes, save inspection results",
    }, () => onSubmit(input));
  }
  return (
    <ModalShell title={`Record inspection · ${receipt.refNo}`} subtitle="Enter the Inspection Department's paper-based inspection result. Every delivered unit must be classified as accepted or rejected." onClose={onClose} wide>
      <div className="flex flex-col gap-4"><div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Inspection date *"><input className="input" type="date" value={inspectionDate} onChange={(event) => setInspectionDate(event.target.value)}/></Field><Field label="Inspector name *"><input className="input" value={inspectorName} onChange={(event) => setInspectorName(event.target.value)} placeholder="Name on inspection report"/></Field><Field label="Inspector designation"><input className="input" value={designation} onChange={(event) => setDesignation(event.target.value)}/></Field><Field label="Inspection reference no."><input className="input" value={reference} onChange={(event) => setReference(event.target.value)}/></Field></div>
        <Field label="Inspection remarks"><textarea className="input min-h-16 resize-y" value={remarks} onChange={(event) => setRemarks(event.target.value)}/></Field>
        <div className="overflow-x-auto rounded-lg border border-border-soft"><table className="w-full min-w-[720px] text-left text-[11px]"><thead className="bg-background text-[9.5px] uppercase text-muted"><tr><th className="px-3 py-2.5">Item</th><th className="px-3 py-2.5 text-right">Delivered</th><th className="px-3 py-2.5">Accepted</th><th className="px-3 py-2.5">Rejected</th><th className="px-3 py-2.5 text-right">Reconcile</th></tr></thead><tbody>{receipt.items.map((item) => { const line = results[item.receiptItemId]; const valid = Number(line?.accepted) + Number(line?.rejected) === item.deliveredQuantity; return <tr key={item.receiptItemId} className="border-t border-border-soft"><td className="px-3 py-2.5 font-semibold">{item.itemName}<span className="block text-[10px] font-normal text-muted">{item.supplierOfferName || item.selectedItemName}</span></td><td className="px-3 py-2.5 text-right">{item.deliveredQuantity} {item.unit}</td><td className="px-3 py-2.5"><input className="input w-24" type="number" min="0" max={item.deliveredQuantity} step="1" value={line?.accepted ?? ""} onChange={(event) => update(item.receiptItemId, { accepted: event.target.value })}/></td><td className="px-3 py-2.5"><input className="input w-24" type="number" min="0" max={item.deliveredQuantity} step="1" value={line?.rejected ?? ""} onChange={(event) => update(item.receiptItemId, { rejected: event.target.value })}/></td><td className={`px-3 py-2.5 text-right font-bold ${valid ? "text-ok-text" : "text-critical-text"}`}>{valid ? "Balanced" : `${Number(line?.accepted || 0) + Number(line?.rejected || 0)} / ${item.deliveredQuantity}`}</td></tr>; })}</tbody></table></div>
        {localError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">{localError}</p>}
        {serverError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">{serverError}</p>}
        <div className="flex justify-end gap-2 border-t border-border-soft pt-3"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="dark" disabled={isPending} onClick={submit}>{isPending ? "Saving inspection..." : "Save inspection results"}</Button></div>
        {confirmationDialog}
      </div>
    </ModalShell>
  );
}

function WaiverModal({ item, isPending, onClose, onSubmit }: {
  item: PurchaseOrderRecord["items"][number];
  isPending: boolean;
  onClose: () => void;
  onSubmit: (quantity: number, reason: string) => void;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const max = Math.max(0, item.orderedQuantity - item.acceptedQuantity - item.waivedQuantity);
  const [quantity, setQuantity] = useState(String(max));
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState("");
  return <ModalShell title="Waive outstanding quantity" subtitle="A waiver closes the supplier's obligation for this quantity. It does not count as delivered or accepted stock." onClose={onClose}>
    <div className="flex flex-col gap-3"><div className="rounded-lg bg-background p-3"><p className="text-xs font-bold text-foreground">{item.itemName}</p><p className="mt-1 text-[10.5px] text-muted">Ordered {item.orderedQuantity} · Accepted {item.acceptedQuantity} · Previously waived {item.waivedQuantity}</p><p className="mt-1 text-xs font-bold text-foreground">Maximum waiver: {max} {item.unit}</p></div><Field label="Quantity to waive *"><input className="input" type="number" min="1" max={max} step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)}/></Field><Field label="Reason for waiver *"><textarea className="input min-h-24 resize-y" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain why the supplier's remaining obligation is being waived."/></Field>{localError && <p role="alert" className="text-xs text-critical-text">{localError}</p>}<div className="flex justify-end gap-2 border-t border-border-soft pt-3"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="dark" disabled={isPending} onClick={() => { const qty = Number(quantity); if (!Number.isInteger(qty) || qty <= 0 || qty > max) return setLocalError(`Enter a whole number between 1 and ${max}.`); if (!reason.trim()) return setLocalError("A reason is required."); requestConfirmation({ title: "Confirm official quantity waiver?", message: `You are about to waive ${qty} ${item.unit} of ${item.itemName}. This closes the supplier's obligation for that quantity, but it will NOT be counted as delivered, accepted, or added to inventory.`, confirmLabel: "Yes, record waiver", tone: "danger" }, () => onSubmit(qty, reason)); }}>{isPending ? "Saving..." : "Record official waiver"}</Button></div>{confirmationDialog}</div>
  </ModalShell>;
}

function ReasonModal({ title, subtitle, confirmLabel, isPending, onClose, onSubmit }: {
  title: string; subtitle: string; confirmLabel: string; isPending: boolean; onClose: () => void; onSubmit: (reason: string) => void;
}) {
  const { requestConfirmation, confirmationDialog } = useActionConfirmation();
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState("");
  return <ModalShell title={title} subtitle={subtitle} onClose={onClose}><div className="flex flex-col gap-3"><Field label="Reason *"><textarea className="input min-h-24 resize-y" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Enter a clear reason. This will be recorded in the audit trail."/></Field>{localError && <p role="alert" className="text-xs text-critical-text">{localError}</p>}<div className="flex justify-end gap-2 border-t border-border-soft pt-3"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="dark" disabled={isPending} onClick={() => { if (!reason.trim()) return setLocalError("A reason is required."); requestConfirmation({ title: `Confirm: ${confirmLabel}?`, message: `You are about to ${confirmLabel.toLowerCase()}. The reason you entered will be saved in the audit trail. This action may affect the Purchase Order or inventory record. Are you sure you want to continue?`, confirmLabel: `Yes, ${confirmLabel.toLowerCase()}`, tone: "danger" }, () => onSubmit(reason)); }}>{isPending ? "Processing..." : confirmLabel}</Button></div>{confirmationDialog}</div></ModalShell>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-2">{label}</p><p className="mt-1 break-words text-xs font-semibold text-foreground">{value}</p></div>;
}

function PurchaseOrderPrint({ po, letterhead }: { po: PurchaseOrderRecord; letterhead: DocumentLetterhead }) {
  const generatedOn = new Date().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" });
  return <div className="mx-auto max-w-[190mm] bg-white p-2 text-black">
    <PrintHeader letterhead={letterhead} title="Purchase Order" subtitle={`PO No. ${po.poNumber}`} generatedOn={generatedOn}/>
    <div className="mb-4 grid grid-cols-2 gap-x-6 gap-y-2 text-[11px]">
      <InfoPrint label="Supplier" value={po.supplierName}/>
      <InfoPrint label="Order source" value={po.orderSource === "supplemental" ? "Supplemental / Unplanned" : `Annual Supply Plan · ${po.academicYear}`}/>
      {po.orderSource === "supplemental" && <InfoPrint label="Procurement reference" value={po.procurementReference || "—"}/>}
      <InfoPrint label="Order date" value={dateLabel(po.orderDate)}/>
      <InfoPrint label="Status" value={statusLabel(po.status)}/>
    </div>
    {po.orderSource === "supplemental" && po.supplementalReason && <p className="mb-3 text-[11px]"><strong>Reason for supplemental purchase:</strong> {po.supplementalReason}</p>}
    <PrintTable headers={["Item / Description", "Department", "Qty", "Unit", "Unit Cost", "Amount"]} rows={po.items.map((item) => [`${item.itemName}${item.specifications ? `\n${item.specifications}` : ""}`, item.department, item.orderedQuantity, item.unit, money(item.unitCost), money(item.orderedQuantity * item.unitCost)])}/>
    <div className="mt-3 text-right text-sm font-bold">Total: {money(po.totalValue)}</div>
    {po.remarks && <p className="mt-3 text-[11px]">Remarks: {po.remarks}</p>}
    <SignatureBlock lines={[{ label: "Prepared by" }, { label: "Supply Officer" }, { label: "Approved by" }]}/>
  </div>;
}

function ReceivingReceiptPrint({ receipt, purchaseOrder, letterhead }: { receipt: DeliveryReceiptRecord; purchaseOrder: PurchaseOrderRecord | null; letterhead: DocumentLetterhead }) {
  const generatedOn = new Date().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" });
  const inspection = receipt.inspection;
  const totalDelivered = receipt.items.reduce((sum, item) => sum + item.deliveredQuantity, 0);
  const totalAccepted = receipt.items.reduce((sum, item) => sum + item.acceptedQuantity, 0);
  const totalRejected = receipt.items.reduce((sum, item) => sum + item.rejectedQuantity, 0);

  return (
    <div className="delivery-inspection-document mx-auto max-w-[190mm] bg-white p-2 text-black">
      <PrintHeader
        letterhead={letterhead}
        title="Delivery Receipt & Physical Inspection Report"
        subtitle={`Receipt No. ${receipt.refNo} · Purchase Order No. ${receipt.poNumber}`}
        generatedOn={generatedOn}
      />

      <section className="mb-3 border border-black p-2">
        <h3 className="text-[10px] font-extrabold uppercase tracking-wide">Instructions for the Inspection Department</h3>
        <p className="mt-1 text-[9px] leading-4">
          This document accompanies the delivered goods for physical inspection. Please inspect each item, record the quantity inspected, accepted and rejected, describe any defects or discrepancies, and complete the inspector certification below. Return the signed document to the Supply Officer. Printing or receiving the goods does not constitute final acceptance.
        </p>
      </section>

      <section className="mb-4 grid grid-cols-2 gap-x-5 gap-y-2 text-[10px] sm:grid-cols-3">
        <InfoPrint label="Supplier" value={receipt.supplierName} />
        <InfoPrint label="Order Source" value={purchaseOrder ? purchaseOrder.orderSource === "supplemental" ? "Supplemental / Unplanned" : `Annual Supply Plan · ${purchaseOrder.academicYear}` : "—"} />
        <InfoPrint label="Purchase Order Date" value={purchaseOrder ? dateLabel(purchaseOrder.orderDate) : "—"} />
        <InfoPrint label="Delivery Date" value={dateLabel(receipt.deliveryDate)} />
        <InfoPrint label="Supplier Invoice / D.R. No." value={receipt.invoiceDrNumber || "—"} />
        <InfoPrint label="Warehouse Location" value={receipt.warehouseLocation} />
        <InfoPrint label="Delivery Receipt No." value={receipt.refNo} />
        <InfoPrint label="Received By" value={receipt.receivedByName || "—"} />
        <InfoPrint label="Receipt Status" value={statusLabel(receipt.receiptStatus)} />
      </section>

      <section className="mb-4">
        <div className="mb-2 flex items-end justify-between gap-3">
          <h3 className="text-[10px] font-extrabold uppercase tracking-wide">Delivered Items for Physical Inspection</h3>
          <span className="text-[9px]">{receipt.items.length} line(s) · {totalDelivered} unit(s) delivered</span>
        </div>
        <table className="w-full border-collapse text-[8px] leading-tight" style={{ tableLayout: "fixed" }}>
          <thead style={{ display: "table-header-group" }}>
            <tr>
              <th className="border border-black px-1 py-1.5 text-left" style={{ width: "25%" }}>Item / Specifications</th>
              <th className="border border-black px-1 py-1.5 text-center" style={{ width: "7%" }}>Unit</th>
              <th className="border border-black px-1 py-1.5 text-center" style={{ width: "8%" }}>PO Qty</th>
              <th className="border border-black px-1 py-1.5 text-center" style={{ width: "9%" }}>Delivered</th>
              <th className="border border-black px-1 py-1.5 text-center" style={{ width: "9%" }}>Inspected</th>
              <th className="border border-black px-1 py-1.5 text-center" style={{ width: "9%" }}>Accepted</th>
              <th className="border border-black px-1 py-1.5 text-center" style={{ width: "9%" }}>Rejected</th>
              <th className="border border-black px-1 py-1.5 text-left" style={{ width: "24%" }}>Condition / Remarks</th>
            </tr>
          </thead>
          <tbody>
            {receipt.items.map((item) => {
              const poLine = purchaseOrder?.items.find((line) => line.purchaseOrderItemId === item.purchaseOrderItemId);
              const inspected = inspection ? item.acceptedQuantity + item.rejectedQuantity : null;
              return (
                <tr key={item.receiptItemId} style={{ height: "42px", breakInside: "avoid" }}>
                  <td className="border border-black px-1.5 py-1 align-middle">
                    <span className="font-bold">{item.itemName}</span>
                    {item.specifications && <span className="mt-0.5 block text-[7px]">{item.specifications}</span>}
                    {(item.supplierOfferName || item.selectedItemName) && <span className="mt-0.5 block text-[7px]">Supplier / actual item: {item.supplierOfferName || item.selectedItemName}</span>}
                  </td>
                  <td className="border border-black px-1 py-1 text-center align-middle">{item.unit}</td>
                  <td className="border border-black px-1 py-1 text-center align-middle">{poLine?.orderedQuantity ?? "—"}</td>
                  <td className="border border-black px-1 py-1 text-center align-middle font-bold">{item.deliveredQuantity}</td>
                  <td className="border border-black px-1 py-1 text-center align-middle">{inspected ?? ""}</td>
                  <td className="border border-black px-1 py-1 text-center align-middle">{inspection ? item.acceptedQuantity : ""}</td>
                  <td className="border border-black px-1 py-1 text-center align-middle">{inspection ? item.rejectedQuantity : ""}</td>
                  <td className="border border-black px-1 py-1 align-middle">{inspection ? "" : ""}</td>
                </tr>
              );
            })}
            <tr className="font-bold" style={{ breakInside: "avoid" }}>
              <td className="border border-black px-1.5 py-1.5 text-right" colSpan={3}>TOTAL</td>
              <td className="border border-black px-1 py-1.5 text-center">{totalDelivered}</td>
              <td className="border border-black px-1 py-1.5 text-center">{inspection ? totalAccepted + totalRejected : ""}</td>
              <td className="border border-black px-1 py-1.5 text-center">{inspection ? totalAccepted : ""}</td>
              <td className="border border-black px-1 py-1.5 text-center">{inspection ? totalRejected : ""}</td>
              <td className="border border-black px-1 py-1.5" />
            </tr>
          </tbody>
        </table>
      </section>

      <section className="mb-4 border border-black p-2">
        <h3 className="text-[10px] font-extrabold uppercase tracking-wide">Physical Inspection Findings — To Be Completed by the Inspection Department</h3>
        <div className="mt-2 grid grid-cols-2 gap-x-5 gap-y-2 text-[9px]">
          <div>Inspection Date: <span className="inline-block min-w-[110px] border-b border-black">{inspection ? dateLabel(inspection.inspectionDate) : ""}</span></div>
          <div>Inspection Reference No.: <span className="inline-block min-w-[100px] border-b border-black">{inspection?.referenceNumber || ""}</span></div>
          <div>Inspector Name: <span className="inline-block min-w-[125px] border-b border-black">{inspection?.inspectorName || ""}</span></div>
          <div>Designation: <span className="inline-block min-w-[120px] border-b border-black">{inspection?.inspectorDesignation || ""}</span></div>
        </div>
        <div className="mt-3 text-[9px]">
          <span className="font-bold">Overall Findings:</span>
          <span className="ml-3">{inspection?.inspectionStatus === "approved" ? "☒" : "☐"} Accepted</span>
          <span className="ml-3">{inspection?.inspectionStatus === "partially_approved" ? "☒" : "☐"} Partially Accepted</span>
          <span className="ml-3">{inspection?.inspectionStatus === "rejected" ? "☒" : "☐"} Rejected</span>
        </div>
        <div className="mt-3">
          <p className="text-[9px] font-bold">Defects, discrepancies, condition of items, and other inspection remarks:</p>
          <div className="mt-1 min-h-[42px] border-b border-black px-1 py-1 text-[9px]">{inspection?.remarks || ""}</div>
          {!inspection && <div className="mt-3 h-6 border-b border-black" />}
        </div>
        <p className="mt-3 text-[8px] leading-4">
          I certify that the items listed above were physically inspected and that the quantities and findings entered in this section reflect the actual inspection conducted.
        </p>
        <div className="mt-7 grid grid-cols-2 gap-x-10 gap-y-6 text-center text-[9px]">
          <div><div className="h-6 border-b border-black" /><p className="mt-1 font-bold">{inspection?.inspectorName || ""}</p><p>Inspector's Signature over Printed Name</p><p className="mt-1">Date: __________________________</p></div>
          <div><div className="h-6 border-b border-black" /><p className="mt-1 font-bold">{inspection?.inspectorDesignation || ""}</p><p>Designation / Inspection Office</p></div>
        </div>
      </section>

      <section className="mb-2 border border-black p-2">
        <h3 className="text-[10px] font-extrabold uppercase tracking-wide">Supply Officer's Recording and Final Acceptance</h3>
        <p className="mt-1 text-[8px] leading-4">For Supply Office use after the signed physical inspection document has been returned. The Supply Officer shall encode the inspection findings in the system. Only accepted quantities may be posted to inventory.</p>
        <div className="mt-3 grid grid-cols-2 gap-x-10 gap-y-5 text-center text-[9px]">
          <div><div className="h-6 border-b border-black" /><p className="mt-1 font-bold">{receipt.receivedByName || ""}</p><p>Received / Recorded by Supply Officer</p></div>
          <div><div className="h-6 border-b border-black" /><p className="mt-1">Final Acceptance by Supply Officer</p><p className="mt-1">Date: {receipt.postedAt ? dateLabel(receipt.postedAt) : "__________________________"}</p></div>
        </div>
        {receipt.postedAt && <p className="mt-3 text-center text-[9px] font-bold">Accepted quantities were posted to inventory on {dateLabel(receipt.postedAt)}.</p>}
      </section>

      <p className="mt-2 text-[8px] italic leading-4">
        Important: This printed document is the physical inspection record. Delivery receipt printing and physical receipt alone do not update inventory. Inventory is updated only after the Supply Officer records the returned inspection findings and finalizes acceptance in the system. Rejected and waived quantities are not added to stock.
      </p>
    </div>
  );
}

function InfoPrint({ label, value }: { label: string; value: string }) {
  return <div><span className="font-bold">{label}: </span>{value}</div>;
}
