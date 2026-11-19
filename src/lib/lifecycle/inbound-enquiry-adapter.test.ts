import { describe, expect, it } from "vitest";
import { inboundApiKeyContext, parseApiKeyInboundEnvelope, submitApiKeyInboundEnquiry } from "./inbound-enquiry-adapter";
import { InboundEnquiryAccessError, recordApiKeyInboundEnquiry } from "./inbound-enquiry-command";
import { auth, envelope, fakeInboundDb, receiptRow, BUSINESS, ACTOR, KEY, CONNECTION, LEAD } from "./inbound-enquiry-test-fixtures";

describe("source-bound inbound adapter", () => {
  it("uses exactly the credential-bound RPC with normalized data and no requested source", async () => {
    const fake = fakeInboundDb();
    const receipt = await submitApiKeyInboundEnquiry(auth, envelope, fake.createDb);
    expect(fake.rpc).toHaveBeenCalledOnce();
    expect(fake.rpc.mock.calls[0]).toEqual(["record_api_key_inbound_enquiry_v1", {
      p_api_key_id: KEY, p_expected_business_id: BUSINESS, p_actor_id: ACTOR,
      p_external_event_id: "source-event-1", p_event_class: "sales", p_occurred_at: null,
      p_name: "Synthetic Name", p_email: "synthetic@example.invalid", p_phone: null,
      p_subject: null, p_summary: null, p_service: null, p_suburb: null,
      p_campaign_source: null, p_campaign_medium: null, p_campaign_name: null,
      p_explicit_continuation_lead_id: null,
    }]);
    expect(receipt.sourceConnectionId).toBe(CONNECTION);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each([undefined, "legacy", "", "not-a-uuid"])("rejects missing/legacy key %s before database creation", async keyId => {
    const fake = fakeInboundDb();
    await expect(submitApiKeyInboundEnquiry({ ...auth, keyId }, envelope, fake.createDb)).rejects.toBeInstanceOf(InboundEnquiryAccessError);
    expect(fake.createDb).not.toHaveBeenCalled();
  });
  it.each(["businessId", "userId"] as const)("rejects invalid %s before database creation", async field => {
    const fake = fakeInboundDb();
    await expect(submitApiKeyInboundEnquiry({ ...auth, [field]: "bad" }, envelope, fake.createDb)).rejects.toThrow("access denied");
    expect(fake.createDb).not.toHaveBeenCalled();
  });

  it.each(["business_id", "businessId", "actor_id", "actorId", "key_id", "keyId", "apiKeyId", "source_connection_id", "connection_id", "channel", "source", "digest", "constructor", "prototype", "__proto__"])("rejects authority/prototype key %s without dropping it", async key => {
    const fake = fakeInboundDb();
    const input = JSON.parse(JSON.stringify(envelope).slice(0, -1) + `,${JSON.stringify(key)}:"forged"}`);
    await expect(submitApiKeyInboundEnquiry(auth, input, fake.createDb)).rejects.toThrow("Invalid inbound enquiry envelope");
    expect(fake.createDb).not.toHaveBeenCalled();
  });
  it.each([null, [], 3, { ...envelope, metadata: { actor_id: ACTOR } }, { ...envelope, name: { nested: {} } }, { ...envelope, name: [] }, { ...envelope, summary: "x".repeat(1001) }])("rejects non-flat or oversized input %#", input => {
    expect(() => parseApiKeyInboundEnvelope(input)).toThrow();
  });
  it("rejects inherited objects, symbols and getters without invoking accessors", () => {
    expect(() => parseApiKeyInboundEnvelope(Object.create({ inherited: true }))).toThrow();
    expect(() => parseApiKeyInboundEnvelope({ ...envelope, [Symbol("hidden")]: "x" })).toThrow();
    let read = false;
    const input = { ...envelope };
    Object.defineProperty(input, "name", { enumerable: true, get: () => { read = true; return "name"; } });
    expect(() => parseApiKeyInboundEnvelope(input)).toThrow();
    expect(read).toBe(false);
  });
  it("does not require eligible identity before passing incomplete/non-sales to canonical review", () => {
    expect(parseApiKeyInboundEnvelope({ externalEventId: "a", eventClass: "sales" }).identityState).toBe("incomplete");
    expect(parseApiKeyInboundEnvelope({ externalEventId: "b", eventClass: "non_sales" }).identityState).toBe("not_required");
  });

  it.each([
    ["created", false, false, LEAD], ["created", true, false, LEAD],
    ["continued", false, false, LEAD], ["continued", true, false, LEAD],
    ["review_required", false, true, null], ["review_required", true, true, null],
    ["non_sales", false, false, null], ["non_sales", true, false, null],
    ["conflict", false, true, null],
  ])("preserves %s replay=%s receipt", async (outcome, replayed, reviewRequired, leadId) => {
    const fake = fakeInboundDb(receiptRow({ outcome, replayed, review_required: reviewRequired, lead_id: leadId, private_data: "MUST NOT LEAK" }));
    const receipt = await submitApiKeyInboundEnquiry(auth, envelope, fake.createDb);
    expect(receipt).toMatchObject({ outcome, replayed, reviewRequired, leadId });
    expect(Object.keys(receipt).sort()).toEqual(["inboundEventId", "businessId", "sourceConnectionId", "outcome", "leadId", "lifecycleEventId", "reviewRequired", "replayed"].sort());
    expect(JSON.stringify(receipt)).not.toContain("MUST NOT LEAK");
  });
  it.each([
    null, [], [receiptRow()], receiptRow({ business_id: ACTOR }), receiptRow({ source_connection_id: "bad" }),
    receiptRow({ inbound_event_id: null }), receiptRow({ lifecycle_event_id: null }), receiptRow({ outcome: ["created"] }),
    receiptRow({ outcome: { toString: () => "created" } }), receiptRow({ outcome: "unknown" }), receiptRow({ lead_id: null }),
    receiptRow({ outcome: "conflict", lead_id: null, review_required: true, replayed: true }),
    receiptRow({ outcome: "review_required", lead_id: null, review_required: false }),
    receiptRow({ outcome: "non_sales", lead_id: LEAD }), receiptRow({ replayed: "false" }),
  ])("rejects malformed/wrong-context receipt %#", async data => {
    await expect(submitApiKeyInboundEnquiry(auth, envelope, fakeInboundDb(data).createDb)).rejects.toThrow("Inbound enquiry command failed");
  });
  it.each(["42501", "P0002", "XX000"])("maps only explicit authorization SQLSTATE %s", async code => {
    const fake = fakeInboundDb(null, { code, message: "PRIVATE SQL", hint: "PRIVATE DATA" });
    await expect(submitApiKeyInboundEnquiry(auth, envelope, fake.createDb)).rejects.toThrow(code === "42501" ? "Inbound enquiry access denied" : "Inbound enquiry command failed");
    expect(fake.from).not.toHaveBeenCalled();
  });
  it("rejects an outcome object without invoking even a throwing coercion hook", async () => {
    let coerced = false;
    const outcome = { toString() { coerced = true; throw new Error("PRIVATE coercion detail"); } };
    await expect(submitApiKeyInboundEnquiry(auth, envelope, fakeInboundDb(receiptRow({ outcome })).createDb))
      .rejects.toThrow("Inbound enquiry command failed");
    expect(coerced).toBe(false);
  });
  it("sanitizes rejected RPC errors and invalid direct command contexts", async () => {
    await expect(submitApiKeyInboundEnquiry(auth, envelope, fakeInboundDb(null, null, true).createDb)).rejects.toThrow("Inbound enquiry command failed");
    const fake = fakeInboundDb();
    await expect(recordApiKeyInboundEnquiry(fake.db, { ...inboundApiKeyContext(auth), apiKeyId: "legacy" }, parseApiKeyInboundEnvelope(envelope))).rejects.toThrow("access denied");
    expect(fake.rpc).not.toHaveBeenCalled();
  });
});
