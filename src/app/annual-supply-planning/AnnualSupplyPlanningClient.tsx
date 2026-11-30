"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ClipboardCheck, FilePenLine, Send, X } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { StatCard } from "@/components/ui/StatCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { submitAnnualSupplyNeed, reviseAnnualSupplyNeed } from "@/lib/supabase/mutations";
import type { AnnualSupplyCycle, AnnualSupplyNeed, AnnualSupplyNeedInput, InventoryItem } from "@/lib/types";

const emptyForm = (cycleId: number): AnnualSupplyNeedInput => ({
  cycleId, itemId: null, itemName: "", specifications: "", categoryName: "", unit: "",
  requestedQuantity: 1, intendedUse: "", justification: "", quantityBasis: "",
  expectedUsagePeriod: "Throughout the academic year", priority: "normal", priorityJustification: "",
});

function statusTone(status: AnnualSupplyNeed["status"]) {
  if (status === "endorsed" || status === "included") return "ok" as const;
  if (status === "rejected" || status === "withdrawn") return "critical" as const;
  if (status === "returned") return "gold" as const;
  return "low" as const;
}

function prettyStatus(status: string) {
  return status.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function AnnualSupplyPlanningClient({
  cycles, needs, inventoryItems, categories, units, department,
}: {
  cycles: AnnualSupplyCycle[];
  needs: AnnualSupplyNeed[];
  inventoryItems: InventoryItem[];
  categories: string[];
  units: string[];
  department: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [form, setForm] = useState<AnnualSupplyNeedInput>(() => emptyForm(cycles[0]?.cycleId ?? 0));
  const [selectedCatalogItem, setSelectedCatalogItem] = useState("custom");
  const [editingNeedId, setEditingNeedId] = useState<number | null>(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const currentCycle = cycles[0] ?? null;
  const submittedCount = needs.filter((need) => need.status !== "withdrawn").length;
  const endorsedCount = needs.filter((need) => need.status === "endorsed" || need.status === "included").length;
  const returnedCount = needs.filter((need) => need.status === "returned").length;
  const selectedItem = useMemo(
    () => inventoryItems.find((item) => String(item.itemCode) === selectedCatalogItem) ?? null,
    [inventoryItems, selectedCatalogItem],
  );

  function update<K extends keyof AnnualSupplyNeedInput>(key: K, value: AnnualSupplyNeedInput[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function chooseCatalogItem(value: string) {
    setSelectedCatalogItem(value);
    const item = inventoryItems.find((entry) => entry.itemCode === value);
    if (item) {
      setForm((previous) => ({
        ...previous, itemId: item.itemId,
        itemName: item.itemName, categoryName: item.category, unit: item.unit,
        specifications: item.description ?? previous.specifications,
      }));
    } else {
      setForm((previous) => ({ ...previous, itemId: null, itemName: "", categoryName: "", unit: "" }));
    }
  }

  function beginRevision(need: AnnualSupplyNeed) {
    setEditingNeedId(need.needId);
    setForm({
      cycleId: need.cycleId, itemId: need.itemId, itemName: need.itemName,
      specifications: need.specifications, categoryName: need.categoryName,
      unit: need.unit, requestedQuantity: need.requestedQuantity,
      intendedUse: need.intendedUse, justification: need.justification,
      quantityBasis: need.quantityBasis, expectedUsagePeriod: need.expectedUsagePeriod,
      priority: need.priority, priorityJustification: need.priorityJustification,
    });
    const match = inventoryItems.find((item) => item.itemName === need.itemName);
    setSelectedCatalogItem(match?.itemCode ?? "custom");
    setFormError("");
    setNotice("");
    document.getElementById("annual-supply-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function resetForm() {
    setEditingNeedId(null);
    setForm(emptyForm(currentCycle?.cycleId ?? 0));
    setSelectedCatalogItem("custom");
    setFormError("");
  }

  function save() {
    if (!currentCycle) return;
    if (!form.itemName.trim() || !form.specifications.trim() || !form.unit.trim()) {
      setFormError("Item name, specifications, and unit of measure are required."); return;
    }
    if (!Number.isInteger(form.requestedQuantity) || form.requestedQuantity <= 0) {
      setFormError("Requested quantity must be a whole number greater than zero."); return;
    }
    if (!form.intendedUse.trim() || !form.justification.trim() || !form.quantityBasis.trim() || !form.expectedUsagePeriod.trim()) {
      setFormError("Complete the intended use, justification, quantity basis, and expected usage period."); return;
    }
    if (form.priority !== "normal" && !form.priorityJustification.trim()) {
      setFormError("Explain why this requirement is High or Critical priority."); return;
    }
    setFormError(""); setNotice("");
    startTransition(async () => {
      const result = editingNeedId
        ? await reviseAnnualSupplyNeed(editingNeedId, form)
        : await submitAnnualSupplyNeed(form);
      if (result.error) { setFormError(result.error); return; }
      setNotice(editingNeedId ? "Your revised requirement has been resubmitted to the Department Head." : "Your annual supply requirement has been submitted to the Department Head.");
      resetForm();
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="My Requirements" value={submittedCount} hint="submitted for this and prior cycles" icon={CalendarDays} />
        <StatCard label="Endorsed" value={endorsedCount} hint="endorsed or included in plan" icon={ClipboardCheck} />
        <StatCard label="Returned" value={returnedCount} hint="needs your revision" icon={FilePenLine} />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardHeader title="Annual Supply Needs" />
            <p className="text-xs text-muted-2">Submit justified supply requirements for your department's upcoming academic year.</p>
          </div>
          {currentCycle ? <Badge tone="ok">AY {currentCycle.academicYear} · Submissions open</Badge> : <Badge tone="neutral">No open cycle</Badge>}
        </div>
        {currentCycle ? (
          <div className="rounded-lg border border-border-soft bg-background px-3 py-2 text-xs text-muted-2">
            Department: <strong className="text-foreground">{department}</strong> · Submission deadline: <strong className="text-foreground">{currentCycle.submissionDeadline ?? "Not specified"}</strong>
          </div>
        ) : (
          <p className="rounded-lg border border-border-soft bg-background px-3 py-4 text-sm text-muted-2">There is currently no open academic-year planning cycle. You can still view your previous submissions below.</p>
        )}
      </Card>

      {currentCycle && (
        <Card>
          <div id="annual-supply-form" className="flex items-center justify-between gap-2">
            <CardHeader title={editingNeedId ? "Revise Returned Requirement" : "Submit Annual Requirement"} />
            {editingNeedId && <Button variant="ghost" onClick={resetForm}><X size={14}/> Cancel revision</Button>}
          </div>
          <p className="text-xs text-muted-2">Use an existing inventory item when possible. New item proposals must include clear specifications and a practical justification. A submission is not a purchase guarantee.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Academic year"><input readOnly value={currentCycle.academicYear} className="input" /></Field>
            <Field label="Department"><input readOnly value={department} className="input" /></Field>
            <Field label="Inventory item (optional catalog match)">
              <select value={selectedCatalogItem} onChange={(event) => chooseCatalogItem(event.target.value)} className="input">
                <option value="custom">Propose a new / uncatalogued item</option>
                {inventoryItems.map((item) => <option key={item.itemCode} value={item.itemCode}>{item.itemName} ({item.itemCode})</option>)}
              </select>
            </Field>
            <Field label="Item name"><input value={form.itemName} readOnly={!!selectedItem} onChange={(event) => update("itemName", event.target.value)} placeholder="e.g. A4 Bond Paper" className="input" /></Field>
            <Field label="Category">
              <select value={form.categoryName} onChange={(event) => update("categoryName", event.target.value)} className="input">
                <option value="">Select category</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </Field>
            <Field label="Unit of measure">
              <select value={form.unit} disabled={!!selectedItem} onChange={(event) => update("unit", event.target.value)} className="input">
                <option value="">Select unit</option>{Array.from(new Set([...units, ...inventoryItems.map((item) => item.unit)])).filter(Boolean).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
              </select>
            </Field>
            <Field label="Requested quantity (whole number)"><input type="text" inputMode="numeric" pattern="[0-9]*" value={form.requestedQuantity || ""} onChange={(event) => { const value = event.target.value; if (value === "") update("requestedQuantity", 0); else if (/^\d+$/.test(value)) update("requestedQuantity", Number(value)); }} className="input" /></Field>
            <Field label="Expected usage period"><input value={form.expectedUsagePeriod} onChange={(event) => update("expectedUsagePeriod", event.target.value)} placeholder="e.g. First and second semester" className="input" /></Field>
          </div>
          <Field label="Specifications / description"><textarea rows={2} value={form.specifications} onChange={(event) => update("specifications", event.target.value)} placeholder="Size, type, compatibility, material, or other details" className="input h-auto resize-y py-2" /></Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Intended use"><textarea rows={3} value={form.intendedUse} onChange={(event) => update("intendedUse", event.target.value)} placeholder="Describe the activity or service that will use this supply." className="input h-auto resize-y py-2" /></Field>
            <Field label="Justification"><textarea rows={3} value={form.justification} onChange={(event) => update("justification", event.target.value)} placeholder="Explain why the department needs this item." className="input h-auto resize-y py-2" /></Field>
            <Field label="Quantity basis"><textarea rows={3} value={form.quantityBasis} onChange={(event) => update("quantityBasis", event.target.value)} placeholder="Explain how you estimated the requested quantity." className="input h-auto resize-y py-2" /></Field>
            <div className="flex flex-col gap-3">
              <Field label="Priority">
                <select value={form.priority} onChange={(event) => update("priority", event.target.value as AnnualSupplyNeedInput["priority"])} className="input">
                  <option value="normal">Normal</option><option value="high">High</option><option value="critical">Critical</option>
                </select>
              </Field>
              {form.priority !== "normal" && <Field label="Priority justification (required)"><textarea rows={2} value={form.priorityJustification} onChange={(event) => update("priorityJustification", event.target.value)} placeholder="Explain the operational impact if this item is not available." className="input h-auto resize-y py-2" /></Field>}
            </div>
          </div>
          {formError && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">{formError}</p>}
          {notice && <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs font-medium text-ok-text">{notice}</p>}
          <div className="flex justify-end">
            <Button variant="dark" onClick={save} disabled={isPending || !currentCycle}><Send size={14}/>{isPending ? "Submitting..." : editingNeedId ? "Resubmit Requirement" : "Submit Requirement"}</Button>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="My Submission History" />
        <div className="flex flex-col divide-y divide-border-soft">
          {needs.map((need) => (
            <div key={need.needId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-semibold">{need.itemName} · {need.requestedQuantity} {need.unit}</span>
                  <span className="text-xs text-muted-2">AY {need.academicYear} · {need.createdAt.slice(0, 10)} · {prettyStatus(need.status)}</span>
                </div>
                <div className="flex items-center gap-2"><Badge tone={statusTone(need.status)}>{prettyStatus(need.status)}</Badge>{need.status === "returned" && currentCycle?.cycleId === need.cycleId && <Button variant="outline" className="h-8 px-2.5 text-xs" onClick={() => beginRevision(need)}><FilePenLine size={13}/> Revise</Button>}</div>
              </div>
              <p className="text-xs text-muted">{need.justification}</p>
              {need.reviewRemarks && <p className="rounded-md bg-background px-3 py-2 text-xs text-muted"><strong>Department Head remarks:</strong> {need.reviewRemarks}</p>}
              {need.supplyDecision && <p className="rounded-md bg-background px-3 py-2 text-xs text-muted"><strong>Supply Office decision:</strong> {prettyStatus(need.supplyDecision)}{need.approvedQuantity !== null && need.approvedQuantity !== undefined ? ` · Approved quantity: ${need.approvedQuantity} ${need.unit}` : ""}{need.supplyRemarks ? ` · ${need.supplyRemarks}` : ""}</p>}
            </div>
          ))}
          {needs.length === 0 && <p className="py-6 text-center text-sm text-muted-2">You have not submitted annual supply requirements yet.</p>}
        </div>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-muted">{label}{children}</label>;
}
