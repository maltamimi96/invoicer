import {
  getInboundReview,
  listInboundReviews,
  type InboundReviewDetail,
  type InboundReviewSummary,
} from "../../../src/lib/lifecycle/inbound-review-reads";
import { supabase } from "./supabase";

export type { InboundReviewDetail, InboundReviewSummary };

export async function listMobileInboundReviews(
  businessId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<{ items: InboundReviewSummary[]; nextCursor: string | null }> {
  if (!businessId) throw new Error("Review unavailable");

  try {
    return await listInboundReviews(supabase, businessId, options);
  } catch {
    throw new Error("Review unavailable");
  }
}

export async function getMobileInboundReview(
  businessId: string,
  reviewId: string,
): Promise<InboundReviewDetail> {
  if (!businessId || !reviewId) throw new Error("Review unavailable");

  try {
    return await getInboundReview(supabase, businessId, reviewId);
  } catch {
    throw new Error("Review unavailable");
  }
}
