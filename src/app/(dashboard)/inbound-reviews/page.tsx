import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { listOpenInboundReviews } from "@/lib/actions/inbound-reviews";
import { INBOUND_REVIEW_WEB_NOTICE, type InboundReviewPage } from "@/lib/lifecycle/inbound-review-reads";

export default async function InboundReviewsPage({ searchParams }: {
  searchParams: Promise<{ cursor?: string | string[] }>;
}) {
  const { cursor } = await searchParams;
  let page: InboundReviewPage;
  try {
    if (Array.isArray(cursor)) throw new Error("Review unavailable");
    page = await listOpenInboundReviews(cursor);
  } catch {
    return <section><PageHeader title="Inbound reviews" /><p role="status">Review unavailable.</p></section>;
  }
  return <section>
    <PageHeader title="Inbound reviews" subtitle={INBOUND_REVIEW_WEB_NOTICE} />
    {!page.items.length ? <p className="ch-empty">No open inbound reviews.</p> :
      <div className="ch-table-wrap overflow-x-auto"><table className="ch-table">
        <caption className="sr-only">Open inbound reviews, newest first</caption>
        <thead><tr><th scope="col">Review</th><th scope="col">Reason</th><th scope="col">Source</th><th scope="col">Queued (UTC)</th></tr></thead>
        <tbody>{page.items.map(item => <tr key={item.id}>
          <td><Link prefetch={false} href={`/inbound-reviews/${item.id}`} className="underline">{item.reviewType.replaceAll("_", " ")}</Link>
            {!item.evidenceAvailable && <p className="text-sm text-muted-foreground">Evidence unavailable</p>}</td>
          <td>{item.reasonCode?.replaceAll("_", " ") ?? "Unspecified"}</td>
          <td>{item.sourceCategory?.replaceAll("_", " ") ?? "Unavailable"}</td>
          <td><time dateTime={item.createdAt}>{item.createdAt.slice(0, 19).replace("T", " ")}</time></td>
        </tr>)}</tbody>
      </table></div>}
    <nav aria-label="Review pages" className="mt-4 flex gap-4">
      {cursor && <Link prefetch={false} href="/inbound-reviews" className="underline">Newest reviews</Link>}
      {page.nextCursor && <Link prefetch={false} href={`/inbound-reviews?cursor=${encodeURIComponent(page.nextCursor)}`} className="underline">Older reviews</Link>}
    </nav>
  </section>;
}
