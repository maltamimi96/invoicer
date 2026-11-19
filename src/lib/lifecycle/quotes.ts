import type { LifecycleDb } from "./accounts";
import { createHash, randomBytes } from "node:crypto";

export interface AcceptQuoteResult {
  quoteId: string;
  leadId: string | null;
  alreadyAccepted: boolean;
}

export interface AcceptedQuoteWorkOrderResult {
  quoteId: string;
  workOrderId: string;
  workOrderNumber: string;
  leadId: string | null;
  customerId: string;
  kind: "created" | "reused";
}

export async function createAcceptedQuoteWorkOrder(
  db: LifecycleDb,
  input: { businessId: string; quoteId: string; actorUserId: string },
): Promise<AcceptedQuoteWorkOrderResult> {
  const { data, error } = await db.rpc("create_work_order_from_accepted_quote_v1", {
    p_business_id: input.businessId,
    p_quote_id: input.quoteId,
    p_actor_id: input.actorUserId,
  }).single();
  if (error) {
    throw new Error("Could not create work order from accepted quote");
  }
  if (!data?.quote_id || !data?.work_order_id || !data?.work_order_number || !data?.customer_id) {
    throw new Error("Accepted quote work-order command returned an invalid receipt");
  }
  return {
    quoteId: data.quote_id,
    workOrderId: data.work_order_id,
    workOrderNumber: data.work_order_number,
    leadId: data.lead_id ?? null,
    customerId: data.customer_id,
    kind: data.already_created ? "reused" : "created",
  };
}

export async function convertAcceptedQuoteToInvoice(
  db: LifecycleDb,
  input: { businessId: string; quoteId: string; actorUserId: string; dueDays?: number },
): Promise<{ quoteId: string; invoiceId: string; invoiceNumber: string; kind: "created" | "reused" }> {
  const dueDays = input.dueDays ?? 30;
  if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) throw new Error("Invalid invoice due period");
  const { data, error } = await db.rpc("convert_accepted_quote_to_invoice", {
    p_business_id: input.businessId,
    p_quote_id: input.quoteId,
    p_actor_id: input.actorUserId,
    p_due_days: dueDays,
  }).single();
  if (error) throw new Error(error.message ?? "Could not convert accepted quote");
  if (!data?.quote_id || !data?.invoice_id || !data?.invoice_number) throw new Error("Quote conversion returned no invoice");
  return {
    quoteId: data.quote_id,
    invoiceId: data.invoice_id,
    invoiceNumber: data.invoice_number,
    kind: data.already_converted ? "reused" : "created",
  };
}

export async function issueQuoteAcceptanceCapability(
  db: LifecycleDb,
  input: { businessId: string; quoteId: string; actorUserId: string; expiresAt?: string },
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = input.expiresAt ?? new Date(Date.now() + 14 * 86_400_000).toISOString();
  const { data, error } = await db.rpc("create_quote_acceptance_capability", {
    p_business_id: input.businessId,
    p_quote_id: input.quoteId,
    p_token_hash: tokenHash,
    p_expires_at: expiresAt,
    p_actor_id: input.actorUserId,
  });
  if (error || !data) throw new Error(error?.message ?? "Could not issue quote acceptance capability");
  return token;
}

export async function consumeQuoteAcceptanceCapability(
  db: LifecycleDb,
  input: { token: string; quoteId: string; createDeposit: boolean; depositPercent?: number | null },
): Promise<{ quoteId: string; leadId: string; invoiceId: string | null; depositInvoiceId: string | null }> {
  if (!input.token.trim()) throw new Error("Quote acceptance capability is required");
  const tokenHash = createHash("sha256").update(input.token).digest("hex");
  const { data, error } = await db.rpc("consume_quote_acceptance_capability", {
    p_token_hash: tokenHash,
    p_quote_id: input.quoteId,
    p_create_deposit: input.createDeposit,
    p_deposit_percent: input.depositPercent ?? null,
  }).single();
  if (error || !data?.quote_id || !data?.lead_id) {
    throw new Error(error?.message ?? "Quote acceptance capability is invalid or expired");
  }
  return {
    quoteId: data.quote_id,
    leadId: data.lead_id,
    invoiceId: data.invoice_id ?? null,
    depositInvoiceId: data.deposit_invoice_id ?? null,
  };
}
/** Accept a token-attributed quote and advance only its originating lead. */
export async function acceptAttributedQuote(
  db: LifecycleDb,
  input: { businessId: string; quoteId: string; accountId: string },
): Promise<AcceptQuoteResult> {
  const { data, error } = await db.rpc("accept_quote_for_lead", {
    p_business_id: input.businessId,
    p_quote_id: input.quoteId,
    p_customer_id: input.accountId,
  }).single();
  if (error) {
    if (error.code === "23514") throw new Error("This quote can no longer be accepted");
    if (error.code === "P0002" || error.code === "42501") throw new Error("Quote not found or access denied");
    throw new Error(error.message);
  }
  if (!data?.quote_id) throw new Error("Quote not found or access denied");
  return {
    quoteId: data.quote_id,
    leadId: data.lead_id ?? null,
    alreadyAccepted: Boolean(data.already_accepted),
  };
}
