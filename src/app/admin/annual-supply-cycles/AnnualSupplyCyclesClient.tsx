"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, ChevronRight, LockKeyhole } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { advanceAnnualSupplyCycle, createAnnualSupplyCycle } from "@/lib/supabase/mutations";
import type { AnnualSupplyCycle, AnnualSupplyCycleStatus } from "@/lib/types";

const nextStage: Partial<Record<AnnualSupplyCycleStatus, AnnualSupplyCycleStatus>> = {
  draft: "open", open: "department_review", department_review: "supply_review",
  supply_review: "finalized", finalized: "closed",
};
const labels: Record<AnnualSupplyCycleStatus, string> = {
  draft: "Draft", open: "Faculty submissions open", department_review: "Department Head review",
  supply_review: "Supply Office review", finalized: "Finalized", closed: "Closed / archived",
};

export function AnnualSupplyCyclesClient({ cycles }: { cycles: AnnualSupplyCycle[] }) {
  const router = useRouter();
  const [isCreating, startCreate] = useTransition();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [academicYear, setAcademicYear] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [deadline, setDeadline] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function createCycle() {
    setError(""); setNotice("");
    startCreate(async () => {
      const result = await createAnnualSupplyCycle({ academicYear, startsOn, endsOn, submissionDeadline: deadline });
      if (result.error) { setError(result.error); return; }
      setAcademicYear(""); setStartsOn(""); setEndsOn(""); setDeadline("");
      setNotice("Academic-year cycle created as Draft. Open it when the submission period is ready."); router.refresh();
    });
  }

  async function advance(cycle: AnnualSupplyCycle) {
    const next = nextStage[cycle.status];
    if (!next) return;
    setBusyId(cycle.cycleId); setError(""); setNotice("");
    const result = await advanceAnnualSupplyCycle(cycle.cycleId, next);
    if (result.error) setError(result.error);
    else { setNotice(`${cycle.academicYear} moved to ${labels[next]}.`); router.refresh(); }
    setBusyId(null);
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <p role="alert" className="rounded-lg border border-critical-border bg-critical-bg px-3 py-2 text-xs font-medium text-critical-text">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs font-medium text-ok-text">{notice}</p>}
      <Card>
        <CardHeader title="Create Academic-Year Cycle"/>
        <p className="text-xs text-muted-2">Create a separate planning record for each academic year. New cycles begin as Draft and must be opened manually before Faculty/Staff can submit requirements.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Academic year (YYYY-YYYY)"><input value={academicYear} onChange={(event) => setAcademicYear(event.target.value)} placeholder="2027-2028" className="input"/></Field>
          <Field label="Submission deadline"><input type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} className="input"/></Field>
          <Field label="Academic year starts"><input type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} className="input"/></Field>
          <Field label="Academic year ends"><input type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} className="input"/></Field>
        </div>
        <div className="flex justify-end"><Button onClick={createCycle} disabled={isCreating}><CalendarPlus size={14}/>{isCreating ? "Creating..." : "Create Planning Cycle"}</Button></div>
      </Card>

      <Card>
        <CardHeader title="Academic-Year Planning History"/>
        <p className="text-xs text-muted-2">Move each cycle through its stages in order. Closing a cycle preserves its records as an archive.</p>
        <div className="flex flex-col divide-y divide-border-soft">
          {cycles.map((cycle) => {
            const next = nextStage[cycle.status];
            return (
              <div key={cycle.cycleId} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-col gap-1"><span className="text-sm font-bold">AY {cycle.academicYear}</span><span className="text-xs text-muted-2">{cycle.startsOn} to {cycle.endsOn} · Deadline: {cycle.submissionDeadline ?? "Not set"}</span><div><Badge tone={cycle.status === "open" ? "ok" : cycle.status === "closed" || cycle.status === "finalized" ? "neutral" : "gold"}>{labels[cycle.status]}</Badge></div></div>
                {next ? <Button variant="outline" className="h-8 px-2.5 text-xs" disabled={busyId === cycle.cycleId} onClick={() => advance(cycle)}>{busyId === cycle.cycleId ? "Updating..." : `Move to ${labels[next]}`}<ChevronRight size={13}/></Button> : <span className="flex items-center gap-1 text-xs text-muted-2"><LockKeyhole size={13}/> Archived</span>}
              </div>
            );
          })}
          {cycles.length === 0 && <p className="py-8 text-center text-sm text-muted-2">No academic-year planning cycles have been created.</p>}
        </div>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-muted">{label}{children}</label>; }
