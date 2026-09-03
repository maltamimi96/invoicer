"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Phone, Mail, MapPin, Clock, MessageSquare, UserPlus, FileCheck, Wrench, Trash2, User, Edit,
} from "@/components/ui/icons";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  updateLeadStatus, updateLead, deleteLead,
  convertLeadToCustomer, convertLeadToQuote, convertLeadToWorkOrder,
} from "@/lib/actions/leads";
import {
  DetailHero, FactCard, AnimatedPress, FadeIn, KireiAvatar, GradientTile,
} from "@/components/ui/kirei";
import type { GradientName } from "@/components/ui/kirei";
import { LeadOnboardingCard, type LeadOnboardingData } from "@/components/leads/lead-onboarding-card";
import { LeadBillingCard } from "@/components/leads/lead-billing-card";
import { LeadPortalCard } from "@/components/leads/lead-portal-card";
import { markLeadAsClient } from "@/lib/actions/lead-billing";
import type { LeadDocuments } from "@/lib/actions/lead-billing";
import type { Lead, LeadStatus } from "@/types/database";

const STATUSES: LeadStatus[] = ["new", "contacted", "quoted", "won", "lost"];

const STATUS_GRADIENT: Record<LeadStatus, GradientName> = {
  new:       "blue",
  contacted: "amber",
  quoted:    "violet",
  won:       "emerald",
  lost:      "rose",
};

const SOURCE_LABELS: Record<string, string> = {
  "landing-page":   "Landing Page",
  "website":        "Website",
  "referral":       "Referral",
  "telegram":       "Telegram",
  "email":          "Email",
  "phone":          "Phone",
  "manual":         "Manual",
  "hipages":        "HiPages",
  "service-seeking":"ServiceSeeking",
  "google":         "Google",
  "facebook":       "Facebook",
  "instagram":      "Instagram",
  "word-of-mouth":  "Word of mouth",
};
const fmtSource = (s: string | null) =>
  !s ? "—" : (SOURCE_LABELS[s] ?? s.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));

export function LeadDetailClient({ lead: initial, onboarding, billing, currency }: {
  lead: Lead;
  /** Onboarding forms for this lead; absent when the plugin is off. */
  onboarding?: LeadOnboardingData | null;
  /** Quotes and invoices raised against this lead's contact row. */
  billing?: LeadDocuments | null;
  currency?: string;
}) {
  const router = useRouter();
  const [lead, setLead] = useState<Lead>(initial);
  const [pending, startTransition] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingContact, setEditingContact] = useState(false);
  const [contactForm, setContactForm] = useState({ email: "", phone: "" });
  const [savingContact, setSavingContact] = useState(false);

  /**
   * The screen where the failure is felt.
   *
   * A lead captured without an email (the normal case: Google Places sourcing
   * returns no address) used to have no way to add one from here — you found
   * out it was missing only when a send failed, on a different screen. Small
   * and scoped to the two fields senders actually read; the full "Edit lead"
   * form lives on the leads list.
   */
  const openContactEdit = () => {
    setContactForm({ email: lead.email ?? "", phone: lead.phone ?? "" });
    setEditingContact(true);
  };

  const saveContact = async () => {
    setSavingContact(true);
    try {
      const updates = { email: contactForm.email.trim() || null, phone: contactForm.phone.trim() || null };
      await updateLead(lead.id, updates);
      setLead((prev) => ({ ...prev, ...updates }));
      setEditingContact(false);
      toast.success("Contact updated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't update contact");
    } finally {
      setSavingContact(false);
    }
  };

  const setStatus = (status: LeadStatus) => {
    startTransition(async () => {
      try {
        await updateLeadStatus(lead.id, status);
        setLead((prev) => ({ ...prev, status }));
        toast.success(`Marked ${status}`);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't update");
      }
    });
  };

  const convertCustomer = () => {
    startTransition(async () => {
      try {
        const { customer_id } = await convertLeadToCustomer(lead.id);
        toast.success("Customer created");
        router.push(`/customers/${customer_id}`);
      } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't convert"); }
    });
  };

  /**
   * Promote by hand.
   *
   * Quoting a lead already gives them a contact row (at stage 'lead'), which
   * used to DISABLE the button above — it read "Customer linked" and did
   * nothing, so the more you'd worked a lead the more stuck it was. Payment is
   * still the automatic rule; this is the override for cash, a bank transfer
   * settled elsewhere, or simply deciding.
   */
  const makeClient = () => {
    startTransition(async () => {
      const res = await markLeadAsClient(lead.id);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success("They're a client now");
      router.push(`/customers/${res.customerId}`);
    });
  };

  const convertQuote = () => {
    startTransition(async () => {
      try {
        const { quote_id } = await convertLeadToQuote(lead.id);
        toast.success("Draft quote created");
        router.push(`/quotes/${quote_id}`);
      } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't convert"); }
    });
  };

  const convertWorkOrder = () => {
    startTransition(async () => {
      try {
        const { work_order_id } = await convertLeadToWorkOrder(lead.id);
        toast.success("Job created");
        router.push(`/work-orders/${work_order_id}`);
      } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't convert"); }
    });
  };

  const remove = () => {
    startTransition(async () => {
      try {
        await deleteLead(lead.id);
        toast.success("Lead deleted");
        router.push("/leads");
      } catch (e) { toast.error(e instanceof Error ? e.message : "Couldn't delete"); }
    });
  };

  const phoneClean = lead.phone?.replace(/\s/g, "");

  return (
    <div className="space-y-6">
      <DetailHero
        backHref="/leads"
        title={lead.name}
        gradient={STATUS_GRADIENT[lead.status]}
        icon={<KireiAvatar name={lead.name} size={52} radius={14} />}
        status={lead.status}
        subtitle={
          <span className="inline-flex items-center gap-2 flex-wrap">
            <span>{fmtSource(lead.source)}</span>
            {lead.suburb && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" />{lead.suburb}</span>
              </>
            )}
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {new Date(lead.created_at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })}
            </span>
          </span>
        }
        actions={
          <>
            {phoneClean && (
              <a href={`tel:${phoneClean}`}>
                <AnimatedPress className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-semibold shadow-sm">
                  <Phone className="w-4 h-4" /> Call
                </AnimatedPress>
              </a>
            )}
            {phoneClean && (
              <a href={`sms:${phoneClean}`}>
                <AnimatedPress className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-border bg-card text-sm font-medium">
                  <MessageSquare className="w-4 h-4" /> SMS
                </AnimatedPress>
              </a>
            )}
            {lead.email && (
              <a href={`mailto:${lead.email}`}>
                <AnimatedPress className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-border bg-card text-sm font-medium">
                  <Mail className="w-4 h-4" /> Email
                </AnimatedPress>
              </a>
            )}
          </>
        }
      />

      {/* Status changer */}
      <FadeIn delay={80}>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-[11px] uppercase tracking-wide font-bold text-muted-foreground mb-2.5">Pipeline stage</p>
          <div className="flex flex-wrap gap-2">
            {STATUSES.map((s) => {
              const active = s === lead.status;
              return (
                <button
                  key={s}
                  disabled={pending || active}
                  onClick={() => setStatus(s)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-sm font-semibold transition-all capitalize ${
                    active
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "border border-border bg-card hover:bg-muted text-foreground"
                  }`}
                >
                  {s}
                </button>
              );
            })}
          </div>
        </div>
      </FadeIn>

      {/* Details */}
      <FadeIn delay={140}>
        <div>
          <div className="flex items-center justify-between mb-2.5">
            <p className="text-[11px] uppercase tracking-wide font-bold text-muted-foreground">Details</p>
            <button
              onClick={openContactEdit}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            >
              <Edit className="w-3.5 h-3.5" /> {lead.email || lead.phone ? "Edit contact" : "Add email or phone"}
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {lead.service       && <FactCard gradient="primary" icon={<Wrench    className="w-4 h-4" />} label="Service"  value={lead.service} />}
            {lead.property_type && <FactCard gradient="blue"    icon={<MapPin    className="w-4 h-4" />} label="Property" value={lead.property_type} />}
            {lead.timing        && <FactCard gradient="amber"   icon={<Clock     className="w-4 h-4" />} label="Timing"   value={lead.timing} />}
            {lead.address       && <FactCard gradient="emerald" icon={<MapPin    className="w-4 h-4" />} label="Address"  value={lead.address} />}
            {lead.suburb        && <FactCard gradient="emerald" icon={<MapPin    className="w-4 h-4" />} label="Suburb"   value={lead.suburb} />}
            {lead.phone         && <FactCard gradient="primary" icon={<Phone     className="w-4 h-4" />} label="Phone"    value={lead.phone} />}
            {lead.email         && <FactCard gradient="violet"  icon={<Mail      className="w-4 h-4" />} label="Email"    value={lead.email} />}
            <FactCard gradient="dusk" icon={<User className="w-4 h-4" />} label="Source" value={fmtSource(lead.source)} />
            {(lead.utm_source || lead.utm_medium || lead.utm_campaign) && (
              <FactCard gradient="ocean" icon={<User className="w-4 h-4" />} label="Campaign" value={[lead.utm_source, lead.utm_medium, lead.utm_campaign].filter(Boolean).join(" / ")} />
            )}
          </div>
        </div>
      </FadeIn>

      {/* Notes */}
      {lead.notes && (
        <FadeIn delay={200}>
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex items-center gap-2.5 mb-3">
              <GradientTile gradient="amber" size={28} radius={8}>
                <Clock className="w-3.5 h-3.5" />
              </GradientTile>
              <p className="text-sm font-semibold">Notes</p>
            </div>
            <p className="text-sm whitespace-pre-wrap leading-relaxed text-foreground">{lead.notes}</p>
          </div>
        </FadeIn>
      )}

      {/* The hub: everything raised against this lead, and the page they see.
          Grouped rather than tabbed — a lead has a fraction of a customer's
          history, and three short cards read faster than three tabs you have
          to click through to discover are nearly empty. */}
      {billing && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">Quotes &amp; invoices</h2>
          <LeadBillingCard leadId={lead.id} docs={billing} currency={currency} />
        </section>
      )}

      {onboarding && <LeadOnboardingCard leadId={lead.id} data={onboarding} />}

      <LeadPortalCard leadId={lead.id} />

      {/* Convert actions */}
      <FadeIn delay={260}>
        <div>
          <p className="text-[11px] uppercase tracking-wide font-bold text-muted-foreground mb-2.5">Convert</p>
          <div className="flex flex-wrap gap-2">
            {/* Already has a contact (they were quoted) → offer the promotion.
                Otherwise → create the record. Never a dead button. */}
            {billing?.isClient ? (
              <button onClick={() => router.push(`/customers/${billing.customerId}`)} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-border bg-card hover:bg-muted text-sm font-medium">
                <GradientTile gradient="emerald" size={28} radius={8}><UserPlus className="w-3.5 h-3.5" /></GradientTile>
                Open their client record
              </button>
            ) : (
              <button onClick={lead.customer_id ? makeClient : convertCustomer} disabled={pending} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-border bg-card hover:bg-muted text-sm font-medium disabled:opacity-50">
                <GradientTile gradient="blue" size={28} radius={8}><UserPlus className="w-3.5 h-3.5" /></GradientTile>
                {lead.customer_id ? "Mark as client" : "To customer"}
              </button>
            )}
            <button onClick={convertQuote} disabled={pending || !!lead.quote_id} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-border bg-card hover:bg-muted text-sm font-medium disabled:opacity-50">
              <GradientTile gradient="violet" size={28} radius={8}><FileCheck className="w-3.5 h-3.5" /></GradientTile>
              {lead.quote_id ? "Quote drafted" : "To quote"}
            </button>
            <button onClick={convertWorkOrder} disabled={pending} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-border bg-card hover:bg-muted text-sm font-medium disabled:opacity-50">
              <GradientTile gradient="amber" size={28} radius={8}><Wrench className="w-3.5 h-3.5" /></GradientTile>
              To work order
            </button>
          </div>
        </div>
      </FadeIn>

      {/* Danger zone */}
      <div className="pt-2">
        <button onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors">
          <Trash2 className="w-4 h-4" /> Delete lead
        </button>
      </div>

      <Dialog open={editingContact} onOpenChange={(o) => { if (!o) setEditingContact(false); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Edit contact</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Email</Label>
              <Input
                type="email"
                placeholder="name@example.com"
                value={contactForm.email}
                onChange={(e) => setContactForm((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Phone</Label>
              <Input
                placeholder="+61 400 000 000"
                value={contactForm.phone}
                onChange={(e) => setContactForm((f) => ({ ...f, phone: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingContact(false)}>Cancel</Button>
            <Button onClick={saveContact} disabled={savingContact}>{savingContact ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this lead?</AlertDialogTitle>
            <AlertDialogDescription>
              {lead.name} will be permanently removed. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} disabled={pending} className="bg-destructive text-destructive-foreground">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
