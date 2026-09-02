"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getActiveBizId } from "@/lib/active-business";
import { dispatchWebhook } from "@/lib/webhooks";
import { emitAutomationEvent } from "@/lib/automations/emit";
import { createCustomer } from "@/lib/actions/customers";
import { createQuote } from "@/lib/actions/quotes";
import { createWorkOrder } from "@/lib/actions/work-orders";
import type { Lead, LeadStatus, LeadNote, LeadTagPreset, LineItem } from "@/types/database";

import { getUser } from "@/lib/auth";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (sb: any, name: string) => sb.from(name);

export async function getLeads(filters?: { status?: LeadStatus }): Promise<Lead[]> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  let query = tbl(supabase, "leads")
    .select("*")
    .eq("business_id", businessId)
    .order("created_at", { ascending: false });

  if (filters?.status) query = query.eq("status", filters.status);

  const { data, error } = await query;
  if (error) throw error;
  return data as Lead[];
}

/** A route param is a string; the column is a uuid. Anything else is a 404. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getLead(id: string): Promise<Lead> {
  // A non-uuid reached Postgres and raised 22P02 — a 500, not a 404. Any stale
  // or hand-typed link did it; /leads/new (which the dashboard linked to, and
  // which has never existed) did it every time. notFound() is the honest
  // answer: there is no lead with that id.
  if (!UUID_RE.test(id.trim())) notFound();

  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { data, error } = await tbl(supabase, "leads")
    .select("*")
    .eq("id", id)
    .eq("business_id", businessId)
    .maybeSingle();

  if (error) throw error;
  // RLS already scopes this to the business, so "no row" means it isn't theirs
  // or it's gone — both a 404 rather than an exception.
  if (!data) notFound();
  return data as Lead;
}

export async function createLead(payload: {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  suburb?: string | null;
  service?: string | null;
  property_type?: string | null;
  timing?: string | null;
  notes?: string | null;
  source?: Lead["source"];
  source_ref?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
}): Promise<Lead> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  // Dedup-aware ingest: matches existing leads by identity_key (email > phone
  // > name+address). Existing rows get the new payload merged in (filling
  // nulls, appending the new source) instead of creating a duplicate.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("upsert_lead", {
    p_business_id:   businessId,
    p_user_id:       user.id,
    p_name:          payload.name,
    p_email:         payload.email   ?? null,
    p_phone:         payload.phone   ?? null,
    p_address:       payload.address ?? null,
    p_suburb:        payload.suburb  ?? null,
    p_service:       payload.service ?? null,
    p_property_type: payload.property_type ?? null,
    p_timing:        payload.timing  ?? null,
    p_notes:         payload.notes   ?? null,
    p_source:        payload.source  ?? "manual",
    p_source_ref:    payload.source_ref ?? null,
  }).single();

  if (error) throw error;

  // Backfill UTM params on the row directly (upsert_lead doesn't take them).
  if (payload.utm_source || payload.utm_medium || payload.utm_campaign) {
    const patch: Record<string, string | null> = {};
    if (payload.utm_source)   patch.utm_source   = payload.utm_source;
    if (payload.utm_medium)   patch.utm_medium   = payload.utm_medium;
    if (payload.utm_campaign) patch.utm_campaign = payload.utm_campaign;
    await tbl(supabase, "leads").update(patch).eq("id", (data as Lead).id);
  }

  revalidatePath("/leads");
  dispatchWebhook(businessId, "lead.created", data);
  // Awaited, unlike the webhook above: a lost automation is a follow-up that
  // never happens, with nothing to show it went missing.
  await emitAutomationEvent(supabase, businessId, "lead.created", "lead", data.id);
  return data as Lead;
}

export async function updateLeadStatus(id: string, status: LeadStatus): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { error } = await tbl(supabase, "leads")
    .update({ status })
    .eq("id", id)
    .eq("business_id", businessId);

  if (error) throw error;
  revalidatePath("/leads");
  dispatchWebhook(businessId, "lead.updated", { id, status });
}

export async function updateLead(id: string, updates: Partial<Lead>): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { error } = await tbl(supabase, "leads")
    .update(updates)
    .eq("id", id)
    .eq("business_id", businessId);

  if (error) throw error;

  // Editing a lead used to write `leads` and stop there — but every sender
  // (onboarding forms, quotes, invoices, contracts) reads the linked CUSTOMER's
  // email. So adding a missing email here changed nothing the user could see:
  // sending still refused, with no way to fix it from this screen. If the lead
  // is linked and the contact has a gap this edit can fill, fill it now rather
  // than waiting for the next document to trigger a backfill.
  const touchesContact = ["email", "phone", "address", "suburb"].some((k) => k in updates);
  if (touchesContact) {
    const { data: lead } = await tbl(supabase, "leads")
      .select("id, name, email, phone, address, suburb, customer_id, notes")
      .eq("id", id).eq("business_id", businessId).maybeSingle();
    if (lead?.customer_id) {
      await backfillCustomerFromLead(supabase, businessId, lead.customer_id, lead as Lead);
      revalidatePath(`/customers/${lead.customer_id}`);
    }
  }

  revalidatePath("/leads");
  revalidatePath(`/leads/${id}`);
}

// ── Tags ────────────────────────────────────────────────────────────────────

/** Normalise a tag list: trim, drop empties, de-dupe (case-insensitive keep-first). */
function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = (raw ?? "").trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

export async function setLeadTags(id: string, tags: string[]): Promise<string[]> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);
  const clean = cleanTags(tags);

  const { error } = await tbl(supabase, "leads")
    .update({ tags: clean })
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw error;
  revalidatePath("/leads");
  revalidatePath(`/leads/${id}`);
  return clean;
}

export async function listLeadTagPresets(): Promise<LeadTagPreset[]> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  const { data, error } = await tbl(supabase, "lead_tag_presets")
    .select("*")
    .eq("business_id", businessId)
    .order("label");
  if (error) throw error;
  return data as LeadTagPreset[];
}

export async function createLeadTagPreset(label: string, color?: string | null): Promise<LeadTagPreset> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);
  const clean = label.trim();
  if (!clean) throw new Error("A tag label is required");

  const { data, error } = await tbl(supabase, "lead_tag_presets")
    .upsert({ business_id: businessId, label: clean, color: color ?? null }, { onConflict: "business_id,label" })
    .select()
    .single();
  if (error) throw error;
  revalidatePath("/leads");
  return data as LeadTagPreset;
}

export async function deleteLeadTagPreset(id: string): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  const { error } = await tbl(supabase, "lead_tag_presets")
    .delete()
    .eq("id", id)
    .eq("business_id", businessId);
  if (error) throw error;
  revalidatePath("/leads");
}

// ── Notes log ───────────────────────────────────────────────────────────────

export async function getLeadNotes(leadId: string): Promise<LeadNote[]> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  const { data, error } = await tbl(supabase, "lead_notes")
    .select("*")
    .eq("lead_id", leadId)
    .eq("business_id", businessId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as LeadNote[];
}

export async function addLeadNote(leadId: string, body: string): Promise<LeadNote> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);
  const clean = body.trim();
  if (!clean) throw new Error("Note can't be empty");

  const { data, error } = await tbl(supabase, "lead_notes")
    .insert({ business_id: businessId, lead_id: leadId, user_id: user.id, body: clean })
    .select()
    .single();
  if (error) throw error;
  revalidatePath(`/leads/${leadId}`);
  return data as LeadNote;
}

export async function deleteLeadNote(noteId: string): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  const { error } = await tbl(supabase, "lead_notes")
    .delete()
    .eq("id", noteId)
    .eq("business_id", businessId);
  if (error) throw error;
}

// ── Pipeline conversions ────────────────────────────────────────────────────

/**
 * The contact row behind a quoted lead.
 *
 * `lifecycle_stage: "lead"` is the whole point and was missing. The column
 * defaults to 'client', so every lead you quoted became indistinguishable from
 * a real customer the moment you quoted them — 9 out of 9 rows in production
 * were mislabelled. The lead-lifecycle migration's stated design is "a lead
 * gets a real contact row the moment you first quote them, and that row is
 * marked as still being a lead"; the marking was never wired up, so the Lead
 * tag it exists to drive could never appear anywhere.
 */
/** Digits only, so "0485 542 633" and "+61485542633" compare equal. */
function normalisePhone(v: string | null | undefined): string {
  return String(v ?? "").replace(/\D/g, "").replace(/^61/, "0");
}

/**
 * The customer a lead belongs to — reusing the existing record wherever there
 * is one.
 *
 * This only checked `lead.customer_id`, so a lead captured without that link
 * minted a NEW customer even when the same person was already on file. That is
 * how one contact ended up with two records sharing an email and a phone, her
 * history on the first and a new quote on the second. Undoing it is expensive:
 * quotes, invoices, reports and portal tokens all hang off the id.
 *
 * Matches on email first, then phone, both normalised. Deliberately NOT on
 * name — two different Smiths are common, and wrongly merging them is worse
 * than the duplicate this prevents.
 */
/**
 * Fill contact details the linked customer is missing from the lead.
 *
 * Gap-filling only — writes a field solely when the customer's copy is null or
 * blank, so a corrected contact is never clobbered by a staler lead. Mirrors
 * `backfillContactFromLead` in `src/lib/leads/promote.ts`; both exist because
 * this codebase has two independent lead→customer paths. Consolidating them is
 * a separate change.
 *
 * Best-effort: never fail the caller's real work over a tidy-up.
 */
async function backfillCustomerFromLead(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any, businessId: string, customerId: string, lead: Lead,
): Promise<void> {
  try {
    const { data: customer } = await tbl(supabase, "customers")
      .select("email, phone, address, city")
      .eq("id", customerId).eq("business_id", businessId).maybeSingle();
    if (!customer) return;

    const blank = (v: unknown) => v == null || String(v).trim() === "";
    const patch: Record<string, string> = {};
    if (blank(customer.email)   && !blank(lead.email))   patch.email   = String(lead.email).trim();
    if (blank(customer.phone)   && !blank(lead.phone))   patch.phone   = String(lead.phone).trim();
    if (blank(customer.address) && !blank(lead.address)) patch.address = String(lead.address).trim();
    if (blank(customer.city)    && !blank(lead.suburb))  patch.city    = String(lead.suburb).trim();
    if (Object.keys(patch).length === 0) return;

    await tbl(supabase, "customers").update(patch).eq("id", customerId).eq("business_id", businessId);
  } catch (err) {
    console.warn("[leads] couldn't backfill customer from lead", customerId, err);
  }
}

async function ensureCustomerForLead(lead: Lead): Promise<string> {
  const supabase = await createClient();
  const user = await getUser();
  const businessId = await getActiveBizId(supabase, user.id);

  if (lead.customer_id) {
    // Same defect as ensureContactForLead: the contact was minted once from
    // whatever the lead knew then, and every sender reads the CONTACT's email,
    // not the lead's. Returning here without looking left a lead first captured
    // without an email permanently un-emailable — no form, no quote, no
    // invoice — with no way to correct it from the lead.
    //
    // Gap-fill only: never overwrites a value a human put on the contact.
    await backfillCustomerFromLead(supabase, businessId, lead.customer_id, lead);
    return lead.customer_id;
  }

  const email = (lead.email ?? "").trim();
  if (email) {
    const { data } = await tbl(supabase, "customers")
      .select("id").eq("business_id", businessId).eq("archived", false)
      .ilike("email", email).limit(1).maybeSingle();
    if (data?.id) return data.id as string;
  }
  const wanted = normalisePhone(lead.phone);
  if (wanted.length >= 8) {
    const { data: rows } = await tbl(supabase, "customers")
      .select("id, phone").eq("business_id", businessId).eq("archived", false)
      .not("phone", "is", null).limit(500);
    const hit = (rows ?? []).find((r: { phone: string | null }) => normalisePhone(r.phone) === wanted);
    if (hit) return hit.id as string;
  }

  const customer = await createCustomer({
    lifecycle_stage: "lead",
    name: lead.name,
    email: lead.email ?? null,
    phone: lead.phone ?? null,
    address: lead.address ?? null,
    city: lead.suburb ?? null,
    postcode: null,
    country: null,
    company: null,
    tax_number: null,
    notes: lead.notes ?? null,
    archived: false,
  });
  return customer.id;
}

export async function convertLeadToCustomer(leadId: string): Promise<{ customer_id: string; lead_id: string }> {
  const lead = await getLead(leadId);
  const customerId = await ensureCustomerForLead(lead);
  await updateLead(leadId, {
    customer_id: customerId,
    status: lead.status === "new" ? "contacted" : lead.status,
  } as Partial<Lead>);
  return { customer_id: customerId, lead_id: leadId };
}

export async function convertLeadToQuote(
  leadId: string,
  options: {
    expiry_days?: number;
    notes?: string | null;
    /** Price the quote in the same step. Omitted, it stays a $0 draft. */
    line_items?: LineItem[];
  } = {},
): Promise<{ quote_id: string; quote_number: string; customer_id: string }> {
  const lead = await getLead(leadId);
  const customerId = await ensureCustomerForLead(lead);
  const issueDate = new Date().toISOString().split("T")[0];
  const expiryDate = new Date(Date.now() + (options.expiry_days ?? 30) * 86400000).toISOString().split("T")[0];

  const items = options.line_items ?? [];
  const subtotal = items.reduce((s, i) => s + Number(i.subtotal ?? 0), 0);
  const taxTotal = items.reduce((s, i) => s + Number(i.tax_amount ?? 0), 0);
  const total = subtotal + taxTotal;

  const quote = await createQuote({
    status: "draft",
    customer_id: customerId,
    issue_date: issueDate,
    expiry_date: expiryDate,
    // Was hardcoded empty, so a converted lead always produced a $0 quote that
    // had to be re-keyed by hand before it could be sent.
    line_items: items,
    subtotal,
    discount_type: null,
    discount_value: 0,
    discount_amount: 0,
    tax_total: taxTotal,
    total,
    notes: options.notes ?? lead.notes ?? null,
    terms: null,
    invoice_id: null,
    site_id: null,
    property_address: null,
  });

  await updateLead(leadId, {
    customer_id: customerId,
    quote_id: quote.id,
    status: "quoted",
  } as Partial<Lead>);

  return { quote_id: quote.id, quote_number: quote.number, customer_id: customerId };
}

export async function convertLeadToWorkOrder(
  leadId: string,
  options: { scheduled_date?: string | null; member_profile_ids?: string[] } = {},
): Promise<{ work_order_id: string; work_order_number: string; customer_id: string }> {
  const lead = await getLead(leadId);
  const customerId = await ensureCustomerForLead(lead);

  const wo = await createWorkOrder({
    title: lead.service ? `${lead.service} — ${lead.name}` : lead.name,
    description: lead.notes ?? undefined,
    customer_id: customerId,
    property_address: lead.address ?? undefined,
    scheduled_date: options.scheduled_date ?? null,
    member_profile_ids: options.member_profile_ids,
    reported_issue: lead.notes ?? null,
  });

  await updateLead(leadId, {
    customer_id: customerId,
    status: "won",
  } as Partial<Lead>);

  return { work_order_id: wo.id, work_order_number: wo.number, customer_id: customerId };
}

export async function deleteLead(id: string): Promise<void> {
  const supabase = await createClient();
  const user = await getUser();

  const businessId = await getActiveBizId(supabase, user.id);

  const { error } = await tbl(supabase, "leads")
    .delete()
    .eq("id", id)
    .eq("business_id", businessId);

  if (error) throw error;
  revalidatePath("/leads");
}
