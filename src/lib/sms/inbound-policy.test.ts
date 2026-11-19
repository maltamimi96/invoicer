import { describe, expect, it, vi } from "vitest";
import {
  enforceInboundSmsBoundary,
  planInboundSmsIngress,
  type AuthenticatedInboundSmsMatch,
} from "./inbound-policy";

const match = (
  overrides: Partial<AuthenticatedInboundSmsMatch> = {},
): AuthenticatedInboundSmsMatch => ({
  adapterId: "reviewed-adapter",
  provider: "reviewed-provider",
  destination: "+61000000000",
  businessId: "business-a",
  authenticated: true,
  ...overrides,
});

describe("inbound SMS quarantine policy", () => {
  it("quarantines malformed input before any write", async () => {
    const write = vi.fn(async () => undefined);
    await expect(enforceInboundSmsBoundary("   ", [], write)).resolves.toEqual({
      kind: "quarantine",
      reason: "malformed_request",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("quarantines unknown or unauthenticated providers before any write", async () => {
    const write = vi.fn(async () => undefined);
    await expect(enforceInboundSmsBoundary("provider-looking payload", [], write)).resolves.toEqual({
      kind: "quarantine",
      reason: "no_authenticated_adapter",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    { ...match(), authenticated: false },
    { ...match(), adapterId: "" },
    { ...match(), provider: " " },
    { ...match(), destination: "" },
    { ...match(), businessId: " " },
    null,
  ])("quarantines malformed authenticated match %# before any write", async (candidate) => {
    const write = vi.fn(async () => undefined);
    await expect(enforceInboundSmsBoundary("message", [candidate], write)).resolves.toEqual({
      kind: "quarantine",
      reason: "malformed_authenticated_match",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("quarantines ambiguous authenticated providers before any write", async () => {
    const write = vi.fn(async () => undefined);
    const matches = [match(), match({ adapterId: "another-adapter", provider: "another-provider" })];
    await expect(enforceInboundSmsBoundary("message", matches, write)).resolves.toEqual({
      kind: "quarantine",
      reason: "ambiguous_provider",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("quarantines ambiguous destination-to-business resolution before any write", async () => {
    const write = vi.fn(async () => undefined);
    const matches = [match(), match({ destination: "+61999999999", businessId: "business-b" })];
    await expect(enforceInboundSmsBoundary("message", matches, write)).resolves.toEqual({
      kind: "quarantine",
      reason: "ambiguous_destination",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("accepts only one already-authenticated exact destination match", () => {
    expect(planInboundSmsIngress("message", [match()])).toEqual({ kind: "accept", match: match() });
  });
});
