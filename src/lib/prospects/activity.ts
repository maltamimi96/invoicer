export type ProspectActivityItem = {
  id: string;
  type: string;
  summary: string;
  created_at: string;
  lead_id: string | null;
};

export function prospectActivityRoleMayRead(role: Role): boolean {
  return role !== "worker";
}

type StoredProspectActivity = {
  id: string;
  type: string;
  summary: string;
  created_at: string;
};

type ProspectLifecycleEvent = {
  id: string;
  event_type: "prospect_promoted";
  lead_id: string | null;
  occurred_at: string;
};

export function mergeProspectActivityTimeline(
  stored: StoredProspectActivity[],
  lifecycle: ProspectLifecycleEvent[],
  limit = 100,
): ProspectActivityItem[] {
  const byId = new Map<string, ProspectActivityItem>();
  for (const activity of stored) {
    const item: ProspectActivityItem = {
      id: `activity:${activity.id}`,
      type: activity.type,
      summary: activity.summary,
      created_at: activity.created_at,
      lead_id: null,
    };
    byId.set(item.id, item);
  }
  for (const event of lifecycle) {
    const item: ProspectActivityItem = {
      id: `lifecycle:${event.id}`,
      type: "converted",
      summary: "Converted to lead",
      created_at: event.occurred_at,
      lead_id: event.lead_id,
    };
    byId.set(item.id, item);
  }
  return [...byId.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchProspectActivityTimeline(db: any, businessId: string, prospectId: string, limit = 100) {
  const [storedResult, lifecycleResult] = await Promise.all([
    db.from("prospect_activities")
      .select("id, type, summary, created_at")
      .eq("business_id", businessId)
      .eq("prospect_id", prospectId)
      .order("created_at", { ascending: false })
      .limit(limit),
    db.from("lifecycle_events")
      .select("id, event_type, lead_id, occurred_at")
      .eq("business_id", businessId)
      .eq("prospect_id", prospectId)
      .eq("event_type", "prospect_promoted")
      .order("occurred_at", { ascending: false })
      .limit(limit),
  ]);
  if (storedResult.error || lifecycleResult.error) {
    throw new Error("Could not load prospect activity. Refresh to retry.");
  }
  return mergeProspectActivityTimeline(
    (storedResult.data ?? []) as StoredProspectActivity[],
    (lifecycleResult.data ?? []) as ProspectLifecycleEvent[],
    limit,
  );
}
import type { Role } from "@/lib/permissions";

