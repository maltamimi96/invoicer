import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260922120000_inbound_source_receipts.sql"),
  "utf8",
);
const foundation = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260915120000_lifecycle_foundation.sql"),
  "utf8",
);
const compact = migration.replace(/\s+/g, " ");
const rpc = compact.slice(compact.indexOf("CREATE OR REPLACE FUNCTION public.record_inbound_enquiry_v1"));
const backendContractFixture = {
  parameters: [
    "p_source_connection_id UUID", "p_expected_business_id UUID", "p_actor_id UUID",
    "p_external_event_id TEXT", "p_event_class TEXT", "p_occurred_at TIMESTAMPTZ",
    "p_name TEXT", "p_email TEXT", "p_phone TEXT", "p_subject TEXT", "p_summary TEXT",
    "p_service TEXT", "p_suburb TEXT", "p_campaign_source TEXT", "p_campaign_medium TEXT",
    "p_campaign_name TEXT", "p_explicit_continuation_lead_id UUID",
  ],
  bounds: {
    external_event_id: 500, name: 200, email: 320, phone: 32, subject: 200,
    summary: 1000, service: 160, suburb: 160, campaign_source: 100,
    campaign_medium: 100, campaign_name: 160,
  },
  outcomes: ["created", "continued", "review_required", "non_sales"],
} as const;

describe("Slice 1a inbound source migration static contract", () => {
  it("defines a disabled secret-free service-owned registry and a bounded envelope", () => {
    expect(compact).toContain("CREATE TABLE public.lifecycle_source_connections");
    expect(compact).toContain("status TEXT NOT NULL DEFAULT 'disabled'");
    expect(compact).toContain("REVOKE ALL ON public.lifecycle_source_connections FROM anon, authenticated");
    expect(compact).toContain("UNIQUE (business_id, source_connection_id, external_event_id)");
    expect(compact).toContain("semantic_digest TEXT NOT NULL");
    expect(compact).not.toMatch(/provider_payload|raw_payload|request_headers|access_token|refresh_token|client_secret/i);
    expect(compact).not.toMatch(/INSERT INTO public\.lifecycle_source_connections/i);
  });

  it("preserves opportunity identity while namespacing connected sources", () => {
    expect(foundation.replace(/\s+/g, " ")).toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS leads_business_source_event_uidx ON public.leads (business_id, source_type, source_event_id) WHERE source_event_id IS NOT NULL",
    );
    expect(compact).not.toMatch(/DROP INDEX[^;]*leads_business_source_event_uidx/i);
    expect(rpc).toContain("v_source_type := 'connection:' || v_connection.id::TEXT");
    expect(rpc).toContain("'new', v_connection.channel_category");
    expect(rpc).toContain("v_source_type, v_external_event_id, v_inbound_id::TEXT, v_connection.id");
  });

  it("exposes only the coordinated service-role RPC and exact receipt", () => {
    expect(rpc).toContain(`record_inbound_enquiry_v1( ${backendContractFixture.parameters.join(", ")} )`);
    expect(rpc).toContain(
      "RETURNS TABLE ( inbound_event_id UUID, business_id UUID, source_connection_id UUID, outcome TEXT, lead_id UUID, lifecycle_event_id UUID, review_required BOOLEAN, replayed BOOLEAN )",
    );
    expect(rpc).toContain("SECURITY DEFINER SET search_path = public, pg_temp");
    expect(rpc).toContain("IF auth.role() IS DISTINCT FROM 'service_role'");
    expect(rpc).toContain("IF p_actor_id IS NULL");
    expect(rpc).toContain("FROM PUBLIC, anon, authenticated");
    expect(rpc).toContain(") TO service_role");
    expect(rpc).not.toContain("p_business_id");
    expect(rpc).not.toContain("p_channel");
    expect(rpc).not.toContain("p_digest");
    expect(rpc).not.toContain("p_payload");
  });

  it("binds connection and expected tenant before every command write", () => {
    const tenantBind = rpc.indexOf("c.id = p_source_connection_id AND c.business_id = p_expected_business_id AND c.status = 'active'");
    const actorCheck = rpc.indexOf("p_actor_id = v_owner_id OR EXISTS");
    const firstLock = rpc.indexOf("PERFORM pg_advisory_xact_lock");
    const firstWrite = rpc.indexOf("INSERT INTO public.");
    expect(tenantBind).toBeGreaterThan(0);
    expect(actorCheck).toBeGreaterThan(tenantBind);
    expect(firstLock).toBeGreaterThan(actorCheck);
    expect(firstWrite).toBeGreaterThan(firstLock);
    expect(rpc).toContain("bm.business_id = v_connection.business_id");
    expect(rpc).toContain("bm.status = 'active'");
    expect(rpc).toContain("bm.role IN ('admin','editor')");
    expect(rpc).not.toContain("lifecycle_actor_can_write");
  });

  it("owns normalization, digesting, replay and changed-semantics evidence in SQL", () => {
    expect(rpc).toContain("v_email := NULLIF(lower(btrim(COALESCE(p_email, ''))), '')");
    expect(rpc).toContain("v_phone := NULLIF(btrim(COALESCE(p_phone, '')), '')");
    expect(rpc).toContain("v_phone_valid := v_phone IS NOT NULL AND v_phone ~ '^\\+[1-9][0-9]{7,14}$'");
    expect(rpc).toContain("v_name IS NULL OR NOT (v_email_valid OR v_phone_valid)");
    expect(rpc).toContain("v_existing.semantic_digest = v_semantic_digest");
    expect(rpc).toContain("v_existing.outcome, v_existing.lead_id, v_existing.lifecycle_event_id");
    expect(rpc).toContain("v_existing.review_id IS NOT NULL, TRUE");
    expect(rpc).toContain("'inbound_event_semantic_conflict'");
    expect(rpc).toContain("'inbound_event_conflict'");
    expect(rpc).toContain("'conflict'::TEXT, NULL::UUID, v_lifecycle_event_id, TRUE, FALSE");
    expect(rpc).not.toMatch(/UPDATE public\.lifecycle_inbound_events/i);
    expect(rpc).toContain("pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(");
    expect(rpc).not.toMatch(/\bdigest\s*\(/i);
  });

  it("matches the frozen backend bounds, outcomes and nullable occurrence semantics", () => {
    for (const [field, limit] of Object.entries(backendContractFixture.bounds)) {
      expect(rpc).toContain(`length(COALESCE(p_${field}, '')) > ${limit}`);
    }
    expect(compact).toContain("outcome IN ('non_sales','review_required','created','continued')");
    for (const value of backendContractFixture.outcomes) expect(compact).toContain(`'${value}'`);
    expect(compact).toContain("provider_occurred_at TIMESTAMPTZ,");
    expect(rpc).toContain("'occurred_at_epoch', CASE WHEN p_occurred_at IS NULL THEN NULL ELSE extract(epoch FROM p_occurred_at) END");
    expect(rpc).toContain("p_actor_id, COALESCE(p_occurred_at, now())");
    expect(rpc).not.toMatch(/IF p_occurred_at IS NULL/);
    expect(rpc).toContain("IF p_event_class IS NULL OR p_event_class NOT IN ('sales','non_sales')");
  });

  it("keeps non-sales and incomplete identity paths lead-free", () => {
    const nonSalesDecision = rpc.indexOf("IF p_event_class = 'non_sales' THEN v_reason := 'non_sales'");
    const leadInsert = rpc.indexOf("INSERT INTO public.leads");
    expect(nonSalesDecision).toBeGreaterThan(0);
    expect(leadInsert).toBeGreaterThan(nonSalesDecision);
    expect(rpc).toContain("v_review_type := 'inbound_identity_incomplete'");
    expect(rpc).toContain("WHEN p_event_class = 'non_sales' THEN 'non_sales'");
    expect(rpc).toContain("WHEN v_review_id IS NOT NULL THEN 'review_required'");
  });

  it("resolves email and phone independently under stable locks without enrichment", () => {
    expect(rpc).toContain("FROM unnest(v_identity_keys) AS keys(identity_key) ORDER BY keys.identity_key");
    expect(rpc.indexOf("ORDER BY keys.identity_key")).toBeLessThan(rpc.indexOf("INTO v_email_candidates"));
    expect(rpc).toContain("INTO v_email_candidates");
    expect(rpc).toContain("INTO v_phone_candidates");
    expect(rpc).toContain("v_email_candidates[1] <> v_phone_candidates[1]");
    expect(rpc).toContain("matched_account_email_conflict");
    expect(rpc).toContain("matched_account_phone_conflict");
    expect(rpc).toContain("FROM public.account_contacts ct");
    expect(rpc).not.toContain("FROM public.contacts ct");
    expect(rpc).not.toMatch(/UPDATE public\.customers/i);
    expect(rpc).not.toMatch(/candidate_customer_ids\s*[,)]/i);
  });

  it("fails closed for invalid continuations and creates a new lead for a distinct event", () => {
    expect(rpc).toContain("l.business_id = v_connection.business_id");
    expect(rpc).toContain("l.status NOT IN ('won','lost','disqualified')");
    expect(rpc).toContain("v_customer_id IS DISTINCT FROM v_lead.customer_id");
    expect(rpc).toContain("v_lead_id := v_lead.id");
    expect(rpc).toContain("ELSIF v_customer_id IS NOT NULL OR NOT (");
    expect(rpc).toContain("AND lower(btrim(v_lead.email)) <> v_email");
    expect(rpc).toContain("AND regexp_replace(btrim(v_lead.phone), '[[:space:]().-]+', '', 'g') <> v_phone");
    expect(rpc).toContain("v_review_type := 'inbound_continuation_conflict'");
    expect(rpc).toContain("AND p_explicit_continuation_lead_id IS NULL");
    expect(rpc).toContain("PERFORM set_config('app.lifecycle_account_writer', 'on', TRUE)");
    expect(rpc).toContain("INSERT INTO public.customers");
    expect(rpc).toContain("INSERT INTO public.leads");
  });

  it("uses one combined inbound-aware review read policy", () => {
    expect(compact.match(/CREATE POLICY lifecycle_review_read/g)).toHaveLength(1);
    expect(compact).toContain("DROP POLICY IF EXISTS lifecycle_review_read");
    expect(compact).toContain("WHEN lifecycle_review_queue.review_type IN ( 'inbound_identity_incomplete', 'inbound_identity_conflict', 'inbound_continuation_conflict', 'inbound_event_conflict' )");
    expect(compact).toContain("b.id = lifecycle_inbound_events.business_id");
    expect(compact).toContain("bm.business_id = lifecycle_review_queue.business_id");
    expect(compact).toContain("bm.role = 'admin'");
    expect(compact).toContain("ELSE NOT public.is_business_worker(lifecycle_review_queue.business_id)");
  });
});

// These tests intentionally prove source-level contracts only. Runtime SQL,
// RLS behavior and lock/concurrency behavior require the separately reviewed
// disposable database harness; this file does not claim those proofs.
