import { v5 as uuidv5 } from "uuid";

import type { LifecycleDb } from "./accounts";

export type CommittedPaymentResult = {
  kind: "created" | "reused";
  paymentId: string;
  outboxId: string;
  projection: "pending";
};

export type CommittedPaymentInput = {
  businessId: string;
  invoiceId: string;
  userId: string | null;
  amount: number;
  date: string;
  method: string;
  reference?: string | null;
  notes?: string | null;
  operationId?: string | null;
  provider?: string | null;
  providerPaymentId?: string | null;
  providerFinalStatus?: string | null;
  providerSessionId?: string | null;
  providerFee?: number | null;
  providerPlatformFee?: number | null;
  providerGrossAmount?: number | null;
  surchargeAmount?: number | null;
  providerAccountId?: string | null;
  currency?: string | null;
  effectiveAt?: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDER_OPERATION_NAMESPACE = "6f450957-c66f-4d36-899f-6cf36afbcbd2";
const REVERSAL_OPERATION_NAMESPACE = "e894636c-a9c1-4e24-a9e4-c0113592bac3";

export function assertOfflinePaymentCorrectable(payment: {
  provider?: string | null; evidence_kind?: string | null; evidence_status?: string | null;
} | null | undefined): void {
  if (!payment || payment.provider || payment.evidence_kind !== "payment" || payment.evidence_status !== "committed") {
    throw new Error("Only a committed offline payment can be corrected here");
  }
}

export async function recordPaymentReversal(
  db: LifecycleDb,
  input: {
    businessId: string; originalPaymentId: string; kind: "refund" | "reversal" | "dispute" | "correction";
    amount: number; effectiveAt: string; reason: string; actorUserId?: string | null;
    operationId?: string; provider?: string | null; providerEventId?: string | null;
  },
): Promise<CommittedPaymentResult> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Reversal amount must be positive");
  if (!input.effectiveAt) throw new Error("An authoritative reversal time is required");
  if (!input.reason.trim() || input.reason.trim().length < 3) throw new Error("A correction reason is required");
  if (input.operationId && !UUID_RE.test(input.operationId)) throw new Error("A stable reversal operation ID is required");
  const operationId = input.operationId ?? uuidv5(
    `${input.businessId}:${input.provider ?? "manual"}:${input.providerEventId ?? `${input.originalPaymentId}:${input.kind}:${input.effectiveAt}`}`,
    REVERSAL_OPERATION_NAMESPACE,
  );
  const { data, error } = await db.rpc("record_payment_reversal", {
    p_business_id: input.businessId,
    p_original_payment_id: input.originalPaymentId,
    p_kind: input.kind,
    p_amount: input.amount,
    p_effective_at: input.effectiveAt,
    p_operation_id: operationId,
    p_reason: input.reason.trim(),
    p_actor_id: input.actorUserId ?? null,
    p_provider: input.provider ?? null,
    p_provider_event_id: input.providerEventId ?? null,
  }).single();
  if (error || !data?.payment_id || !data?.outbox_id) throw new Error(error?.message ?? "Could not record payment reversal");
  return {
    kind: data.already_recorded ? "reused" : "created",
    paymentId: data.payment_id,
    outboxId: data.outbox_id,
    projection: "pending",
  };
}

/**
 * Commit payment evidence through the database-owned ingestion boundary. The
 * RPC writes evidence and its outbox row in one transaction; invoice/customer/
 * lead state remains pending until the leased projector applies it.
 */
export async function recordCommittedPayment(
  db: LifecycleDb,
  input: CommittedPaymentInput,
): Promise<CommittedPaymentResult> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error("Payment amount must be positive");

  const effectiveAt = input.effectiveAt ?? `${input.date}T00:00:00.000Z`;
  let rpcName: "record_offline_payment" | "record_provider_payment";
  let args: Record<string, unknown>;

  if (input.provider) {
    const providerPaymentId = input.providerPaymentId?.trim();
    if (!providerPaymentId) throw new Error("A provider payment ID is required");
    if (!input.currency?.trim()) throw new Error("Provider payment currency is required");
    const operationId = input.operationId && UUID_RE.test(input.operationId)
      ? input.operationId
      : uuidv5(`${input.businessId}:${input.provider}:${providerPaymentId}`, PROVIDER_OPERATION_NAMESPACE);
    rpcName = "record_provider_payment";
    args = {
      p_business_id: input.businessId,
      p_invoice_id: input.invoiceId,
      p_provider: input.provider,
      p_provider_payment_id: providerPaymentId,
      p_provider_final_status: input.providerFinalStatus ?? "succeeded",
      p_amount: input.amount,
      p_currency: input.currency,
      p_effective_at: effectiveAt,
      p_operation_id: operationId,
      p_actor_id: input.userId,
      p_provider_session_id: input.providerSessionId ?? null,
      p_provider_fee: input.providerFee ?? null,
      p_provider_platform_fee: input.providerPlatformFee ?? null,
      p_provider_gross_amount: input.providerGrossAmount ?? input.amount,
      p_surcharge_amount: input.surchargeAmount ?? 0,
      p_provider_account_id: input.providerAccountId ?? null,
    };
  } else {
    if (!input.operationId || !UUID_RE.test(input.operationId)) throw new Error("A stable payment operation ID is required");
    if (!input.method.trim()) throw new Error("Payment method is required");
    if (!input.reference?.trim() && !input.notes?.trim()) throw new Error("Payment reference or note is required");
    rpcName = "record_offline_payment";
    args = {
      p_business_id: input.businessId,
      p_invoice_id: input.invoiceId,
      p_amount: input.amount,
      p_effective_at: effectiveAt,
      p_method: input.method,
      p_reference: input.reference ?? null,
      p_notes: input.notes ?? null,
      p_operation_id: input.operationId,
      p_actor_id: input.userId,
    };
  }

  const { data, error } = await db.rpc(rpcName, args).single();
  if (error) throw new Error(error.message ?? "Could not record payment evidence");
  if (!data?.payment_id || !data?.outbox_id) throw new Error("Payment command returned incomplete evidence");
  return {
    kind: data.already_recorded ? "reused" : "created",
    paymentId: data.payment_id,
    outboxId: data.outbox_id,
    projection: "pending",
  };
}
