import { CustomerForm } from "@/components/customers/customer-form";
import { getBusiness } from "@/lib/actions/business";
import { getClientFieldConfig } from "@/lib/actions/client-fields";
import { PageHeader } from "@/components/layout/page-header";

export default async function NewCustomerPage() {
  // A failed config load is REPORTED, not swallowed. Returning empty fields on
  // error is indistinguishable from "this business has no extra fields", which
  // makes a broken page look like a configured one.
  const [business, fieldConfig] = await Promise.all([
    getBusiness().catch(() => null),
    getClientFieldConfig().then(
      (c) => ({ config: c, error: null as string | null }),
      (e: unknown) => ({ config: null, error: e instanceof Error ? e.message : "Couldn't load your client settings" }),
    ),
  ]);

  return (
    <div className="max-w-3xl mx-auto">
      <PageHeader
        title="New lead account"
        subtitle="Create an account for quoting and onboarding; payment promotes it to Customer"
      />
      {fieldConfig.error && (
        <p className="mb-4 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {fieldConfig.error} — the standard fields below still work.
        </p>
      )}
      <CustomerForm
        businessCountry={business?.country ?? null}
        clientFields={fieldConfig.config?.fields ?? []}
        accountTypes={fieldConfig.config?.accountTypes ?? []}
        onboardingForms={[]}
        allowSecureFill={false}
        cardProviders={{
          stripeEnabled: !!business?.stripe_charges_enabled,
          revolutEnabled: !!business?.revolut_enabled,
        }}
      />
    </div>
  );
}
