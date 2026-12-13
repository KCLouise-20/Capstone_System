"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";

export interface FilterOption {
  label: string;
  value: string;
}

export type FilterField =
  | {
      type: "select";
      key: string;
      label: string;
      options: FilterOption[];
      fullWidth?: boolean;
    }
  | {
      type: "date";
      key: string;
      label: string;
      minKey?: string;
      maxKey?: string;
      fullWidth?: boolean;
    }
  | {
      type: "date-range";
      label: string;
      fromKey: string;
      toKey: string;
      fullWidth?: boolean;
    };

export type FilterValues = Record<string, string>;

interface FilterPopoverProps {
  fields: FilterField[];
  values: FilterValues;
  defaults: FilterValues;
  onApply: (values: FilterValues) => void;
  title?: string;
  description?: string;
  buttonLabel?: string;
  className?: string;
  disabled?: boolean;
}

export function FilterPopover({
  fields,
  values,
  defaults,
  onApply,
  title = "Filter records",
  description = "Choose the criteria you want to apply.",
  buttonLabel = "Filters",
  className = "",
  disabled = false,
}: FilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterValues>(values);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  const activeCount = useMemo(() => {
    let count = 0;
    for (const field of fields) {
      if (field.type === "date-range") {
        if ((values[field.fromKey] ?? "") !== (defaults[field.fromKey] ?? "") ||
            (values[field.toKey] ?? "") !== (defaults[field.toKey] ?? "")) count += 1;
      } else if ((values[field.key] ?? "") !== (defaults[field.key] ?? "")) {
        count += 1;
      }
    }
    return count;
  }, [fields, values, defaults]);

  const invalidDateRange = fields.some((field) => {
    if (field.type !== "date-range") return false;
    const from = draft[field.fromKey] ?? "";
    const to = draft[field.toKey] ?? "";
    return Boolean(from && to) && from > to;
  });

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function togglePopover() {
    if (disabled) return;
    if (!open) setDraft({ ...values });
    setOpen((current) => !current);
  }

  function updateValue(key: string, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function resetDraft() {
    setDraft({ ...defaults });
  }

  function applyDraft() {
    if (invalidDateRange || disabled) return;
    onApply({ ...draft });
    setOpen(false);
  }

  return (
    <div ref={rootRef} className={`relative inline-flex shrink-0 ${className}`}>
      <button
        type="button"
        onClick={togglePopover}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        className={`inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-text disabled:cursor-not-allowed disabled:opacity-50 ${
          open || activeCount > 0
            ? "border-navy-border bg-navy-bg text-navy-text"
            : "border-border bg-surface text-foreground hover:bg-background"
        }`}
      >
        <SlidersHorizontal size={15} strokeWidth={1.9} aria-hidden="true" />
        {buttonLabel}
        {activeCount > 0 && (
          <span className="flex size-5 items-center justify-center rounded-full bg-navy-text text-[10px] font-bold text-white">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={title}
          className="absolute right-0 top-full z-[60] mt-2 w-[min(92vw,460px)] rounded-2xl border border-border bg-surface p-4 shadow-2xl sm:p-5"
        >
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-foreground">{title}</h3>
              <p className="mt-1 text-xs leading-5 text-muted">{description}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close filters"
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-background hover:text-foreground"
            >
              <X size={16} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((field) => {
              if (field.type === "date-range") {
                return (
                  <div key={`${field.fromKey}-${field.toKey}`} className="sm:col-span-2">
                    <p className="mb-2 text-xs font-semibold text-foreground">{field.label}</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted">
                        From
                        <input
                          type="date"
                          value={draft[field.fromKey] ?? ""}
                          max={draft[field.toKey] || undefined}
                          onChange={(event) => updateValue(field.fromKey, event.target.value)}
                          className="input min-h-10 cursor-pointer"
                        />
                      </label>
                      <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted">
                        To
                        <input
                          type="date"
                          value={draft[field.toKey] ?? ""}
                          min={draft[field.fromKey] || undefined}
                          onChange={(event) => updateValue(field.toKey, event.target.value)}
                          className="input min-h-10 cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>
                );
              }

              if (field.type === "date") {
                return (
                  <label
                    key={field.key}
                    className={`flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted ${field.fullWidth ? "sm:col-span-2" : ""}`}
                  >
                    {field.label}
                    <input
                      type="date"
                      value={draft[field.key] ?? ""}
                      min={field.minKey ? draft[field.minKey] || undefined : undefined}
                      max={field.maxKey ? draft[field.maxKey] || undefined : undefined}
                      onChange={(event) => updateValue(field.key, event.target.value)}
                      className="input min-h-10 cursor-pointer"
                    />
                  </label>
                );
              }

              return (
                <label
                  key={field.key}
                  className={`flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted ${field.fullWidth ? "sm:col-span-2" : ""}`}
                >
                  {field.label}
                  <span className="relative block">
                    <select
                      value={draft[field.key] ?? ""}
                      onChange={(event) => updateValue(field.key, event.target.value)}
                      aria-label={field.label}
                      className="input min-h-10 cursor-pointer appearance-none pr-9"
                    >
                      {field.options.map((option) => (
                        <option key={`${field.key}-${option.value}`} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-2"
                    />
                  </span>
                </label>
              );
            })}
          </div>

          {invalidDateRange && (
            <p role="alert" className="mt-3 rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">
              The start date must be on or before the end date.
            </p>
          )}

          <div className="mt-4 flex items-center justify-end gap-2 border-t border-border-soft pt-3">
            <button
              type="button"
              onClick={resetDraft}
              className="min-h-10 cursor-pointer rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-background"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={applyDraft}
              disabled={invalidDateRange || disabled}
              className="min-h-10 cursor-pointer rounded-lg bg-ok-text px-4 text-sm font-semibold text-white transition-colors hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
