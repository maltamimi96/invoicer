"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  resolveIncompleteInboundReview,
  type InboundReviewResolutionActionResult,
} from "@/lib/actions/inbound-reviews";

export function InboundReviewResolutionForm({ reviewId, initial }: {
  reviewId: string;
  initial: { name: string | null; email: string | null; phone: string | null };
}) {
  const router = useRouter();
  const operationId = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<InboundReviewResolutionActionResult | null>(null);

  if (result?.ok) {
    return <div className="sentry-block ph-no-capture mt-4 min-w-0 rounded-xl border border-ok/40 bg-ok/15 p-4 text-foreground" role="status" data-private data-sentry-mask>
      <p className="font-semibold text-ok">Resolved</p>
      <p className="mt-1 break-words text-sm">A new Lead was created from the corrected identity.</p>
      <Link className="mt-3 inline-flex min-h-11 items-center text-ok underline" href={`/leads/${result.receipt.leadId}`}>View linked Lead</Link>
    </div>;
  }

  const errors = result && !result.ok ? result.fieldErrors : undefined;
  return <form className="sentry-block ph-no-capture mt-4 min-w-0 space-y-4 rounded-xl border p-4" data-private data-sentry-mask onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    operationId.current ??= crypto.randomUUID();
    startTransition(async () => {
      try {
        const next = await resolveIncompleteInboundReview({
          reviewId,
          operationId: operationId.current,
          name: data.get("name"),
          email: data.get("email"),
          phone: data.get("phone"),
        });
        setResult(next);
        if (next.ok) router.refresh();
      } catch {
        setResult({ ok: false, message: "Resolution unavailable. Please try again." });
      }
    });
  }}>
    <div>
      <h2 className="text-lg font-semibold">Correct identity and create Lead</h2>
      <p className="mt-1 text-sm text-muted-foreground">Enter a name and at least one valid email or international E.164 phone number.</p>
    </div>
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
      <label className="min-w-0 space-y-1 sm:col-span-2">Name
        <Input name="name" defaultValue={initial.name ?? ""} maxLength={200} required aria-invalid={Boolean(errors?.name)} />
        {errors?.name && <span className="block text-sm text-destructive">{errors.name}</span>}
      </label>
      <label className="min-w-0 space-y-1">Email
        <Input name="email" defaultValue={initial.email ?? ""} maxLength={320} inputMode="email" aria-invalid={Boolean(errors?.email)} />
        {errors?.email && <span className="block text-sm text-destructive">{errors.email}</span>}
      </label>
      <label className="min-w-0 space-y-1">Phone
        <Input name="phone" defaultValue={initial.phone ?? ""} maxLength={32} inputMode="tel" placeholder="+61400111222" aria-invalid={Boolean(errors?.phone)} />
        {errors?.phone && <span className="block text-sm text-destructive">{errors.phone}</span>}
      </label>
    </div>
    {errors?.form && <p role="alert" className="break-words text-sm text-destructive">{errors.form}</p>}
    {result && !result.ok && <p role="alert" aria-live="assertive" className="break-words text-sm text-destructive">{result.message}</p>}
    <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? "Resolving…" : "Resolve and create Lead"}</Button>
  </form>;
}

