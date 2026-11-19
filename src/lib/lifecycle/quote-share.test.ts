import { afterEach, describe, expect, it, vi } from "vitest";
import { issueSharedQuoteAcceptance } from "./quote-share";

const input = { businessId: "business-a", actorUserId: "owner", quoteId: "quote-a", customerId: "customer-a" };
function fixture(role = "owner", patch = {}, missing = false) {
  const filters: unknown[] = [];
  const db = {
    from: vi.fn((table: string) => {
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((key: string, value: unknown) => { filters.push([table, key, value]); return query; }),
        maybeSingle: vi.fn(async () => ({ error: null, data: table === "businesses"
          ? { user_id: role === "owner" ? "owner" : "other" }
          : table === "business_members" ? { role }
          : missing ? null : { id: "quote-a", customer_id: "customer-a", lead_id: "lead-a", status: "sent", expiry_date: null, invoice_id: null, ...patch } })),
      };
      return query;
    }),
    rpc: vi.fn(async () => ({ data: "capability-id", error: null })),
  };
  return { db, filters };
}
afterEach(() => vi.useRealTimers());
describe("explicit shared quote acceptance", () => {
  it.each(["owner", "admin", "editor"])("permits %s with scoped record lookup and hashed token", async role => {
    const { db, filters } = fixture(role);
    const token = await issueSharedQuoteAcceptance(db, input);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(filters).toEqual(expect.arrayContaining([
      ["quotes", "business_id", input.businessId], ["quotes", "id", input.quoteId], ["quotes", "customer_id", input.customerId],
    ]));
    expect(db.rpc).toHaveBeenCalledWith("create_quote_acceptance_capability", expect.objectContaining({
      p_business_id: input.businessId, p_quote_id: input.quoteId, p_actor_id: input.actorUserId,
      p_token_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
    expect(JSON.stringify(db.rpc.mock.calls)).not.toContain(token);
  });
  it.each(["viewer", "worker"])("denies %s without issuing a capability", async role => {
    const { db } = fixture(role);
    await expect(issueSharedQuoteAcceptance(db, input)).rejects.toThrow("Forbidden");
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("rejects missing or mismatched scoped records", async () => {
    const { db } = fixture("owner", {}, true);
    await expect(issueSharedQuoteAcceptance(db, input)).rejects.toThrow("access denied");
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it.each([{ status: "draft" }, { status: "accepted" }, { status: "rejected" }, { status: "expired" }, { lead_id: null }, { invoice_id: "invoice" }, { expiry_date: "2000-01-01" }])("rejects ineligible quotes %j", async patch => {
    const { db } = fixture("owner", patch);
    await expect(issueSharedQuoteAcceptance(db, input)).rejects.toThrow();
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("caps capability validity at quote expiry", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-22T00:00:00Z"));
    const { db } = fixture("owner", { expiry_date: "2026-10-23" });
    await issueSharedQuoteAcceptance(db, input);
    expect(db.rpc).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ p_expires_at: "2026-10-23T23:59:59.999Z" }));
  });
  it("fails closed when issuance fails", async () => {
    const { db } = fixture();
    db.rpc.mockResolvedValueOnce({ data: null as unknown as string, error: { message: "denied" } as never });
    await expect(issueSharedQuoteAcceptance(db, input)).rejects.toThrow("denied");
  });
});
