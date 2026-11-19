import type { McpContext } from "../context";
import { parseLeadIntakeInput } from "@/lib/leads/intake-input";
import { ingestLegacyLead } from "@/lib/leads/legacy-ingest";

export async function createMcpLead(ctx: McpContext, rawInput: unknown) {
  const input = parseLeadIntakeInput(rawInput, { defaultSource: "manual" });
  const lead = await ingestLegacyLead(ctx.sb, {
    businessId: ctx.businessId,
    userId: ctx.userId,
  }, input);
  return { created: true, lead };
}

export async function executeCreateLeadTool(
  ctx: McpContext,
  rawInput: unknown,
  authorize: () => void,
) {
  authorize();
  return createMcpLead(ctx, rawInput);
}
