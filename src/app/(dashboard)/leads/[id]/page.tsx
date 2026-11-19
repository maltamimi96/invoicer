import { notFound } from "next/navigation";
import { getLead, getLinkedProspectLeadIds } from "@/lib/actions/leads";
import { LeadDetailClient } from "@/components/leads/lead-detail-client";
import { leadDeletionProtectionMessage } from "@/lib/leads/delete";
import {
  getOnboardingSettings, getOnboardingForms, getOnboardingResponsesForLead, getSecureFieldsAvailable,
} from "@/lib/actions/onboarding";
import { staffFillableFields } from "@/lib/onboarding/staff-fill";
import { getFillablePublicForms, getPublicFormFillsForLead } from "@/lib/actions/public-form-fill";
import { getLeadDocuments } from "@/lib/actions/lead-billing";
import { getBusiness } from "@/lib/actions/business";
import { listTasks } from "@/lib/actions/tasks";
import { FollowUpCompletion } from "@/components/tasks/follow-up-completion";
import Link from "next/link";
import { getMembers } from "@/lib/actions/members";
import type { StaffFillForm } from "@/components/onboarding/staff-onboarding-fill";
import type { LeadOnboardingData } from "@/components/leads/lead-onboarding-card";

/**
 * Forms for a lead — from BOTH form systems, each gated on its own plugin.
 *
 * This used to bail on `!onboardingSettings.enabled`, which took the custom
 * (Form Builder) forms down with it: a business running Form Builder but not
 * Client Onboarding got no forms section on a lead at all, and no clue one
 * existed. The two plugins are independent everywhere else and they are
 * independent here.
 *
 * Never break the page over it: a lead is useful without its forms.
 */
async function loadLeadOnboarding(leadId: string): Promise<LeadOnboardingData | null> {
  try {
    const [onboardingOn, publicForms] = await Promise.all([
      getOnboardingSettings().then((s) => s.enabled).catch(() => false),
      // getFillablePublicForms already returns [] when Form Builder is off.
      getFillablePublicForms().catch(() => []),
    ]);
    if (!onboardingOn && publicForms.length === 0) return null;

    const [forms, responses, publicFills, allowSecureFill] = await Promise.all([
      onboardingOn ? getOnboardingForms() : Promise.resolve([]),
      getOnboardingResponsesForLead(leadId),
      // Custom-form answers live in their own table. Reading only the
      // onboarding one is why a form filled against a lead vanished.
      getPublicFormFillsForLead(leadId).catch(() => []),
      getSecureFieldsAvailable(),
    ]);
    return {
      // NOT filtered to staff-fillable any more: a form that is all uploads
      // has nothing you can type on their behalf, but sending it to them is
      // exactly the right move. The card decides which of the two buttons to
      // offer per form.
      forms: forms
        .filter((f) => f.status !== "archived" && (f.schema?.length ?? 0) > 0)
        .map((f): StaffFillForm => ({ id: f.id, name: f.name, schema: f.schema, kind: "onboarding" }))
        .concat(publicForms.map((f): StaffFillForm => ({ id: f.id, name: f.name, schema: f.schema, kind: "public" }))),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      responses: [...responses, ...(publicFills as any[])]
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
      allowSecureFill,
    };
  } catch {
    return null;
  }
}

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const [lead, protectedLeadIds, onboarding, billing, business] = await Promise.all([
      getLead(id),
      getLinkedProspectLeadIds(),
      loadLeadOnboarding(id),
      // Never break the lead page over its billing panel.
      getLeadDocuments(id).catch(() => null),
      getBusiness().catch(() => null),
    ]);
    const currency = business?.currency ?? "GBP";
    const taskResult = await listTasks().then(tasks => ({ tasks, available: true }))
      .catch(() => ({ tasks: [], available: false }));
    const followUps = taskResult.tasks.filter(task => task.related_lead_id === id)
      .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
    const members = await getMembers().catch(() => []);
    const staffLabel = (userId: string | null) => userId === business?.user_id ? "Owner"
      : members.find(member => member.user_id === userId)?.email ?? "Assigned staff";
    return <>
      <LeadDetailClient lead={lead} deletionBlockReason={leadDeletionProtectionMessage(lead, protectedLeadIds.includes(id))} onboarding={onboarding} billing={billing} currency={currency} />
      <section className="mt-6 rounded-xl border bg-card p-5 space-y-3" aria-label="Scheduled follow-ups">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Scheduled follow-ups</h2>
          <Link className="text-sm underline" href={`/tasks?lead=${id}`}>Schedule follow-up</Link>
        </div>
        <p className="text-xs text-muted-foreground">Internal tasks with a due date and assigned staff. No email or SMS reminder is sent.</p>
        {!taskResult.available ? <p role="status" className="text-sm">Follow-ups could not be loaded. Refresh to retry; your lead is still available.</p> : followUps.length === 0 ? <p className="text-sm">No scheduled follow-ups yet.</p> : followUps.map(task => (
          <div key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
          <Link href={`/tasks?task=${task.id}`}>
            <span className="font-medium">{task.title}</span>
            <span className="block text-xs text-muted-foreground">Due {task.due_date} · {task.status.replaceAll("_", " ")} · {staffLabel(task.assignee_user_id)}</span>
          </Link>
          <FollowUpCompletion task={{ id: task.id, status: task.status }} />
          </div>
        ))}
      </section>
    </>;
  } catch {
    notFound();
  }
}
