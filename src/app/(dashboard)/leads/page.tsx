import { getLeads, getLinkedProspectLeadIds, listLeadTagPresets } from "@/lib/actions/leads";
import { LeadsClient } from "@/components/leads/leads-client";
import Link from "next/link";
import { canReadInboundReviews } from "@/lib/actions/inbound-reviews";
import { listTasks } from "@/lib/actions/tasks";
import { getMembers } from "@/lib/actions/members";
import { getBusiness } from "@/lib/actions/business";
import type { LeadCalendarFollowUp } from "@/lib/leads/calendar-followups";
import { leadDeletionProtectionMessage } from "@/lib/leads/delete";

export default async function LeadsPage() {
  const [leads, protectedLeadIds, tagPresets, reviewsAllowed, taskResult, members, business] = await Promise.all([
    getLeads(),
    getLinkedProspectLeadIds(),
    listLeadTagPresets().catch(() => []),
    canReadInboundReviews(),
    listTasks()
      .then((tasks) => ({ tasks, available: true }))
      .catch(() => ({ tasks: [], available: false })),
    getMembers().catch(() => []),
    getBusiness().catch(() => null),
  ]);
  const memberLabels = new Map(members.map((member) => [member.user_id, member.email]));
  const followUps: LeadCalendarFollowUp[] = taskResult.tasks.flatMap((task) => {
    if (!task.related_lead_id || !task.due_date) return [];
    const assigneeLabel = task.assignee_user_id === business?.user_id
      ? "Owner"
      : memberLabels.get(task.assignee_user_id) ?? "Assigned staff unavailable";
    return [{
      id: task.id,
      title: task.title,
      status: task.status,
      due_date: task.due_date,
      related_lead_id: task.related_lead_id,
      assignee_label: assigneeLabel,
    }];
  });
  const linkedIds = new Set(protectedLeadIds);
  const deletionProtection = Object.fromEntries(leads.flatMap((lead) => {
    const message = leadDeletionProtectionMessage(lead, linkedIds.has(lead.id));
    return message ? [[lead.id, message]] : [];
  }));
  return <>{reviewsAllowed && <div className="mb-4"><Link prefetch={false} href="/inbound-reviews" className="underline">Inbound reviews</Link></div>}
    <LeadsClient
      leads={leads}
      deletionProtection={deletionProtection}
      tagPresets={tagPresets}
      followUps={followUps}
      followUpsAvailable={taskResult.available}
    /></>;
}
