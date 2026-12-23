export type DispatchStatus =
  | "draft"
  | "assigned"
  | "in_progress"
  | "submitted"
  | "reviewed"
  | "completed"
  | "cancelled";
export type DispatchSnapshot = {
  updated_at: string;
  crew: { id: string; name: string; assigned: boolean }[];
  status: DispatchStatus;
  scheduled_date: string | null;
  property_address: string | null;
};
export const dispatchLabels: Record<DispatchStatus, string> = {
  draft: "Draft",
  assigned: "Assigned",
  in_progress: "In progress",
  submitted: "Submitted",
  reviewed: "Reviewed",
  completed: "Completed",
  cancelled: "Cancelled",
};
const managerTransitions: Record<DispatchStatus, DispatchStatus[]> = {
  draft: ["assigned", "cancelled"],
  assigned: ["draft", "in_progress", "cancelled"],
  in_progress: ["submitted", "cancelled"],
  submitted: ["in_progress", "reviewed", "cancelled"],
  reviewed: ["in_progress", "completed", "cancelled"],
  completed: [],
  cancelled: [],
};
export function dispatchManager(role: string) {
  return role === "owner" || role === "admin";
}
export function dispatchTransitions(
  role: string,
  status: DispatchStatus,
): DispatchStatus[] {
  if (dispatchManager(role)) return [...(managerTransitions[status] || [])];
  if (role === "worker")
    return status === "assigned"
      ? ["in_progress"]
      : status === "in_progress"
        ? ["submitted"]
        : [];
  return [];
}
export function dispatchDate(value: string) {
  return (
    !value ||
    (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value)
  );
}
export function dispatchSaveError(
  snapshot: DispatchSnapshot,
  role: string,
  address: string,
  date: string,
  ids: string[],
): string | null {
  if (!dispatchManager(role))
    return "Only an owner or admin can edit dispatch.";
  if (["completed", "cancelled"].includes(snapshot.status))
    return "This job is closed.";
  if (address.trim().length > 500)
    return "Keep the address under 500 characters.";
  if (!dispatchDate(date)) return "Enter a valid date as YYYY-MM-DD.";
  if (
    ids.length > 50 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !snapshot.crew.some((p) => p.id === id))
  )
    return "Select only the available crew members, up to 50.";
  if (
    (ids.length > 0 || snapshot.status !== "draft") &&
    (!ids.length || !address.trim() || !date)
  )
    return "Crew, address and a scheduled date are required.";
  return null;
}
export function dispatchTransitionError(
  snapshot: DispatchSnapshot,
  role: string,
  next: DispatchStatus,
): string | null {
  if (!dispatchTransitions(role, snapshot.status).includes(next))
    return "This status change is not available.";
  if (
    ["assigned", "in_progress"].includes(next) &&
    (!snapshot.property_address?.trim() ||
      !snapshot.scheduled_date ||
      (dispatchManager(role) && !snapshot.crew.some((p) => p.assigned)))
  )
    return "Set the address, scheduled date and crew before starting or assigning this job.";
  // Worker load intentionally contains no crew roster; RPC rechecks assignment.
  return null;
}
