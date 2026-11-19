import { z } from "zod";

export const TASK_STATUSES = ["todo", "in_progress", "in_review", "done"] as const;
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
const optionalUuid = z.string().uuid().optional().nullable();
const optionalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable();

const leadFollowupFields = {
  assignee_user_id: optionalUuid,
  due_date: optionalDate,
  related_lead_id: optionalUuid,
};

function requireCompleteLeadFollowup(
  value: { related_lead_id?: string | null; due_date?: string | null; assignee_user_id?: string | null },
  context: z.RefinementCtx,
) {
  if (!value.related_lead_id) return;
  if (!value.due_date) context.addIssue({ code: "custom", path: ["due_date"], message: "Lead follow-ups require a due date" });
  if (!value.assignee_user_id) context.addIssue({ code: "custom", path: ["assignee_user_id"], message: "Lead follow-ups require an assignee" });
}

export const createTaskInputSchema = z.object({
  title: z.string().min(1).max(300),
  description: z.string().max(5000).optional().nullable(),
  status: z.enum(TASK_STATUSES).default("todo"),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  ...leadFollowupFields,
  tags: z.array(z.string().max(40)).max(20).optional(),
  related_work_order_id: optionalUuid,
  related_customer_id: optionalUuid,
  related_contact_id: optionalUuid,
}).superRefine(requireCompleteLeadFollowup);

export const updateTaskInputSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(300).optional(),
  description: z.string().max(5000).nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  ...leadFollowupFields,
  tags: z.array(z.string().max(40)).max(20).optional(),
  related_work_order_id: optionalUuid,
  related_customer_id: optionalUuid,
  related_contact_id: optionalUuid,
}).superRefine(requireCompleteLeadFollowup);
