import { AppShell } from "@/components/layout/AppShell";
import { getSystemSettings, getCategories, getUnitsOfMeasure } from "@/lib/supabase/queries";
import { getDeliveriesWorkspace } from "@/lib/supabase/deliveries-queries";
import { requirePermission } from "@/lib/supabase/guard";
import { resolveLetterhead } from "@/lib/letterhead";
import { DeliveriesClient } from "./DeliveriesClient";

export default async function DeliveriesPage() {
  const profile = await requirePermission("Record deliveries");
  const [workspace, settings, categories, units] = await Promise.all([
    getDeliveriesWorkspace(),
    getSystemSettings(),
    getCategories(),
    getUnitsOfMeasure(),
  ]);

  return (
    <AppShell title="Deliveries">
      <DeliveriesClient
        workspace={workspace}
        receivedByName={profile.fullName}
        letterhead={resolveLetterhead(settings)}
        canManageInventory={profile.role === "Admin" || Boolean(profile.permissions["Manage inventory"])}
        inventoryCategories={categories.filter((category) => category.active).map((category) => category.name)}
        unitsOfMeasure={units.map((unit) => unit.name)}
      />
    </AppShell>
  );
}
