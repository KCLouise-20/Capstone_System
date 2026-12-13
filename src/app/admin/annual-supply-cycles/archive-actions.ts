"use server";

import { createClient } from "@/lib/supabase/server";

export interface ArchivedNeedRow {
  need_id: number;
  item_name: string;
  specifications: string;
  category_name: string | null;
  unit: string;
  requested_quantity: number;
  status: string;
  review_remarks: string | null;
  departments: { dept_name: string } | null;
}
export interface ArchivedPlanRow {
  plan_id: number;
  plan_ref: string | null;
  status: string;
  approval_outcome: string | null;
  purpose: string | null;
  departments: { dept_name: string } | null;
}
export interface ArchivedPlanItemRow {
  plan_item_id: number;
  plan_id: number;
  item_name: string;
  specifications: string;
  category_name: string | null;
  unit: string;
  department_requested_quantity: number;
  available_stock_snapshot: number;
  approved_quantity: number | null;
  review_status: string;
  review_remarks: string | null;
}
export interface ArchivedCycleItems {
  needs: ArchivedNeedRow[];
  plans: ArchivedPlanRow[];
  items: ArchivedPlanItemRow[];
}

type PageResult<T> = { data: T[] | null; error: { message: string } | null; count: number | null };

// Explicit paging avoids the default PostgREST row limit hiding archive records.
async function readAll<T>(read: (from: number, to: number) => PromiseLike<PageResult<T>>): Promise<T[]> {
  const rows: T[] = [];
  const size = 100;
  for (;;) {
    const result = await read(rows.length, rows.length + size - 1);
    if (result.error) throw new Error(result.error.message);
    const page = result.data ?? [];
    rows.push(...page);
    if (result.count !== null && rows.length >= result.count) return rows;
    if (!page.length) {
      if (result.count !== null && rows.length < result.count) throw new Error("Archive changed while loading.");
      return rows;
    }
  }
}

export async function getArchivedCycleItems(cycleId: number): Promise<{ data?: ArchivedCycleItems; error?: string }> {
  if (!Number.isSafeInteger(cycleId) || cycleId <= 0) return { error: "Invalid academic-year cycle." };
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { error: "Sign in again to view the archive." };
  const { data: profile, error: profileError } = await supabase.from("users")
    .select("status, roles(name)").eq("id", user.id)
    .maybeSingle<{ status: string; roles: { name: string } | null }>();
  if (profileError || profile?.status !== "active" || profile.roles?.name !== "Admin") {
    return { error: "Only an active Administrator can view these cycle details." };
  }
  const { data: cycle, error: cycleError } = await supabase.from("annual_supply_cycles")
    .select("cycle_id, status").eq("cycle_id", cycleId)
    .maybeSingle<{ cycle_id: number; status: string }>();
  if (cycleError) return { error: "Unable to verify the archived cycle." };
  if (!cycle || cycle.status !== "closed") return { error: "This cycle is not archived." };

  try {
    const [needs, plans] = await Promise.all([
      readAll<ArchivedNeedRow>((from, to) => supabase.from("annual_supply_needs")
        .select("need_id, item_name, specifications, category_name, unit, requested_quantity, status, review_remarks, departments(dept_name)", { count: "exact" })
        .eq("cycle_id", cycleId).order("need_id").range(from, to).returns<ArchivedNeedRow[]>()),
      readAll<ArchivedPlanRow>((from, to) => supabase.from("department_supply_plans")
        .select("plan_id, plan_ref, status, approval_outcome, purpose, departments(dept_name)", { count: "exact" })
        .eq("cycle_id", cycleId).order("plan_id").range(from, to).returns<ArchivedPlanRow[]>()),
    ]);
    const items: ArchivedPlanItemRow[] = [];
    for (let i = 0; i < plans.length; i += 100) {
      const ids = plans.slice(i, i + 100).map((plan) => plan.plan_id);
      items.push(...await readAll<ArchivedPlanItemRow>((from, to) => supabase.from("department_supply_plan_items")
        .select("plan_item_id, plan_id, item_name, specifications, category_name, unit, department_requested_quantity, available_stock_snapshot, approved_quantity, review_status, review_remarks", { count: "exact" })
        .in("plan_id", ids).order("plan_item_id").range(from, to).returns<ArchivedPlanItemRow[]>()));
    }
    return { data: { needs, plans, items } };
  } catch (error) {
    console.error("Archived cycle read failed", error);
    return { error: "Unable to load archived supply items. Please retry. If the problem persists, verify the archive read policy and database connection." };
  }
}
