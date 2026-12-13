import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getAnnualSupplyCycles, getCurrentUserProfile } from "@/lib/supabase/queries";
import { AnnualSupplyCyclesClient } from "./AnnualSupplyCyclesClient";

export default async function AnnualSupplyCyclesPage() {
  const profile = await getCurrentUserProfile();
  const canCreate = profile?.role === "Admin";
  const canFinalize = canCreate || profile?.permissions["Review annual supply plans"] === true;
  if (!profile || !canFinalize) redirect("/dashboard");

  const cycles = await getAnnualSupplyCycles();
  return (
    <AppShell title="Academic Year Planning Cycles">
      <AnnualSupplyCyclesClient cycles={cycles} canCreate={canCreate} canFinalize={canFinalize}/>
    </AppShell>
  );
}
