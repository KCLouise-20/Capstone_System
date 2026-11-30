import { AppShell } from "@/components/layout/AppShell";
import { requirePermission } from "@/lib/supabase/guard";
import { getDepartmentHeadData } from "@/lib/supabase/queries";
import { DepartmentRequestsClient } from "./DepartmentRequestsClient";

export default async function DepartmentRequestsPage() {
  await requirePermission("Manage department requests");
  const data = await getDepartmentHeadData();

  return (
    <AppShell title="Department Requests">
      <DepartmentRequestsClient data={data} />
    </AppShell>
  );
}
