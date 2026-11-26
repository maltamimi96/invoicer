"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Loader2, Building2, CreditCard, CheckCircle, Upload, X } from "@/components/ui/icons";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INDUSTRY_PRESETS } from "@/lib/plugins/presets";
import { applyIndustryPreset } from "@/lib/actions/plugins";
import Image from "next/image";

const steps = [
  { id: 1, title: "Business Details", icon: Building2 },
  { id: 2, title: "Payment Info", icon: CreditCard },
  { id: 3, title: "All done!", icon: CheckCircle },
];

const step1Schema = z.object({
  name: z.string().min(1, "Business name is required"),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  postcode: z.string().optional(),
  country: z.string().optional(),
  tax_number: z.string().optional(),
});

const step2Schema = z.object({
  bank_name: z.string().optional(),
  bank_account_name: z.string().optional(),
  bank_account_number: z.string().optional(),
  bank_sort_code: z.string().optional(),
  bank_iban: z.string().optional(),
  payment_terms: z.string().optional(),
});

type Step1Data = z.infer<typeof step1Schema>;
type Step2Data = z.infer<typeof step2Schema>;

/**
 * useSearchParams() opts a page out of static prerendering, and Next refuses
 * to build unless the bailout is contained by a Suspense boundary. The wrapper
 * below is that boundary — without it the whole build fails at the prerender
 * step, which the compile step reports as success.
 */
export default function OnboardingPage() {
  return (
    <Suspense fallback={null}>
      <OnboardingWizard />
    </Suspense>
  );
}

function OnboardingWizard() {
  const router = useRouter();
  const supabase = createClient();
  const [step, setStep] = useState(1);
  const [step1Data, setStep1Data] = useState<Step1Data | null>(null);
  // Arriving from /trades or /agencies already answers "what kind of business
  // is this", so the step is pre-filled and hidden rather than asked twice.
  const searchParams = useSearchParams();
  const presetFromHub = searchParams.get("solution") ?? "";
  const cameFromHub = INDUSTRY_PRESETS.some((p) => p.id === presetFromHub);
  const [industry, setIndustry] = useState<string>(cameFromHub ? presetFromHub : "trades");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const form1 = useForm<Step1Data>({ resolver: zodResolver(step1Schema) });
  const form2 = useForm<Step2Data>({ resolver: zodResolver(step2Schema), defaultValues: { payment_terms: "Payment due within 30 days of invoice date." } });

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
  };

  const handleStep1 = (data: Step1Data) => {
    setStep1Data(data);
    setStep(2);
  };

  const handleStep2 = async (data: Step2Data) => {
    if (!step1Data) return;
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      let logo_url: string | null = null;

      if (logoFile) {
        const ext = logoFile.name.split(".").pop();
        const path = `${user.id}/logo.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("logos")
          .upload(path, logoFile, { upsert: true });
        if (!uploadError) {
          const { data: urlData } = supabase.storage.from("logos").getPublicUrl(path);
          logo_url = urlData.publicUrl;
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: created, error } = await (supabase.from("businesses") as any).upsert({
        user_id: user.id,
        ...step1Data,
        ...data,
        logo_url,
        industry_preset: industry === "other" ? null : industry,
      }).select("id").single();

      if (error) throw error;

      // Shape the app for their business type (plugin bundle + labels).
      // Best-effort: a preset failure must never block signup.
      if (created?.id && industry !== "other") {
        try { await applyIndustryPreset(created.id, industry); } catch { /* defaults apply */ }
      }
      setStep(3);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : (typeof err === "object" && err !== null && "message" in err ? String((err as Record<string, unknown>).message) : JSON.stringify(err));
      toast.error(msg || "Something went wrong");
    } finally {
      setSaving(false);
    }
  };

  const slideVariants = {
    enter: { opacity: 0, x: 40 },
    center: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: -40 },
  };

  return (
    <div className="flex min-h-screen items-start justify-center bg-gradient-to-b from-background to-muted/30 px-4 py-8 sm:px-6 sm:py-12">
      <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-8">
        {/* Progress steps */}
        <div className="mb-10 flex items-center justify-center gap-2 sm:gap-3" aria-label={`Setup progress: step ${step} of ${steps.length}`}>
          {steps.map((s, i) => (
            <div key={s.id} className="flex items-center gap-3">
              <div aria-current={step === s.id ? "step" : undefined} className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium transition-all duration-300 ${step >= s.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                <s.icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{s.title}</span>
              </div>
              {i < steps.length - 1 && <div aria-hidden className={`h-px w-5 transition-colors duration-300 sm:w-8 ${step > s.id ? "bg-primary" : "bg-border"}`} />}
            </div>
          ))}
        </div>

        <AnimatePresence mode="wait">
          {step === 1 && (
            <motion.div key="step1" variants={slideVariants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.3 }}>
              <div className="mb-6">
                <h1 className="text-2xl font-bold">Your business details</h1>
                <p className="text-sm text-muted-foreground mt-1">This will appear on your invoices and quotes</p>
                {cameFromHub && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Setting up{" "}
                    <strong className="text-foreground">
                      {INDUSTRY_PRESETS.find((p) => p.id === presetFromHub)?.label}
                    </strong>
                    . You can turn any module on or off later.
                  </p>
                )}
              </div>

              {/* Industry — shapes which modules the app starts with.
                  Hidden when they arrived through /trades or /agencies: the
                  hub already answered it, and asking again is the confusing
                  signup the split exists to remove. */}
              <fieldset className={cameFromHub ? "hidden" : "mb-8"}>
                <legend className="text-sm font-medium">What kind of business are you?</legend>
                <div className="mt-2 grid gap-2">
                  {[...INDUSTRY_PRESETS.map((p) => ({ id: p.id, label: p.label, description: p.description })),
                    { id: "other", label: "Something else", description: "Start with everything on — tailor it later from the Plugins page." },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setIndustry(opt.id)}
                      className={`text-left rounded-xl border p-3 transition-colors ${
                        industry === opt.id ? "border-primary bg-primary/5 ring-1 ring-primary/30" : "border-border hover:border-primary/40"
                      }`}
                    >
                      <p className="text-sm font-medium">{opt.label}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{opt.description}</p>
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-1.5">This just picks your starting toolset — you can turn any module on or off later.</p>
              </fieldset>

              {/* Logo upload */}
              <div className="mb-6">
                <Label htmlFor="logo-upload">Logo (optional)</Label>
                <div className="mt-2 flex items-center gap-4">
                  <div className="w-20 h-20 rounded-xl border-2 border-dashed border-border flex items-center justify-center overflow-hidden bg-muted/40">
                    {logoPreview ? (
                      <Image src={logoPreview} alt="Logo preview" width={80} height={80} className="object-contain w-full h-full" />
                    ) : (
                      <Upload className="w-6 h-6 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <label htmlFor="logo-upload" className="cursor-pointer">
                      <Button type="button" variant="outline" size="sm" asChild>
                        <span><Upload className="w-3.5 h-3.5 mr-1.5" />Upload logo</span>
                      </Button>
                      <input id="logo-upload" type="file" accept="image/*" className="hidden" onChange={handleLogoChange} />
                    </label>
                    {logoPreview && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => { setLogoFile(null); setLogoPreview(null); }}>
                        <X className="w-3.5 h-3.5 mr-1.5" />Remove
                      </Button>
                    )}
                    <p className="text-xs text-muted-foreground">PNG, JPG or SVG, max 2MB</p>
                  </div>
                </div>
              </div>

              <form onSubmit={form1.handleSubmit(handleStep1)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="business-name">Business / Trading name <span className="text-destructive" aria-hidden>*</span></Label>
                  <Input id="business-name" autoComplete="organization" placeholder="Acme Ltd" aria-invalid={!!form1.formState.errors.name} aria-describedby={form1.formState.errors.name ? "business-name-error" : undefined} {...form1.register("name")} />
                  {form1.formState.errors.name && <p id="business-name-error" role="alert" className="text-xs font-medium text-destructive">{form1.formState.errors.name.message}</p>}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="business-email">Email</Label>
                    <Input id="business-email" type="email" autoComplete="email" placeholder="info@acme.com" {...form1.register("email")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="business-phone">Phone</Label>
                    <Input id="business-phone" type="tel" autoComplete="tel" placeholder="+44 7700 000000" {...form1.register("phone")} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="business-address">Address</Label>
                  <Input id="business-address" autoComplete="street-address" placeholder="123 High Street" {...form1.register("address")} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="col-span-1 space-y-1.5">
                    <Label htmlFor="business-city">City</Label>
                    <Input id="business-city" autoComplete="address-level2" placeholder="London" {...form1.register("city")} />
                  </div>
                  <div className="col-span-1 space-y-1.5">
                    <Label htmlFor="business-postcode">Postcode</Label>
                    <Input id="business-postcode" autoComplete="postal-code" placeholder="SW1A 1AA" {...form1.register("postcode")} />
                  </div>
                  <div className="col-span-1 space-y-1.5">
                    <Label htmlFor="business-country">Country</Label>
                    <Input id="business-country" autoComplete="country-name" placeholder="United Kingdom" {...form1.register("country")} defaultValue="United Kingdom" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="business-tax-number">VAT / Tax number</Label>
                  <Input id="business-tax-number" placeholder="GB123456789" {...form1.register("tax_number")} />
                </div>
                <Button type="submit" className="w-full mt-2">Continue</Button>
              </form>
            </motion.div>
          )}

          {step === 2 && (
            <motion.div key="step2" variants={slideVariants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.3 }}>
              <div className="mb-6">
                <h1 className="text-2xl font-bold">Payment information</h1>
                <p className="text-sm text-muted-foreground mt-1">Shown on invoices to help clients pay you</p>
              </div>
              <form onSubmit={form2.handleSubmit(handleStep2)} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="bank-name">Bank name</Label>
                  <Input id="bank-name" autoComplete="off" placeholder="Barclays" {...form2.register("bank_name")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-account-name">Account name</Label>
                  <Input id="bank-account-name" autoComplete="off" placeholder="Acme Ltd" {...form2.register("bank_account_name")} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="bank-account-number">Account number</Label>
                    <Input id="bank-account-number" inputMode="numeric" autoComplete="off" placeholder="12345678" {...form2.register("bank_account_number")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bank-sort-code">Sort code</Label>
                    <Input id="bank-sort-code" inputMode="numeric" autoComplete="off" placeholder="00-00-00" {...form2.register("bank_sort_code")} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bank-iban">IBAN <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input id="bank-iban" autoComplete="off" placeholder="GB29NWBK60161331926819" {...form2.register("bank_iban")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="payment-terms">Default payment terms</Label>
                  <Input id="payment-terms" {...form2.register("payment_terms")} />
                </div>
                <div className="flex gap-3 mt-2">
                  <Button type="button" variant="outline" className="flex-1" onClick={() => setStep(1)}>Back</Button>
                  <Button type="submit" className="flex-1" disabled={saving}>
                    {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Finish setup
                  </Button>
                </div>
              </form>
            </motion.div>
          )}

          {step === 3 && (
            <motion.div key="step3" variants={slideVariants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.3 }} className="text-center py-8">
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 200, damping: 15 }} className="w-20 h-20 rounded-full bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center mx-auto mb-6">
                <CheckCircle className="w-10 h-10 text-emerald-600 dark:text-emerald-400" />
              </motion.div>
              <h1 className="text-2xl font-bold mb-2">You&apos;re all set!</h1>
              <p className="text-muted-foreground mb-8">Your workspace is ready. Start creating professional invoices right away.</p>
              <Button className="w-full" size="lg" onClick={() => router.push("/dashboard")}>
                Go to dashboard
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
