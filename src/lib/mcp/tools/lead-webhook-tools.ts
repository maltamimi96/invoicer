import { z } from "zod";

import { assertScope, text } from "../context";
import { ctxFrom, UUID, type ToolFn } from "./shared";
import {
  readLeadWebhookDeliveries,
  retryLeadWebhookDelivery,
} from "@/lib/lifecycle/lead-webhook-management";

export function registerLeadWebhookTools(tool: ToolFn): void {
  tool("list_lead_webhook_deliveries", "List redacted durable Lead webhook delivery status. Owner or admin only.", {
    destination_id: UUID.optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }, async (args, extra) => {
    const ctx = ctxFrom(extra);
    assertScope(ctx, "settings:read");
    return text(await readLeadWebhookDeliveries(
      ctx.sb, ctx.userId, ctx.businessId, args.destination_id ?? null, args.limit ?? 25,
    ));
  });

  tool("retry_lead_webhook_delivery", "Retry one dead-lettered durable Lead webhook delivery. Owner or admin only; preserves its IDs.", {
    delivery_id: UUID,
    operation_id: UUID,
  }, async (args, extra) => {
    const ctx = ctxFrom(extra);
    assertScope(ctx, "settings:write");
    return text(await retryLeadWebhookDelivery(
      ctx.sb, ctx.userId, ctx.businessId, args.delivery_id, args.operation_id,
    ));
  });
}
