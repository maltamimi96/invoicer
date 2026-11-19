import { NextRequest, NextResponse } from "next/server";
import { enforceInboundSmsBoundary } from "@/lib/sms/inbound-policy";

/**
 * Inbound SMS is deliberately quarantined until Crown's actual provider
 * contract is confirmed and a provider-specific signature verifier plus exact
 * destination-to-business resolver has passed review. Owner context currently
 * points to TouchSMS; the removed implementation was unsigned and Twilio-shaped,
 * so retaining its parsing or oldest-business fallback would be unsafe.
 */
export async function POST(req: NextRequest) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    rawBody = "";
  }

  const decision = await enforceInboundSmsBoundary(
    rawBody,
    [], // No authenticated inbound SMS adapter is configured or claimed.
    async () => {
      throw new Error("Inbound SMS persistence is unavailable without an authenticated adapter");
    },
  );

  return NextResponse.json(
    {
      accepted: false,
      quarantined: true,
      reason: decision.kind === "quarantine" ? decision.reason : "no_authenticated_adapter",
    },
    {
      status: decision.kind === "quarantine" && decision.reason === "malformed_request" ? 400 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
