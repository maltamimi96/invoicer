import { describe, expect, it } from "vitest";
import { InboundEnquiryEnvelopeError, parseInboundEnquiryEnvelope } from "./inbound-enquiry-envelope";

describe("inbound enquiry envelope", () => {
  it("normalizes only allowlisted fields and discards provider metadata", () => {
    expect(parseInboundEnquiryEnvelope({
      externalEventId: " event-1 ", eventClass: "sales", name: " Sam ",
      email: " SAM@EXAMPLE.TEST ", phone: "", occurredAt: "2026-09-22T01:02:03+10:00",
      rawProviderBody: { token: "discarded" }, providerMetadata: ["discarded"],
    })).toEqual({
      externalEventId: "event-1", eventClass: "sales", occurredAt: "2026-09-21T15:02:03.000Z",
      name: "Sam", email: "sam@example.test", phone: null, subject: null, summary: null,
      service: null, suburb: null, campaignSource: null, campaignMedium: null, campaignName: null,
      explicitContinuationLeadId: null, identityState: "eligible",
    });
  });

  it.each(["businessId", "business_id", "actorId", "sourceConnectionId", "channel", "digest", "event_digest"])(
    "rejects trusted context smuggling through %s",
    (field) => expect(() => parseInboundEnquiryEnvelope({
      externalEventId: "event-1", eventClass: "sales", name: "Sam", email: "sam@example.test", [field]: "forged",
    })).toThrow(/trusted context/i),
  );

  it("rejects trusted context smuggling nested in discarded metadata", () => {
    expect(() => parseInboundEnquiryEnvelope({
      externalEventId: "event-1", eventClass: "non_sales", raw: { channel: "forged" },
    })).toThrow(/trusted context/i);
  });

  it.each([
    [null, "JSON object"],
    [[], "JSON object"],
    [{ eventClass: "sales" }, "externalEventId is required"],
    [{ externalEventId: "event-1", eventClass: "other" }, "eventClass"],
    [{ externalEventId: "event-1", eventClass: "sales", name: [] }, "name must be"],
    [{ externalEventId: "event-1", eventClass: "sales", occurredAt: "yesterday" }, "ISO timestamp"],
    [{ externalEventId: "event-1", eventClass: "sales", occurredAt: "2026-09-22T01:02:03" }, "ISO timestamp"],
    [{ externalEventId: "event-1", eventClass: "sales", explicitContinuationLeadId: "not-a-uuid" }, "UUID"],
  ])("rejects malformed structure %#", (input, message) => {
    expect(() => parseInboundEnquiryEnvelope(input)).toThrow(message);
  });

  it.each([
    [{ externalEventId: "x".repeat(501), eventClass: "sales" }, "externalEventId is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", name: "x".repeat(201) }, "name is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", email: "x".repeat(321) }, "email is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", phone: "x".repeat(33) }, "phone is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", subject: "x".repeat(201) }, "subject is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", summary: "x".repeat(1_001) }, "summary is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", service: "x".repeat(161) }, "service is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", suburb: "x".repeat(161) }, "suburb is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", campaignSource: "x".repeat(101) }, "campaignSource is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", campaignMedium: "x".repeat(101) }, "campaignMedium is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", campaignName: "x".repeat(161) }, "campaignName is too long"],
    [{ externalEventId: "event-1", eventClass: "sales", ignored: "x".repeat(33_000) }, "Envelope is too large"],
  ])("enforces string and body bounds %#", (input, message) => {
    expect(() => parseInboundEnquiryEnvelope(input)).toThrow(message);
  });

  it.each([
    [{ name: "Sam", email: "sam@example.test" }, "eligible"],
    [{ name: "Sam", phone: "+61400111222" }, "eligible"],
    [{ name: "Sam", email: "sam@example.test", phone: "0400 111 222" }, "eligible"],
    [{ name: "Sam", email: "invalid", phone: "+61400111222" }, "eligible"],
    [{ name: "Sam", phone: "0400 111 222" }, "invalid"],
    [{ name: "Sam", email: "invalid" }, "invalid"],
    [{ name: "Sam" }, "incomplete"],
    [{ email: "sam@example.test" }, "incomplete"],
  ])("classifies sales identity without rejecting review cases %#", (identity, state) => {
    expect(parseInboundEnquiryEnvelope({ externalEventId: "event-1", eventClass: "sales", ...identity }).identityState)
      .toBe(state);
  });

  it("does not require identity for a non-sales tracked event", () => {
    expect(parseInboundEnquiryEnvelope({ externalEventId: "event-1", eventClass: "non_sales" }).identityState)
      .toBe("not_required");
  });

  it("trims an otherwise exact E.164 phone without accepting national formatting", () => {
    const normalized = parseInboundEnquiryEnvelope({
      externalEventId: "event-1", eventClass: "sales", name: "Sam", phone: "  +61400111222  ",
    });
    expect(normalized).toMatchObject({ phone: "+61400111222", identityState: "eligible" });
  });

  it("uses a dedicated validation error", () => {
    expect(() => parseInboundEnquiryEnvelope(null)).toThrow(InboundEnquiryEnvelopeError);
  });
});
