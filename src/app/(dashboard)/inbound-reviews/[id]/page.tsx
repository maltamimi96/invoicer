import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { InboundReviewResolutionForm } from "@/components/leads/inbound-review-resolution-form";
import { getInboundReviewDetail } from "@/lib/actions/inbound-reviews";
import { REVIEW_ORIGINAL_ONLY, type InboundReviewDetailV2 } from "@/lib/lifecycle/inbound-review-reads";

export default async function InboundReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let review: InboundReviewDetailV2;
  try { review = await getInboundReviewDetail(id); }
  catch { return <section><PageHeader title="Inbound review" /><p role="status">Review unavailable.</p></section>; }
  return <section>
    <PageHeader title="Inbound review" subtitle={review.status === "resolved" ? "Resolved inbound identity review." : "Original evidence is read-only."} />
    <Link prefetch={false} href="/inbound-reviews" className="underline">Back to open reviews</Link>
    <p className="mt-4">{review.reviewType.replaceAll("_", " ")} · {review.reasonCode?.replaceAll("_", " ") ?? "Unspecified reason"}</p>
    {review.reviewType === "inbound_event_conflict" && <p className="mt-3" role="note">{REVIEW_ORIGINAL_ONLY}</p>}
    {!review.evidenceAvailable ? <p role="status" className="mt-4">Evidence unavailable.</p> :
      <div className="sentry-block ph-no-capture mt-4 rounded-xl border p-4" data-private data-sentry-mask>
        <h2 className="text-lg font-semibold">Original submission</h2>
        <p className="mt-2 break-words">Source: {review.sourceCategory} · {review.sourceNamespace}</p>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">{Object.entries(review.original!).map(([field, value]) =>
          <div key={field} className="min-w-0"><dt className="font-medium capitalize">{field}</dt><dd className="whitespace-pre-wrap break-words">{value ?? "Not supplied"}</dd></div>
        )}</dl>
      </div>}
    {review.status === "resolved" && <div className="sentry-block ph-no-capture mt-4 min-w-0 rounded-xl border border-ok/40 bg-ok/15 p-4 text-foreground" data-private data-sentry-mask>
      <h2 className="text-lg font-semibold text-ok">Resolved</h2>
      <p className="mt-1 text-sm">Corrected identity</p>
      <dl className="mt-3 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        {Object.entries(review.correction).map(([field, value]) => <div className="min-w-0" key={field}>
          <dt className="font-medium capitalize">{field}</dt><dd className="break-words">{value ?? "Not supplied"}</dd>
        </div>)}
      </dl>
      <Link className="mt-4 inline-flex min-h-11 items-center text-ok underline" href={`/leads/${review.resolution.leadId}`}>View linked Lead</Link>
    </div>}
    {review.status === "open" && review.reviewType === "inbound_identity_incomplete" && review.evidenceAvailable &&
      <InboundReviewResolutionForm reviewId={review.id} initial={review.original ?? { name: null, email: null, phone: null }} />}
    {review.status === "open" && review.reviewType !== "inbound_identity_incomplete" &&
      <p role="note" className="mt-4 rounded-xl border p-4">This conflict is read-only. Resolve it through a separately reviewed conflict workflow.</p>}
  </section>;
}
