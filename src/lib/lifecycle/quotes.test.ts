import { describe, expect, it, vi } from "vitest";

import { acceptAttributedQuote, consumeQuoteAcceptanceCapability, convertAcceptedQuoteToInvoice, createAcceptedQuoteWorkOrder } from "./quotes";

function rpcResult(data: unknown, error: unknown = null) {
  const single = vi.fn().mockResolvedValue({ data, error });
  const rpc = vi.fn(() => ({ single }));
  return { db: { rpc }, rpc };
}

describe("quote acceptance lifecycle contract", () => {
  it("hashes the single-purpose capability before atomic consumption", async () => {
    const { db, rpc } = rpcResult({
      quote_id: "quote-a",
      lead_id: "lead-a",
      invoice_id: "invoice-a",
      deposit_invoice_id: "deposit-a",
    });

    await expect(consumeQuoteAcceptanceCapability(db, {
      token: "raw-secret-that-must-never-be-stored",
      quoteId: "quote-a",
      createDeposit: true,
    })).resolves.toMatchObject({ quoteId: "quote-a", leadId: "lead-a", depositInvoiceId: "deposit-a" });
    expect(rpc).toHaveBeenCalledWith("consume_quote_acceptance_capability", {
      p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_quote_id: "quote-a",
      p_create_deposit: true,
      p_deposit_percent: null,
    });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("raw-secret-that-must-never-be-stored");
  });

  it("accepts through a business/account-scoped command and returns only its attributed lead", async () => {
    const { db, rpc } = rpcResult({
      quote_id: "quote-a",
      lead_id: "lead-a",
      already_accepted: false,
    });

    await expect(acceptAttributedQuote(db, {
      businessId: "biz-a",
      quoteId: "quote-a",
      accountId: "account-a",
    })).resolves.toEqual({
      quoteId: "quote-a",
      leadId: "lead-a",
      alreadyAccepted: false,
    });
    expect(rpc).toHaveBeenCalledWith("accept_quote_for_lead", {
      p_business_id: "biz-a",
      p_quote_id: "quote-a",
      p_customer_id: "account-a",
    });
  });

  it("preserves idempotent already-accepted results", async () => {
    const { db } = rpcResult({
      quote_id: "quote-a",
      lead_id: "lead-a",
      already_accepted: true,
    });

    await expect(acceptAttributedQuote(db, {
      businessId: "biz-a",
      quoteId: "quote-a",
      accountId: "account-a",
    })).resolves.toMatchObject({ alreadyAccepted: true, leadId: "lead-a" });
  });

  it("rejects an expired or rejected quote instead of advancing a lead", async () => {
    const { db } = rpcResult(null, { code: "23514", message: "invalid transition" });

    await expect(acceptAttributedQuote(db, {
      businessId: "biz-a",
      quoteId: "quote-a",
      accountId: "account-a",
    })).rejects.toThrow(/can no longer be accepted/i);
  });

  it("fails closed for a wrong-business, wrong-account or missing quote", async () => {
    const { db } = rpcResult(null);

    await expect(acceptAttributedQuote(db, {
      businessId: "biz-a",
      quoteId: "quote-from-biz-b",
      accountId: "account-from-biz-b",
    })).rejects.toThrow(/not found or access denied/i);
  });
});

describe("accepted quote conversion", () => {
  it("delegates invoice creation and quote linkage to one atomic command", async () => {
    const { db, rpc } = rpcResult({ quote_id: "quote-a", invoice_id: "invoice-a", invoice_number: "INV-1", already_converted: false });
    await expect(convertAcceptedQuoteToInvoice(db, {
      businessId: "biz-a", quoteId: "quote-a", actorUserId: "user-a", dueDays: 14,
    })).resolves.toMatchObject({ invoiceId: "invoice-a", kind: "created" });
    expect(rpc).toHaveBeenCalledWith("convert_accepted_quote_to_invoice", {
      p_business_id: "biz-a", p_quote_id: "quote-a", p_actor_id: "user-a", p_due_days: 14,
    });
  });
});

describe("accepted quote work-order handoff", () => {
  it("delegates the entire handoff to one atomic command and projects its receipt", async () => {
    const { db, rpc } = rpcResult({
      quote_id: "quote-a",
      work_order_id: "work-order-a",
      work_order_number: "WO-0042",
      lead_id: "lead-a",
      customer_id: "customer-a",
      already_created: false,
      private_field: "do not return",
    });
    await expect(createAcceptedQuoteWorkOrder(db, {
      businessId: "biz-a", quoteId: "quote-a", actorUserId: "editor-a",
    })).resolves.toEqual({
      quoteId: "quote-a",
      workOrderId: "work-order-a",
      workOrderNumber: "WO-0042",
      leadId: "lead-a",
      customerId: "customer-a",
      kind: "created",
    });
    expect(rpc).toHaveBeenCalledWith("create_work_order_from_accepted_quote_v1", {
      p_business_id: "biz-a", p_quote_id: "quote-a", p_actor_id: "editor-a",
    });
  });

  it("preserves an idempotent existing work order and permits a null lead receipt", async () => {
    const { db } = rpcResult({
      quote_id: "quote-a", work_order_id: "work-order-a", work_order_number: "WO-0042",
      lead_id: null, customer_id: "customer-a", already_created: true,
    });
    await expect(createAcceptedQuoteWorkOrder(db, {
      businessId: "biz-a", quoteId: "quote-a", actorUserId: "owner-a",
    })).resolves.toMatchObject({ kind: "reused", leadId: null });
  });

  it("fails closed on an incomplete database receipt", async () => {
    const { db } = rpcResult({ quote_id: "quote-a", work_order_id: "work-order-a" });
    await expect(createAcceptedQuoteWorkOrder(db, {
      businessId: "biz-a", quoteId: "quote-a", actorUserId: "owner-a",
    })).rejects.toThrow(/invalid receipt/i);
  });

  it("does not expose database details when the command fails", async () => {
    const { db } = rpcResult(null, { code: "XX000", message: "private database detail" });
    await expect(createAcceptedQuoteWorkOrder(db, {
      businessId: "biz-a", quoteId: "quote-a", actorUserId: "owner-a",
    })).rejects.toThrow("Could not create work order from accepted quote");
    await expect(createAcceptedQuoteWorkOrder(db, {
      businessId: "biz-a", quoteId: "quote-a", actorUserId: "owner-a",
    })).rejects.not.toThrow(/private database detail/i);
  });
});
