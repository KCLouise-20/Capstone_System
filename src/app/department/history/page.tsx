import { AppShell } from "@/components/layout/AppShell";
import { requirePermission } from "@/lib/supabase/guard";
import { getDepartmentHeadData } from "@/lib/supabase/queries";
import { DepartmentConsolidatedHistoryClient } from "./DepartmentConsolidatedHistoryClient";

export default async function DepartmentConsolidatedHistoryPage() {
  await requirePermission("Manage department requests");
  const data = await getDepartmentHeadData();

  return (
    <AppShell title="Consolidated Request History">
      <DepartmentConsolidatedHistoryClient
        department={data.department}
        requests={data.consolidatedRequests}
      />
    </AppShell>
  );
}
