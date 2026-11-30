"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { DeliveryDocumentPanel } from "@/components/reports/DocumentModals";
import { ItemPhoto } from "@/components/inventory/ItemPhoto";
import { recordDelivery } from "@/lib/supabase/mutations";
import type { AnnualSupplyDeliveryOption, DeliveryRecord, InventoryItem } from "@/lib/types";
import type { DocumentLetterhead } from "@/lib/letterhead";

interface DraftLine {
  itemName: string;
  qty: number;
  unitCost: number;
  annualPlanItemId: number | null;
}

function nextDeliveryRef(list: DeliveryRecord[]) {
  const year = new Date().getFullYear();
  const nums = list.map((d) => parseInt(d.refNo.split("-").pop() ?? "0", 10));
  const max = nums.length ? Math.max(...nums) : 0;
  return `DEL-${year}-${String(max + 1).padStart(3, "0")}`;
}

export function DeliveriesClient({
  deliveries,
  inventoryItems,
  receivedByName,
  letterhead,
  annualPlanItems,
}: {
  deliveries: DeliveryRecord[];
  inventoryItems: InventoryItem[];
  receivedByName: string;
  letterhead: DocumentLetterhead;
  annualPlanItems: AnnualSupplyDeliveryOption[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [viewingDelivery, setViewingDelivery] = useState<DeliveryRecord | null>(null);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [pendingItem, setPendingItem] = useState(inventoryItems[0]?.itemName ?? "");
  const [pendingQty, setPendingQty] = useState(1);
  // Keep this as text so an empty field stays empty instead of becoming 0.
  // A delivery line cannot be added until a positive unit cost is entered.
  const [pendingCost, setPendingCost] = useState("");
  const [pendingPlanItemId, setPendingPlanItemId] = useState("");
  // Shown on the Qty field's own label so the unit is visible while
  // picking a quantity, not just after the line's been added below.
  const pendingUnit = inventoryItems.find((i) => i.itemName === pendingItem)?.unit ?? "";
  const pendingItemPhoto = inventoryItems.find((i) => i.itemName === pendingItem)?.imageUrl ?? null;
  const eligibleAnnualPlanItems = annualPlanItems.filter((option) => option.itemName === pendingItem && option.remainingQuantity > 0);
  const [supplier, setSupplier] = useState("");
  const [orNumber, setOrNumber] = useState("");
  const [dateDelivered, setDateDelivered] = useState(
    () => new Date().toISOString().slice(0, 10),
  );
 const [formError, setFormError] = useState("");
  const [filterCategory, setFilterCategory] = useState("All categories");

  // Categories come from the loaded items, so only non-empty ones appear.
  const itemCategories = useMemo(
    () => Array.from(new Set(inventoryItems.map((i) => i.category))).sort(),
    [inventoryItems],
  );

  const filteredItems = useMemo(
    () =>
      filterCategory === "All categories"
        ? inventoryItems
        : inventoryItems.filter((i) => i.category === filterCategory),
    [inventoryItems, filterCategory],
  );

  // Switching category resets the picker to that category's first item,
  // since the previously selected item is no longer in the list.
  function changeCategory(next: string) {
    setFilterCategory(next);
    const first = inventoryItems.find((i) => next === "All categories" || i.category === next);
    setPendingItem(first?.itemName ?? "");
    setPendingPlanItemId("");
  }

  const total = lines.reduce((sum, l) => sum + l.qty * l.unitCost, 0);
  const refNo = nextDeliveryRef(deliveries);

  function addLine() {
    if (!pendingItem) {
      setFormError("Select an inventory item before adding a delivery line.");
      return;
    }
    if (!Number.isInteger(pendingQty) || pendingQty <= 0) {
      setFormError("Delivery quantity must be a whole number greater than zero.");
      return;
    }

    const unitCost = Number(pendingCost);
    if (pendingCost.trim() === "" || !Number.isFinite(unitCost) || unitCost <= 0) {
      setFormError("Enter a unit cost greater than ₱0.00. Zero or blank prices are not allowed.");
      return;
    }

    // Merge into an existing line for the same item rather than pushing a
    // second row — delivery_items has a unique (delivery_id, item_id)
    // constraint, so two rows for one item would fail the insert outright.
    const selectedPlanItemId = pendingPlanItemId ? Number(pendingPlanItemId) : null;
    const existingIndex = lines.findIndex((line) => line.itemName === pendingItem);
    if (existingIndex >= 0 && lines[existingIndex].annualPlanItemId !== selectedPlanItemId) {
      setFormError("This delivery already contains this inventory item linked to a different annual plan line. Record a separate delivery for the other department allocation.");
      return;
    }
    if (existingIndex === -1) {
      setLines((previous) => [...previous, { itemName: pendingItem, qty: pendingQty, unitCost, annualPlanItemId: selectedPlanItemId }]);
    } else {
      setLines((previous) => previous.map((line, index) => index === existingIndex
        ? { ...line, qty: line.qty + pendingQty, unitCost }
        : line));
    }
    setPendingQty(1);
    setPendingCost("");
    setPendingPlanItemId("");
    setFormError("");
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  function saveDelivery() {
    if (!supplier.trim() || lines.length === 0) {
      setFormError("Supplier name and at least one delivery item are required.");
      return;
    }
    if (lines.some((line) => !Number.isFinite(line.unitCost) || line.unitCost <= 0)) {
      setFormError("Every delivery item must have a unit cost greater than ₱0.00.");
      return;
    }

    startTransition(async () => {
      const result = await recordDelivery({
        refNo,
        supplier: supplier.trim(),
        poNumber: orNumber.trim() || undefined,
        date: dateDelivered,
        items: lines,
      });

      if (result.error) {
        setFormError(result.error);
        return;
      }

      setLines([]);
      setSupplier("");
      setOrNumber("");
      setFormError("");
      router.refresh();
    });
  }

  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.4fr_1fr]">
      {viewingDelivery ? (
        <DeliveryDocumentPanel record={viewingDelivery} onClose={() => setViewingDelivery(null)} letterhead={letterhead} />
      ) : (
      <Card className="no-print">
        <CardHeader title="New Delivery Record" />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Delivery ref. no.">
            <input readOnly value={refNo} className="input" />
          </Field>
          <Field label="Date delivered">
            <input
              type="date"
              value={dateDelivered}
              onChange={(e) => setDateDelivered(e.target.value)}
              className="input"
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Supplier">
            <input
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="Supplier name"
              className="input placeholder:text-muted-2"
            />
          </Field>
          <Field label="OR / PO number">
            <input
              value={orNumber}
              onChange={(e) => setOrNumber(e.target.value)}
              placeholder="e.g. OR-00482"
              className="input placeholder:text-muted-2"
            />
          </Field>
        </div>

        <Field label="Received by">
          <input readOnly value={receivedByName} className="input" />
        </Field>

        <div className="mt-1 flex flex-col gap-2.5 border-t border-border-soft pt-3.5">
          <span className="text-xs font-bold text-muted">Delivery items</span>
          <div className="flex flex-wrap items-end gap-2">
            <ItemPhoto imageUrl={pendingItemPhoto} alt={pendingItem || "Selected item"} size="md" />
                        <Field label="Item" className="min-w-[160px] flex-1">
              <select
                value={pendingItem}
                onChange={(e) => { setPendingItem(e.target.value); setPendingPlanItemId(""); }}
                className="input"
              >
                {filteredItems.map((i) => (
                  <option key={i.itemCode} value={i.itemName}>
                    {i.itemName}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Category" className="w-40">
              <select
                value={filterCategory}
                onChange={(e) => changeCategory(e.target.value)}
                className="input"
              >
                <option value="All categories">All categories</option>
                {itemCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={pendingUnit ? `Qty (${pendingUnit})` : "Qty"} className="w-24">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={pendingQty || ""}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "") setPendingQty(0);
                  else if (/^\d+$/.test(value)) setPendingQty(Number(value));
                }}
                className="input"
              />
            </Field>
            <Field label="Unit cost (₱)" className="w-28">
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                inputMode="decimal"
                placeholder="0.00"
                value={pendingCost}
                onChange={(e) => {
                  setPendingCost(e.target.value);
                  setFormError("");
                }}
                aria-label="Unit cost in Philippine pesos; must be greater than zero"
                className="input"
              />
            </Field>
            <Field label="Annual plan link (optional)" className="min-w-[210px] flex-1">
              <select value={pendingPlanItemId} onChange={(e) => setPendingPlanItemId(e.target.value)} className="input">
                <option value="">General delivery / no plan link</option>
                {eligibleAnnualPlanItems.map((option) => (
                  <option key={option.planItemId} value={option.planItemId}>
                    {option.planRef} · {option.department} · remaining {option.remainingQuantity} {option.unit}
                  </option>
                ))}
              </select>
            </Field>
            <button
              onClick={addLine}
              className="mb-0.5 flex size-9.5 shrink-0 items-center justify-center rounded-lg bg-foreground text-white hover:bg-black"
            >
              <Plus size={16} strokeWidth={2} />
            </button>
          </div>

          {lines.length > 0 && (
            <div className="flex flex-col rounded-lg border border-border-soft">
              {lines.map((line, i) => {
                const invItem = inventoryItems.find((it) => it.itemName === line.itemName);
                const unit = invItem?.unit ?? "";
                return (
                <div
                  key={`${line.itemName}-${i}`}
                  className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-[12.5px] ${
                    i !== lines.length - 1 ? "border-b border-border-soft" : ""
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <ItemPhoto imageUrl={invItem?.imageUrl ?? null} alt={line.itemName} size="sm" />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium">{line.itemName}</span>
                      {line.annualPlanItemId && <span className="text-[10px] text-muted-2">Annual plan: {annualPlanItems.find((option) => option.planItemId === line.annualPlanItemId)?.planRef ?? "Linked plan"}</span>}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-muted">
                    <span>{line.qty} {unit}</span>
                    <span>&#8369;{line.unitCost.toLocaleString()}</span>
                    <span className="font-bold text-foreground">
                      &#8369;{(line.qty * line.unitCost).toLocaleString()}
                    </span>
                    <button
                      onClick={() => removeLine(i)}
                      aria-label={`Remove ${line.itemName}`}
                      className="flex size-7 shrink-0 items-center justify-center text-critical-text"
                    >
                      <Trash2 size={13} strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>

        {formError && (
          <p
            role="alert"
            className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-[12px] font-medium text-critical-text"
          >
            {formError}
          </p>
        )}
        <div className="flex items-center justify-between border-t border-border-soft pt-3.5">
          <span className="text-[13px] font-semibold">
            Total: <span className="font-extrabold">&#8369;{total.toLocaleString()}.00</span>
          </span>
          <Button
            variant="dark"
            onClick={saveDelivery}
            disabled={isPending}
            className="disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isPending ? "Saving..." : "Save Delivery"}
          </Button>
        </div>
      </Card>
      )}

      <Card className="no-print">
        <CardHeader title="Recent Deliveries" />
        <div className="flex flex-col">
          {deliveries.map((d, i) => (
            <button
              key={d.refNo}
              onClick={() => setViewingDelivery(d)}
              className={`flex items-center justify-between py-2.5 text-left text-[12.5px] hover:bg-background ${
                d.refNo === viewingDelivery?.refNo ? "bg-background" : ""
              } ${i !== deliveries.length - 1 ? "border-b border-border-soft" : ""}`}
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold">{d.refNo}</span>
                <span className="text-muted-2">{d.supplier}</span>
              </div>
              <div className="flex flex-col items-end gap-0.5">
                <span className="text-muted">{d.date}</span>
                <span className="text-muted-2">{d.itemCount} items</span>
              </div>
            </button>
          ))}
          {deliveries.length === 0 && (
            <p className="py-6 text-center text-[12.5px] text-muted-2">No deliveries recorded yet.</p>
          )}
        </div>
      </Card>
    </div>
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
