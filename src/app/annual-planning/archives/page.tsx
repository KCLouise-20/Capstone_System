import { AppShell } from "@/components/layout/AppShell";
import { requirePermission } from "@/lib/supabase/guard";
import { getAnnualSupplyPlanArchives } from "@/lib/supabase/queries";
import { AnnualSupplyPlanArchivesClient } from "./AnnualSupplyPlanArchivesClient";

export default async function AnnualSupplyPlanArchivesPage() {
  await requirePermission(["Manage department requests", "Review annual supply plans"]);
  const plans = await getAnnualSupplyPlanArchives();
  return <AppShell title="Annual Supply Plan Archives"><AnnualSupplyPlanArchivesClient plans={plans}/></AppShell>;
}
