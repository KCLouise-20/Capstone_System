"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Minus, Trash2, Download, ScanLine, QrCode, Clock, ClipboardCheck, Package, CheckCircle2, Search, History, Printer } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { FilterPopover } from "@/components/ui/FilterPopover";
import { Modal, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge, requestStatusTone, stockStatusTone } from "@/components/ui/Badge";
import { QrScannerModal } from "@/components/qr/QrScannerModal";
import { QrClaimSlipModal } from "@/components/qr/QrClaimSlipModal";
import { todayPh } from "@/lib/datetime";
import {
  createRisRequest,
  saveRisRequestDraft,
  submitDraftRequest,
  deleteRelease,
  rejectRelease,
  type MutationResult,
} from "@/lib/supabase/mutations";
import { RisDocumentPanel, type RisDocumentRecord } from "@/components/reports/DocumentModals";
import { ItemPhoto } from "@/components/inventory/ItemPhoto";
import type { InventoryItem, StockStatus } from "@/lib/types";
import type { DocumentLetterhead } from "@/lib/letterhead";
import type { SystemSettings } from "@/lib/supabase/queries";


import {
  approveRisWithAllocations,
  issueRis,
  recordRisPhysicalRelease,
  closeRisRemainingBalance,
  type PhysicalReleaseInput,
  type ShortfallClosureInput,
} from "./ris-actions";
import type { RisWorkspaceRecord } from "./ris-workspace";

const stages = [
  { key: "pending", label: "Pending", description: "Awaiting review", icon: Clock },
  { key: "approved", label: "Approved", description: "Ready for issuance", icon: ClipboardCheck },
  { key: "issue", label: "Issue", description: "Partial or pending handovers", icon: Package },
  { key: "release", label: "Release", description: "Completed or closed RIS", icon: CheckCircle2 },
] as const;
type Stage = (typeof stages)[number]["key"] | "archive";
function stageOf(r: RisWorkspaceRecord): Stage {
  if (r.status === "Pending") return "pending";
  if (r.status === "Approved") return r.risIssuedAt ? "issue" : "approved";
  if (r.status === "Released") return "release";
  return "archive";
}
function dateTime(value?: string) {
  return value ? new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" }) : "—";
}

const RIS_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
type RisDateBasis = "needed" | "finalized";

// Preserve calendar dates and convert timestamps using the campus timezone.
function risCalendarDate(value?: string): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function matchesRisPeriod(value: string | undefined, month: string, year: string) {
  if (!month && !year) return true;
  const date = risCalendarDate(value);
  return Boolean(date) && (!year || date.slice(0, 4) === year) &&
    (!month || date.slice(5, 7) === month);
}

function risRegisterStatus(record: RisWorkspaceRecord): string {
  const stage = stageOf(record);
  if (stage === "issue") return record.risFulfillmentStatus === "partially_released" ? "Partially Released" : "Issued";
  if (stage === "release" && record.risFulfillmentStatus === "closed_with_shortfall") return "Closed with Shortfall";
  return record.status;
}

function escapePrintText(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

interface DraftLine {
  itemName: string;
  qty: number;
  stock: number;
  stockStatus: StockStatus;
}

type FulfillmentDialogMode = "physical_release" | "shortfall_closure";
type FulfillmentDraftValue = { quantity: string; reason: string; returnToStock: boolean };

export function ReleasesClient({
  risRecords,
  inventoryItems,
  departmentNames,
  letterhead,
  settings,
  canProcess,
  canApprove,
}: {
  risRecords: RisWorkspaceRecord[];
  inventoryItems: InventoryItem[];
  departmentNames: string[];
  letterhead: DocumentLetterhead;
  settings: SystemSettings | null;
  canProcess: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [isSavingDraft, startDraftTransition] = useTransition();
  const [isActing, startActionTransition] = useTransition();
  const [viewingRis, setViewingRis] = useState<RisDocumentRecord | null>(null);
  const [qrRis, setQrRis] = useState<RisWorkspaceRecord | null>(null);
  const [risScanVerified, setRisScanVerified] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [pendingCategory, setPendingCategory] = useState("All Categories");
  const [inventorySearch, setInventorySearch] = useState("");
  const [itemQtyDrafts, setItemQtyDrafts] = useState<Record<number, string>>({});

  // Read the live inventory snapshot supplied by the server. The onHand
  // value maps directly to items.stock_quantity and is displayed for every
  // selectable item before a requester adds it to the RIS.
  const categories = Array.from(
    new Set(inventoryItems.map((item) => item.category?.trim() || "Uncategorized")),
  ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));

  const visibleInventoryItems = inventoryItems
    .filter((item) => pendingCategory === "All Categories" || (item.category?.trim() || "Uncategorized") === pendingCategory)
    .filter((item) => {
      const term = inventorySearch.trim().toLowerCase();
      return !term || [item.itemName, item.itemCode, item.description ?? "", item.category ?? ""]
        .some((value) => value.toLowerCase().includes(term));
    })
    .sort((a, b) => a.itemName.localeCompare(b.itemName, undefined, { sensitivity: "base" }));
  const [stage, setStage] = useState<Stage>("pending");
  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [monthFilter, setMonthFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [dateBasis, setDateBasis] = useState<RisDateBasis>("needed");
  const [printError, setPrintError] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [notice, setNotice] = useState("");
  const [department, setDepartment] = useState(departmentNames[0] ?? "");
  const [scio, setScio] = useState("");

  // If an administrator deactivates the currently selected department,
  // move the form to the first active department (or clear it if none remain).
  useEffect(() => {
    if (departmentNames.includes(department)) return;
    setDepartment(departmentNames[0] ?? "");
  }, [departmentNames, department]);

  // The register filter is also a department choice: keep it limited to
  // active departments, and clear a previously selected department if an
  // Admin deactivates it while this page is open.
  useEffect(() => {
    if (departmentFilter && !departmentNames.includes(departmentFilter)) {
      setDepartmentFilter("");
    }
  }, [departmentFilter, departmentNames]);
  const [purpose, setPurpose] = useState("");
    // todayPh(), not toISOString() (UTC): between midnight and 8am Manila
  // time the UTC date is still yesterday, so the form would open with a
  // past date already selected and the guard below would flag it on load.
  const [releaseDate, setReleaseDate] = useState(() => todayPh());
  const [formError, setFormError] = useState("");

  // Today in Philippine time, YYYY-MM-DD — the same shape the date input
  // uses, so it compares as a plain string. Manila-pinned to match
  // datetime.ts, so the client and the server's check agree.
  const today = todayPh();
  const releaseDateInPast = !!releaseDate && releaseDate < today;


  const [actioningRisNo, setActioningRisNo] = useState<string | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [selectedRisNos, setSelectedRisNos] = useState<string[]>([]);
  const [approvalDialogRecords, setApprovalDialogRecords] = useState<RisWorkspaceRecord[] | null>(null);
  const [approvalValues, setApprovalValues] = useState<Record<number, string>>({});
  const [approvalError, setApprovalError] = useState("");
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [fulfillmentDialog, setFulfillmentDialog] = useState<{
    record: RisWorkspaceRecord;
    mode: FulfillmentDialogMode;
  } | null>(null);
  const [fulfillmentValues, setFulfillmentValues] = useState<Record<number, FulfillmentDraftValue>>({});
  const [fulfillmentError, setFulfillmentError] = useState("");
  const [fulfillmentRemarks, setFulfillmentRemarks] = useState("");
  const [historyTarget, setHistoryTarget] = useState<RisWorkspaceRecord | null>(null);

  // Clear selections whenever the user changes the stage or the visible
  // search/filter results, so hidden records are never included by accident.
  useEffect(() => {
    setSelectedRisNos([]);
  }, [stage, search, departmentFilter, monthFilter, yearFilter, dateBasis]);

  function addLine(item: InventoryItem) {
    const rawQuantity = itemQtyDrafts[item.itemId] ?? "1";
    const quantity = Number(rawQuantity);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      setFormError(`Enter a whole-number request quantity greater than zero for ${item.itemName}.`);
      return;
    }

    // Never allow the combined quantity of a repeated item line to exceed
    // the current inventory balance shown in the item catalog.
    const existingQty = lines.find((line) => line.itemName === item.itemName)?.qty ?? 0;
    const totalRequested = existingQty + quantity;
    if (totalRequested > item.onHand) {
      setFormError(
        existingQty > 0
          ? `Only ${item.onHand} ${item.unit} of ${item.itemName} are currently on hand, and ${existingQty} ${item.unit} ${existingQty === 1 ? "is" : "are"} already on this RIS. Reduce the quantity.`
          : `Only ${item.onHand} ${item.unit} of ${item.itemName} ${item.onHand === 1 ? "is" : "are"} currently on hand. Reduce the quantity.`,
      );
      return;
    }

    setFormError("");
    // Merge repeated selections because release_items has one row per item
    // within a release (unique release_id + item_id).
    setLines((prev) => {
      const existingIndex = prev.findIndex((line) => line.itemName === item.itemName);
      if (existingIndex === -1) {
        return [...prev, { itemName: item.itemName, qty: quantity, stock: item.onHand, stockStatus: item.status }];
      }
      const next = [...prev];
      next[existingIndex] = { ...next[existingIndex], qty: next[existingIndex].qty + quantity };
      return next;
    });
    setItemQtyDrafts((prev) => ({ ...prev, [item.itemId]: "" }));
  }


    function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  // Step a line's quantity. Decreasing to 0 removes the line, which is the
  // same thing the trash button does. Increasing is capped at the item's
  // stock on hand, matching addLine's rule.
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
        if (nextQty > onHand) {
          setFormError(
            `Only ${onHand} ${item?.unit ?? ""} of ${line.itemName} ${onHand === 1 ? "is" : "are"} on hand.`,
          );
          return prev;
        }
      }

      const next = [...prev];
      next[index] = { ...line, qty: nextQty };
      return next;
    });
  }

  function resetForm() {
    setLines([]);
    setPurpose("");
    setFormError("");
    setInventorySearch("");
    setPendingCategory("All Categories");
    setItemQtyDrafts({});
  }

  function submitForApproval() {
    if (!department.trim() || !departmentNames.includes(department)) {
      setFormError("Select an active department before submitting this RIS.");
      return;
    }
    if (lines.length === 0) {
      setFormError("Add at least one inventory item before submitting this RIS.");
      return;
    }
    if (!releaseDate) {
      setFormError("Set the release date.");
      return;
    }
    if (releaseDateInPast) {
      setFormError("The release date can't be in the past. Pick today or a later date.");
      return;
    }

    startTransition(async () => {
      const result = await createRisRequest({
        department,
        scio,
        purpose: purpose || undefined,
        date: releaseDate,
        items: lines.map((l) => ({ itemName: l.itemName, qty: l.qty })),
      });

      if (result.error) {
        setFormError(result.error);
        return;
      }
      resetForm();
      setShowNew(false);
      setStage("pending");
      router.refresh();
    });
  }

  function saveDraft() {
    if (!department.trim() || !departmentNames.includes(department)) {
      setFormError("Select an active department before saving this RIS draft.");
      return;
    }
    startDraftTransition(async () => {
      const result = await saveRisRequestDraft({
        department,
        scio,
        purpose: purpose || undefined,
        date: releaseDate,
        items: lines.map((l) => ({ itemName: l.itemName, qty: l.qty })),
      });

      if (result.error) {
        setFormError(result.error);
        return;
      }
      resetForm();
      setShowNew(false);
      setStage("archive");
      router.refresh();
    });
  }

  function exportHistoryCsv() {
    const cell = (value: unknown) => {
      const raw = String(value ?? "");
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const rows = [["RIS No", "Department", "Date needed", "Status", "Issued at", "Released at"], ...filteredHistory.map((r) => [r.risNo, r.department, r.date, stageOf(r) === "issue" ? "Issued" : r.status, r.risIssuedAt ?? "", r.releasedAt ?? ""])];
    const blob = new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ris-${stage}-${yearFilter || "all-years"}-${monthFilter || "all-months"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Print a separate register, not the application or an individual RIS form.
  // The source is the same filteredHistory used by the table and CSV export.
  function printHistory() {
    setPrintError("");
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      setPrintError("Allow pop-ups for this site, then click Print again.");
      return;
    }
    printWindow.opener = null;
    const esc = escapePrintText;
    const stageLabel = stage === "archive" ? "Drafts & Rejected" : stages.find((s) => s.key === stage)?.label ?? stage;
    const rows = filteredHistory.map((record) => {
      const items = record.items.map((item) => {
        const requested = item.qtyOriginallyRequested ?? item.qtyRequested;
        const quantities = `Requested: ${requested}${record.status !== "Pending" && record.status !== "Draft" && record.status !== "Rejected" ? ` | Approved: ${item.qtyRequested}` : ""}${stageOf(record) === "issue" || stageOf(record) === "release" ? ` | Released: ${item.qtyReleased}${item.qtyClosed > 0 ? ` | Closed: ${item.qtyClosed}` : ""}` : ""}`;
        return `<div class="item"><strong>${esc(item.itemName)}</strong>${item.unit ? ` (${esc(item.unit)})` : ""}<br>${esc(quantities)}</div>`;
      }).join("");
      return `<tr>
        <td>${esc(record.risNo)}${record.isDepartmentConsolidated ? '<br><small>Department consolidated</small>' : ""}</td>
        <td>${esc(record.department)}<br>${esc(record.requestedBy || "—")}</td>
        <td>${esc(record.date || "—")}</td>
        <td>${items || "—"}</td>
        <td>${esc(risRegisterStatus(record))}</td>
        <td>${esc(record.status === "Released" ? dateTime(record.releasedAt) : "—")}</td>
      </tr>`;
    }).join("");
    const logoUrl = new URL("/ustp-logo.png", window.location.origin).href;
    const doc = printWindow.document;
    doc.open();
    doc.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>RIS Register - ${esc(stageLabel)}</title>
      <style>
        @page { size: A4 landscape; margin: 12mm; }
        * { box-sizing: border-box; }
        body { font: 11pt Arial, sans-serif; color: #111; margin: 20px; }
        .letterhead { display: flex; justify-content: center; align-items: center; gap: 12px; text-align: center; font-size: 10pt; }
        .letterhead img { width: 54px; height: 54px; object-fit: contain; }
        .letterhead strong { font-size: 12pt; text-transform: uppercase; }
        h1 { text-align: center; font-size: 15pt; margin: 14px 0 8px; }
        .meta { font-size: 10pt; line-height: 1.55; margin: 12px 0; overflow-wrap: anywhere; }
        table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 9pt; }
        th, td { border: 1px solid #333; padding: 6px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
        th { background: #eee; } thead { display: table-header-group; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        .item + .item { margin-top: 5px; padding-top: 5px; border-top: 1px dotted #888; }
        .toolbar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
        .toolbar button { padding: 8px 16px; cursor: pointer; }
        @media print { body { margin: 0; } .toolbar { display: none; } }
      </style></head><body>
      <div class="toolbar"><button id="print-register" type="button">Print / Save as PDF</button></div>
      <div class="letterhead"><img src="${esc(logoUrl)}" alt="USTP logo" /><div>
        <strong>${esc(letterhead.institutionName)}</strong><br>${esc(letterhead.systemTitle)}<br>${esc(letterhead.officeName)}
        ${letterhead.address ? `<br>${esc(letterhead.address)}` : ""}${letterhead.contactInfo ? `<br>${esc(letterhead.contactInfo)}` : ""}
      </div></div>
      <h1>REQUISITION AND ISSUE SLIP REGISTER</h1>
      <div class="meta"><strong>Stage:</strong> ${esc(stageLabel)}<br>
        <strong>Period:</strong> ${esc(periodLabel)}${monthFilter || yearFilter ? ` (${esc(dateBasisLabel)})` : ""}<br>
        <strong>Department:</strong> ${esc(departmentFilter || "All departments")}<br>
        <strong>Search:</strong> ${esc(search.trim() || "All records")}<br>
        <strong>Report date:</strong> ${esc(todayPh())} &nbsp; | &nbsp; <strong>Total records:</strong> ${filteredHistory.length}
      </div>
      <table><colgroup><col style="width:16%"><col style="width:19%"><col style="width:11%"><col style="width:30%"><col style="width:12%"><col style="width:12%"></colgroup>
        <thead><tr><th>RIS Number</th><th>Department / Requester</th><th>Date Needed</th><th>Items / Quantities</th><th>Status</th><th>Finalized At</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6">No RIS records match the selected filters.</td></tr>'}</tbody>
      </table></body></html>`);
    doc.close();
    const triggerPrint = () => {
      if (!printWindow.closed) {
        printWindow.focus();
        printWindow.print();
      }
    };
    doc.getElementById("print-register")?.addEventListener("click", triggerPrint);
    // Wait for the logo before opening the print dialog. The preview button
    // also allows printing again if the browser suppresses automatic printing.
    const logo = doc.querySelector(".letterhead img") as HTMLImageElement | null;
    if (logo && !logo.complete) {
      let printed = false;
      const ready = () => { if (!printed) { printed = true; triggerPrint(); } };
      logo.addEventListener("load", ready, { once: true });
      logo.addEventListener("error", ready, { once: true });
      window.setTimeout(ready, 1500);
    } else {
      window.setTimeout(triggerPrint, 0);
    }
  }

  function runAction(risNo: string, action: () => Promise<MutationResult>, nextStage?: Stage) {
    setNotice("");
    setActioningRisNo(risNo);
    startActionTransition(async () => {
      try {
        const result = await action();
        setActionErrors((prev) => {
          const next = { ...prev };
          if (result.error) next[risNo] = result.error;
          else delete next[risNo];
          return next;
        });
        if (!result.error) {
          setNotice(`${risNo} updated successfully.`);
          if (nextStage) setStage(nextStage);
          setViewingRis(null);
          router.refresh();
        }
      } catch (error) {
        setActionErrors((prev) => ({ ...prev, [risNo]: error instanceof Error ? error.message : "Unable to complete this action." }));
      } finally {
        setActioningRisNo(null);
      }
    });
  }

  const officerRisRecords = risRecords.filter((r) => !r.risNo.trim().toUpperCase().startsWith("REQ-"));
  const counts = Object.fromEntries([...stages.map((s) => s.key), "archive"].map((key) => [key, officerRisRecords.filter((r) => stageOf(r) === key).length]));
  const yearOptions = Array.from(new Set([
    today.slice(0, 4),
    ...officerRisRecords.flatMap((r) => [risCalendarDate(r.date).slice(0, 4), risCalendarDate(r.releasedAt).slice(0, 4)]),
  ].filter(Boolean))).sort((a, b) => b.localeCompare(a));
  const periodLabel = `${monthFilter ? RIS_MONTHS[Number(monthFilter) - 1] : "All months"} · ${yearFilter || "All years"}`;
  const dateBasisLabel = dateBasis === "finalized" ? "Finalized date" : "Date needed";
  const filteredHistory = officerRisRecords.filter((r) => {
    const term = search.trim().toLowerCase();
    return stageOf(r) === stage && (!departmentFilter || r.department === departmentFilter) &&
      matchesRisPeriod(dateBasis === "finalized" ? (r.status === "Released" ? r.releasedAt : undefined) : r.date, monthFilter, yearFilter) &&
      (!term || [r.risNo, r.department, r.requestedBy ?? "", ...r.items.map((i) => i.itemName)].some((v) => v.toLowerCase().includes(term)));
  });

  // Bulk actions are available only where the current workflow stage has a
  // matching action and the signed-in user has permission to perform it.
  // Issue-stage bulk release is intentionally disabled: each RIS needs
  // per-item actual quantities and a separate reason for every shortfall.
  const canBulkAct =
    (stage === "pending" && canApprove) ||
    (stage === "approved" && canProcess);
  const selectedVisibleRecords = filteredHistory.filter((r) => selectedRisNos.includes(r.risNo));
  const selectedCount = selectedVisibleRecords.length;
  const allVisibleSelected =
    canBulkAct && filteredHistory.length > 0 && selectedCount === filteredHistory.length;
  const bulkActionLabel = stage === "pending" ? "Create RIS" : "Mark Selected as Issued";

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedCount > 0 && selectedCount < filteredHistory.length;
    }
  }, [selectedCount, filteredHistory.length]);

  function toggleRisSelection(risNo: string, checked: boolean) {
    setSelectedRisNos((current) =>
      checked
        ? current.includes(risNo) ? current : [...current, risNo]
        : current.filter((value) => value !== risNo),
    );
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedRisNos(checked ? filteredHistory.map((r) => r.risNo) : []);
  }

  function openApprovalDialog(records: RisWorkspaceRecord[]) {
    const pendingRecords = records.filter((record) => record.status === "Pending");
    if (pendingRecords.length === 0) return;

    const values: Record<number, string> = {};
    for (const record of pendingRecords) {
      for (const item of record.items) {
        values[item.releaseItemId] = String(item.qtyOriginallyRequested ?? item.qtyRequested);
      }
    }

    setApprovalValues(values);
    setApprovalError("");
    setApprovalDialogRecords(pendingRecords);
  }

  function updateApprovalQuantity(releaseItemId: number, value: string) {
    if (!/^\d*$/.test(value)) return;
    setApprovalValues((current) => ({ ...current, [releaseItemId]: value }));
    setApprovalError("");
  }

  function getApprovalValidationError(records: RisWorkspaceRecord[], values: Record<number, string>): string {
    const totalsByItem = new Map<number, { itemName: string; unit: string; available: number; proposed: number }>();

    for (const record of records) {
      let totalForRis = 0;
      for (const item of record.items) {
        const requested = item.qtyOriginallyRequested ?? item.qtyRequested;
        const raw = values[item.releaseItemId] ?? String(requested);
        if (!/^\d+$/.test(raw)) {
          return `Enter a whole-number quantity to provide for ${item.itemName} in ${record.risNo}.`;
        }
        const quantity = Number(raw);
        if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > requested) {
          return `The quantity to provide for ${item.itemName} in ${record.risNo} must be between 0 and ${requested}.`;
        }
        totalForRis += quantity;

        const existing = totalsByItem.get(item.itemId);
        if (existing) {
          existing.proposed += quantity;
          existing.available = Math.max(existing.available, item.stockOnHand);
        } else {
          totalsByItem.set(item.itemId, {
            itemName: item.itemName,
            unit: item.unit ?? "unit(s)",
            available: item.stockOnHand,
            proposed: quantity,
          });
        }
      }
      if (totalForRis <= 0) {
        return `${record.risNo} must have at least one item with a quantity greater than zero. Reject the request if no items can be supplied.`;
      }
    }

    for (const item of totalsByItem.values()) {
      if (item.proposed > item.available) {
        return `The selected requests allocate ${item.proposed} ${item.unit} of ${item.itemName}, but only ${item.available} ${item.unit} are available. Reduce the quantity.`;
      }
    }
    return "";
  }

  function submitApprovalDialog() {
    if (!approvalDialogRecords || isActing) return;
    const validationError = getApprovalValidationError(approvalDialogRecords, approvalValues);
    if (validationError) {
      setApprovalError(validationError);
      return;
    }

    const payload = approvalDialogRecords.map((record) => ({
      risNumber: record.risNo,
      items: record.items.map((item) => ({
        releaseItemId: item.releaseItemId,
        quantityToProvide: Number(approvalValues[item.releaseItemId] ?? 0),
      })),
    }));

    setApprovalError("");
    setNotice("");
    setActioningRisNo("BULK");
    startActionTransition(async () => {
      try {
        const result = await approveRisWithAllocations(payload);
        if (result.error) {
          setApprovalError(result.error);
          return;
        }

        const approvedCount = result.data?.approvedCount ?? payload.length;
        setApprovalDialogRecords(null);
        setSelectedRisNos([]);
        setActionErrors((current) => {
          const next = { ...current };
          for (const record of approvalDialogRecords) delete next[record.risNo];
          return next;
        });
        setNotice(`${approvedCount} RIS request(s) successfully created/approved. Existing RIS reference numbers were retained, and only the allocated quantities were reserved from available inventory.`);
        router.refresh();
      } catch (error) {
        setApprovalError(error instanceof Error ? error.message : "Unable to create the RIS records.");
      } finally {
        setActioningRisNo(null);
      }
    });
  }

  function runBulkAction() {
    const records = filteredHistory.filter((r) => selectedRisNos.includes(r.risNo));
    if (!canBulkAct || records.length === 0 || isActing) return;

    if (stage === "pending") {
      openApprovalDialog(records);
      return;
    }
    if (stage !== "approved") return;

    if (!confirm(`Mark ${records.length} selected RIS request(s) as issued? Confirm that the supplies have been prepared for every request.`)) return;

    setNotice("");
    setActioningRisNo("BULK");
    startActionTransition(async () => {
      let successCount = 0;
      const failedRisNos: string[] = [];
      const errors: Record<string, string> = {};

      // Process sequentially to preserve the existing per-RIS server checks
      // and avoid overlapping stock/status updates.
      for (const record of records) {
        try {
          const result = await issueRis(record.risNo);
          if (result.error) {
            failedRisNos.push(record.risNo);
            errors[record.risNo] = result.error;
          } else {
            successCount += 1;
          }
        } catch (error) {
          failedRisNos.push(record.risNo);
          errors[record.risNo] =
            error instanceof Error ? error.message : "Unable to complete this action.";
        }
      }

      setActionErrors((current) => {
        const next = { ...current };
        for (const record of records) {
          if (errors[record.risNo]) next[record.risNo] = errors[record.risNo];
          else delete next[record.risNo];
        }
        return next;
      });

      setSelectedRisNos(failedRisNos);
      setNotice(
        `${successCount} of ${records.length} selected RIS record(s) processed successfully.` +
          (failedRisNos.length
            ? ` ${failedRisNos.length} failed. Review the message on each affected row.`
            : ""),
      );

      if (successCount > 0) router.refresh();
      setActioningRisNo(null);
    });
  }

  function openFulfillmentDialog(record: RisWorkspaceRecord, mode: FulfillmentDialogMode) {
    const values: Record<number, FulfillmentDraftValue> = {};
    for (const item of record.items) {
      if (item.qtyRemaining <= 0) continue;
      values[item.releaseItemId] = {
        quantity: mode === "physical_release" ? String(item.qtyRemaining) : "0",
        reason: "",
        returnToStock: false,
      };
    }
    setFulfillmentValues(values);
    setFulfillmentRemarks("");
    setFulfillmentError("");
    setFulfillmentDialog({ record, mode });
  }

  function updateFulfillmentValue(
    releaseItemId: number,
    field: keyof FulfillmentDraftValue,
    value: string | boolean,
  ) {
    if (field === "quantity" && !/^\d*$/.test(String(value))) {
      // Keep release quantities as whole units; ignore decimal or non-numeric input.
      return;
    }

    setFulfillmentValues((current) => {
      const previous = current[releaseItemId] ?? { quantity: "0", reason: "", returnToStock: false };
      const next: FulfillmentDraftValue =
        field === "quantity"
          ? { ...previous, quantity: String(value) }
          : field === "reason"
            ? { ...previous, reason: String(value) }
            : { ...previous, returnToStock: Boolean(value) };
      return { ...current, [releaseItemId]: next };
    });
  }

  function submitFulfillment() {
    if (!fulfillmentDialog) return;
    const { record, mode } = fulfillmentDialog;
    const outstanding = record.items.filter((item) => item.qtyRemaining > 0);

    if (mode === "physical_release") {
      const payload: PhysicalReleaseInput[] = [];
      let totalNow = 0;
      for (const item of outstanding) {
        const value = fulfillmentValues[item.releaseItemId];
        const rawQty = value?.quantity ?? "0";
        if (!/^\d+$/.test(rawQty)) {
          setFulfillmentError(`Enter a whole-number release quantity for ${item.itemName}.`);
          return;
        }
        const quantityReleased = Number(rawQty);
        if (!Number.isSafeInteger(quantityReleased) || quantityReleased < 0 || quantityReleased > item.qtyRemaining) {
          setFulfillmentError(`The release quantity for ${item.itemName} must be between 0 and ${item.qtyRemaining}.`);
          return;
        }
        const remainingAfter = item.qtyRemaining - quantityReleased;
        const reason = value?.reason.trim() ?? "";
        if (remainingAfter > 0 && !reason) {
          setFulfillmentError(`Provide a reason for the ${remainingAfter} unfulfilled ${item.unit ?? "unit(s)"} of ${item.itemName}.`);
          return;
        }
        totalNow += quantityReleased;
        payload.push({
          releaseItemId: item.releaseItemId,
          quantityReleased,
          shortfallReason: remainingAfter > 0 ? reason : undefined,
        });
      }
      if (totalNow <= 0) {
        setFulfillmentError("Enter at least one quantity greater than zero. If no items can be handed over, use Close Remaining Balance.");
        return;
      }

      const remainingAfter = outstanding.reduce((sum, item) => {
        const value = fulfillmentValues[item.releaseItemId];
        return sum + item.qtyRemaining - Number(value?.quantity ?? 0);
      }, 0);
      const confirmation = remainingAfter > 0
        ? `Record ${totalNow} physically released unit(s) for ${record.risNo}? The remaining ${remainingAfter} unit(s) will stay open in the Issue tab.`
        : `Record the final physical handover for ${record.risNo}? This completes the RIS.`;
      if (!confirm(confirmation)) return;

      setFulfillmentError("");
      setActioningRisNo(record.risNo);
      startActionTransition(async () => {
        try {
          const result = await recordRisPhysicalRelease(record.risNo, payload, fulfillmentRemarks);
          if (result.error) {
            setFulfillmentError(result.error);
            return;
          }
          const completed = result.data?.fulfillment_status === "completed";
          setNotice(completed
            ? `${record.risNo} has been fully released.`
            : `${record.risNo}: partial release recorded. The remaining balance stays open in Issue.`);
          setFulfillmentDialog(null);
          setStage(completed ? "release" : "issue");
          router.refresh();
        } catch (error) {
          setFulfillmentError(error instanceof Error ? error.message : "Unable to record this physical release.");
        } finally {
          setActioningRisNo(null);
        }
      });
      return;
    }

    const closurePayload: ShortfallClosureInput[] = [];
    for (const item of outstanding) {
      const reason = fulfillmentValues[item.releaseItemId]?.reason.trim() ?? "";
      if (!reason) {
        setFulfillmentError(`A closure reason is required for the remaining ${item.qtyRemaining} ${item.unit ?? "unit(s)"} of ${item.itemName}.`);
        return;
      }
      closurePayload.push({
        releaseItemId: item.releaseItemId,
        reason,
        returnToStock: fulfillmentValues[item.releaseItemId]?.returnToStock ?? false,
      });
    }
    if (closurePayload.length === 0) {
      setFulfillmentError("There is no outstanding balance to close.");
      return;
    }

    const totalToClose = outstanding.reduce((sum, item) => sum + item.qtyRemaining, 0);
    if (!confirm(`Close ${totalToClose} outstanding unit(s) for ${record.risNo}? These quantities will be returned to available inventory, the RIS will move to Release as Closed with Shortfall, and this closure cannot be undone.`)) return;

    setFulfillmentError("");
    setActioningRisNo(record.risNo);
    startActionTransition(async () => {
      try {
        const result = await closeRisRemainingBalance(record.risNo, closurePayload, fulfillmentRemarks);
        if (result.error) {
          setFulfillmentError(result.error);
          return;
        }
        const returnedToStock = result.data?.quantity_returned_to_stock ?? 0;
        const closedQuantity = result.data?.quantity_closed ?? totalToClose;
        setNotice(`${record.risNo} was closed with shortfall. ${closedQuantity} unfulfilled unit(s) were closed; ${returnedToStock} unit(s) were returned to available inventory.`);
        setFulfillmentDialog(null);
        setStage("release");
        router.refresh();
      } catch (error) {
        setFulfillmentError(error instanceof Error ? error.message : "Unable to close the remaining RIS balance.");
      } finally {
        setActioningRisNo(null);
      }
    });
  }

  function openDocument(r: RisWorkspaceRecord, opts?: { verified?: boolean }) {
  setShowNew(false);
  setRisScanVerified(Boolean(opts?.verified));
  setViewingRis({
      refNo: r.risNo,
      department: r.department,
      date: r.date,
      status: r.status,
      scio: r.scio,
      purpose: r.purpose,
      deliveryUnit: settings?.deliveryUnit,
      fundCluster: settings?.fundCluster,
      responsibilityCenterCode: settings?.responsibilityCenterCode,
      poNo: settings?.poNo,
      items: r.items.map((it) => ({
        itemName: it.itemName,
        qty: it.qtyRequested,
        unit: inventoryItems.find((i) => i.itemName === it.itemName)?.unit,
        stockOnHand: it.stockOnHand,
        stockAvailable: r.status === "Approved" || r.status === "Released" ? true : it.stockOnHand == null ? undefined : it.stockOnHand >= it.qtyRequested,
      })),
      requestedBy: r.requestedBy,
      requestedByDesignation: r.requestedByDesignation,
      approvedBy: r.approvedBy,
      approvedByDesignation: r.approvedByDesignation,
      // Preserve issuance metadata separately from physical release.
      issuedBy: r.risIssuedByName ?? (r.status === "Released" ? r.issuedBy : undefined),
      issuedByDesignation: r.risIssuedByDesignation ?? (r.status === "Released" ? r.issuedByDesignation : undefined),
      issuedOn: r.risIssuedAt ?? (r.status === "Released" ? r.releasedAt : undefined),
      // Received by is signed by hand at the counter — never prefilled.
      receivedBy: r.requestedBy,
      receivedByDesignation: r.requestedByDesignation,
      approvedOn: r.status === "Rejected" ? r.rejectedAt : r.approvedAt,
      remarks: r.remarks,
    });
}


  // Scanning a requester's printed claim slip QR (see RisDocumentModal's
  // print output) — looked up against the full, live risRecords list (not
  // just filteredHistory) so an officer scanning a slip while a status
  // filter is applied still gets a real match. Matching by number is only
  // the lookup key; the actual verification is opening this modal and
  // seeing the record's real current status, requester, and items instead
  // of trusting what's printed on paper.
  function handleScanDetect(code: string): string | undefined {
    const match = officerRisRecords.find((r) => r.risNo === code);
    if (!match) return `No RIS found for number "${code}".`;
    setScanOpen(false);
    setStage(stageOf(match));
    setSearch("");
    setDepartmentFilter("");
    setMonthFilter("");
    setYearFilter("");
    setDateBasis("needed");
    openDocument(match, { verified: true });
  }

  const approvalValidationMessage = approvalDialogRecords
    ? getApprovalValidationError(approvalDialogRecords, approvalValues)
    : "";
  const approvalStockSummary = (() => {
    if (!approvalDialogRecords) return [];
    const summary = new Map<number, { itemName: string; unit: string; available: number; proposed: number }>();
    for (const record of approvalDialogRecords) {
      for (const item of record.items) {
        const requested = item.qtyOriginallyRequested ?? item.qtyRequested;
        const proposed = Number(approvalValues[item.releaseItemId] ?? requested);
        const existing = summary.get(item.itemId);
        if (existing) {
          existing.proposed += Number.isSafeInteger(proposed) ? proposed : 0;
          existing.available = Math.max(existing.available, item.stockOnHand);
        } else {
          summary.set(item.itemId, {
            itemName: item.itemName,
            unit: item.unit ?? "unit(s)",
            available: item.stockOnHand,
            proposed: Number.isSafeInteger(proposed) ? proposed : 0,
          });
        }
      }
    }
    return Array.from(summary.entries())
      .map(([itemId, item]) => ({ itemId, ...item }))
      .sort((a, b) => a.itemName.localeCompare(b.itemName));
  })();

  return (
    <>
    <div className="flex flex-col gap-4">
      <header className="no-print flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-extrabold tracking-tight text-foreground">Requisition and Issue Slip (RIS)</h1><p className="mt-1 text-xs text-muted">Review requests, allocate quantities, create RIS records, issue and release supplies to departments.</p></div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setScanOpen(true)}><ScanLine size={15}/> Scan to Verify</Button>
          {canProcess && <Button onClick={() => { setViewingRis(null); setFormError(""); setShowNew(true); router.refresh(); }}><Plus size={15}/> New RIS</Button>}
        </div>
      </header>
      {notice && <p role="status" className="no-print rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs text-ok-text">{notice}</p>}
      <div className="no-print grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stages.map(({key,label,description,icon: Icon}) => <button type="button" key={key} onClick={() => setStage(key)} aria-pressed={stage === key} className={`rounded-xl border bg-surface p-4 text-left transition-colors ${stage === key ? "border-navy-border ring-1 ring-navy-border" : "border-border-soft hover:bg-background"}`}><div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted">{label}<Icon size={17}/></div><div className="my-2 text-2xl font-extrabold text-foreground">{counts[key]}</div><p className="text-[11px] text-muted-2">{description}</p></button>)}
      </div>
      {viewingRis && <div className="mx-auto w-full max-w-5xl">
        {risScanVerified && <p role="status" className="no-print mb-2 rounded-lg border border-border-soft bg-surface p-3 text-xs">QR matched a current RIS record. Verify the claimant and use the appropriate workflow action in the register below. A scan alone does not authorize release.</p>}
        <RisDocumentPanel record={viewingRis} onClose={() => setViewingRis(null)} letterhead={letterhead}/>
      </div>}
      <Modal
        open={showNew && canProcess}
        onClose={() => { if (!isPending && !isSavingDraft) setShowNew(false); }}
        title="Create New RIS"
        widthClassName="max-w-6xl"
      >
        <div className="flex flex-col gap-4">
          <p className="-mt-2 text-xs text-muted">
            Prepare a Requisition and Issue Slip using the current inventory balances. Requested quantities cannot exceed the displayed on-hand balance.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Date needed">
              <input
                type="date"
                value={releaseDate}
                min={today}
                onChange={(event) => setReleaseDate(event.target.value)}
                className="input"
              />
              {releaseDateInPast && (
                <span className="text-[11px] font-medium text-critical-text">This date is in the past.</span>
              )}
            </Field>
            <Field label="Requested by (department)">
              <select
                value={department}
                onChange={(event) => setDepartment(event.target.value)}
                className="input"
                disabled={departmentNames.length === 0}
              >
                {departmentNames.length === 0 ? (
                  <option value="">No active departments available</option>
                ) : (
                  departmentNames.map((name) => <option key={name} value={name}>{name}</option>)
                )}
              </select>
              {departmentNames.length === 0 && (
                <span className="text-[11px] font-medium text-critical-text">
                  Activate a department in System Settings before creating a new RIS.
                </span>
              )}
            </Field>
            <Field label="SCIO">
              <input
                value={scio}
                onChange={(event) => setScio(event.target.value)}
                placeholder="e.g. Main Campus"
                className="input placeholder:text-muted-2"
              />
            </Field>
          </div>

          <Field label="Purpose">
            <textarea
              rows={2}
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              placeholder="State the purpose of this request..."
              className="input h-auto resize-y py-2"
            />
          </Field>

          <section className="flex flex-col gap-3 border-t border-border-soft pt-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-foreground">Available Inventory Items</h3>
                <p className="mt-1 text-[11px] text-muted">Check the current on-hand balance before adding each item to this RIS.</p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <label className="relative min-w-0 flex-1 sm:w-64">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-2" />
                  <input
                    value={inventorySearch}
                    onChange={(event) => setInventorySearch(event.target.value)}
                    placeholder="Search item, code, description..."
                    aria-label="Search inventory items"
                    className="input pl-9"
                  />
                </label>
                <FilterPopover
                  fields={[
                    {
                      key: "category",
                      label: "Inventory category",
                      type: "select",
                      options: [
                        { value: "All Categories", label: "All categories" },
                        ...categories.map((value) => ({ value, label: value })),
                      ],
                    },
                  ]}
                  values={{ category: pendingCategory }}
                  defaults={{ category: "All Categories" }}
                  onApply={(next) => setPendingCategory(next.category)}
                  description="Filter the available inventory list by category."
                />
              </div>
            </div>

            <div className="max-h-[300px] overflow-auto rounded-lg border border-border-soft">
              <table className="w-full min-w-[790px] text-left text-xs">
                <thead className="sticky top-0 z-10 bg-background text-[10px] uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-3 py-2.5">Inventory item</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5 text-right">On-hand after request</th>
                    <th className="w-32 px-3 py-2.5">Request quantity</th>
                    <th className="w-24 px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleInventoryItems.map((item) => {
                    const alreadyRequested = lines.find((line) => line.itemName === item.itemName)?.qty ?? 0;
                    const quantityText = itemQtyDrafts[item.itemId] ?? "1";
                    const quantity = Number(quantityText);
                    const hasValidDraftQuantity = Number.isSafeInteger(quantity) && quantity > 0;
                    const remainingForThisRis = Math.max(0, item.onHand - alreadyRequested);
                    const quantityBeingPreviewed = hasValidDraftQuantity && remainingForThisRis > 0 ? quantity : 0;
                    const projectedRemaining = remainingForThisRis - quantityBeingPreviewed;
                    const displayedRemaining = Math.max(0, projectedRemaining);
                    const excessQuantity = Math.max(0, -projectedRemaining);
                    const canAddItem = hasValidDraftQuantity && alreadyRequested + quantity <= item.onHand && item.onHand > 0;
                    const isOutOfStock = item.onHand <= 0;
                    const isFullyAllocated = !isOutOfStock && remainingForThisRis <= 0;
                    return (
                      <tr key={item.itemId} className="border-t border-border-soft align-middle hover:bg-background/70">
                        <td className="px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <ItemPhoto imageUrl={item.imageUrl} alt={item.itemName} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-foreground">{item.itemName}</p>
                              <p className="mt-0.5 text-[10px] text-muted">{item.itemCode}{item.description ? ` · ${item.description}` : ""}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-muted">{item.category || "Uncategorized"}</td>
                        <td className="px-3 py-2.5 text-right">
                          <div className={`font-bold tabular-nums ${excessQuantity > 0 ? "text-critical-text" : "text-foreground"}`}>
                            {displayedRemaining.toLocaleString("en-PH")} <span className="font-normal text-muted">{item.unit}</span>
                          </div>
                          <p className="mt-0.5 text-[10px] text-muted">
                            Actual on-hand: {item.onHand.toLocaleString("en-PH")} {item.unit}
                          </p>
                          {alreadyRequested > 0 && (
                            <p className="mt-0.5 text-[10px] text-muted">
                              Already added: {alreadyRequested} {item.unit}
                            </p>
                          )}
                          {isOutOfStock ? (
                            <Badge tone={stockStatusTone(item.status)} className="mt-1 !px-2 !py-0.5">Out of stock</Badge>
                          ) : isFullyAllocated ? (
                            <Badge tone="low" className="mt-1 !px-2 !py-0.5">Already allocated</Badge>
                          ) : excessQuantity > 0 ? (
                            <p className="mt-1 text-[10px] font-semibold text-critical-text">
                              Exceeds available by {excessQuantity} {item.unit}
                            </p>
                          ) : hasValidDraftQuantity ? (
                            <p className="mt-1 text-[10px] font-medium text-emerald-700">
                              Remaining after this request
                            </p>
                          ) : (
                            <Badge tone={stockStatusTone(item.status)} className="mt-1 !px-2 !py-0.5">
                              {item.status === "OK" ? "Available" : item.status}
                            </Badge>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={quantityText}
                            onChange={(event) => {
                              const nextValue = event.target.value;
                              // Quantities are countable units: reject decimals, signs, and other characters.
                              if (/^\d*$/.test(nextValue)) {
                                setItemQtyDrafts((prev) => ({ ...prev, [item.itemId]: nextValue }));
                              }
                            }}
                            disabled={item.onHand <= 0 || remainingForThisRis <= 0}
                            aria-label={`Request quantity for ${item.itemName}`}
                            className="input !h-9 !py-1.5 text-right tabular-nums disabled:opacity-50"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            className="!h-8 !px-2.5 !text-[11px]"
                            disabled={!canAddItem}
                            onClick={() => addLine(item)}
                          >
                            <Plus size={13}/> Add
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleInventoryItems.length === 0 && (
                    <tr><td colSpan={5} className="px-3 py-8 text-center text-muted">No inventory items match your search or category.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="flex flex-col gap-2 border-t border-border-soft pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-foreground">Selected RIS Items</h3>
              <Badge tone="navy">{lines.length} item line(s) · {lines.reduce((sum, line) => sum + line.qty, 0)} total unit(s)</Badge>
            </div>
            {lines.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-soft bg-background px-4 py-8 text-center text-xs text-muted">
                No items added yet. Select items from the inventory table above.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border-soft">
                <table className="w-full min-w-[650px] text-left text-xs">
                  <thead className="bg-background text-[10px] uppercase tracking-wide text-muted">
                    <tr>
                      <th className="px-3 py-2.5">Item</th>
                      <th className="px-3 py-2.5 text-right">On-hand / Remaining</th>
                      <th className="px-3 py-2.5">Requested quantity</th>
                      <th className="px-3 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, index) => {
                      const inventoryItem = inventoryItems.find((item) => item.itemName === line.itemName);
                      const currentOnHand = inventoryItem?.onHand ?? line.stock;
                      const remainingAfterThisRis = Math.max(0, currentOnHand - line.qty);
                      const unit = inventoryItem?.unit ?? "";
                      return (
                        <tr key={line.itemName} className="border-t border-border-soft">
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <ItemPhoto imageUrl={inventoryItem?.imageUrl ?? null} alt={line.itemName} size="sm" />
                              <div>
                                <p className="font-semibold text-foreground">{line.itemName}</p>
                                {inventoryItem?.itemCode && <p className="text-[10px] text-muted">{inventoryItem.itemCode}</p>}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="font-bold tabular-nums text-foreground">
                              {remainingAfterThisRis.toLocaleString("en-PH")} <span className="font-normal text-muted">{unit}</span>
                            </div>
                            <p className="mt-0.5 text-[10px] text-muted">
                              Before request: {currentOnHand.toLocaleString("en-PH")} {unit}
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <button type="button" onClick={() => stepLine(index, -1)} aria-label={`Decrease quantity of ${line.itemName}`} className="flex size-7 items-center justify-center rounded border border-neutral-300 hover:bg-neutral-100"><Minus size={13}/></button>
                              <span className="min-w-8 text-center font-bold tabular-nums">{line.qty}</span>
                              <button type="button" onClick={() => stepLine(index, 1)} disabled={line.qty >= currentOnHand} aria-label={`Increase quantity of ${line.itemName}`} className="flex size-7 items-center justify-center rounded border border-neutral-300 hover:bg-neutral-100 disabled:opacity-40"><Plus size={13}/></button>
                              <span className="text-muted">{unit}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button type="button" onClick={() => removeLine(index)} aria-label={`Remove ${line.itemName}`} className="inline-flex size-8 items-center justify-center rounded-md text-critical-text hover:bg-critical-bg"><Trash2 size={14}/></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {formError && (
            <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-[12px] font-medium text-critical-text">{formError}</p>
          )}

          <ModalFooter>
            <Button variant="outline" onClick={() => setShowNew(false)} disabled={isPending || isSavingDraft}>Cancel</Button>
            <Button variant="outline" onClick={saveDraft} disabled={isSavingDraft || isPending}>
              {isSavingDraft ? "Saving..." : "Save Draft"}
            </Button>
            <Button variant="dark" onClick={submitForApproval} disabled={isPending || isSavingDraft || releaseDateInPast || lines.length === 0}>
              {isPending ? "Submitting..." : "Submit for Approval"}
            </Button>
          </ModalFooter>
        </div>
      </Modal>

      <Card className="no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft">
          <nav aria-label="RIS workflow stages" className="flex flex-wrap gap-1 sm:gap-3">
            {stages.map((s) => <button type="button" key={s.key} aria-current={stage === s.key ? "page" : undefined} onClick={() => setStage(s.key)} className={`border-b-2 px-3 py-3 text-xs font-bold ${stage === s.key ? "border-navy-text text-navy-text" : "border-transparent text-muted hover:text-foreground"}`}>{s.label} <span className="ml-1 rounded-full bg-background px-2 py-0.5 text-[10px]">{counts[s.key]}</span></button>)}
          </nav>
          <Button variant="ghost" aria-pressed={stage === "archive"} onClick={() => setStage("archive")}>Drafts &amp; Rejected ({counts.archive})</Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-sm font-bold text-foreground">{stage === "archive" ? "Drafts & Rejected" : `${stages.find((s) => s.key === stage)?.label} RIS`}</h2><p className="mt-1 text-[11px] text-muted">{filteredHistory.length} matching record(s)</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] flex-1"><Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"/><input aria-label="Search RIS" className="input !pl-9" placeholder="Search RIS, requester, item..." value={search} onChange={(e) => setSearch(e.target.value)}/></label>
            <FilterPopover
              fields={[
                {
                  key: "department",
                  label: "Department",
                  type: "select",
                  options: [{ value: "", label: "All departments" }, ...departmentNames.map((value) => ({ value, label: value }))],
                },
                {
                  key: "month",
                  label: "Month",
                  type: "select",
                  options: [{ value: "", label: "All months" }, ...RIS_MONTHS.map((label, index) => ({ value: String(index + 1).padStart(2, "0"), label }))],
                },
                {
                  key: "year",
                  label: "Year",
                  type: "select",
                  options: [{ value: "", label: "All years" }, ...yearOptions.map((value) => ({ value, label: value }))],
                },
                {
                  key: "dateBasis",
                  label: "Filter by date",
                  type: "select",
                  options: [{ value: "needed", label: "Date needed" }, { value: "finalized", label: "Finalized date (completed / closed RIS)" }],
                },
              ]}
              values={{ department: departmentFilter, month: monthFilter, year: yearFilter, dateBasis }}
              defaults={{ department: "", month: "", year: "", dateBasis: "needed" }}
              onApply={(next) => {
                setDepartmentFilter(next.department ?? "");
                setMonthFilter(next.month ?? "");
                setYearFilter(next.year ?? "");
                setDateBasis(next.dateBasis === "finalized" ? "finalized" : "needed");
              }}
              description="Filter by department, month and year. Finalized date refers to completed or closed RIS records, not individual partial handovers."
            />
            <Button variant="outline" onClick={printHistory}><Printer size={14}/> Print</Button>
            <Button variant="outline" onClick={exportHistoryCsv}><Download size={14}/> Export</Button>
          </div>
        </div>
        {(monthFilter || yearFilter) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-background px-3 py-2 text-xs text-muted">
            <span><strong>Period:</strong> {periodLabel} · {dateBasisLabel}</span>
            <Button variant="ghost" className="!h-7 !text-[11px]" onClick={() => { setMonthFilter(""); setYearFilter(""); setDateBasis("needed"); }}>Clear period</Button>
          </div>
        )}
        {printError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs text-critical-text">{printError}</p>}
        {canBulkAct && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-soft bg-background px-3 py-2">
            <p className="text-xs text-muted" aria-live="polite">
              <span className="font-bold text-foreground">{selectedCount}</span> selected
              <span className="mx-1">/</span>
              {filteredHistory.length} visible record(s)
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                className="!h-8 !text-[11px]"
                disabled={selectedCount === 0 || isActing}
                onClick={() => setSelectedRisNos([])}
              >
                Clear selection
              </Button>
              <Button
                className="!h-8 !text-[11px]"
                disabled={selectedCount === 0 || isActing}
                onClick={runBulkAction}
              >
                {isActing ? "Processing..." : `${bulkActionLabel} (${selectedCount})`}
              </Button>
            </div>
          </div>
        )}
        <p className="text-[11px] text-muted">{stage === "pending" ? "Select pending requests, set the quantity the Supply Officer can provide for each item, then create the RIS." : stage === "approved" ? "Approved quantities are already reserved from available stock. Mark as issued after preparing the supplies." : stage === "issue" ? "Record actual quantities physically handed over. Keep remaining quantities open for another handover, or formally close the balance with a reason." : stage === "release" ? "Completed handovers and RIS records formally closed with shortfall. Review the release history for item-level details." : "Submit unfinished drafts or review rejected requests."}</p>
        <div className="overflow-x-auto rounded-lg border border-border-soft">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead className="bg-background text-[10px] uppercase tracking-wide text-muted">
              <tr>
                {canBulkAct && (
                  <th scope="col" className="w-24 px-3 py-3 font-bold">
                    <label className="flex cursor-pointer items-center gap-2 normal-case tracking-normal">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={(e) => toggleSelectAll(e.target.checked)}
                        disabled={filteredHistory.length === 0 || isActing}
                        aria-label="Select all RIS records in the current view"
                        className="size-4 cursor-pointer rounded border-border-soft accent-slate-900"
                      />
                      <span>Select all</span>
                    </label>
                  </th>
                )}
                {["RIS number", "Department / Requester", "Date needed", "Items / Qty", "Status", "Action"].map((label) => <th key={label} scope="col" className="px-3 py-3 font-bold">{label}</th>)}
              </tr>
            </thead>
            <tbody>{filteredHistory.map((r) => <tr key={r.risNo} className="border-t border-border-soft align-top hover:bg-background/50">
              {canBulkAct && (
                <td className="px-3 py-3">
                  <input
                    type="checkbox"
                    checked={selectedRisNos.includes(r.risNo)}
                    onChange={(e) => toggleRisSelection(r.risNo, e.target.checked)}
                    disabled={isActing}
                    aria-label={`Select RIS ${r.risNo}`}
                    className="size-4 cursor-pointer rounded border-border-soft accent-slate-900"
                  />
                </td>
              )}
              <td className="px-3 py-3"><button type="button" onClick={() => openDocument(r)} className="font-bold text-foreground hover:underline">{r.risNo}</button>{r.isDepartmentConsolidated && <div className="mt-1 text-[10px] font-semibold text-navy-text">Department consolidated</div>}</td>
              <td className="px-3 py-3"><div className="font-semibold">{r.department}</div><div className="mt-1 text-[11px] text-muted">{r.requestedBy || "—"}</div></td>
              <td className="px-3 py-3 text-muted">{r.date || "—"}</td>
              <td className="px-3 py-3">
                <span>{r.items.length} line(s)</span>
                <div className="mt-1 text-muted">{r.items.reduce((sum, it) => sum + it.qtyRequested, 0)} total quantity</div>
                {r.status !== "Pending" && r.items.some((it) => (it.qtyOriginallyRequested ?? it.qtyRequested) > it.qtyRequested) && (
                  <div className="mt-1 text-[10px] font-medium text-muted">
                    Approved {r.items.reduce((sum, it) => sum + it.qtyRequested, 0)} / Requested {r.items.reduce((sum, it) => sum + (it.qtyOriginallyRequested ?? it.qtyRequested), 0)}
                  </div>
                )}
              </td>
              <td className="px-3 py-3">
                {stageOf(r) === "issue" ? (
                  <Badge tone={r.risFulfillmentStatus === "partially_released" ? "gold" : "navy"}>
                    {r.risFulfillmentStatus === "partially_released" ? "Partially Released" : "Issued"}
                  </Badge>
                ) : stageOf(r) === "release" && r.risFulfillmentStatus === "closed_with_shortfall" ? (
                  <Badge tone="gold">Closed with Shortfall</Badge>
                ) : (
                  <Badge tone={requestStatusTone(r.status)}>{r.status}</Badge>
                )}
                {r.risIssuedAt && <div className="mt-1 text-[10px] text-muted">Issued: {dateTime(r.risIssuedAt)}<br/>{r.risIssuedByName}</div>}
                {(stageOf(r) === "issue" || stageOf(r) === "release") && (
                  <div className="mt-1 text-[10px] text-muted">
                    Released {r.items.reduce((sum, item) => sum + item.qtyReleased, 0)} / {r.items.reduce((sum, item) => sum + item.qtyRequested, 0)}
                    {r.items.some((item) => item.qtyClosed > 0) && <><br/>Closed shortfall: {r.items.reduce((sum, item) => sum + item.qtyClosed, 0)}</>}
                    {r.status === "Released" && <><br/>Finalized: {dateTime(r.releasedAt)}</>}
                  </div>
                )}
              </td>
              <td className="px-3 py-3"><div className="flex flex-wrap items-center gap-1.5">
                <Button variant="outline" className="!h-8 !px-2 !text-[11px]" onClick={() => openDocument(r)}>View / Print</Button>
                {r.status === "Draft" && canProcess && <><Button className="!h-8 !text-[11px]" disabled={isActing} onClick={() => runAction(r.risNo, () => submitDraftRequest(r.risNo), "pending")}>Submit</Button><Button variant="outline" disabled={isActing} className="!h-8 !text-[11px]" onClick={() => { if (confirm(`Delete draft ${r.risNo}?`)) runAction(r.risNo, () => deleteRelease(r.risNo)); }}><Trash2 size={13}/> Delete</Button></>}
                {r.status === "Pending" && canApprove && <><Button className="!h-8 !text-[11px]" disabled={isActing} onClick={() => openApprovalDialog([r])}>Create RIS</Button><Button variant="outline" className="!h-8 !text-[11px]" disabled={isActing} onClick={() => { const reason = prompt("Reason for rejection:"); if (reason?.trim()) runAction(r.risNo, () => rejectRelease(r.risNo, reason), "archive"); }}>Reject</Button></>}
                {stageOf(r) === "approved" && canProcess && <Button className="!h-8 !text-[11px]" disabled={isActing} onClick={() => { if (confirm(`Mark ${r.risNo} as issued? Confirm that all supplies have been prepared.`)) runAction(r.risNo, () => issueRis(r.risNo), "issue"); }}>Mark as Issued</Button>}
                {stageOf(r) === "issue" && canProcess && <>
                  <Button className="!h-8 !text-[11px]" disabled={isActing || r.items.every((item) => item.qtyRemaining <= 0)} onClick={() => openFulfillmentDialog(r, "physical_release")}>Record Release</Button>
                  <Button variant="outline" className="!h-8 !text-[11px]" disabled={isActing || r.items.every((item) => item.qtyRemaining <= 0)} onClick={() => openFulfillmentDialog(r, "shortfall_closure")}>Close Remaining</Button>
                </>}
                {r.releaseEvents.length > 0 && <Button variant="outline" className="!h-8 !px-2 !text-[11px]" onClick={() => setHistoryTarget(r)}><History size={13}/> History</Button>}
                {(r.status === "Approved" || r.status === "Released") && <Button variant="outline" className="!h-8 !px-2" aria-label={`Claim slip QR for ${r.risNo}`} onClick={() => setQrRis(r)}><QrCode size={14}/></Button>}
              </div>{isActing && actioningRisNo === r.risNo && <p role="status" className="mt-2 text-[11px] text-muted">Processing...</p>}{actionErrors[r.risNo] && <p role="alert" className="mt-2 text-[11px] text-critical-text">{actionErrors[r.risNo]}</p>}</td>
            </tr>)}{filteredHistory.length === 0 && <tr><td colSpan={canBulkAct ? 7 : 6} className="px-3 py-12 text-center"><p className="font-bold">No RIS records in this view</p><p className="mt-1 text-muted">Try another stage or clear your filters.</p></td></tr>}</tbody>
          </table>
        </div>
      </Card>
    </div>

    <Modal
      open={!!approvalDialogRecords}
      onClose={() => { if (!isActing) setApprovalDialogRecords(null); }}
      title="Create RIS — Set Supply Quantities"
      widthClassName="max-w-5xl"
    >
      {approvalDialogRecords && (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border border-border-soft bg-background p-3">
            <p className="text-xs font-semibold text-foreground">Set the quantity the Supply Officer can provide for each requested item.</p>
            <p className="mt-1 text-[11px] leading-5 text-muted">The requested quantity is shown for reference. Only the quantity you enter will be approved and reserved from inventory. The original request quantity will remain saved for reference.</p>
            <p className="mt-1 text-[11px] leading-5 text-muted">All selected requests are processed together. If one request fails validation or stock checking, none of the selected requests will be approved. The existing RIS reference numbers are retained; this does not create duplicate request records.</p>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border-soft">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-background text-[10px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2.5">Item</th>
                  <th className="px-3 py-2.5 text-right">Requested</th>
                  <th className="px-3 py-2.5 text-right">Available stock</th>
                  <th className="w-40 px-3 py-2.5 text-right">Quantity to provide</th>
                  <th className="px-3 py-2.5 text-right">Not approved</th>
                </tr>
              </thead>
              {approvalDialogRecords.map((record) => (
                <tbody key={record.risNo}>
                  <tr className="border-t border-border-soft bg-slate-50">
                    <td colSpan={5} className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-foreground">{record.risNo}</span>
                        <span className="text-[11px] text-muted">{record.department} · {record.requestedBy || "Requester not available"}</span>
                      </div>
                    </td>
                  </tr>
                  {record.items.map((item) => {
                    const requested = item.qtyOriginallyRequested ?? item.qtyRequested;
                    const rawValue = approvalValues[item.releaseItemId] ?? String(requested);
                    const quantity = /^\d+$/.test(rawValue) ? Number(rawValue) : 0;
                    const notApproved = Math.max(0, requested - quantity);
                    return (
                      <tr key={item.releaseItemId} className="border-t border-border-soft align-middle">
                        <td className="px-3 py-3">
                          <p className="font-semibold text-foreground">{item.itemName}</p>
                          {item.unit && <p className="mt-0.5 text-[10px] text-muted">Unit: {item.unit}</p>}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{requested} {item.unit}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{item.stockOnHand} {item.unit}</td>
                        <td className="px-3 py-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={rawValue}
                            onChange={(event) => updateApprovalQuantity(item.releaseItemId, event.target.value)}
                            className="input !h-9 !py-1.5 text-right tabular-nums"
                            aria-label={`Quantity to provide for ${item.itemName} in ${record.risNo}`}
                          />
                          <p className="mt-1 text-right text-[10px] text-muted">Max: {requested} {item.unit}</p>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{notApproved} {item.unit}</td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>

          <div className="rounded-lg border border-border-soft p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-foreground">Combined stock allocation</p>
              <p className="text-[10px] text-muted">Available stock is shared across all selected RIS requests.</p>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {approvalStockSummary.map((item) => (
                <div key={item.itemId} className="flex items-center justify-between gap-3 rounded-md bg-background px-3 py-2 text-[11px]">
                  <span className="min-w-0 truncate font-medium text-foreground">{item.itemName}</span>
                  <span className={`shrink-0 tabular-nums ${item.proposed > item.available ? "font-bold text-critical-text" : "text-muted"}`}>
                    {item.proposed} / {item.available} {item.unit}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {(approvalError || approvalValidationMessage) && (
            <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">
              {approvalError || approvalValidationMessage}
            </p>
          )}

          <ModalFooter>
            <Button variant="outline" disabled={isActing} onClick={() => setApprovalDialogRecords(null)}>Cancel</Button>
            <Button disabled={isActing || !!approvalValidationMessage} onClick={submitApprovalDialog}>
              {isActing ? "Creating..." : `Create RIS (${approvalDialogRecords.length})`}
            </Button>
          </ModalFooter>
        </div>
      )}
    </Modal>

    <Modal
      open={!!fulfillmentDialog}
      onClose={() => { if (!isActing) setFulfillmentDialog(null); }}
      title={fulfillmentDialog?.mode === "physical_release" ? "Record Physical RIS Release" : "Close Remaining RIS Balance"}
      widthClassName="max-w-5xl"
    >
      {fulfillmentDialog && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border-soft bg-background p-3">
            <div>
              <p className="text-sm font-extrabold">{fulfillmentDialog.record.risNo}</p>
              <p className="mt-1 text-xs text-muted">{fulfillmentDialog.record.department} · {fulfillmentDialog.record.requestedBy ?? "Requester not recorded"}</p>
            </div>
            <Badge tone={fulfillmentDialog.mode === "physical_release" ? "navy" : "gold"}>
              {fulfillmentDialog.mode === "physical_release" ? "Physical handover" : "Formal shortfall closure"}
            </Badge>
          </div>

          {fulfillmentDialog.mode === "physical_release" ? (
            <div className="rounded-lg border border-border-soft bg-navy-bg/40 p-3 text-xs text-navy-text">
              Enter only the quantities physically handed to the department today. The approved quantity is already reserved from available stock, so recording a handover does not deduct stock a second time. Any remaining quantity stays open in the Issue tab.
            </div>
          ) : (
            <div className="rounded-lg border border-gold-border bg-gold-bg p-3 text-xs text-gold-text">
              This permanently closes the outstanding quantities. The unfulfilled reserved quantities will be returned to available inventory. A separate reason is required for every item with a remaining balance. Use this only when the balance will no longer be supplied under this RIS.
            </div>
          )}

          <div className="overflow-x-auto rounded-lg border border-border-soft">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-background text-[10px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2.5">Item</th>
                  <th className="px-3 py-2.5 text-right">Approved quantity</th>
                  <th className="px-3 py-2.5 text-right">Previously released</th>
                  <th className="px-3 py-2.5 text-right">Remaining</th>
                  {fulfillmentDialog.mode === "physical_release" && <th className="px-3 py-2.5">Release now</th>}
                  <th className="px-3 py-2.5">{fulfillmentDialog.mode === "physical_release" ? "Reason if incomplete" : "Mandatory closure reason"}</th>
                </tr>
              </thead>
              <tbody>
                {fulfillmentDialog.record.items.filter((item) => item.qtyRemaining > 0).map((item) => {
                  const value = fulfillmentValues[item.releaseItemId] ?? { quantity: "0", reason: "", returnToStock: false };
                  const quantityNow = fulfillmentDialog.mode === "physical_release" && /^\d+$/.test(value.quantity) ? Number(value.quantity) : 0;
                  const remainsAfterThisRelease = Math.max(0, item.qtyRemaining - quantityNow);
                  const reasonRequired = fulfillmentDialog.mode === "shortfall_closure" || remainsAfterThisRelease > 0;
                  return (
                    <tr key={item.releaseItemId} className="border-t border-border-soft align-top">
                      <td className="px-3 py-3">
                        <p className="font-bold text-foreground">{item.itemName}</p>
                        {item.unit && <p className="mt-0.5 text-[10px] text-muted">Unit: {item.unit}</p>}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{item.qtyRequested}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{item.qtyReleased}</td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums">{item.qtyRemaining}</td>
                      {fulfillmentDialog.mode === "physical_release" && (
                        <td className="w-32 px-3 py-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={value.quantity}
                            onChange={(event) => updateFulfillmentValue(item.releaseItemId, "quantity", event.target.value)}
                            className="input !h-9 !py-1.5 text-right tabular-nums"
                            aria-label={`Quantity to release now for ${item.itemName}`}
                          />
                          <p className="mt-1 text-[10px] text-muted">Max: {item.qtyRemaining}</p>
                        </td>
                      )}
                      <td className="min-w-[240px] px-3 py-3">
                        {reasonRequired ? (
                          <div className="flex flex-col gap-2">
                            <textarea
                              rows={2}
                              value={value.reason}
                              onChange={(event) => updateFulfillmentValue(item.releaseItemId, "reason", event.target.value)}
                              className="input h-auto min-h-16 resize-y py-2"
                              placeholder={fulfillmentDialog.mode === "shortfall_closure" ? "Explain why this remaining quantity will not be supplied..." : "e.g. Insufficient stock, item unavailable..."}
                              aria-label={`Shortfall reason for ${item.itemName}`}
                            />
                            {fulfillmentDialog.mode === "shortfall_closure" && (
                              <label className="flex items-start gap-2 text-[10px] font-medium leading-relaxed text-muted">
                                <input
                                  type="checkbox"
                                  checked={value.returnToStock}
                                  onChange={(event) => updateFulfillmentValue(item.releaseItemId, "returnToStock", event.target.checked)}
                                  className="mt-0.5 size-3.5 shrink-0 accent-slate-900"
                                />
                                Return {item.qtyRemaining} unit(s) to available inventory only if physically present in the stockroom.
                              </label>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted">Full remaining quantity will be handed over.</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {fulfillmentDialog.record.items.every((item) => item.qtyRemaining <= 0) && (
                  <tr><td colSpan={fulfillmentDialog.mode === "physical_release" ? 6 : 5} className="px-3 py-8 text-center text-muted">There are no outstanding item quantities.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <Field label="Additional remarks (optional)">
            <textarea
              rows={2}
              value={fulfillmentRemarks}
              onChange={(event) => setFulfillmentRemarks(event.target.value)}
              className="input h-auto resize-y py-2"
              placeholder="Additional notes for this release transaction..."
            />
          </Field>

          {fulfillmentError && (
            <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">
              {fulfillmentError}
            </p>
          )}

          <ModalFooter>
            <Button variant="outline" disabled={isActing} onClick={() => setFulfillmentDialog(null)}>Cancel</Button>
            <Button disabled={isActing} onClick={submitFulfillment}>
              {isActing ? "Processing..." : fulfillmentDialog.mode === "physical_release" ? "Record Physical Release" : "Close Remaining Balance"}
            </Button>
          </ModalFooter>
        </div>
      )}
    </Modal>

    <Modal
      open={!!historyTarget}
      onClose={() => setHistoryTarget(null)}
      title={`RIS Release History${historyTarget ? ` — ${historyTarget.risNo}` : ""}`}
      widthClassName="max-w-4xl"
    >
      {historyTarget && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="rounded-lg border border-border-soft bg-background p-3"><p className="text-[10px] text-muted">Approved / reserved</p><p className="mt-1 text-lg font-extrabold">{historyTarget.items.reduce((sum, item) => sum + item.qtyRequested, 0)}</p></div>
            <div className="rounded-lg border border-border-soft bg-background p-3"><p className="text-[10px] text-muted">Physically released</p><p className="mt-1 text-lg font-extrabold">{historyTarget.items.reduce((sum, item) => sum + item.qtyReleased, 0)}</p></div>
            <div className="rounded-lg border border-border-soft bg-background p-3"><p className="text-[10px] text-muted">Closed shortfall</p><p className="mt-1 text-lg font-extrabold">{historyTarget.items.reduce((sum, item) => sum + item.qtyClosed, 0)}</p></div>
            <div className="rounded-lg border border-border-soft bg-background p-3"><p className="text-[10px] text-muted">Returned to stock</p><p className="mt-1 text-lg font-extrabold">{historyTarget.releaseEvents.reduce((sum, event) => sum + event.items.reduce((itemSum, item) => itemSum + item.quantityReturnedToStock, 0), 0)}</p></div>
            <div className="rounded-lg border border-border-soft bg-background p-3"><p className="text-[10px] text-muted">Remaining</p><p className="mt-1 text-lg font-extrabold">{historyTarget.items.reduce((sum, item) => sum + item.qtyRemaining, 0)}</p></div>
          </div>
          {historyTarget.releaseEvents.length === 0 ? (
            <p className="rounded-lg border border-border-soft bg-background p-6 text-center text-xs text-muted">No partial-release or shortfall-closure transactions have been recorded for this RIS.</p>
          ) : historyTarget.releaseEvents.map((event) => (
            <section key={event.eventId} className="rounded-lg border border-border-soft p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-bold">{event.eventType === "physical_release" ? "Physical handover recorded" : "Remaining balance formally closed"}</p>
                  <p className="mt-1 text-[11px] text-muted">{dateTime(event.eventAt)} · {event.actorName}{event.actorDesignation ? ` (${event.actorDesignation})` : ""}</p>
                </div>
                <Badge tone={event.eventType === "physical_release" ? "navy" : "gold"}>{event.eventType === "physical_release" ? "Physical release" : "Shortfall closure"}</Badge>
              </div>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-xs">
                  <thead className="text-[10px] uppercase text-muted"><tr><th className="py-2">Item</th><th className="py-2 text-right">Released</th><th className="py-2 text-right">Closed</th><th className="py-2 text-right">Returned to stock</th><th className="py-2">Reason</th></tr></thead>
                  <tbody>{event.items.map((item) => <tr key={item.releaseItemId} className="border-t border-border-soft"><td className="py-2 font-medium">{item.itemName}</td><td className="py-2 text-right tabular-nums">{item.quantityReleased}</td><td className="py-2 text-right tabular-nums">{item.quantityClosed}</td><td className="py-2 text-right tabular-nums">{item.quantityReturnedToStock}</td><td className="py-2 text-muted">{item.shortfallReason ?? "—"}</td></tr>)}</tbody>
                </table>
              </div>
              {event.remarks && <p className="mt-2 text-[11px] text-muted">Remarks: {event.remarks}</p>}
            </section>
          ))}
          <ModalFooter>
            <Button variant="outline" onClick={() => setHistoryTarget(null)}>Close</Button>
          </ModalFooter>
        </div>
      )}
    </Modal>

    <QrScannerModal
      open={scanOpen}
      onClose={() => setScanOpen(false)}
      title="Scan Claim Slip"
      instructions="Point the camera at the requester's printed claim slip QR code to pull up and verify their request before releasing items."
      onDetect={handleScanDetect}
    />
    <QrClaimSlipModal
      open={!!qrRis}
      onClose={() => setQrRis(null)}
      risNumber={qrRis?.risNo ?? ""}
      requestedBy={qrRis?.requestedBy}
    />
    </>
  );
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
    <label className={`flex flex-col gap-1.5 text-xs font-semibold text-muted ${className ?? ""}`}>
      {label}
      {children}
    </label>
  );
}
