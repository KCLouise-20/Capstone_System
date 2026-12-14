import { createClient } from "@/lib/supabase/server";
import { getRisRecords } from "@/lib/supabase/queries";
import type { RisItemLine, RisRecord } from "@/lib/types";

export type RisFulfillmentEventItem = {
  releaseItemId: number;
  itemName: string;
  quantityReleased: number;
  quantityClosed: number;
  quantityReturnedToStock: number;
  shortfallReason?: string;
};

export type RisFulfillmentEvent = {
  eventId: number;
  eventType: "physical_release" | "shortfall_closure";
  eventAt: string;
  actorName: string;
  actorDesignation?: string;
  remarks?: string;
  items: RisFulfillmentEventItem[];
};

export type RisWorkspaceItem = RisItemLine & {
  releaseItemId: number;
  itemId: number;
  unit?: string;
  qtyReleased: number;
  qtyClosed: number;
  qtyRemaining: number;
  latestShortfallReason?: string;
};

export type RisWorkspaceRecord = Omit<RisRecord, "items"> & {
  releaseId: number;
  items: RisWorkspaceItem[];
  risIssuedAt?: string;
  risIssuedByName?: string;
  risIssuedByDesignation?: string;
  risFulfillmentStatus: "not_started" | "partially_released" | "completed" | "closed_with_shortfall";
  releaseEvents: RisFulfillmentEvent[];
};

type ReleaseItemRow = {
  release_item_id: number;
  item_id: number;
  quantity: number;
  requested_quantity: number | null;
  items: { item_name: string; unit: string | null } | null;
};

type ReleaseMetaRow = {
  release_id: number;
  ris_number: string;
  ris_fulfillment_status: RisWorkspaceRecord["risFulfillmentStatus"] | null;
  release_items: ReleaseItemRow[] | null;
};

type EventItemRow = {
  release_item_id: number;
  quantity_released: number;
  quantity_closed: number;
  quantity_returned_to_stock: number;
  shortfall_reason: string | null;
};

type EventRow = {
  event_id: number;
  release_id: number;
  event_type: "physical_release" | "shortfall_closure";
  event_at: string;
  actor_name: string;
  actor_designation: string | null;
  remarks: string | null;
  ris_fulfillment_event_items: EventItemRow[] | null;
};

type IssueRow = {
  ris_number: string;
  ris_issued_at: string | null;
  ris_issued_by_name: string | null;
  ris_issued_by_designation: string | null;
};

export async function getRisWorkspace(): Promise<RisWorkspaceRecord[]> {
  const records = await getRisRecords();
  if (!records.length) return [];

  const supabase = await createClient();
  const risNumbers = records.map((record) => record.risNo);
  const issueMetadata = new Map<string, IssueRow>();

  for (let i = 0; i < risNumbers.length; i += 100) {
    const { data, error } = await supabase
      .from("releases")
      .select("ris_number, ris_issued_at, ris_issued_by_name, ris_issued_by_designation")
      .in("ris_number", risNumbers.slice(i, i + 100))
      .returns<IssueRow[]>();
    if (error) {
      throw new Error(`Unable to load RIS issuance details: ${error.message}. Verify that the RIS issue workflow migration has been applied.`);
    }
    for (const row of data ?? []) issueMetadata.set(row.ris_number, row);
  }

  const releaseMeta = new Map<string, ReleaseMetaRow>();
  for (let i = 0; i < risNumbers.length; i += 100) {
    const { data, error } = await supabase
      .from("releases")
      .select("release_id, ris_number, ris_fulfillment_status, release_items(release_item_id, item_id, quantity, requested_quantity, items(item_name, unit))")
      .in("ris_number", risNumbers.slice(i, i + 100))
      .returns<ReleaseMetaRow[]>();
    if (error) {
      throw new Error(`Unable to load RIS fulfillment details: ${error.message}. Apply the RIS partial-release migration before deploying this page.`);
    }
    for (const row of data ?? []) releaseMeta.set(row.ris_number, row);
  }

  const releaseIds = Array.from(releaseMeta.values()).map((row) => row.release_id);
  const eventsByRelease = new Map<number, RisFulfillmentEvent[]>();
  const releaseItemNames = new Map<number, string>();

  for (const meta of releaseMeta.values()) {
    const releaseItems = meta.release_items ?? [];
    for (const item of releaseItems) {
      releaseItemNames.set(item.release_item_id, item.items?.item_name ?? "Unknown item");
    }
  }

  for (let i = 0; i < releaseIds.length; i += 100) {
    const { data, error } = await supabase
      .from("ris_fulfillment_events")
      .select("event_id, release_id, event_type, event_at, actor_name, actor_designation, remarks, ris_fulfillment_event_items(release_item_id, quantity_released, quantity_closed, quantity_returned_to_stock, shortfall_reason)")
      .in("release_id", releaseIds.slice(i, i + 100))
      .order("event_at", { ascending: true })
      .returns<EventRow[]>();
    if (error) {
      throw new Error(`Unable to load RIS release history: ${error.message}. Verify the RIS partial-release migration and event-table permissions.`);
    }

    for (const row of data ?? []) {
      const event: RisFulfillmentEvent = {
        eventId: row.event_id,
        eventType: row.event_type,
        eventAt: row.event_at,
        actorName: row.actor_name,
        actorDesignation: row.actor_designation ?? undefined,
        remarks: row.remarks ?? undefined,
        items: (row.ris_fulfillment_event_items ?? []).map((item) => ({
          releaseItemId: item.release_item_id,
          itemName: releaseItemNames.get(item.release_item_id) ?? "Unknown item",
          quantityReleased: Number(item.quantity_released),
          quantityClosed: Number(item.quantity_closed),
          quantityReturnedToStock: Number(item.quantity_returned_to_stock),
          shortfallReason: item.shortfall_reason ?? undefined,
        })),
      };
      const current = eventsByRelease.get(row.release_id) ?? [];
      current.push(event);
      eventsByRelease.set(row.release_id, current);
    }
  }

  return records.map((record) => {
    const meta = releaseMeta.get(record.risNo);
    if (!meta) {
      throw new Error(`RIS ${record.risNo} is missing its database detail row. Refresh and check the releases table.`);
    }

    const events = eventsByRelease.get(meta.release_id) ?? [];
    const status = meta.ris_fulfillment_status ?? (record.status === "Released" ? "completed" : "not_started");
    const isLegacyCompleted = record.status === "Released" && status === "completed" && events.length === 0;
    const eventItems = events.flatMap((event) => event.items.map((item) => ({ ...item, eventType: event.eventType })));
    const items: RisWorkspaceItem[] = (meta.release_items ?? []).map((line) => {
      const baseLine = record.items.find((item) => item.itemName === (line.items?.item_name ?? "Unknown item"));
      const lineEvents = eventItems.filter((eventItem) => eventItem.releaseItemId === line.release_item_id);
      const qtyReleasedFromHistory = lineEvents
        .filter((eventItem) => eventItem.eventType === "physical_release")
        .reduce((sum, eventItem) => sum + eventItem.quantityReleased, 0);
      // Legacy Released RIS records predate item-level fulfillment events.
      // Their old status represented a completed handover, so display the
      // original requested quantity as completed without inventing history rows.
      const qtyReleased = isLegacyCompleted ? Number(line.quantity) : qtyReleasedFromHistory;
      const qtyClosed = lineEvents
        .filter((eventItem) => eventItem.eventType === "shortfall_closure")
        .reduce((sum, eventItem) => sum + eventItem.quantityClosed, 0);
      const latestReason = [...lineEvents].reverse().find((eventItem) => eventItem.shortfallReason)?.shortfallReason;
      const qtyRequested = Number(line.quantity);

      return {
        itemName: line.items?.item_name ?? baseLine?.itemName ?? "Unknown item",
        qtyRequested,
        qtyOriginallyRequested: Number(line.requested_quantity ?? baseLine?.qtyOriginallyRequested ?? line.quantity),
        stockOnHand: baseLine?.stockOnHand ?? 0,
        lowStock: baseLine?.lowStock ?? false,
        releaseItemId: line.release_item_id,
        itemId: line.item_id,
        unit: line.items?.unit ?? undefined,
        qtyReleased,
        qtyClosed,
        qtyRemaining: Math.max(0, qtyRequested - qtyReleased - qtyClosed),
        latestShortfallReason: latestReason,
      };
    });

    const issue = issueMetadata.get(record.risNo);
    return {
      ...record,
      releaseId: meta.release_id,
      items,
      risIssuedAt: issue?.ris_issued_at ?? undefined,
      risIssuedByName: issue?.ris_issued_by_name ?? undefined,
      risIssuedByDesignation: issue?.ris_issued_by_designation ?? undefined,
      risFulfillmentStatus: status,
      releaseEvents: events,
    };
  });
}
