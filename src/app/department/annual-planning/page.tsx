import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { requirePermission } from "@/lib/supabase/guard";
import { getDepartmentAnnualSupplyPlanningData } from "@/lib/supabase/queries";
import { DepartmentAnnualPlanningClient } from "./DepartmentAnnualPlanningClient";

export default async function DepartmentAnnualPlanningPage() {
  const profile = await requirePermission("Manage department requests");
  if (profile.role !== "Department Head") redirect("/dashboard");
  const data = await getDepartmentAnnualSupplyPlanningData();
  return (
    <AppShell title="Department Supply Planning">
      <DepartmentAnnualPlanningClient data={data} />
    </AppShell>
  );
}
