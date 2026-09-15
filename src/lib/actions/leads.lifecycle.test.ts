import { beforeEach, describe, expect, it, vi } from "vitest";

const LEAD_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_ID = "22222222-2222-4222-8222-222222222222";
const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  createWorkOrder: vi.fn(),
  ensureAccountForLead: vi.fn(),
  createClient: vi.fn(),
}));

function database() {
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn().mockResolvedValue({
      data: {
        id: LEAD_ID,
        business_id: "biz-a",
        user_id: "owner-a",
        name: "Roof repair",
        service: "Leak repair",
        notes: "Inspect flashing",
        address: "1 Test Street",
        customer_id: null,
        status: "qualified",
      },
      error: null,
    }),
    update: mocks.update.mockImplementation(() => chain),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(resolve),
  });
  return { from: vi.fn(() => chain) };
}

const db = database();
mocks.createClient.mockResolvedValue(db);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(() => { throw new Error("not found"); }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: "owner-a" }) }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: async () => "biz-a" }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhook: vi.fn() }));
vi.mock("@/lib/automations/emit", () => ({ emitAutomationEvent: vi.fn() }));
vi.mock("@/lib/actions/quotes", () => ({ createQuote: vi.fn() }));
vi.mock("@/lib/actions/work-orders", () => ({ createWorkOrder: mocks.createWorkOrder }));
vi.mock("@/lib/lifecycle/accounts", () => ({ ensureAccountForLead: mocks.ensureAccountForLead }));

import { convertLeadToCustomer, convertLeadToWorkOrder } from "./leads";

describe("lead conversion payment boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ensureAccountForLead.mockResolvedValue({
      accountId: ACCOUNT_ID,
      created: true,
      resolution: "created",
    });
    mocks.createWorkOrder.mockResolvedValue({ id: "work-order-a", number: "WO-0001" });
  });

  it("rejects the direct Lead to Customer bypass before touching storage", async () => {
    await expect(convertLeadToCustomer(LEAD_ID))
      .rejects.toThrow(/only after a successful payment/i);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("creates lead-attributed work without marking the opportunity Won", async () => {
    await expect(convertLeadToWorkOrder(LEAD_ID)).resolves.toEqual({
      work_order_id: "work-order-a",
      work_order_number: "WO-0001",
      customer_id: ACCOUNT_ID,
    });

    expect(mocks.createWorkOrder).toHaveBeenCalledWith(expect.objectContaining({
      customer_id: ACCOUNT_ID,
      lead_id: LEAD_ID,
    }));
    expect(mocks.update).toHaveBeenCalledWith({ customer_id: ACCOUNT_ID });
    expect(mocks.update).not.toHaveBeenCalledWith(expect.objectContaining({ status: "won" }));
  });
});
