import { notFound } from "next/navigation";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { ArrowLeft, FileCheck, Download } from "@/components/ui/icons";
import { AcceptQuoteButton } from "@/components/customer-portal/accept-quote-button";
import { AcceptAndDepositButton } from "@/components/customer-portal/accept-and-deposit-button";
import { DEFAULT_DEPOSIT_PERCENT } from "@/lib/stripe";
import { customerAllowsCard } from "@/lib/payment-methods";
import type { LineItem } from "@/types/database";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" as const };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: any, name: string) => sb.from(name);

export default async function PortalQuotePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; id: string }>;
  searchParams: Promise<{ acceptance?: string }>;
}) {
  const { token, id } = await params;
  const { acceptance: acceptanceToken } = await searchParams;
  const sb = createAdminClient();

  const { data: link } = await tbl(sb, "customer_portal_tokens")
    .select("business_id, customer_id, expires_at, revoked_at")
    .eq("token", token)
    .maybeSingle();

  if (!link || link.revoked_at) notFound();
  if (link.expires_at && new Date(link.expires_at) < new Date()) notFound();

  const [{ data: quote }, { data: business }, { data: customer }] = await Promise.all([
    tbl(sb, "quotes")
      .select("*")
      .eq("id", id)
      .eq("business_id", link.business_id)
      .eq("customer_id", link.customer_id)
      .maybeSingle(),
    tbl(sb, "businesses").select("name, logo_url, currency, phone, email, stripe_charges_enabled, deposit_percent").eq("id", link.business_id).maybeSingle(),
    tbl(sb, "customers").select("name, company, email, phone, address, city, postcode, country, allowed_payment_methods").eq("id", link.customer_id).maybeSingle(),
  ]);

  if (!quote) notFound();

  const currency = business?.currency || "GBP";
  const lineItems: LineItem[] = quote.line_items || [];
  const isAcceptable = quote.status !== "accepted" && quote.status !== "rejected" && quote.status !== "expired";

  // Deposit-by-card option: business has Stripe enabled + a non-zero deposit %.
  const depositPct = business?.deposit_percent != null ? Number(business.deposit_percent) : DEFAULT_DEPOSIT_PERCENT;
  const canPayDeposit = !!business?.stripe_charges_enabled && depositPct > 0 && Number(quote.total) > 0
    && customerAllowsCard(customer?.allowed_payment_methods);
  const depositAmount = Math.round((Number(quote.total) * depositPct) / 100 * 100) / 100;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b border-border bg-card">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Link href={`/portal/${token}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm text-foreground/80 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
          <div className="flex items-center gap-3">
            {business?.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img loading="lazy" decoding="async" src={business.logo_url} alt={business.name} className="w-14 h-14 sm:w-16 sm:h-16 rounded-lg object-contain bg-white border border-border p-1" />
            ) : null}
            <div className="text-right">
              <p className="font-semibold text-sm">{business?.name}</p>
              {business?.phone && <p className="text-xs text-muted-foreground">{business.phone}</p>}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 sm:px-6 sm:py-9 space-y-6">
        {/* Title */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <FileCheck className="w-6 h-6 text-violet-500" />
              <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">Quote #{quote.number}</h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              From {business?.name} · Issued {formatDate(quote.issue_date)} · Expires {formatDate(quote.expiry_date)}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <a
              href={`/api/pdf/quote/${quote.id}?token=${token}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border bg-card text-sm font-medium hover:bg-muted transition-colors"
            >
              <Download className="w-3.5 h-3.5" /> Download PDF
            </a>
            <StatusBadge status={quote.status} />
          </div>
        </div>

        {/* Customer */}
        <Card className="p-5">
          <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Prepared for</p>
          <p className="text-lg font-semibold mt-1">{customer?.name}</p>
          {customer?.company && <p className="text-sm text-muted-foreground">{customer.company}</p>}
          {(customer?.address || customer?.city) && (
            <p className="text-sm text-muted-foreground whitespace-pre-line mt-1">
              {[customer.address, [customer.city, customer.postcode].filter(Boolean).join(" "), customer.country].filter(Boolean).join("\n")}
            </p>
          )}
          {customer?.email && <p className="text-sm text-muted-foreground mt-1">{customer.email}</p>}
        </Card>

        {/* Line items */}
        {/* overflow-x-auto, not overflow-hidden.
            The three right-hand columns are w-16 + w-28 + w-28 = 288px of
            FIXED width, plus 128px of cell padding, before the Item column is
            given anything. On a 375px phone that has ~263px to work with, and
            `overflow-hidden` clipped the difference — so the customer could
            not see the Total column of the invoice they were being asked to
            pay. Now it scrolls, and min-w keeps the columns readable rather
            than crushing them into each other. */}
        <Card className="p-0 overflow-x-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Item</th>
                <th className="text-right px-4 py-3 font-semibold w-16">Qty</th>
                <th className="text-right px-4 py-3 font-semibold w-28">Unit</th>
                <th className="text-right px-4 py-3 font-semibold w-28">Total</th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((li) => (
                <tr key={li.id} className="border-t border-border/50">
                  <td className="px-4 py-3">
                    <p className="font-medium">{li.name}</p>
                    {li.description && <p className="text-xs text-muted-foreground mt-0.5">{li.description}</p>}
                  </td>
                  <td className="px-4 py-3 text-right">{li.quantity}</td>
                  <td className="px-4 py-3 text-right">{formatCurrency(li.unit_price, currency)}</td>
                  <td className="px-4 py-3 text-right font-medium">{formatCurrency(li.total, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        {/* Totals */}
        <div className="flex justify-end">
          <Card className="p-5 w-full max-w-xs">
            <Row label="Subtotal" value={formatCurrency(quote.subtotal, currency)} />
            {quote.discount_amount > 0 && <Row label="Discount" value={`-${formatCurrency(quote.discount_amount, currency)}`} />}
            {quote.tax_total > 0 && <Row label="Tax" value={formatCurrency(quote.tax_total, currency)} />}
            <div className="border-t border-border my-2" />
            <Row label="Total" value={formatCurrency(quote.total, currency)} bold />
          </Card>
        </div>

        {/* Notes / terms */}
        {(quote.notes || quote.terms) && (
          <Card className="p-5 space-y-3">
            {quote.notes && (
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Notes</p>
                <p className="text-sm mt-1 whitespace-pre-line">{quote.notes}</p>
              </div>
            )}
            {quote.terms && (
              <div>
                <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Terms</p>
                <p className="text-sm mt-1 whitespace-pre-line">{quote.terms}</p>
              </div>
            )}
          </Card>
        )}

        {/* Action */}
        {isAcceptable && acceptanceToken ? (
          <Card className="p-6 border-emerald-500/30 bg-emerald-500/5 text-center space-y-3">
            <p className="text-sm">Happy with this quote? Accept and we&apos;ll get started.</p>
            <div className="flex flex-col items-center gap-3">
              {canPayDeposit && (
                <AcceptAndDepositButton
                  token={token}
                  quoteId={quote.id}
                  acceptanceToken={acceptanceToken}
                  label={`Accept & pay ${depositPct}% deposit (${formatCurrency(depositAmount, currency)})`}
                />
              )}
              <AcceptQuoteButton token={token} quoteId={quote.id} acceptanceToken={acceptanceToken} />
              {canPayDeposit && (
                <p className="text-xs text-muted-foreground">
                  Pay a deposit now by card, or accept and arrange payment separately.
                </p>
              )}
            </div>
          </Card>
        ) : quote.status === "accepted" ? (
          <Card className="p-6 border-emerald-500/30 bg-emerald-500/5 text-center">
            <p className="font-medium text-emerald-600 dark:text-emerald-400">✓ Quote accepted</p>
            <p className="text-xs text-muted-foreground mt-1">Thanks — we&apos;ll be in touch shortly.</p>
          </Card>
        ) : isAcceptable ? (
          <Card className="p-6 text-center">
            <p className="text-sm">Open the secure link from the quote email or SMS to accept online.</p>
          </Card>
        ) : null}

        <footer className="text-center text-xs text-muted-foreground py-6 border-t">
          Powered by Kirei
        </footer>
      </main>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between text-sm ${bold ? "font-bold text-base" : ""}`}>
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    accepted: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    sent: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    rejected: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
    expired: "bg-muted text-muted-foreground",
    draft: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  };
  return <Badge variant="secondary" className={map[status] || "bg-muted"}>{status}</Badge>;
}
