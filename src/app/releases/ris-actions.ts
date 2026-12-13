"use server";

import { createClient } from "@/lib/supabase/server";
import type { MutationResult } from "@/lib/supabase/mutations";

export type PhysicalReleaseInput = {
  releaseItemId: number;
  quantityReleased: number;
  shortfallReason?: string;
};

export type ShortfallClosureInput = {
  releaseItemId: number;
  reason: string;
  returnToStock: boolean;
};

export type RisFulfillmentResult = {
  event_id: number;
  fulfillment_status: "partially_released" | "completed" | "closed_with_shortfall";
  released_now?: number;
  remaining_quantity?: number;
  quantity_closed?: number;
  quantity_returned_to_stock?: number;
};

export async function issueRis(risNumber: string): Promise<MutationResult> {
  const ref = risNumber.trim();
  if (!ref || ref.toUpperCase().startsWith("REQ-")) {
    return { error: "Select an official RIS, not an individual faculty request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("releases")
    .update({ ris_issued_at: new Date().toISOString() })
    .eq("ris_number", ref)
    .eq("status", "approved")
    .is("ris_issued_at", null)
    .select("ris_number");

  if (error) return { error: error.message };
  if (!data?.length) {
    return { error: "This RIS is not available for issuance. Refresh and check its current status." };
  }
  return {};
}

export async function recordRisPhysicalRelease(
  risNumber: string,
  items: PhysicalReleaseInput[],
  remarks?: string,
): Promise<MutationResult<RisFulfillmentResult>> {
  const ref = risNumber.trim();
  if (!ref || ref.toUpperCase().startsWith("REQ-")) {
    return { error: "Select an official RIS number." };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { error: "There are no outstanding RIS item lines to process." };
  }
  if (items.some((item) => !Number.isSafeInteger(item.releaseItemId) || item.releaseItemId <= 0 || !Number.isSafeInteger(item.quantityReleased) || item.quantityReleased < 0)) {
    return { error: "Enter a valid whole-number quantity for every item." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_ris_physical_release", {
    p_ris_number: ref,
    p_items: items.map((item) => ({
      release_item_id: item.releaseItemId,
      quantity_released: item.quantityReleased,
      shortfall_reason: item.shortfallReason?.trim() || null,
    })),
    p_remarks: remarks?.trim() || null,
  });

  if (error) return { error: error.message };
  return { data: data as RisFulfillmentResult };
}

export async function closeRisRemainingBalance(
  risNumber: string,
  items: ShortfallClosureInput[],
  remarks?: string,
): Promise<MutationResult<RisFulfillmentResult>> {
  const ref = risNumber.trim();
  if (!ref || ref.toUpperCase().startsWith("REQ-")) {
    return { error: "Select an official RIS number." };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { error: "There are no outstanding quantities to close." };
  }
  if (items.some((item) => !Number.isSafeInteger(item.releaseItemId) || item.releaseItemId <= 0 || !item.reason.trim())) {
    return { error: "A reason is required for every outstanding item." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("close_ris_remaining_balance", {
    p_ris_number: ref,
    p_items: items.map((item) => ({
      release_item_id: item.releaseItemId,
      reason: item.reason.trim(),
    })),
    p_remarks: remarks?.trim() || null,
  });

  if (error) return { error: error.message };
  return { data: data as RisFulfillmentResult };
}
