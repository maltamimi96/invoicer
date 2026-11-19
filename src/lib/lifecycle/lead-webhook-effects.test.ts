import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { WebhookDestinationError } from "@/lib/webhook-destination";
import {
  processLeadWebhookDeliveryWave,
  type LeadWebhookClaim,
  type LeadWebhookDb,
} from "./lead-webhook-effects";

const IDS = {
  delivery: "11111111-1111-4111-8111-111111111111",
  event: "22222222-2222-4222-8222-222222222222",
  business: "33333333-3333-4333-8333-333333333333",
  destination: "44444444-4444-4444-8444-444444444444",
  connection: "55555555-5555-4555-8555-555555555555",
  inbound: "66666666-6666-4666-8666-666666666666",
  lead: "77777777-7777-4777-8777-777777777777",
  version: "88888888-8888-4888-8888-888888888888",
  token: "99999999-9999-4999-8999-999999999999",
};

function claim(overrides: Partial<LeadWebhookClaim> = {}): LeadWebhookClaim {
  const base: LeadWebhookClaim = {
    delivery_id: IDS.delivery,
    event_id: IDS.event,
    business_id: IDS.business,
    destination_id: IDS.destination,
    event_name: "lead.created",
    occurred_at: "2026-10-25T01:02:03.000Z",
    payload: {
      schema_version: 1,
      event_id: IDS.event,
      event_name: "lead.created",
      lifecycle_event_type: "inbound_lead_created",
      business_id: IDS.business,
      lead_id: IDS.lead,
      occurred_at: "2026-10-25T01:02:03.000Z",
      lead: { status: "new" },
      source: {
        source_connection_id: IDS.connection,
        inbound_event_id: IDS.inbound,
        review_id: null,
        correction_id: null,
        decision: "created",
      },
    },
    destination_url: "https://hooks.example.test/lead",
    signing_secret: "test-secret",
    configuration_version: IDS.version,
    claim_token: IDS.token,
    attempt_count: 1,
    lease_expires_at: "2099-10-25T01:03:03.000Z",
  };
  return { ...base, ...overrides };
}

function fakeDb(claims: unknown[], failureStatus = "retry") {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db: LeadWebhookDb = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "claim_lead_webhook_deliveries_v1") return { data: claims, error: null };
      if (name === "complete_lead_webhook_delivery_v1") return { data: true, error: null };
      if (name === "fail_lead_webhook_delivery_v1") {
        return { data: [{ status: failureStatus, next_available_at: null, attempt_count: 1 }], error: null };
      }
      throw new Error(`unexpected RPC ${name}`);
    },
  };
  return { db, calls };
}

describe("processLeadWebhookDeliveryWave", () => {
  it("uses only the injected transport and emits no destination or secret diagnostics", async () => {
    const current = claim();
    const { db } = fakeDb([current]);
    const fetchCanary = vi.fn(async () => { throw new Error("ambient fetch used"); });
    vi.stubGlobal("fetch", fetchCanary);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const transport = vi.fn(async () => 202);

    try {
      await expect(processLeadWebhookDeliveryWave(db, "worker-contained", transport))
        .resolves.toMatchObject({ claimed: 1, delivered: 1 });

      expect(fetchCanary).not.toHaveBeenCalled();
      expect(transport).toHaveBeenCalledTimes(1);
      const diagnostics = JSON.stringify([
        ...consoleError.mock.calls,
        ...consoleLog.mock.calls,
      ]);
      expect(diagnostics).not.toContain(current.destination_url);
      expect(diagnostics).not.toContain(current.signing_secret);
      expect(diagnostics).not.toContain("ambient fetch used");
    } finally {
      consoleError.mockRestore();
      consoleLog.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("claims exactly one bounded lease wave and completes a 2xx delivery", async () => {
    const current = claim();
    const { db, calls } = fakeDb([current]);
    const transport = vi.fn(async () => 204);

    await expect(processLeadWebhookDeliveryWave(db, "worker-1", transport)).resolves.toEqual({
      claimed: 1, delivered: 1, retried: 0, deadLettered: 0, canceled: 0,
    });

    expect(calls[0]).toEqual({
      name: "claim_lead_webhook_deliveries_v1",
      args: { p_worker_id: "worker-1", p_limit: 5, p_lease_seconds: 60 },
    });
    const body = JSON.stringify(current.payload);
    expect(transport).toHaveBeenCalledWith(current.destination_url, body, expect.objectContaining({
      "Idempotency-Key": current.delivery_id,
      "X-Kirei-Delivery-Id": current.delivery_id,
      "X-Kirei-Event-Id": current.event_id,
      "X-Webhook-Event": current.event_name,
      "X-Webhook-Signature": `sha256=${createHmac("sha256", "test-secret").update(body).digest("hex")}`,
    }));
    expect(calls[1]).toEqual({
      name: "complete_lead_webhook_delivery_v1",
      args: {
        p_expected_business_id: IDS.business,
        p_delivery_id: IDS.delivery,
        p_worker_id: "worker-1",
        p_claim_token: IDS.token,
      },
    });
  });

  it("validates the whole wave before making any external request", async () => {
    const malformed = { ...claim(), event_name: "payment.received" };
    const { db, calls } = fakeDb([claim(), malformed]);
    const transport = vi.fn(async () => 200);

    await expect(processLeadWebhookDeliveryWave(db, "worker-1", transport))
      .rejects.toThrow("claim is invalid");
    expect(transport).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("does not start HTTP after a delayed claim response leaves too little lease budget", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-25T01:02:49.000Z"));
    const { db, calls } = fakeDb([claim({ lease_expires_at: "2026-10-25T01:03:03.000Z" })]);
    const transport = vi.fn(async () => 200);
    await expect(processLeadWebhookDeliveryWave(db, "worker-1", transport))
      .rejects.toThrow("insufficient lease budget");
    expect(transport).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    vi.useRealTimers();
  });

  it("rejects smuggled payload fields, incoherent source evidence and oversized bodies before HTTP", async () => {
    const cases = [
      { ...claim(), payload: { ...claim().payload, raw_provider_body: { secret: true } } },
      { ...claim(), payload: { ...claim().payload, event_id: IDS.delivery } },
      { ...claim(), payload: { ...claim().payload, lead: { status: "x".repeat(65) } } },
      { ...claim(), payload: { ...claim().payload, source: {
        ...(claim().payload.source as Record<string, unknown>), review_id: IDS.delivery,
      } } },
    ];
    for (const malformed of cases) {
      const { db, calls } = fakeDb([malformed]);
      const transport = vi.fn(async () => 200);
      await expect(processLeadWebhookDeliveryWave(db, "worker-1", transport)).rejects.toThrow(/payload/);
      expect(transport).not.toHaveBeenCalled();
      expect(calls).toHaveLength(1);
    }
  });

  it("rejects timezone-less claim instants before HTTP", async () => {
    const malformed = claim({ occurred_at: "2026-10-25T01:02:03.000" });
    const { db, calls } = fakeDb([malformed]);
    const transport = vi.fn(async () => 200);
    await expect(processLeadWebhookDeliveryWave(db, "worker-1", transport))
      .rejects.toThrow("claim is invalid");
    expect(transport).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it.each([
    [408, "http_retryable", 408],
    [425, "http_retryable", 425],
    [429, "http_retryable", 429],
    [503, "http_retryable", 503],
    [400, "http_terminal", 400],
    [302, "redirect_refused", null],
  ])("records safe classification for HTTP %s", async (status, code, recordedStatus) => {
    const { db, calls } = fakeDb([claim()], code === "http_retryable" ? "retry" : "dead_letter");
    await processLeadWebhookDeliveryWave(db, "worker-1", async () => status);
    expect(calls[1]).toEqual({
      name: "fail_lead_webhook_delivery_v1",
      args: expect.objectContaining({
        p_error_code: code,
        p_status_code: recordedStatus,
        p_retry_after_seconds: null,
      }),
    });
  });

  it.each([600, 999, 200.5])("does not classify malformed status %s as retryable HTTP", async (status) => {
    const { db, calls } = fakeDb([claim()]);
    await processLeadWebhookDeliveryWave(db, "worker-1", async () => status);
    expect(calls[1].args).toEqual(expect.objectContaining({
      p_error_code: "network_error", p_status_code: null,
    }));
  });

  it.each([
    [new WebhookDestinationError(), "destination_policy_rejected"],
    [Object.assign(new Error("late"), { name: "TimeoutError" }), "timeout"],
    [new Error("contains private upstream detail"), "network_error"],
  ])("maps transport failures to redacted codes", async (failure, code) => {
    const { db, calls } = fakeDb([claim()]);
    await processLeadWebhookDeliveryWave(db, "worker-1", async () => { throw failure; });
    expect(calls[1].args).toEqual(expect.objectContaining({
      p_error_code: code, p_status_code: null, p_retry_after_seconds: null,
    }));
    expect(JSON.stringify(calls[1].args)).not.toContain(failure.message);
  });

  it("does not persist or diagnose injected raw failure and response-body canaries", async () => {
    const current = claim();
    const { db, calls } = fakeDb([current]);
    const canary = "RAW-RESPONSE-BODY-AND-UPSTREAM-SECRET";
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const consoleLog = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await processLeadWebhookDeliveryWave(db, "worker-contained", async () => {
        throw new Error(canary);
      });
      expect(JSON.stringify(calls)).not.toContain(canary);
      expect(JSON.stringify([...consoleError.mock.calls, ...consoleLog.mock.calls]))
        .not.toContain(canary);
    } finally {
      consoleError.mockRestore();
      consoleLog.mockRestore();
    }
  });

  it("reports destination cancellation returned by the fenced failure command", async () => {
    const { db } = fakeDb([claim()], "canceled");
    await expect(processLeadWebhookDeliveryWave(db, "worker-1", async () => 410)).resolves.toEqual({
      claimed: 1, delivered: 0, retried: 0, deadLettered: 0, canceled: 1,
    });
  });

  it("sends at most the five claims returned in one concurrent wave", async () => {
    const claims = Array.from({ length: 5 }, (_, index) => claim({
      delivery_id: `${index + 1}0000000-0000-4000-8000-000000000000`,
    }));
    const { db } = fakeDb(claims);
    let active = 0;
    let maximum = 0;
    const transport = vi.fn(async () => {
      active++;
      maximum = Math.max(maximum, active);
      await Promise.resolve();
      active--;
      return 200;
    });
    const result = await processLeadWebhookDeliveryWave(db, "worker-1", transport);
    expect(result).toMatchObject({ claimed: 5, delivered: 5 });
    expect(maximum).toBe(5);
    expect(transport).toHaveBeenCalledTimes(5);
  });

  it("accepts the database's already-incremented eighth attempt and rejects a ninth", async () => {
    const eighth = fakeDb([claim({ attempt_count: 8 })], "dead_letter");
    await expect(processLeadWebhookDeliveryWave(eighth.db, "worker-1", async () => 503))
      .resolves.toMatchObject({ claimed: 1, deadLettered: 1 });
    expect(eighth.calls[1].args).not.toHaveProperty("p_attempt_count");

    const ninth = fakeDb([claim({ attempt_count: 9 })]);
    const transport = vi.fn(async () => 200);
    await expect(processLeadWebhookDeliveryWave(ninth.db, "worker-1", transport)).rejects.toThrow("claim is invalid");
    expect(transport).not.toHaveBeenCalled();
  });

  it("fails closed when completion or failure fencing returns no accepted row", async () => {
    const completeDb: LeadWebhookDb = { rpc: async (name) => name.startsWith("claim")
      ? { data: [claim()], error: null } : { data: false, error: null } };
    await expect(processLeadWebhookDeliveryWave(completeDb, "worker-1", async () => 200))
      .rejects.toThrow("safely recorded");

    const failDb: LeadWebhookDb = { rpc: async (name) => name.startsWith("claim")
      ? { data: [claim()], error: null } : { data: [], error: null } };
    await expect(processLeadWebhookDeliveryWave(failDb, "worker-1", async () => 500))
      .rejects.toThrow("safely recorded");
  });
});

