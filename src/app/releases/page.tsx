import { AppShell } from "@/components/layout/AppShell";
import { getInventoryItems, getActiveDepartments, getSystemSettings } from "@/lib/supabase/queries";
import { requirePermission } from "@/lib/supabase/guard";
import { resolveLetterhead } from "@/lib/letterhead";
import { getRisWorkspace } from "./ris-workspace";
import { ReleasesClient } from "./ReleasesClient";

export default async function ReleasesPage() {
  const profile = await requirePermission(["Process RIS", "Approve requests"]);
  const [risRecords, inventoryItems, departments, settings] = await Promise.all([
    getRisWorkspace(),
    getInventoryItems(),
    getActiveDepartments(),
    getSystemSettings(),
  ]);

  // Only active departments can be selected when creating a new RIS.
  const activeDepartmentNames = departments.map((department) => department.name);

  return (
    <AppShell title="Releases (RIS)">
      <ReleasesClient
        risRecords={risRecords}
        inventoryItems={inventoryItems}
        departmentNames={activeDepartmentNames}
        letterhead={resolveLetterhead(settings)}
        settings={settings}
        canProcess={Boolean(profile.permissions["Process RIS"])}
        canApprove={Boolean(profile.permissions["Approve requests"] || profile.permissions["Process RIS"])}
      />
    </AppShell>
  );
}
