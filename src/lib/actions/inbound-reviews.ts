"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { getUser } from "@/lib/auth";
import { getActiveBizId } from "@/lib/active-business";
import { assertBusinessAction } from "@/lib/authz/business-action-server";
import { getInboundReview, getInboundReviewDetailV2, listInboundReviews, REVIEW_UNAVAILABLE, type InboundReviewDb } from "@/lib/lifecycle/inbound-review-reads";
import {
  InboundReviewCorrectionError,
  INBOUND_REVIEW_RESOLUTION_UNAVAILABLE,
  parseInboundIdentityCorrection,
  resolveInboundIdentityIncomplete,
  type InboundReviewResolutionDb,
  type InboundReviewResolutionReceipt,
} from "@/lib/lifecycle/inbound-review-resolution";

async function context() {
  const db = await createClient(), user = await getUser();
  const businessId = await getActiveBizId(db, user.id);
  await assertBusinessAction(db, user.id, businessId, "identity_conflict");
  return { db: db as unknown as InboundReviewDb, businessId };
}
/** Navigation hint only; every read still checks current authority in SQL. */
export async function canReadInboundReviews(): Promise<boolean> {
  try { await context(); return true; } catch { return false; }
}
export async function listOpenInboundReviews(cursor?: string, limit = 25) {
  try {
    const { db, businessId } = await context();
    return await listInboundReviews(db, businessId, { cursor, limit });
  } catch { throw new Error(REVIEW_UNAVAILABLE); }
}
export async function getOpenInboundReview(id: string) {
  try {
    const { db, businessId } = await context();
    return await getInboundReview(db, businessId, id);
  } catch { throw new Error(REVIEW_UNAVAILABLE); }
}
export async function getInboundReviewDetail(id: string) {
  try {
    const { db, businessId } = await context();
    return await getInboundReviewDetailV2(db, businessId, id);
  } catch { throw new Error(REVIEW_UNAVAILABLE); }
}

export type InboundReviewResolutionActionResult =
  | { ok: true; receipt: InboundReviewResolutionReceipt }
  | { ok: false; message: string; fieldErrors?: Partial<Record<"name" | "email" | "phone" | "form", string>> };

export async function resolveIncompleteInboundReview(value: unknown): Promise<InboundReviewResolutionActionResult> {
  try {
    const { db, businessId } = await context();
    const input = parseInboundIdentityCorrection(value);
    const receipt = await resolveInboundIdentityIncomplete(db as unknown as InboundReviewResolutionDb, businessId, input);
    revalidatePath(`/inbound-reviews/${receipt.reviewId}`);
    revalidatePath("/inbound-reviews");
    revalidatePath("/leads");
    revalidatePath(`/leads/${receipt.leadId}`);
    return { ok: true, receipt };
  } catch (error) {
    if (error instanceof InboundReviewCorrectionError
      && ["name", "email", "phone", "form"].includes(error.field)) {
      return { ok: false, message: "Check the correction and try again.", fieldErrors: { [error.field]: error.message } };
    }
    return { ok: false, message: INBOUND_REVIEW_RESOLUTION_UNAVAILABLE };
  }
}
