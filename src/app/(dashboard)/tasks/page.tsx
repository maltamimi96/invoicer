import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getActiveBizId } from "@/lib/active-business";
import { listTasks } from "@/lib/actions/tasks";
import { KanbanBoard } from "@/components/tasks/kanban-board";
import { PageHeader } from "@/components/layout/page-header";
import { listCustomers } from "@/lib/actions/customers";
import { getLeads } from "@/lib/actions/leads";

type MemberInput = {
  user_id: string | null;
  email: string;
  status: string;
  role: string;
};

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ lead?: string; task?: string }> }) {
  const { lead: requestedLead, task: requestedTask } = await searchParams;
  const leads = await getLeads();
  const initialLeadId = leads.some(l => l.id === requestedLead) ? requestedLead : undefined;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const businessId = await getActiveBizId(sb, user.id);

  const [tasks, rawMembersRes, ownerBizRes, workOrdersRes, customers, contactsRes] = await Promise.all([
    listTasks(),
    sb.from("business_members").select("user_id, email, status, role").eq("business_id", businessId).eq("status", "active"),
    sb.from("businesses").select("user_id, email").eq("id", businessId).single(),
    sb.from("work_orders").select("id, title, customer_id").eq("business_id", businessId).order("created_at", { ascending: false }).limit(100),
    listCustomers(),
    sb.from("contacts").select("id, name, company").eq("business_id", businessId).eq("archived", false).order("name").limit(200),
  ]);

  const ownerBiz = ownerBizRes.data as { user_id: string; email: string } | null;
  const rawMembers = rawMembersRes.data as MemberInput[] | null;

  const members: { user_id: string; email: string; name: string | null; canFollowUp: boolean }[] = [];
  if (ownerBiz?.user_id) {
    members.push({ user_id: ownerBiz.user_id, email: ownerBiz.email ?? "owner", name: "Owner", canFollowUp: true });
  }
  for (const m of rawMembers ?? []) {
    if (!m.user_id || m.user_id === ownerBiz?.user_id) continue;
    members.push({ user_id: m.user_id, email: m.email, name: null, canFollowUp: ["admin", "editor"].includes(m.role) });
  }

  const workOrders = (workOrdersRes.data ?? []) as { id: string; title: string | null }[];
  const customerOptions = customers.slice(0, 200).map(({ id, name, company }) => ({ id, name, company }));
  const contacts = (contactsRes.data ?? []) as { id: string; name: string; company: string | null }[];

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle="Drag cards between columns. Click a card to assign, tag, or link it to a job."
      />
      <KanbanBoard
        initialTasks={tasks}
        members={members}
        workOrders={workOrders}
        customers={customerOptions}
        contacts={contacts}
        leads={leads.map(l => ({ id: l.id, name: l.name }))}
        initialLeadId={initialLeadId}
        initialTaskId={requestedTask}
      />
    </div>
  );
}
