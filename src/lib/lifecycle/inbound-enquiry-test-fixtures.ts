import { vi } from "vitest";
import type { ApiScope } from "@/types/database";

export const BUSINESS = "11111111-1111-4111-8111-111111111111";
export const ACTOR = "22222222-2222-4222-8222-222222222222";
export const CONNECTION = "33333333-3333-4333-8333-333333333333";
export const EVENT = "44444444-4444-4444-8444-444444444444";
export const LEAD = "55555555-5555-4555-8555-555555555555";
export const LIFECYCLE = "66666666-6666-4666-8666-666666666666";
export const KEY = "77777777-7777-4777-8777-777777777777";
export const auth = { businessId: BUSINESS, userId: ACTOR, keyId: KEY, scopes: ["leads:write"] as ApiScope[] };
export const envelope = { externalEventId: "source-event-1", eventClass: "sales", name: "Synthetic Name", email: "SYNTHETIC@example.invalid" };
export const receiptRow = (changes: Record<string, unknown> = {}) => ({
  inbound_event_id: EVENT, business_id: BUSINESS, source_connection_id: CONNECTION,
  outcome: "created", lead_id: LEAD, lifecycle_event_id: LIFECYCLE,
  review_required: false, replayed: false, ...changes,
});
export function fakeInboundDb(data: unknown = receiptRow(), error: unknown = null, reject = false) {
  const single = vi.fn(() => reject ? Promise.reject({ message: "PRIVATE SQL", details: "PRIVATE DATA", code: "42501" }) : Promise.resolve({ data, error }));
  const rpc = vi.fn(() => ({ single }));
  const from = vi.fn();
  const db = { rpc, from };
  return { db, rpc, from, single, createDb: vi.fn(() => db) };
}
