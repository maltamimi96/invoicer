import { describe, expect, it, vi } from "vitest";
import { parseInboundEnquiryEnvelope } from "./inbound-enquiry-envelope";
import { recordInboundEnquiry } from "./inbound-enquiry-command";

const BUSINESS = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const CONNECTION = "33333333-3333-4333-8333-333333333333";
const INBOUND_EVENT = "44444444-4444-4444-8444-444444444444";
const LEAD = "55555555-5555-4555-8555-555555555555";
const LIFECYCLE_EVENT = "66666666-6666-4666-8666-666666666666";
const context = { businessId: BUSINESS, actorId: ACTOR, sourceConnectionId: CONNECTION };
const envelope = parseInboundEnquiryEnvelope({
  externalEventId: "event-1", eventClass: "sales", name: "Sam", email: "sam@example.test",
  subject: "Roof enquiry", campaignSource: "facebook",
});

function fakeRpc(data: unknown, error: unknown = null, reject?: boolean) {
  const single = vi.fn(() => reject
    ? Promise.reject(new Error("private database detail"))
    : Promise.resolve({ data, error }));
  const rpc = vi.fn(() => ({ single }));
  const from = vi.fn();
  return { db: { rpc, from }, rpc, single, from };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    inbound_event_id: INBOUND_EVENT,
    business_id: BUSINESS,
    source_connection_id: CONNECTION,
    outcome: "created",
    lead_id: LEAD,
    lifecycle_event_id: LIFECYCLE_EVENT,
    review_required: false,
    replayed: false,
    ...overrides,
  };
}

describe("recordInboundEnquiry", () => {
  it("calls exactly one RPC with normalized data and no business, channel, digest, identity state or raw body", async () => {
    const fake = fakeRpc(row());
    await expect(recordInboundEnquiry(fake.db, context, envelope)).resolves.toMatchObject({
      inboundEventId: INBOUND_EVENT, businessId: BUSINESS, sourceConnectionId: CONNECTION,
      outcome: "created", leadId: LEAD, replayed: false,
    });
    expect(fake.rpc).toHaveBeenCalledOnce();
    expect(fake.rpc).toHaveBeenCalledWith("record_inbound_enquiry_v1", {
      p_source_connection_id: CONNECTION,
      p_expected_business_id: BUSINESS,
      p_actor_id: ACTOR,
      p_external_event_id: "event-1",
      p_event_class: "sales",
      p_occurred_at: null,
      p_name: "Sam",
      p_email: "sam@example.test",
      p_phone: null,
      p_subject: "Roof enquiry",
      p_summary: null,
      p_service: null,
      p_suburb: null,
      p_campaign_source: "facebook",
      p_campaign_medium: null,
      p_campaign_name: null,
      p_explicit_continuation_lead_id: null,
    });
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each([
    ["created", false, false, LEAD],
    ["continued", false, false, LEAD],
    ["review_required", false, true, null],
    ["non_sales", false, false, null],
    ["conflict", false, true, null],
  ])("accepts the PII-free %s receipt", async (outcome, replayed, reviewRequired, leadId) => {
    const lifecycleEventId = LIFECYCLE_EVENT;
    const fake = fakeRpc(row({ outcome, replayed, review_required: reviewRequired, lead_id: leadId, lifecycle_event_id: lifecycleEventId }));
    await expect(recordInboundEnquiry(fake.db, context, envelope)).resolves.toMatchObject({
      outcome, replayed, reviewRequired, leadId, lifecycleEventId,
    });
  });

  it.each([
    ["created", false, LEAD],
    ["continued", false, LEAD],
    ["review_required", true, null],
    ["non_sales", false, null],
  ])("preserves the original %s outcome on a same-digest replay", async (outcome, reviewRequired, leadId) => {
    const fake = fakeRpc(row({ outcome, replayed: true, review_required: reviewRequired, lead_id: leadId }));
    await expect(recordInboundEnquiry(fake.db, context, envelope)).resolves.toMatchObject({
      outcome, replayed: true, reviewRequired, leadId, lifecycleEventId: LIFECYCLE_EVENT,
    });
  });

  it.each([
    [row({ business_id: "77777777-7777-4777-8777-777777777777" })],
    [row({ source_connection_id: "77777777-7777-4777-8777-777777777777" })],
    [row({ inbound_event_id: "not-a-uuid" })],
    [row({ outcome: "unknown" })],
    [row({ outcome: ["created"] })],
    [row({ outcome: { toString: () => "created" } })],
    [row({ outcome: "created", lead_id: null })],
    [row({ lifecycle_event_id: null })],
    [row({ outcome: "reused", replayed: true })],
    [row({ outcome: "conflict", replayed: true, review_required: true, lead_id: null })],
    [row({ outcome: "conflict", replayed: false, review_required: false, lead_id: null })],
    [row({ outcome: "review_required", review_required: false, lead_id: null })],
    [row({ outcome: "non_sales", lead_id: LEAD })],
  ])("rejects malformed or cross-context receipt %#", async (data) => {
    await expect(recordInboundEnquiry(fakeRpc(data).db, context, envelope))
      .rejects.toThrow("Inbound enquiry command failed");
  });

  it.each([
    [{ message: "private database detail" }, false],
    [null, true],
  ])("sanitizes returned and rejected RPC failures %#", async (error, reject) => {
    const fake = fakeRpc(null, error, reject);
    await expect(recordInboundEnquiry(fake.db, context, envelope))
      .rejects.toThrow("Inbound enquiry command failed");
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("rejects invalid trusted context before any database call", async () => {
    const fake = fakeRpc(row());
    await expect(recordInboundEnquiry(fake.db, { ...context, businessId: "forged" }, envelope))
      .rejects.toThrow("Inbound enquiry context is invalid");
    expect(fake.rpc).not.toHaveBeenCalled();
  });

  it("rejects a missing actor before any database call", async () => {
    const fake = fakeRpc(row());
    await expect(recordInboundEnquiry(fake.db, { ...context, actorId: null as unknown as string }, envelope))
      .rejects.toThrow("Inbound enquiry context is invalid");
    expect(fake.rpc).not.toHaveBeenCalled();
  });
});
