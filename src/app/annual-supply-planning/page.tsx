import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getAnnualSupplyCycles, getCategories, getCurrentUserProfile, getInventoryItems, getMyAnnualSupplyNeeds, getUnitsOfMeasure } from "@/lib/supabase/queries";
import { AnnualSupplyPlanningClient } from "./AnnualSupplyPlanningClient";
import { todayPh } from "@/lib/datetime";

export default async function AnnualSupplyPlanningPage() {
  const profile = await getCurrentUserProfile();
  if (!profile || !["Faculty / Staff", "Faculty", "Staff"].includes(profile.role)) redirect("/dashboard");

  const [cycles, needs, inventoryItems, categories, units] = await Promise.all([
    getAnnualSupplyCycles(),
    getMyAnnualSupplyNeeds(),
    getInventoryItems(),
    getCategories(),
    getUnitsOfMeasure(),
  ]);
  return (
    <AppShell title="Annual Supply Planning">
      <AnnualSupplyPlanningClient
        cycles={cycles.filter((cycle) => ["open", "department_review", "supply_review"].includes(cycle.status) && (!cycle.submissionDeadline || cycle.submissionDeadline >= todayPh()))}
        needs={needs}
        inventoryItems={inventoryItems}
        categories={categories.filter((category) => category.active).map((category) => category.name)}
        units={units.map((unit) => unit.abbreviation || unit.name)}
        department={profile.department ?? "Unassigned department"}
      />
    </AppShell>
  );
}
