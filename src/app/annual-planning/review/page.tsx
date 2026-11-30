import { AppShell } from "@/components/layout/AppShell";
import { requirePermission } from "@/lib/supabase/guard";
import { getAnnualSupplyPlansForReview } from "@/lib/supabase/queries";
import { AnnualSupplyPlanReviewClient } from "./AnnualSupplyPlanReviewClient";

export default async function AnnualSupplyPlanReviewPage() {
  await requirePermission("Review annual supply plans");
  const plans = await getAnnualSupplyPlansForReview();
  return <AppShell title="Annual Supply Plan Review"><AnnualSupplyPlanReviewClient plans={plans}/></AppShell>;
}
