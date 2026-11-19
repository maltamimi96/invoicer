import { describe, expect, it } from "vitest";
import {
  followUpStatusLabel,
  groupFollowUpsByDueDate,
  type LeadCalendarFollowUp,
} from "./calendar-followups";

const followUps: LeadCalendarFollowUp[] = [
  {
    id: "task-a",
    title: "Call Jack",
    status: "todo",
    due_date: "2026-10-23",
    related_lead_id: "lead-a",
    assignee_label: "Owner",
  },
  {
    id: "task-b",
    title: "Confirm measure",
    status: "done",
    due_date: "2026-10-23",
    related_lead_id: "lead-b",
    assignee_label: "sales@example.com",
  },
];

describe("Lead calendar follow-ups", () => {
  it("uses the date-only due value verbatim and keeps all events for the day", () => {
    const grouped = groupFollowUpsByDueDate(followUps, new Set(["lead-a", "lead-b"]));
    expect([...grouped.keys()]).toEqual(["2026-10-23"]);
    expect(grouped.get("2026-10-23")?.map((task) => task.id)).toEqual(["task-a", "task-b"]);
  });

  it("follows the visible Lead filter without mutating the source list", () => {
    const grouped = groupFollowUpsByDueDate(followUps, new Set(["lead-b"]));
    expect(grouped.get("2026-10-23")?.map((task) => task.id)).toEqual(["task-b"]);
    expect(followUps).toHaveLength(2);
  });

  it("labels completed work distinctly", () => {
    expect(followUpStatusLabel("done")).toBe("Completed");
    expect(followUpStatusLabel("in_progress")).toBe("in progress");
  });
});
