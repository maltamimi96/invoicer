import { z } from "zod";
import { submitApiKeyInboundEnquiry } from "@/lib/lifecycle/inbound-enquiry-adapter";
import { InboundEnquiryAccessError } from "@/lib/lifecycle/inbound-enquiry-command";
import { InboundEnquiryEnvelopeError } from "@/lib/lifecycle/inbound-enquiry-envelope";
import { assertScope, errorText, text, type McpContext } from "../context";
import { ctxFrom, type ToolFn } from "./shared";

export async function executeRecordInboundEnquiryTool(ctx: McpContext, envelope: unknown) {
  try { assertScope(ctx, "leads:write"); }
  catch { return errorText("Inbound enquiry access denied"); }
  try {
    const receipt = await submitApiKeyInboundEnquiry({
      businessId: ctx.businessId, userId: ctx.userId, keyId: ctx.keyId,
    }, envelope, () => ctx.sb);
    return { ...text({ receipt }), ...(receipt.outcome === "conflict" ? { isError: true as const } : {}) };
  } catch (error) {
    if (error instanceof InboundEnquiryAccessError) return errorText("Inbound enquiry access denied");
    if (error instanceof InboundEnquiryEnvelopeError) return errorText("Invalid inbound enquiry request");
    // Never forward database detail to the registry's generic error formatter.
    return errorText("Inbound enquiry command failed");
  }
}

export function registerInboundEnquiryTools(tool: ToolFn): void {
  tool("record_inbound_enquiry",
    "Record a source event using this API key's preconfigured source binding. No connection is created or enabled. "
      + "Envelope requires externalEventId and eventClass (sales/non_sales); optional primitive fields: occurredAt, name, email, phone, "
      + "subject, summary, service, suburb, campaignSource, campaignMedium, campaignName, explicitContinuationLeadId. "
      + "Do not supply business, actor, key, source, connection, channel, digest, nested metadata or raw provider data. "
      + "Incomplete/conflicting identity returns reviewRequired without creating a lead. This is separate from manual create_lead.",
    // unknown preserves every nested key, including prototype-shaped input.
    // The shared primitive-field preflight then validates before canonical parsing.
    { envelope: z.unknown() },
    async (args, extra) => {
      let ctx: McpContext;
      try { ctx = ctxFrom(extra); }
      catch { return errorText("Inbound enquiry access denied"); }
      return executeRecordInboundEnquiryTool(ctx, args.envelope);
    });
}
