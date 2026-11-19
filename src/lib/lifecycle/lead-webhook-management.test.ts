import { describe, expect, it, vi } from "vitest";

import {
  readLeadWebhookDeliveries,
  retryLeadWebhookDelivery,
  type LeadWebhookManagementDb,
} from "./lead-webhook-management";

const USER = "11111111-1111-4111-8111-111111111111";
const BUSINESS = "22222222-2222-4222-8222-222222222222";
const DELIVERY = "33333333-3333-4333-8333-333333333333";
const OPERATION = "44444444-4444-4444-8444-444444444444";

function dbFor(role: string | null, ownerId = "other-user", readData: unknown[] = []) {
  const predicates: Array<[string, unknown]> = [];
  const rpc = vi.fn(async (name: string) => name.startsWith("read_")
    ? { data: readData, error: null }
    : { data: [{ delivery_id: DELIVERY, status: "pending", manual_retry_count: 1, audit_event_id: OPERATION, replayed: false }], error: null });
  const db = {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => { predicates.push([key, value]); return chain; },
        maybeSingle: async () => table === "businesses"
          ? { data: { user_id: ownerId }, error: null }
          : { data: role ? { role } : null, error: null },
      };
      return chain;
    },
    rpc,
  } as unknown as LeadWebhookManagementDb & { from: (table: string) => unknown };
  return { db, rpc, predicates };
}

describe("Lead webhook management boundary", () => {
  it.each(["owner", "admin"])("allows an active %s and passes exact tenant/actor predicates", async (role) => {
    const { db, rpc } = dbFor(role, role === "owner" ? USER : "other-user");
    await expect(readLeadWebhookDeliveries(db, USER, BUSINESS)).resolves.toEqual([]);
    expect(rpc).toHaveBeenCalledWith("read_lead_webhook_deliveries_v1", expect.objectContaining({
      p_expected_business_id: BUSINESS,
      p_actor_id: USER,
    }));
  });

  it.each(["editor", "viewer", "worker", null])("denies %s before any management RPC", async (role) => {
    const { db, rpc, predicates } = dbFor(role);
    await expect(readLeadWebhookDeliveries(db, USER, BUSINESS)).rejects.toThrow("Forbidden");
    expect(rpc).not.toHaveBeenCalled();
    expect(predicates).toContainEqual(["status", "active"]);
  });

  it("passes immutable retry IDs through the shared command boundary", async () => {
    const { db, rpc } = dbFor("admin");
    await retryLeadWebhookDelivery(db, USER, BUSINESS, DELIVERY, OPERATION);
    expect(rpc).toHaveBeenCalledWith("retry_lead_webhook_delivery_v1", {
      p_expected_business_id: BUSINESS,
      p_delivery_id: DELIVERY,
      p_actor_id: USER,
      p_operation_id: OPERATION,
    });
  });

  it("denies retry for a non-manager before any write RPC", async () => {
    const { db, rpc } = dbFor("editor");
    await expect(retryLeadWebhookDelivery(db, USER, BUSINESS, DELIVERY, OPERATION))
      .rejects.toThrow("Forbidden");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("projects the safe list allowlist and drops injected sensitive fields", async () => {
    const { db } = dbFor("admin", "other-user", [{
      delivery_id: DELIVERY, event_id: OPERATION, destination_id: USER,
      destination_label: "Zapier", event_name: "lead.created",
      lifecycle_event_type: "inbound_lead_created", status: "pending",
      attempt_count: 0, max_attempts: 8, manual_retry_count: 0,
      last_status_code: null, last_error_code: null,
      available_at: "2026-10-25T00:00:00Z", created_at: "2026-10-25T00:00:00Z",
      delivered_at: null, dead_lettered_at: null, canceled_at: null,
      payload: { email: "private@example.test" }, signing_secret: "secret", claim_token: OPERATION,
    }]);
    const [result] = await readLeadWebhookDeliveries(db, USER, BUSINESS);
    expect(result).not.toHaveProperty("payload");
    expect(result).not.toHaveProperty("signing_secret");
    expect(result).not.toHaveProperty("claim_token");
  });
});
