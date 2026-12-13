"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Minus, Trash2, FileText, QrCode, X, Search, Package, ClipboardList, Clock3, CheckCircle2 } from "lucide-react";
import { FilterPopover } from "@/components/ui/FilterPopover";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge, requestStatusTone, stockStatusTone } from "@/components/ui/Badge";
import {
  submitSupplyRequest,
  saveSupplyRequestDraft,
  submitDraftRequest,
  deleteRelease,
} from "@/lib/supabase/mutations";
import { RisDocumentPanel, type RisDocumentRecord } from "@/components/reports/DocumentModals";
import { ItemPhoto } from "@/components/inventory/ItemPhoto";
import { todayPh, formatPhDateTime } from "@/lib/datetime";
import type { InventoryItem, StockStatus, SupplyRequest } from "@/lib/types";
import type { DocumentLetterhead } from "@/lib/letterhead";
import { QrClaimSlipModal } from "@/components/qr/QrClaimSlipModal";
import type { SystemSettings } from "@/lib/supabase/queries";



interface DraftLine {
  itemName: string;
  qty: number;
  stock: number;
  stockStatus: StockStatus;
}

type ItemSortOption =
  | "name-asc"
  | "name-desc"
  | "category"
  | "stock-high"
  | "stock-low";

type RequestStatusFilter = "All" | "Draft" | "Pending" | "Consolidated" | "Approved" | "Released" | "Rejected";
type RequestSortOption = "newest" | "oldest" | "reference";

export function RequestSuppliesClient({
  myRequests,
  inventoryItems,
  department,
  requestedBy,
  role,
  letterhead,
  settings,
}: {
  myRequests: SupplyRequest[];
  inventoryItems: InventoryItem[];
  /** The signed-in user's own department, assigned by Admin — not editable here (see submitSupplyRequest). */
  department: string;
  requestedBy: string;
  role: string;
  letterhead: DocumentLetterhead;
  /** Appendix 63 header values: Delivery Unit, Fund Cluster, RC Code, PO No. */
  settings: SystemSettings | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isSavingDraft, startDraftTransition] = useTransition();
  const [isPromoting, startPromoteTransition] = useTransition();
  const [isDeleting, startDeleteTransition] = useTransition();
  const [viewingRis, setViewingRis] = useState<RisDocumentRecord | null>(null);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [pendingItem, setPendingItem] = useState(inventoryItems[0]?.itemName ?? "");
  const [pendingQty, setPendingQty] = useState(1);
  const [itemSearch, setItemSearch] = useState("");
  const [itemCategory, setItemCategory] = useState("all");
  const [itemSort, setItemSort] = useState<ItemSortOption>("name-asc");
  const pendingInventoryItem = inventoryItems.find((i) => i.itemName === pendingItem);
  const pendingUnit = pendingInventoryItem?.unit ?? "";
  const pendingItemPhoto = pendingInventoryItem?.imageUrl ?? null;
  const [requestSearch, setRequestSearch] = useState("");
  const [requestStatusFilter, setRequestStatusFilter] = useState<RequestStatusFilter>("All");
  const [requestSort, setRequestSort] = useState<RequestSortOption>("newest");
  const [requestDateFrom, setRequestDateFrom] = useState("");
  const [requestDateTo, setRequestDateTo] = useState("");

  const inventoryCategories = useMemo(
    () => [...new Set(inventoryItems.map((item) => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [inventoryItems],
  );

  // Search across item name, item code, description, and category, then sort
  // the matching inventory records without mutating the server-provided array.
  const matchingInventoryItems = useMemo(() => {
    const query = itemSearch.trim().toLocaleLowerCase();
    const matching = inventoryItems.filter((item) => {
      if (itemCategory !== "all" && item.category !== itemCategory) return false;
      if (!query) return true;
      return [
        item.itemName,
        item.itemCode,
        item.description ?? "",
        item.category,
      ].some((value) => value.toLocaleLowerCase().includes(query));
    });

    return [...matching].sort((a, b) => {
      const byName = a.itemName.localeCompare(b.itemName, undefined, {
        numeric: true,
        sensitivity: "base",
      });
      const byCategory = a.category.localeCompare(b.category, undefined, {
        sensitivity: "base",
      });

      switch (itemSort) {
        case "name-desc":
          return -byName;
        case "category":
          return byCategory || byName;
        case "stock-high":
          return b.onHand - a.onHand || byName;
        case "stock-low":
          return a.onHand - b.onHand || byName;
        case "name-asc":
        default:
          return byName;
      }
    });
  }, [inventoryItems, itemSearch, itemCategory, itemSort]);

  // Keep the currently selected item visible in the native select even when
  // the search text no longer matches it. Other options remain filtered.
  const pickerInventoryItems = useMemo(() => {
    if (!pendingItem || matchingInventoryItems.some((item) => item.itemName === pendingItem)) {
      return matchingInventoryItems;
    }
    const selectedItem = inventoryItems.find((item) => item.itemName === pendingItem);
    return selectedItem ? [selectedItem, ...matchingInventoryItems] : matchingInventoryItems;
  }, [inventoryItems, matchingInventoryItems, pendingItem]);
  const [dateNeeded, setDateNeeded] = useState(() => todayPh());
  const [purpose, setPurpose] = useState("");
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"new" | "history">("new");
  const newRequestTabRef = useRef<HTMLButtonElement>(null);
  const myRequestsTabRef = useRef<HTMLButtonElement>(null);
  const [qrRequest, setQrRequest] = useState<SupplyRequest | null>(null);
  const [formError, setFormError] = useState("");
  const [promotingRef, setPromotingRef] = useState<string | null>(null);
  const [deletingRef, setDeletingRef] = useState<string | null>(null);

  const selected = myRequests.find((r) => r.refNo === selectedRef);

  const requestStatusCounts = useMemo(() => ({
    total: myRequests.length,
    draft: myRequests.filter((request) => request.status === "Draft").length,
    pending: myRequests.filter((request) => request.status === "Pending").length,
    approved: myRequests.filter((request) => request.status === "Approved").length,
    released: myRequests.filter((request) => request.status === "Released").length,
    consolidated: myRequests.filter((request) => request.status === "Consolidated").length,
    rejected: myRequests.filter((request) => request.status === "Rejected").length,
  }), [myRequests]);

  const filteredRequests = useMemo(() => {
    const query = requestSearch.trim().toLocaleLowerCase();
    const matching = myRequests.filter((request) => {
      if (requestStatusFilter !== "All" && request.status !== requestStatusFilter) return false;

      const requestDate = getRequestDateKey(request.createdAt);
      if (requestDateFrom && (!requestDate || requestDate < requestDateFrom)) return false;
      if (requestDateTo && (!requestDate || requestDate > requestDateTo)) return false;

      if (!query) return true;
      return [
        request.refNo,
        request.status,
        request.consolidatedRefNo ?? "",
        ...request.items.map((item) => item.itemName),
      ].some((value) => value.toLocaleLowerCase().includes(query));
    });

    return [...matching].sort((a, b) => {
      if (requestSort === "reference") {
        return a.refNo.localeCompare(b.refNo, undefined, { numeric: true, sensitivity: "base" });
      }

      const aTime = a.createdAt && Number.isFinite(Date.parse(a.createdAt)) ? Date.parse(a.createdAt) : 0;
      const bTime = b.createdAt && Number.isFinite(Date.parse(b.createdAt)) ? Date.parse(b.createdAt) : 0;
      return requestSort === "oldest" ? aTime - bTime : bTime - aTime;
    });
  }, [myRequests, requestSearch, requestStatusFilter, requestSort, requestDateFrom, requestDateTo]);

  const activeRequestFilterCount = [
    requestStatusFilter !== "All",
    requestSort !== "newest",
    Boolean(requestDateFrom),
    Boolean(requestDateTo),
  ].filter(Boolean).length;
  function clearRequestFilters() {
    setRequestSearch("");
    setRequestStatusFilter("All");
    setRequestSort("newest");
    setRequestDateFrom("");
    setRequestDateTo("");
  }

  const totalDraftUnits = lines.reduce((sum, line) => sum + line.qty, 0);

  // How many of the item being picked are already on the draft. Counts
  // toward the stock check below, because addLine merges a repeated item
  // into the one existing row rather than adding a second one.
  const pendingExistingQty =
    lines.find((l) => l.itemName === pendingItem)?.qty ?? 0;

  // True when what's already on the draft plus what's being picked exceeds
  // stock on hand. This BLOCKS the add and Submit (see addLine and
  // submitRequest) instead of just colouring the hint red.
  const pendingOverStock =
    !!pendingInventoryItem &&
    pendingExistingQty + pendingQty > pendingInventoryItem.onHand;

  const pendingRemaining = pendingInventoryItem
    ? Math.max(0, pendingInventoryItem.onHand - pendingExistingQty - pendingQty)
    : 0;
  const canAddPending = !!pendingInventoryItem && Number.isSafeInteger(pendingQty) &&
    pendingQty > 0 && !pendingOverStock;

  // Today's date in Philippine time, YYYY-MM-DD — the shape the date input
  // uses, so it can be compared as a plain string. Manila-pinned on purpose:
  // a request filed at 7am in Manila is still "yesterday" in UTC, and a
  // UTC-derived today would wrongly reject a legitimate same-day request.
  const today = todayPh();
  const dateInPast = !!dateNeeded && dateNeeded < today;

  function addLine() {
    const item = inventoryItems.find((i) => i.itemName === pendingItem);
    if (!item || !Number.isSafeInteger(pendingQty) || pendingQty <= 0) return;

    // Hard block: refuse the line outright when the running total for this
    // item would exceed stock on hand. release_items merges duplicates into
    // one row (unique (release_id, item_id)), so the existing line's
    // quantity has to count too — otherwise adding 3 twice past a stock of
    // 4 would slip through.
    const existingQty = lines.find((l) => l.itemName === item.itemName)?.qty ?? 0;
    const totalRequested = existingQty + pendingQty;
    if (totalRequested > item.onHand) {
      setFormError(
        existingQty > 0
          ? `Only ${item.onHand} ${item.unit} of ${item.itemName} are on hand, and ${existingQty} ${item.unit} ${existingQty === 1 ? "is" : "are"} already requested. Reduce the quantity.`
          : `Only ${item.onHand} ${item.unit} of ${item.itemName} ${item.onHand === 1 ? "is" : "are"} on hand. Reduce the quantity.`,
      );
      return;
    }

    setFormError("");
    // Merge into an existing line for the same item — release_items has a
    // unique (release_id, item_id) constraint, so two rows for one item
    // would fail the insert outright.
    setLines((prev) => {
      const existingIndex = prev.findIndex((l) => l.itemName === item.itemName);
      if (existingIndex === -1) {
        return [
          ...prev,
          {
            itemName: item.itemName,
            qty: pendingQty,
            // Snapshot stock at pick time, same pattern as ReleasesClient's
            // addLine — the row then shows the figure as it was when added,
            // and the stock badge alongside it.
            stock: item.onHand,
            stockStatus: item.status,
          },
        ];
      }
      const next = [...prev];
      next[existingIndex] = { ...next[existingIndex], qty: next[existingIndex].qty + pendingQty };
      return next;
    });
    setPendingQty(1);
  }

  function removeLine(index: number) {
    setFormError("");
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  // Step a line's quantity. Decreasing to 0 removes the line, same as the
  // trash button. Increasing is capped at the item's live stock on hand,
  // matching addLine's rule.
  function stepLine(index: number, delta: number) {
    setFormError("");
    setLines((prev) => {
      const line = prev[index];
      if (!line) return prev;

      const nextQty = line.qty + delta;
      if (nextQty <= 0) return prev.filter((_, i) => i !== index);

      if (delta > 0) {
        const item = inventoryItems.find((i) => i.itemName === line.itemName);
        const onHand = item?.onHand ?? line.stock;
        if (nextQty > onHand) return prev;
      }

      const next = [...prev];
      next[index] = { ...line, qty: nextQty };
      return next;
    });
  }

  /**
   * Last line of defence before the insert: re-checks every queued line
   * against the stock figures this page was rendered with. Catches a line
   * that was valid when added but whose item has since been release-edited
   * down (another Officer acting while this form sat open), and any caller
   * that skipped the addLine guard. The authoritative check is still the
   * server's — submitSupplyRequest compares against live stock_quantity.
   */
  function findOverStockLine(): DraftLine | undefined {
    return lines.find((line) => {
      const item = inventoryItems.find((i) => i.itemName === line.itemName);
      return !!item && line.qty > item.onHand;
    });
  }

  function submitRequest() {
    if (lines.length === 0) {
      setFormError("Add at least one item before submitting your request.");
      return;
    }

    // Same-day is allowed — an Officer can still act on a request filed
    // today. Only a genuinely earlier calendar date is refused. Strings
    // compare correctly here because both sides are zero-padded YYYY-MM-DD
    // and both come from the same Manila-pinned clock.
    if (!dateNeeded) {
      setFormError("Set the date you need this.");
      return;
    }
    if (dateInPast) {
      setFormError("The date needed can't be in the past. Pick today or a later date.");
      return;
    }

    const overStock = findOverStockLine();
    if (overStock) {
      const item = inventoryItems.find((i) => i.itemName === overStock.itemName);
      setFormError(
        `Only ${item?.onHand ?? overStock.stock} ${item?.unit ?? ""} of ${overStock.itemName} ${(item?.onHand ?? overStock.stock) === 1 ? "is" : "are"} available. Reduce the quantity before submitting.`.trim(),
      );
      return;
    }

    startTransition(async () => {
      // department is intentionally omitted — the server always files this
      // under the signed-in user's own department, see submitSupplyRequest.
      const result = await submitSupplyRequest({
        purpose: purpose || undefined,
        date: dateNeeded,
        items: lines,
      });

      if (result.error) {
        setFormError(result.error);
        return;
      }

      setLines([]);
      setPurpose("");
      setDateNeeded(todayPh());
      setPendingQty(1);
      setFormError("");
      setActiveTab("history");
      router.refresh();
    });
  }

  function saveDraft() {
    if (dateInPast) {
      setFormError("The date needed can't be in the past. Pick today or a later date.");
      return;
    }

    startDraftTransition(async () => {
      const result = await saveSupplyRequestDraft({
        purpose: purpose || undefined,
        date: dateNeeded,
        items: lines,
      });

      if (result.error) {
        setFormError(result.error);
        return;
      }

      setLines([]);
      setPurpose("");
      setDateNeeded(todayPh());
      setPendingQty(1);
      setFormError("");
      setActiveTab("history");
      router.refresh();
    });
  }

  function promoteDraft(refNo: string) {
    setPromotingRef(refNo);
    startPromoteTransition(async () => {
      const result = await submitDraftRequest(refNo);
      if (result.error) {
        setFormError(result.error);
        return;
      }
      setFormError("");
      setActiveTab("history");
      router.refresh();
    });
  }

  function deleteDraft(refNo: string) {
    if (!confirm(`Delete draft ${refNo}? This can't be undone.`)) return;
    setDeletingRef(refNo);
    startDeleteTransition(async () => {
      const result = await deleteRelease(refNo);
      if (result.error) {
        setFormError(result.error);
        setDeletingRef(null);
        return;
      }
      setFormError("");
      if (selectedRef === refNo) setSelectedRef(null);
      router.refresh();
    });
  }

  // Once Approved/Released, this same document doubles as the requester's
  // printable claim slip (see RisDocumentModal — it renders a QR code for
  // those two statuses) to carry when picking up items: the Supply Officer
  // scans it on Releases to pull up and confirm this exact record before
  // handing anything over, instead of just taking the requester's word for
  // it.
   function openDocument(r: SupplyRequest) {
    setViewingRis({
      refNo: r.refNo,
      department,
      date: r.date,
      status: r.status,
      deliveryUnit: settings?.deliveryUnit,
      fundCluster: settings?.fundCluster,
      responsibilityCenterCode: settings?.responsibilityCenterCode,
      poNo: settings?.poNo,
      items: r.items.map((it) => ({
        itemName: it.itemName,
        qty: it.qty,
        unit: it.unit,
        stockOnHand: it.stockOnHand,
        // undefined when stock was never recorded, so the receipt prints
        // neither Yes nor No instead of claiming stock was unavailable.
        stockAvailable: it.stockOnHand == null ? undefined : it.stockOnHand >= it.qty,
      })),
      requestedBy,
      requestedByDesignation: role,
      approvedBy: r.approvedBy,
      approvedByDesignation: r.approvedByDesignation,
      issuedBy: r.approvedBy,
      issuedByDesignation: r.approvedByDesignation,
      receivedBy: requestedBy,
      receivedByDesignation: role,

      remarks: r.remarks,
    });
  }


  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5">
      {viewingRis ? (
        <div className="min-w-0">
          <RisDocumentPanel record={viewingRis} onClose={() => setViewingRis(null)} letterhead={letterhead} />
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Request supplies sections"
            className="grid grid-cols-1 gap-2 rounded-2xl border border-border-soft bg-background p-2 sm:grid-cols-2"
          >
            <button
              type="button"
              role="tab"
              id="new-request-tab"
              aria-controls="new-request-panel"
              aria-selected={activeTab === "new"}
              tabIndex={activeTab === "new" ? 0 : -1}
              ref={newRequestTabRef}
              onClick={() => setActiveTab("new")}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                  event.preventDefault();
                  setActiveTab("history");
                  myRequestsTabRef.current?.focus();
                }
              }}
              className={`group flex min-h-[76px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-text ${
                activeTab === "new"
                  ? "border-navy-border bg-surface shadow-sm"
                  : "border-transparent bg-transparent hover:border-border-soft hover:bg-surface/70"
              }`}
            >
              <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
                activeTab === "new" ? "bg-navy-bg text-navy-text" : "bg-surface text-muted group-hover:text-foreground"
              }`}>
                <ClipboardList size={19} strokeWidth={1.8}/>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-foreground">New Supply Request</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">Prepare and submit a request for supplies.</span>
              </span>
              {activeTab === "new" && <span className="size-2 shrink-0 rounded-full bg-navy-text" aria-hidden="true"/>}
            </button>

            <button
              type="button"
              role="tab"
              id="my-requests-tab"
              aria-controls="my-requests-panel"
              aria-selected={activeTab === "history"}
              tabIndex={activeTab === "history" ? 0 : -1}
              ref={myRequestsTabRef}
              onClick={() => setActiveTab("history")}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                  event.preventDefault();
                  setActiveTab("new");
                  newRequestTabRef.current?.focus();
                }
              }}
              className={`group flex min-h-[76px] cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-text ${
                activeTab === "history"
                  ? "border-navy-border bg-surface shadow-sm"
                  : "border-transparent bg-transparent hover:border-border-soft hover:bg-surface/70"
              }`}
            >
              <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
                activeTab === "history" ? "bg-navy-bg text-navy-text" : "bg-surface text-muted group-hover:text-foreground"
              }`}>
                <Clock3 size={19} strokeWidth={1.8}/>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
                  My Requests
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                    activeTab === "history" ? "bg-navy-bg text-navy-text" : "bg-surface text-muted"
                  }`}>{requestStatusCounts.total} total</span>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">Review request history, status, and details.</span>
              </span>
              {activeTab === "history" && <span className="size-2 shrink-0 rounded-full bg-navy-text" aria-hidden="true"/>}
            </button>
          </div>

          {activeTab === "new" ? (
            <div role="tabpanel" id="new-request-panel" aria-labelledby="new-request-tab" className="min-w-0">
                      <Card className="no-print min-w-0 gap-7 p-5 shadow-sm sm:gap-8 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-navy-bg text-navy-text">
                <ClipboardList size={20} strokeWidth={1.8} />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-foreground">New Supply Request</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">Provide your request details, find available inventory, and review your selected items before submitting.</p>
              </div>
            </div>
            <Badge tone="navy">{role || "Faculty / Staff"}</Badge>
          </div>

          <section className="flex flex-col gap-4" aria-labelledby="request-information-heading">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-full bg-navy-bg text-[11px] font-bold text-navy-text">01</span>
              <h3 id="request-information-heading" className="text-sm font-bold text-foreground">Request Information</h3>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Department">
                <div className="input flex min-h-11 items-center gap-2 bg-background text-foreground">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface text-muted"><ClipboardList size={14}/></span>
                  <span className="truncate">{department || "Department not assigned"}</span>
                </div>
              </Field>
              <Field label="Date needed">
                <div className="relative">
                  <input
                    type="date"
                    value={dateNeeded}
                    min={today}
                    onChange={(e) => setDateNeeded(e.target.value)}
                    className="input min-h-11"
                  />
                </div>
                {dateInPast && <span className="text-[11px] font-medium text-critical-text">This date is in the past.</span>}
              </Field>
            </div>
            <Field label="Purpose of request">
              <textarea
                rows={2}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="Explain why these supplies are needed..."
                className="input min-h-24 h-auto resize-y py-3 placeholder:text-muted-2"
              />
            </Field>
          </section>

          <section className="flex min-w-0 flex-col gap-4 border-t border-border-soft pt-5" aria-labelledby="inventory-selection-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-navy-bg text-[11px] font-bold text-navy-text">02</span>
                <h3 id="inventory-selection-heading" className="text-sm font-bold text-foreground">Find Inventory Items</h3>
              </div>
              <span className="text-[11px] text-muted">{inventoryItems.length.toLocaleString("en-PH")} item(s) available in catalog</span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Field label="Search inventory" className="min-w-0 flex-1">
                <div className="relative">
                  <Search size={15} strokeWidth={1.8} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Search item name, code, description..."
                    aria-label="Search inventory items by name, item code, description, or category"
                    className="input min-h-11"
                    style={{ paddingLeft: "2.75rem" }}
                  />
                </div>
              </Field>
              <FilterPopover
                fields={[
                  {
                    key: "category",
                    label: "Category",
                    type: "select",
                    options: [{ value: "all", label: "All categories" }, ...inventoryCategories.map((value) => ({ value, label: value }))],
                  },
                  {
                    key: "sort",
                    label: "Sort items by",
                    type: "select",
                    options: [
                      { value: "name-asc", label: "Name: A to Z" },
                      { value: "name-desc", label: "Name: Z to A" },
                      { value: "category", label: "Category" },
                      { value: "stock-high", label: "Highest stock" },
                      { value: "stock-low", label: "Lowest stock" },
                    ],
                  },
                ]}
                values={{ category: itemCategory, sort: itemSort }}
                defaults={{ category: "all", sort: "name-asc" }}
                onApply={(next) => {
                  setItemCategory(next.category);
                  setItemSort(next.sort as ItemSortOption);
                }}
                description="Filter the catalog by category or change its sort order."
              />
            </div>
            <p aria-live="polite" className="text-[11px] text-muted">
              Showing <strong className="text-foreground">{matchingInventoryItems.length}</strong> of {inventoryItems.length} inventory item(s)
            </p>

            {inventoryItems.length === 0 ? (
              <div role="status" className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-soft bg-background px-4 py-8 text-center">
                <Package size={25} className="text-muted-2"/>
                <p className="text-sm font-semibold text-foreground">No inventory items available</p>
                <p className="max-w-sm text-xs text-muted">There are currently no active inventory items available to request. Contact the Supply Officer for assistance.</p>
              </div>
            ) : matchingInventoryItems.length === 0 ? (
              <div role="status" className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-soft bg-background px-4 py-7 text-center">
                <Search size={23} className="text-muted-2"/>
                <p className="text-sm font-semibold text-foreground">No matching inventory items</p>
                <p className="text-xs text-muted">Try another keyword or choose a different category.</p>
                <button type="button" onClick={() => { setItemSearch(""); setItemCategory("all"); setItemSort("name-asc"); }} className="cursor-pointer text-xs font-semibold text-navy-text underline underline-offset-2">Clear inventory filters</button>
              </div>
            ) : (
              <>
                <Field label="Choose inventory item">
                  <select
                    value={pendingItem}
                    onChange={(e) => { setPendingItem(e.target.value); setPendingQty(1); setFormError(""); }}
                    className="input min-h-11 cursor-pointer"
                    aria-label="Choose an inventory item to request"
                    disabled={inventoryItems.length === 0}
                  >
                    {pickerInventoryItems.length === 0 ? (
                      <option value="">No matching inventory items</option>
                    ) : (
                      pickerInventoryItems.map((item) => (
                        <option key={item.itemCode} value={item.itemName}>
                          {item.itemName} · {item.itemCode}{item.itemName === pendingItem && !matchingInventoryItems.some((match) => match.itemName === item.itemName) ? " (current selection)" : ""}
                        </option>
                      ))
                    )}
                  </select>
                </Field>
                <div className="flex flex-col gap-4 rounded-xl border border-border-soft bg-background/70 p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <ItemPhoto imageUrl={pendingItemPhoto} alt={pendingItem || "Selected item"} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-bold text-foreground">{pendingInventoryItem?.itemName ?? "Select an inventory item"}</p>
                          {pendingInventoryItem && <p className="mt-0.5 text-[11px] text-muted">{pendingInventoryItem.itemCode} · {pendingInventoryItem.category}</p>}
                          {pendingInventoryItem?.description && <p className="mt-1 text-xs text-muted">{pendingInventoryItem.description}</p>}
                        </div>
                        {pendingInventoryItem && <Badge tone={stockStatusTone(pendingInventoryItem.status)}>{pendingInventoryItem.status === "OK" ? "Available" : pendingInventoryItem.status}</Badge>}
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <div className="rounded-lg border border-border-soft bg-surface px-2.5 py-2">
                          <p className="text-[10px] font-medium text-muted">Current on-hand</p>
                          <p className="mt-0.5 text-sm font-bold tabular-nums text-foreground">{pendingInventoryItem ? pendingInventoryItem.onHand.toLocaleString("en-PH") : "—"} <span className="text-[11px] font-medium text-muted">{pendingUnit}</span></p>
                        </div>
                        <div className="rounded-lg border border-border-soft bg-surface px-2.5 py-2">
                          <p className="text-[10px] font-medium text-muted">Already selected</p>
                          <p className="mt-0.5 text-sm font-bold tabular-nums text-foreground">{pendingExistingQty.toLocaleString("en-PH")} <span className="text-[11px] font-medium text-muted">{pendingUnit}</span></p>
                        </div>
                        <div className="col-span-2 rounded-lg border border-border-soft bg-surface px-2.5 py-2 sm:col-span-1">
                          <p className="text-[10px] font-medium text-muted">Remaining if added</p>
                          <p className={`mt-0.5 text-sm font-bold tabular-nums ${pendingOverStock ? "text-critical-text" : "text-foreground"}`}>
                            {pendingOverStock ? `Short by ${pendingExistingQty + pendingQty - (pendingInventoryItem?.onHand ?? 0)}` : pendingRemaining.toLocaleString("en-PH")} <span className="text-[11px] font-medium text-muted">{pendingUnit}</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 border-t border-border-soft pt-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <Field label={pendingUnit ? `Request quantity (${pendingUnit})` : "Request quantity"}>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={pendingQty || ""}
                        onChange={(e) => {
                          const value = e.target.value;
                          if (value === "") setPendingQty(0);
                          else if (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))) setPendingQty(Number(value));
                        }}
                        aria-label="Request quantity, whole numbers only"
                        className="input min-h-11 tabular-nums"
                      />
                    </Field>
                    <button
                      type="button"
                      onClick={addLine}
                      disabled={!canAddPending || isPending || isSavingDraft}
                      aria-label="Add selected item to request"
                      title={pendingOverStock ? "Quantity exceeds stock on hand" : "Add item to request"}
                      className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-foreground px-5 text-sm font-semibold text-white transition-colors hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45 sm:min-w-36"
                    >
                      <Plus size={16} strokeWidth={2}/>
                      Add item
                    </button>
                  </div>
                  {pendingOverStock && <p role="alert" className="text-xs font-medium text-critical-text">The selected quantity is greater than the available stock. Reduce the quantity to continue.</p>}
                </div>

              </>
            )}
          </section>

          <section className="flex min-w-0 flex-col gap-4 border-t border-border-soft pt-5" aria-labelledby="selected-request-items">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-navy-bg text-[11px] font-bold text-navy-text">03</span>
                <h3 id="selected-request-items" className="text-sm font-bold text-foreground">Selected Request Items</h3>
              </div>
              <Badge tone="navy">{lines.length} item line(s) · {totalDraftUnits.toLocaleString("en-PH")} total unit(s)</Badge>
            </div>

            {lines.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-soft bg-background px-4 py-10 text-center">
                <span className="flex size-11 items-center justify-center rounded-full bg-surface text-muted-2">
                  <Package size={23}/>
                </span>
                <p className="text-sm font-semibold text-foreground">Your request list is empty</p>
                <p className="max-w-sm text-xs leading-relaxed text-muted">Search the inventory above, choose an item, enter a quantity, then select Add item.</p>
              </div>
            ) : (
              <>
                {/* Compact cards keep quantity controls usable on phones. */}
                <div className="grid gap-3 sm:hidden">
                  {lines.map((line, index) => {
                    const inventoryItem = inventoryItems.find((item) => item.itemName === line.itemName);
                    const currentOnHand = inventoryItem?.onHand ?? line.stock;
                    const remaining = Math.max(0, currentOnHand - line.qty);
                    const overStock = line.qty > currentOnHand;
                    const unit = inventoryItem?.unit ?? "";
                    return (
                      <article
                        key={line.itemName}
                        className={`rounded-xl border p-3 ${overStock ? "border-critical-border bg-critical-bg/50" : "border-border-soft bg-surface"}`}
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <ItemPhoto imageUrl={inventoryItem?.imageUrl ?? null} alt={line.itemName} size="md"/>
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-sm font-semibold text-foreground">{line.itemName}</p>
                            <p className="mt-0.5 text-[11px] text-muted">
                              {inventoryItem?.itemCode ?? "Inventory item"}{inventoryItem?.category ? ` · ${inventoryItem.category}` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeLine(index)}
                            disabled={isPending || isSavingDraft}
                            aria-label={`Remove ${line.itemName}`}
                            title="Remove item"
                            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-critical-text transition-colors hover:bg-critical-bg focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 size={15}/>
                          </button>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <div className="rounded-lg bg-background px-3 py-2">
                            <p className="text-[10px] font-medium text-muted">Current on-hand</p>
                            <p className="mt-1 text-sm font-bold tabular-nums text-foreground">{currentOnHand.toLocaleString("en-PH")} <span className="text-[11px] font-medium text-muted">{unit}</span></p>
                          </div>
                          <div className="rounded-lg bg-background px-3 py-2">
                            <p className="text-[10px] font-medium text-muted">Remaining after request</p>
                            <p aria-live="polite" className={`mt-1 text-sm font-bold tabular-nums ${overStock ? "text-critical-text" : "text-foreground"}`}>
                              {overStock ? `Short by ${(line.qty - currentOnHand).toLocaleString("en-PH")}` : remaining.toLocaleString("en-PH")} <span className="text-[11px] font-medium text-muted">{unit}</span>
                            </p>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-3 border-t border-border-soft pt-3">
                          <span className="text-xs font-semibold text-muted">Requested quantity</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => stepLine(index, -1)}
                              disabled={isPending || isSavingDraft}
                              aria-label={`Decrease quantity of ${line.itemName}`}
                              className="flex size-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Minus size={14}/>
                            </button>
                            <span className="min-w-8 text-center text-sm font-bold tabular-nums text-foreground">{line.qty}</span>
                            <button
                              type="button"
                              onClick={() => stepLine(index, 1)}
                              disabled={line.qty >= currentOnHand || isPending || isSavingDraft}
                              aria-label={`Increase quantity of ${line.itemName}`}
                              className="flex size-9 cursor-pointer items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Plus size={14}/>
                            </button>
                            <span className="text-xs text-muted">{unit}</span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {/* Wider screens use a structured table for quick comparison. */}
                <div className="hidden min-w-0 overflow-x-auto rounded-xl border border-border-soft sm:block" role="region" aria-label="Selected request items table" tabIndex={0}>
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead className="bg-background text-[10px] uppercase tracking-wide text-muted">
                      <tr>
                        <th scope="col" className="px-4 py-3">Item / specifications</th>
                        <th scope="col" className="whitespace-nowrap px-4 py-3 text-right">On-hand / remaining</th>
                        <th scope="col" className="whitespace-nowrap px-4 py-3">Requested quantity</th>
                        <th scope="col" className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => {
                        const inventoryItem = inventoryItems.find((item) => item.itemName === line.itemName);
                        const currentOnHand = inventoryItem?.onHand ?? line.stock;
                        const remaining = Math.max(0, currentOnHand - line.qty);
                        const overStock = line.qty > currentOnHand;
                        const unit = inventoryItem?.unit ?? "";
                        return (
                          <tr key={line.itemName} className={`border-t border-border-soft transition-colors ${overStock ? "bg-critical-bg" : "hover:bg-background/60"}`}>
                            <td className="px-4 py-3">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <ItemPhoto imageUrl={inventoryItem?.imageUrl ?? null} alt={line.itemName} size="sm"/>
                                <div className="min-w-0">
                                  <p className="break-words font-semibold text-foreground">{line.itemName}</p>
                                  <p className="mt-0.5 text-[10px] text-muted">{inventoryItem?.itemCode ?? "Inventory item"}{inventoryItem?.category ? ` · ${inventoryItem.category}` : ""}</p>
                                </div>
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              <div aria-live="polite" className={`font-bold tabular-nums ${overStock ? "text-critical-text" : "text-foreground"}`}>
                                {overStock ? `Short by ${(line.qty - currentOnHand).toLocaleString("en-PH")}` : remaining.toLocaleString("en-PH")} <span className="font-normal text-muted">{unit}</span>
                              </div>
                              <p className="mt-0.5 text-[10px] text-muted">Before request: {currentOnHand.toLocaleString("en-PH")} {unit}</p>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <div className="flex items-center gap-2">
                                <button type="button" onClick={() => stepLine(index, -1)} disabled={isPending || isSavingDraft} aria-label={`Decrease quantity of ${line.itemName}`} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-foreground transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"><Minus size={13}/></button>
                                <span className="min-w-7 text-center font-bold tabular-nums text-foreground">{line.qty}</span>
                                <button type="button" onClick={() => stepLine(index, 1)} disabled={line.qty >= currentOnHand || isPending || isSavingDraft} aria-label={`Increase quantity of ${line.itemName}`} className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface text-foreground transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"><Plus size={13}/></button>
                                <span className="text-muted">{unit}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button type="button" onClick={() => removeLine(index)} disabled={isPending || isSavingDraft} aria-label={`Remove ${line.itemName}`} title="Remove item" className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-critical-text transition-colors hover:bg-critical-bg focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"><Trash2 size={14}/></button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {lines.length > 0 && <p className="text-[11px] text-muted">On-hand and remaining balances update immediately as quantities change. These are previews only; actual stock deductions follow the approval and release workflow.</p>}
          </section>

          {formError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2.5 text-[12px] font-medium text-critical-text">{formError}</p>}

          <div className="flex flex-col-reverse gap-3 border-t border-border-soft pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] text-muted">Review the quantities and date needed before submitting.</p>
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" className="cursor-pointer disabled:cursor-not-allowed disabled:opacity-60" onClick={saveDraft} disabled={isSavingDraft || isPending}>
                {isSavingDraft ? "Saving..." : "Save Draft"}
              </Button>
              <Button variant="dark" className="min-w-36 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60" onClick={submitRequest} disabled={isPending || isSavingDraft || lines.length === 0 || dateInPast}>
                {isPending ? "Submitting..." : "Submit Request"}
              </Button>
            </div>
          </div>
        </Card>
            </div>
          ) : (
            <section role="tabpanel" id="my-requests-panel" aria-labelledby="my-requests-tab" className="flex min-w-0 flex-col gap-5">
              <Card className="no-print min-w-0 gap-5 p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-navy-bg text-navy-text"><Clock3 size={20}/></span>
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-foreground">My Request Status</h2>
                      <p className="mt-1 text-sm leading-relaxed text-muted">A summary of your supply requests and their current processing status.</p>
                    </div>
                  </div>
                  <Badge tone="navy">{requestStatusCounts.total} total request(s)</Badge>
                </div>

                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-xl border border-border-soft bg-background p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-muted">Total requests</p>
                    <p className="mt-2 text-3xl font-bold tabular-nums text-foreground">{requestStatusCounts.total}</p>
                    <p className="mt-1 text-xs text-muted">All records</p>
                  </div>
                  <div className="rounded-xl border border-low-border bg-low-bg/50 p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-low-text">Pending</p>
                    <p className="mt-2 text-3xl font-bold tabular-nums text-foreground">{requestStatusCounts.pending}</p>
                    <p className="mt-1 text-xs text-muted">Awaiting review</p>
                  </div>
                  <div className="rounded-xl border border-ok-border bg-ok-bg/40 p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-ok-text">Approved</p>
                    <p className="mt-2 text-3xl font-bold tabular-nums text-foreground">{requestStatusCounts.approved}</p>
                    <p className="mt-1 text-xs text-muted">Ready for processing</p>
                  </div>
                  <div className="rounded-xl border border-ok-border bg-ok-bg/40 p-4">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-ok-text">Released</p>
                    <p className="mt-2 text-3xl font-bold tabular-nums text-foreground">{requestStatusCounts.released}</p>
                    <p className="mt-1 text-xs text-muted">Items handed over</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border-soft pt-4" aria-label="Other request status counts">
                  <span className="mr-1 text-xs font-semibold text-muted">Other statuses</span>
                  <Badge tone="neutral">Drafts: {requestStatusCounts.draft}</Badge>
                  <Badge tone="navy">Consolidated: {requestStatusCounts.consolidated}</Badge>
                  <Badge tone="critical">Rejected: {requestStatusCounts.rejected}</Badge>
                </div>
              </Card>

              {formError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-4 py-3 text-sm font-medium text-critical-text">{formError}</p>}

              <Card className="no-print min-w-0 gap-5 p-5 sm:p-6">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-foreground">Request History</h2>
                    <p className="mt-1 text-sm text-muted">Search your previous requests and select any record to view its full details.</p>
                  </div>
                  <span className="text-xs font-medium text-muted">{filteredRequests.length} matching record(s)</span>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Field label="Search requests" className="min-w-0 flex-1">
                    <div className="relative">
                      <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"/>
                      <input type="search" value={requestSearch} onChange={(e) => setRequestSearch(e.target.value)} placeholder="Search by reference number, item, or status..." aria-label="Search requests by reference, item, or status" className="input min-h-11 w-full" style={{ paddingLeft: "2.75rem" }}/>
                    </div>
                  </Field>
                  <FilterPopover
                    fields={[
                      {
                        key: "status",
                        label: "Request status",
                        type: "select",
                        options: ["All", "Draft", "Pending", "Consolidated", "Approved", "Released", "Rejected"].map((value) => ({ value, label: value === "All" ? "All statuses" : value })),
                      },
                      {
                        key: "sort",
                        label: "Sort by",
                        type: "select",
                        options: [
                          { value: "newest", label: "Newest first" },
                          { value: "oldest", label: "Oldest first" },
                          { value: "reference", label: "Reference number" },
                        ],
                      },
                      { type: "date-range", label: "Request date", fromKey: "from", toKey: "to" },
                    ]}
                    values={{ status: requestStatusFilter, sort: requestSort, from: requestDateFrom, to: requestDateTo }}
                    defaults={{ status: "All", sort: "newest", from: "", to: "" }}
                    onApply={(next) => {
                      setRequestStatusFilter(next.status as RequestStatusFilter);
                      setRequestSort(next.sort as RequestSortOption);
                      setRequestDateFrom(next.from);
                      setRequestDateTo(next.to);
                    }}
                    description="Filter your request history by status, date, or sort order."
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft pt-3 text-xs text-muted">
                  <span aria-live="polite">Showing {filteredRequests.length} of {myRequests.length} request(s)</span>
                  {(requestSearch || activeRequestFilterCount > 0) && (
                    <button
                      type="button"
                      onClick={clearRequestFilters}
                      className="cursor-pointer font-semibold text-navy-text hover:underline"
                    >
                      Clear search & filters
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2" aria-label="Request history list">
                  {filteredRequests.map((r) => {
                    const totalQty = r.items.reduce((sum, item) => sum + item.qty, 0);
                    const isSelected = r.refNo === selectedRef;
                    return (
                      <article key={r.refNo} className={`min-w-0 rounded-xl border p-4 transition-all hover:shadow-sm ${isSelected ? "border-navy-border bg-navy-bg/30 shadow-sm" : "border-border-soft bg-surface hover:border-border hover:bg-background/60"}`}>
                        <div className="flex items-start justify-between gap-3">
                          <button type="button" onClick={() => setSelectedRef(r.refNo)} aria-label={`View request details for ${r.refNo}`} aria-haspopup="dialog" aria-expanded={isSelected} className="group min-w-0 flex-1 cursor-pointer rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-foreground group-hover:text-navy-text">{r.refNo}</span>
                              <Badge tone={requestStatusTone(r.status)}>{r.status}</Badge>
                            </div>
                            <p className="mt-1 text-xs text-muted">{r.itemCount} item line(s) · {totalQty.toLocaleString("en-PH")} total unit(s)</p>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            {r.status === "Draft" ? (
                              <>
                                <button type="button" onClick={() => promoteDraft(r.refNo)} disabled={isPromoting && promotingRef === r.refNo} title="Submit draft" aria-label={`Submit draft ${r.refNo}`} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-background hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"><CheckCircle2 size={16}/></button>
                                <button type="button" onClick={() => deleteDraft(r.refNo)} disabled={isDeleting && deletingRef === r.refNo} title="Delete draft" aria-label={`Delete draft ${r.refNo}`} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-critical-text transition-colors hover:bg-critical-bg disabled:cursor-not-allowed disabled:opacity-50"><Trash2 size={15}/></button>
                              </>
                            ) : (
                              <>
                                <button type="button" onClick={() => openDocument(r)} title={r.status === "Approved" || r.status === "Released" ? "View / print claim slip" : "View document"} aria-label={`View or print document for ${r.refNo}`} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-background hover:text-foreground"><FileText size={16}/></button>
                                {(r.status === "Approved" || r.status === "Released") && <button type="button" onClick={() => setQrRequest(r)} title="Show claim slip QR" aria-label={`Show claim slip QR for ${r.refNo}`} className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-background hover:text-foreground"><QrCode size={16}/></button>}
                              </>
                            )}
                          </div>
                        </div>
                        <div className="mt-3 grid grid-cols-1 gap-2 border-t border-border-soft pt-3 text-xs sm:grid-cols-2">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Date requested</p>
                            <p className="mt-1 font-medium text-foreground">{r.createdAt ? formatPhDateTime(r.createdAt) : "Not recorded"}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Date needed</p>
                            <p className="mt-1 font-medium text-foreground">{formatRequestDate(r.date)}</p>
                          </div>
                        </div>
                        {r.status === "Consolidated" && r.consolidatedRefNo && <p className="mt-3 rounded-lg bg-navy-bg px-3 py-2 text-xs font-semibold text-navy-text">Included in {r.consolidatedRefNo}</p>}
                      </article>
                    );
                  })}
                  {filteredRequests.length === 0 && (
                    <div className="col-span-full flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-soft bg-background px-4 py-10 text-center">
                      <FileText size={26} className="text-muted-2"/>
                      <p className="text-sm font-semibold text-foreground">No requests found</p>
                      <p className="max-w-sm text-xs leading-relaxed text-muted">{myRequests.length === 0 ? "Your submitted requests will appear here." : "Try changing your search or status filter."}</p>
                    </div>
                  )}
                </div>
              </Card>
            </section>
          )}
        </>
      )}

      {selected && <RequestDetailsDialog key={selected.refNo} request={selected} onClose={() => setSelectedRef(null)} />}
      <QrClaimSlipModal open={!!qrRequest} onClose={() => setQrRequest(null)} risNumber={qrRequest?.refNo ?? ""} requestedBy={requestedBy} />
    </div>
  );
}

function RequestDetailsDialog({ request, onClose }: { request: SupplyRequest; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const totalQuantity = request.items.reduce((sum, item) => sum + item.qty, 0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="request-details-title"
      aria-describedby="request-details-description"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="no-print fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto rounded-2xl border border-border-soft bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <header className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
        <div>
          <h2 id="request-details-title" className="text-base font-bold">Request Details</h2>
          <p id="request-details-description" className="mt-1 text-xs text-muted">{request.refNo} · View requested items and processing status.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close request details" className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2">
          <X size={17}/>
        </button>
      </header>
      <div className="flex flex-col gap-5 px-5 py-5 sm:px-6">
        <section className="rounded-lg border border-border-soft p-4" aria-label="Request information">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft pb-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-muted">Request reference</p>
              <p className="mt-1 text-xl font-bold">{request.refNo}</p>
            </div>
            <Badge tone={requestStatusTone(request.status)}>{request.status}</Badge>
          </div>
          <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted">{request.status === "Draft" ? "Draft created" : "Date requested"}</dt>
              <dd className="mt-1 font-semibold">
                {request.createdAt && Number.isFinite(Date.parse(request.createdAt))
                  ? <time dateTime={request.createdAt}>{formatPhDateTime(request.createdAt)}</time>
                  : "Not recorded"}
              </dd>
            </div>
            <div><dt className="text-muted">Date needed</dt><dd className="mt-1 font-semibold">{formatRequestDate(request.date)}</dd></div>
            <div><dt className="text-muted">Approved by</dt><dd className="mt-1 font-semibold">{request.approvedBy || "—"}{request.approvedByDesignation && <span className="block font-normal text-muted">{request.approvedByDesignation}</span>}</dd></div>
            <div><dt className="text-muted">{request.status === "Released" ? "Released on" : request.status === "Rejected" ? "Rejected on" : "Approved on"}</dt><dd className="mt-1 font-semibold">{request.approvedOn ? formatPhDateTime(request.approvedOn) : "—"}</dd></div>
            {request.consolidatedRefNo && <div><dt className="text-muted">Consolidated into</dt><dd className="mt-1 font-semibold text-navy-text">{request.consolidatedRefNo}</dd></div>}
          </dl>
          <p className="mt-3 text-[11px] text-muted">Date requested reflects when the original record was created, including requests first saved as drafts.</p>
        </section>
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="request-details-items">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="request-details-items" className="text-sm font-bold">Requested Items</h3>
            <Badge tone="navy">{request.items.length} item line(s) · {totalQuantity.toLocaleString("en-PH")} total unit(s)</Badge>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border-soft" role="region" aria-label="Requested items table" tabIndex={0}>
            <table className="w-full text-left text-xs">
              <thead className="bg-background text-[10px] uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-3 py-3">Item</th>
                  <th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Requested quantity</th>
                  <th scope="col" className="px-3 py-3">Unit</th>
                </tr>
              </thead>
              <tbody>
                {request.items.map((item, index) => (
                  <tr key={`${item.itemName}-${index}`} className="border-t border-border-soft">
                    <td className="break-words px-3 py-3 font-semibold">{item.itemName}</td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">{item.qty.toLocaleString("en-PH")}</td>
                    <td className="px-3 py-3 text-muted">{item.unit || "—"}</td>
                  </tr>
                ))}
                {request.items.length === 0 && <tr><td colSpan={3} className="px-3 py-7 text-center text-muted">No item details are recorded for this request.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted">Quantities shown are the original requested quantities, not the quantities actually released.</p>
        </section>
        <section className="rounded-lg border border-border-soft bg-background p-3">
          <h3 className="text-xs font-bold">Remarks</h3>
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">{request.remarks || "No remarks recorded."}</p>
        </section>
      </div>
      <footer className="flex justify-end border-t border-border-soft px-5 py-3">
        <Button variant="outline" onClick={onClose} className="cursor-pointer">Close</Button>
      </footer>
    </dialog>
  );
}

function getRequestDateKey(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return year && month && day ? `${year}-${month}-${day}` : "";
}

function formatRequestDate(value?: string): string {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("en-PH", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, day)));
  }
  return Number.isFinite(Date.parse(value)) ? formatPhDateTime(value) : value;
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`flex flex-col gap-2 text-xs font-semibold text-foreground ${className ?? ""}`}>
      {label}
      {children}
    </label>
  );
}

