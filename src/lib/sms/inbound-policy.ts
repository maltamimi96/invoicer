export interface AuthenticatedInboundSmsMatch {
  /** Future adapter identifier after that adapter has verified its provider signature. */
  adapterId: string;
  provider: string;
  destination: string;
  businessId: string;
  authenticated: true;
}

export type InboundSmsDecision =
  | {
      kind: "quarantine";
      reason:
        | "malformed_request"
        | "no_authenticated_adapter"
        | "malformed_authenticated_match"
        | "ambiguous_provider"
        | "ambiguous_destination";
    }
  | { kind: "accept"; match: AuthenticatedInboundSmsMatch };

/**
 * Provider-neutral ingress policy. A future provider adapter may supply a
 * match only after authenticating its own request contract. This function
 * does not parse or authenticate Twilio, TouchSMS, or any other provider.
 */
export function planInboundSmsIngress(
  rawBody: string,
  authenticatedMatches: readonly unknown[],
): InboundSmsDecision {
  if (!rawBody.trim()) return { kind: "quarantine", reason: "malformed_request" };
  if (authenticatedMatches.length === 0) {
    return { kind: "quarantine", reason: "no_authenticated_adapter" };
  }

  const matches = authenticatedMatches.filter((candidate): candidate is AuthenticatedInboundSmsMatch => {
    if (!candidate || typeof candidate !== "object") return false;
    const value = candidate as Partial<AuthenticatedInboundSmsMatch>;
    return value.authenticated === true
      && typeof value.adapterId === "string" && value.adapterId.trim().length > 0
      && typeof value.provider === "string" && value.provider.trim().length > 0
      && typeof value.destination === "string" && value.destination.trim().length > 0
      && typeof value.businessId === "string" && value.businessId.trim().length > 0;
  });
  if (matches.length !== authenticatedMatches.length) {
    return { kind: "quarantine", reason: "malformed_authenticated_match" };
  }

  const providerKeys = new Set(
    matches.map((match) => `${match.adapterId}\u0000${match.provider}`),
  );
  if (providerKeys.size !== 1) {
    return { kind: "quarantine", reason: "ambiguous_provider" };
  }

  const destinations = new Set(
    matches.map((match) => `${match.destination}\u0000${match.businessId}`),
  );
  if (destinations.size !== 1) {
    return { kind: "quarantine", reason: "ambiguous_destination" };
  }

  return { kind: "accept", match: matches[0] };
}

export async function enforceInboundSmsBoundary(
  rawBody: string,
  authenticatedMatches: readonly unknown[],
  writeAuthenticatedMessage: (match: AuthenticatedInboundSmsMatch) => Promise<void>,
): Promise<InboundSmsDecision> {
  const decision = planInboundSmsIngress(rawBody, authenticatedMatches);
  if (decision.kind === "accept") await writeAuthenticatedMessage(decision.match);
  return decision;
}
