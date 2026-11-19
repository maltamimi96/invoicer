import { NextRequest, NextResponse } from "next/server";
import { authenticateApiKey, requireScope } from "@/lib/api-auth";
import { InboundBodyTooLargeError, readBoundedInboundJson } from "@/lib/api/bounded-inbound-json";
import { inboundApiKeyContext, submitApiKeyInboundEnquiry } from "@/lib/lifecycle/inbound-enquiry-adapter";
import { InboundEnquiryAccessError } from "@/lib/lifecycle/inbound-enquiry-command";
import { InboundEnquiryEnvelopeError } from "@/lib/lifecycle/inbound-enquiry-envelope";
import { markPrivateNoStore } from "@/lib/private-response";
import { createAdminClient } from "@/lib/supabase/admin";

const json = (body: unknown, status: number) => markPrivateNoStore(NextResponse.json(body, { status }));

/** Additive event intake. No source binding is created or enabled by this route. */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiKey(request);
    if (!auth) return json({ error: "Unauthorized" }, 401);
    if (!requireScope(auth.scopes, "leads:write")) return json({ error: "Inbound enquiry access denied" }, 403);
    inboundApiKeyContext(auth); // Reject legacy/keyless authority before reading input.
    let input: unknown;
    try {
      input = await readBoundedInboundJson(request);
    } catch (error) {
      if (error instanceof InboundBodyTooLargeError) return json({ error: "Request body is too large" }, 413);
      return json({ error: "Invalid inbound enquiry request" }, 400);
    }
    const receipt = await submitApiKeyInboundEnquiry(auth, input, createAdminClient);
    const status = receipt.outcome === "conflict" ? 409
      : receipt.outcome === "created" && !receipt.replayed ? 201 : 200;
    return json({ receipt }, status);
  } catch (error) {
    if (error instanceof InboundEnquiryAccessError) return json({ error: "Inbound enquiry access denied" }, 403);
    if (error instanceof InboundEnquiryEnvelopeError) return json({ error: "Invalid inbound enquiry request" }, 400);
    return json({ error: "Inbound enquiry command failed" }, 500);
  }
}
