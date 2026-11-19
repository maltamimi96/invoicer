import { beforeEach, describe, expect, it, vi } from "vitest";

const query = {
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  then: vi.fn(),
};
const rpc = vi.fn();
query.select.mockReturnValue(query);
query.eq.mockReturnValue(query);
query.order.mockReturnValue(query);
query.limit.mockReturnValue(query);
query.then.mockImplementation((resolve) => Promise.resolve({ data: [], error: null }).then(resolve));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  unstable_cache: (fn: () => unknown) => fn,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => query, rpc }),
}));
vi.mock("@/lib/auth", () => ({ getUser: async () => ({ id: "owner-a" }) }));
vi.mock("@/lib/active-business", () => ({ getActiveBizId: async () => "biz-a" }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhook: vi.fn() }));
vi.mock("@/lib/automations/emit", () => ({ emitAutomationEvent: vi.fn() }));

import { listCustomers, listOperationalAccounts } from "./customers";

describe("customer versus operational-account read boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    query.then.mockImplementation((resolve) => Promise.resolve({ data: [], error: null }).then(resolve));
    rpc.mockResolvedValue({ data: [], error: null });
  });

  it("listCustomers excludes unpaid account shells", async () => {
    await listCustomers();

    expect(rpc).toHaveBeenCalledWith("list_lifecycle_accounts", {
      p_business_id: "biz-a", p_scope: "customer", p_include_archived: false,
    });
  });

  it("listOperationalAccounts intentionally does not apply the Customer-only stage filter", async () => {
    await listOperationalAccounts();

    expect(rpc).toHaveBeenCalledWith("list_lifecycle_accounts", {
      p_business_id: "biz-a", p_scope: "operational", p_include_archived: false,
    });
  });
});
