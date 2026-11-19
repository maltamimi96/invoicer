import type { TaskStatus } from "@/lib/actions/tasks";

export type LeadCalendarFollowUp = {
  id: string;
  title: string;
  status: TaskStatus;
  due_date: string;
  related_lead_id: string;
  assignee_label: string;
};

/**
 * Group due-dated follow-ups without parsing their date-only value. Parsing a
 * YYYY-MM-DD string as a Date treats it as UTC and can move it to a different
 * local calendar day in negative UTC offsets.
 */
export function groupFollowUpsByDueDate(
  followUps: LeadCalendarFollowUp[],
  visibleLeadIds: ReadonlySet<string>,
): Map<string, LeadCalendarFollowUp[]> {
  const grouped = new Map<string, LeadCalendarFollowUp[]>();
  for (const followUp of followUps) {
    if (!visibleLeadIds.has(followUp.related_lead_id)) continue;
    grouped.set(followUp.due_date, [...(grouped.get(followUp.due_date) ?? []), followUp]);
  }
  return grouped;
}

export function followUpStatusLabel(status: TaskStatus): string {
  return status === "done" ? "Completed" : status.replaceAll("_", " ");
}
