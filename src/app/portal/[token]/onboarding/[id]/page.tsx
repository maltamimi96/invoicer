import { notFound } from "next/navigation";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { ArrowLeft, ClipboardList } from "@/components/ui/icons";
import { isEncryptedAnswer } from "@/lib/onboarding/crypto";
import { OnboardingFill } from "@/components/customer-portal/onboarding-fill";
import type { OnboardingField, OnboardingAnswers } from "@/types/database";

export const dynamic = "force-dynamic";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: any, name: string) => sb.from(name);

export default async function PortalOnboardingPage({ params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const sb = createAdminClient();

  const { data: link } = await tbl(sb, "customer_portal_tokens")
    .select("business_id, customer_id, expires_at, revoked_at").eq("token", token).maybeSingle();
  if (!link || link.revoked_at) notFound();
  if (link.expires_at && new Date(link.expires_at) < new Date()) notFound();

  const { data: request } = await tbl(sb, "onboarding_requests")
    .select("id, form_id, status, eligibility_revoked_at").eq("id", id)
    .eq("business_id", link.business_id).eq("customer_id", link.customer_id).maybeSingle();
  if (!request || request.eligibility_revoked_at) notFound();

  const [{ data: form }, { data: business }, { data: response }] = await Promise.all([
    tbl(sb, "onboarding_forms").select("name, description, schema, settings, status, purpose")
      .eq("id", request.form_id).eq("business_id", link.business_id).maybeSingle(),
    tbl(sb, "businesses").select("name, logo_url, phone").eq("id", link.business_id).maybeSingle(),
    tbl(sb, "onboarding_responses").select("answers, draft, submitted_at").eq("request_id", id).maybeSingle(),
  ]);
  if (!form || form.status !== "active" || form.purpose !== "customer_onboarding") notFound();

  const schema = (form.schema ?? []) as OnboardingField[];
  // Never ship ciphertext to the browser — mark saved secure answers instead.
  const initialAnswers: OnboardingAnswers = {};
  for (const [k, v] of Object.entries((response?.answers ?? {}) as OnboardingAnswers)) {
    initialAnswers[k] = isEncryptedAnswer(v) ? { saved: true } : v;
  }

  const submitted = request.status === "completed" && !form.settings?.allow_edit_after_submit;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 border-b border-border bg-card">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Link href={`/portal/${token}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm text-foreground/80 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
          <div className="flex items-center gap-3">
            {business?.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img loading="lazy" decoding="async" src={business.logo_url} alt={business.name} className="w-12 h-12 rounded-lg object-contain bg-white border border-border p-1" />
            ) : null}
            <div className="text-right">
              <p className="font-semibold text-sm">{business?.name}</p>
              {business?.phone && <p className="text-xs text-muted-foreground">{business.phone}</p>}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-6 sm:px-6 sm:py-9">
        <div className="mb-2 flex items-start gap-2">
          <ClipboardList className="mt-1 size-5 shrink-0 text-primary" />
          <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{form.name}</h1>
        </div>
        {form.description && <p className="mb-6 max-w-prose text-sm leading-relaxed text-foreground/80">{form.description}</p>}

        <OnboardingFill
          token={token}
          requestId={id}
          fields={schema}
          initialAnswers={initialAnswers}
          alreadySubmitted={submitted}
          thankYouMessage={form.settings?.thank_you_message ?? null}
        />

        <footer className="text-center text-xs text-muted-foreground py-8">Powered by Kirei</footer>
      </main>
    </div>
  );
}
