import { assertBusinessAction, resolveBusinessRole } from "@/lib/authz/business-action-server";
import type { McpContext } from "@/lib/mcp/context";

/**
 * MCP uses a service-role client, so RLS cannot protect Lead-linked tasks.
 * Resolve the API-key actor's live business role before any linked mutation.
 */
export async function assertMcpLeadTaskWrite(ctx: McpContext): Promise<void> {
  await assertBusinessAction(ctx.sb, ctx.userId, ctx.businessId, "sales_write");
}

export async function mcpMayReadLeadTasks(ctx: McpContext): Promise<boolean> {
  return (await resolveBusinessRole(ctx.sb, ctx.userId, ctx.businessId)) !== "worker";
}

export async function getMcpTaskLeadId(
  ctx: McpContext,
  taskId: string,
): Promise<string | null> {
  const { data, error } = await ctx.sb
    .from("tasks")
    .select("related_lead_id")
    .eq("id", taskId)
    .eq("business_id", ctx.businessId)
    .maybeSingle();
  if (error) throw error;
  return data?.related_lead_id ?? null;
}

export async function assertMcpTaskMutation(
  ctx: McpContext,
  taskId: string,
  proposedLeadId?: string | null,
): Promise<void> {
  const existingLeadId = await getMcpTaskLeadId(ctx, taskId);
  if (existingLeadId || proposedLeadId) await assertMcpLeadTaskWrite(ctx);
}
