import { createAcceptedQuoteWorkOrder } from "@/lib/lifecycle/quotes";
import { assertScope, text, type McpContext } from "../context";
import { ctxFrom, UUID, type ToolFn } from "./shared";

export async function executeCreateWorkOrderFromAcceptedQuote(
  ctx: McpContext,
  quoteId: string,
) {
  assertScope(ctx, "quotes:write");
  assertScope(ctx, "work_orders:write");
  const result = await createAcceptedQuoteWorkOrder(ctx.sb, {
    businessId: ctx.businessId,
    quoteId,
    actorUserId: ctx.userId,
  });
  return text({
    created: result.kind === "created",
    quote_id: result.quoteId,
    work_order_id: result.workOrderId,
    work_order_number: result.workOrderNumber,
    lead_id: result.leadId,
    customer_id: result.customerId,
  });
}

export function registerAcceptedQuoteWorkOrderTools(tool: ToolFn): void {
  tool(
    "create_work_order_from_accepted_quote",
    "Create the single unscheduled work order linked to an accepted quote, or return its existing linked work order.",
    { quote_id: UUID },
    async (args, extra) => executeCreateWorkOrderFromAcceptedQuote(ctxFrom(extra), args.quote_id),
  );
}
