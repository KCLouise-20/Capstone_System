import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUserProfile, getOverallSupplyAnalytics } from "@/lib/supabase/queries";
import { OverallSupplyAnalyticsClient } from "./OverallSupplyAnalyticsClient";

export default async function OverallAnalyticsPage() {
  const profile = await getCurrentUserProfile();

  // This cross-department view is restricted to institutional supply
  // administrators and the Supply Officer. Department Heads retain their
  // department-only analytics on the Dashboard.
  if (!profile || !(profile.role === "Admin" || profile.role === "Supply Officer")) {
    redirect("/dashboard");
  }

  const analytics = await getOverallSupplyAnalytics();

  return (
    <AppShell title="Analytics">
      <OverallSupplyAnalyticsClient data={analytics} />
    </AppShell>
  );
}
