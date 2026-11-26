"use client";

import { useState } from "react";
import { Loader2, Check } from "@/components/ui/icons";
import { SOLUTIONS } from "@/lib/marketing/solutions";

export function ContactForm({ defaultSolution }: { defaultSolution?: string }) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/marketing/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.fromEntries(fd.entries())),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? "Something went wrong."); return; }
      setSent(true);
    } catch {
      setError("Couldn't reach us just now — try again, or email us directly.");
    } finally { setBusy(false); }
  };

  if (sent) {
    return (
      <div className="rounded-3xl border border-border bg-card p-8">
        <p className="flex items-center gap-2 text-lg font-semibold">
          <Check className="h-5 w-5 text-ok" /> Got it.
        </p>
        <p className="mt-2 text-muted-foreground">
          We&rsquo;ll come back to you at the address you gave, usually within a working day.
        </p>
      </div>
    );
  }

  const field = "w-full rounded-xl border border-border bg-background px-4 py-3 text-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus:border-primary focus:ring-2 focus:ring-primary/15";
  const label = "text-sm font-medium text-foreground";

  return (
    <form onSubmit={submit} className="space-y-5 rounded-3xl border border-border bg-card p-6 shadow-sm sm:p-8" aria-describedby={error ? "contact-error" : undefined}>
      {/* Honeypot — off-screen, never announced, never tabbed to. */}
      <input name="_hp" tabIndex={-1} autoComplete="off" aria-hidden className="absolute left-[-9999px] h-0 w-0" />

      <div>
        <h2 className="text-xl font-semibold tracking-tight">Tell us about your setup</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">A few details are enough. We&rsquo;ll reply by email within one working day.</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="contact-name" className={label}>Your name <span className="text-bad" aria-hidden>*</span></label>
          <input id="contact-name" name="name" required autoComplete="name" placeholder="Alex Taylor" className={field} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="contact-email" className={label}>Work email <span className="text-bad" aria-hidden>*</span></label>
          <input id="contact-email" name="email" type="email" required autoComplete="email" placeholder="alex@company.com" className={field} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="contact-company" className={label}>Company <span className="font-normal text-muted-foreground">(optional)</span></label>
          <input id="contact-company" name="company" autoComplete="organization" placeholder="Your company" className={field} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="contact-solution" className={label}>What are you looking for?</label>
          <select id="contact-solution" name="solution" defaultValue={defaultSolution ?? ""} className={field}>
            <option value="">Choose a solution</option>
            {SOLUTIONS.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
            <option value="Not sure">Not sure yet</option>
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="contact-message" className={label}>What would you like to improve? <span className="text-bad" aria-hidden>*</span></label>
        <p id="contact-message-help" className="text-xs text-muted-foreground">Tell us how you work today and where the friction is.</p>
        <textarea id="contact-message" name="message" required rows={5} className={field} aria-describedby="contact-message-help"
          placeholder="We currently manage jobs in…" />
      </div>

      {error && <p id="contact-error" role="alert" className="rounded-xl bg-bad/10 px-4 py-3 text-sm text-bad">{error}</p>}

      <button type="submit" disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-[transform,opacity] hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60 sm:w-auto">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send
      </button>
    </form>
  );
}
