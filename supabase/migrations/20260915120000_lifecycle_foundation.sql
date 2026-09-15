-- Prospect -> Lead -> Customer lifecycle: additive database foundation.
--
-- This migration deliberately does not project payment-driven lifecycle state.
-- It establishes the provenance, immutable evidence, durable queue and guarded
-- RPC contracts required before the application writers can be switched over.

-- ---------------------------------------------------------------------------
-- Shared authorization helpers for SECURITY DEFINER lifecycle commands.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lifecycle_actor_can_write(
  p_business_id UUID,
  p_actor_id UUID,
  p_owner_admin_only BOOLEAN DEFAULT FALSE
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    auth.role() = 'service_role'
    OR EXISTS (
      SELECT 1
      FROM public.businesses b
      WHERE b.id = p_business_id
        AND b.user_id = p_actor_id
        AND p_actor_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.business_members bm
      WHERE bm.business_id = p_business_id
        AND bm.user_id = p_actor_id
        AND p_actor_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role = ANY (
          CASE WHEN p_owner_admin_only
            THEN ARRAY['admin']::TEXT[]
            ELSE ARRAY['admin','editor']::TEXT[]
          END
        )
    );
$$;

REVOKE ALL ON FUNCTION public.lifecycle_actor_can_write(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lifecycle_actor_can_write(UUID, UUID, BOOLEAN) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Opportunity identity is not contact identity.
-- ---------------------------------------------------------------------------
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS source_type TEXT,
  ADD COLUMN IF NOT EXISTS source_event_id TEXT,
  ADD COLUMN IF NOT EXISTS opportunity_operation_key TEXT;

UPDATE public.leads
SET source_type = COALESCE(NULLIF(source_type, ''), NULLIF(source, ''), 'legacy')
WHERE source_type IS NULL OR source_type = '';

ALTER TABLE public.leads
  ALTER COLUMN source_type SET DEFAULT 'manual',
  ALTER COLUMN source_type SET NOT NULL;

-- The old unique identity index collapsed two real enquiries from one person.
-- Keep the lookup as a non-unique account-resolution aid, while opportunity
-- retries are deterministic on their own source/operation evidence.
DROP INDEX IF EXISTS public.leads_business_identity_key_idx;
CREATE INDEX IF NOT EXISTS leads_business_identity_key_idx
  ON public.leads (business_id, identity_key)
  WHERE identity_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS leads_business_source_event_uidx
  ON public.leads (business_id, source_type, source_event_id)
  WHERE source_event_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS leads_business_operation_uidx
  ON public.leads (business_id, opportunity_operation_key)
  WHERE opportunity_operation_key IS NOT NULL;

-- A prospect row represents an enquiry/source event, not a unique person.
-- Email remains indexed for matching and search, but is no longer uniqueness.
DROP INDEX IF EXISTS public.idx_prospects_biz_email;
CREATE INDEX IF NOT EXISTS idx_prospects_biz_email
  ON public.prospects (business_id, lower(email))
  WHERE email IS NOT NULL;

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_status_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_status_check CHECK (
  status IN (
    'new','contacted','quoted','won','lost',
    'engaged','qualified','proposal_sent','awaiting_payment','disqualified'
  )
);

-- Composite candidate keys let foreign keys enforce tenant equality.
CREATE UNIQUE INDEX IF NOT EXISTS customers_id_business_uidx
  ON public.customers (id, business_id);
CREATE UNIQUE INDEX IF NOT EXISTS leads_id_business_uidx
  ON public.leads (id, business_id);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_id_business_uidx
  ON public.invoices (id, business_id);
CREATE UNIQUE INDEX IF NOT EXISTS prospects_id_business_uidx
  ON public.prospects (id, business_id);

-- ---------------------------------------------------------------------------
-- Lead provenance on commercial documents.
-- ---------------------------------------------------------------------------
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE RESTRICT;
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE RESTRICT;
ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS quotes_lead_idx ON public.quotes (business_id, lead_id)
  WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS invoices_lead_idx ON public.invoices (business_id, lead_id)
  WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS work_orders_lead_idx ON public.work_orders (business_id, lead_id)
  WHERE lead_id IS NOT NULL;

ALTER TABLE public.quotes DROP CONSTRAINT IF EXISTS quotes_lead_business_fkey;
ALTER TABLE public.quotes ADD CONSTRAINT quotes_lead_business_fkey
  FOREIGN KEY (lead_id, business_id)
  REFERENCES public.leads (id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_lead_business_fkey;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_lead_business_fkey
  FOREIGN KEY (lead_id, business_id)
  REFERENCES public.leads (id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_parent_invoice_id_fkey;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_parent_invoice_id_fkey
  FOREIGN KEY (parent_invoice_id) REFERENCES public.invoices(id) ON DELETE RESTRICT;
ALTER TABLE public.work_orders DROP CONSTRAINT IF EXISTS work_orders_lead_business_fkey;
ALTER TABLE public.work_orders ADD CONSTRAINT work_orders_lead_business_fkey
  FOREIGN KEY (lead_id, business_id)
  REFERENCES public.leads (id, business_id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.enforce_document_lead_provenance()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_parent public.invoices%ROWTYPE;
  v_parent_id UUID;
BEGIN
  v_parent_id := NULLIF(to_jsonb(NEW)->>'parent_invoice_id', '')::UUID;
  IF TG_TABLE_NAME = 'invoices' AND v_parent_id IS NOT NULL THEN
    SELECT * INTO v_parent FROM public.invoices WHERE id = v_parent_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent invoice not found' USING ERRCODE = '23503';
    END IF;
    IF v_parent.business_id <> NEW.business_id
       OR v_parent.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION 'child invoice must share parent business and account' USING ERRCODE = '23514';
    END IF;
    IF NEW.lead_id IS NULL THEN
      NEW.lead_id := v_parent.lead_id;
    ELSIF v_parent.lead_id IS NOT NULL AND NEW.lead_id <> v_parent.lead_id THEN
      RAISE EXCEPTION 'child invoice lead conflicts with parent provenance' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.lead_id IS NOT NULL THEN
    SELECT * INTO v_lead FROM public.leads
    WHERE id = NEW.lead_id AND business_id = NEW.business_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'lead does not belong to document business' USING ERRCODE = '23514';
    END IF;
    IF v_lead.customer_id IS NULL OR NEW.customer_id IS NULL
       OR v_lead.customer_id <> NEW.customer_id THEN
      RAISE EXCEPTION 'document account must equal the lead account' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS quotes_lead_provenance ON public.quotes;
CREATE TRIGGER quotes_lead_provenance
  BEFORE INSERT OR UPDATE OF business_id, customer_id, lead_id
  ON public.quotes FOR EACH ROW EXECUTE FUNCTION public.enforce_document_lead_provenance();
DROP TRIGGER IF EXISTS invoices_lead_provenance ON public.invoices;
CREATE TRIGGER invoices_lead_provenance
  BEFORE INSERT OR UPDATE OF business_id, customer_id, lead_id, parent_invoice_id
  ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.enforce_document_lead_provenance();
DROP TRIGGER IF EXISTS work_orders_lead_provenance ON public.work_orders;
CREATE TRIGGER work_orders_lead_provenance
  BEFORE INSERT OR UPDATE OF business_id, customer_id, lead_id
  ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_document_lead_provenance();

-- ---------------------------------------------------------------------------
-- Form-purpose classification. Existing forms fail closed as unclassified.
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.form_purpose AS ENUM (
    'unclassified', 'qualification', 'customer_onboarding'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.public_forms
  ADD COLUMN IF NOT EXISTS purpose public.form_purpose NOT NULL DEFAULT 'unclassified';
ALTER TABLE public.onboarding_forms
  ADD COLUMN IF NOT EXISTS purpose public.form_purpose NOT NULL DEFAULT 'unclassified';

CREATE INDEX IF NOT EXISTS public_forms_purpose_idx
  ON public.public_forms (business_id, purpose, status);
CREATE INDEX IF NOT EXISTS onboarding_forms_purpose_idx
  ON public.onboarding_forms (business_id, purpose, status);

CREATE OR REPLACE FUNCTION public.enforce_secure_form_purpose()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF jsonb_typeof(NEW.schema) <> 'array' THEN
    RAISE EXCEPTION 'form schema must be an array' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.schema) field
    WHERE field->>'type' IN ('secure', 'vault')
  ) THEN
    NEW.purpose := 'customer_onboarding';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS public_forms_secure_purpose ON public.public_forms;
CREATE TRIGGER public_forms_secure_purpose
  BEFORE INSERT OR UPDATE OF schema, purpose ON public.public_forms
  FOR EACH ROW EXECUTE FUNCTION public.enforce_secure_form_purpose();
DROP TRIGGER IF EXISTS onboarding_forms_secure_purpose ON public.onboarding_forms;
CREATE TRIGGER onboarding_forms_secure_purpose
  BEFORE INSERT OR UPDATE OF schema, purpose ON public.onboarding_forms
  FOR EACH ROW EXECUTE FUNCTION public.enforce_secure_form_purpose();

UPDATE public.public_forms
SET purpose = 'customer_onboarding'
WHERE EXISTS (
  SELECT 1 FROM jsonb_array_elements(schema) field
  WHERE field->>'type' IN ('secure', 'vault')
);
UPDATE public.onboarding_forms
SET purpose = 'customer_onboarding'
WHERE EXISTS (
  SELECT 1 FROM jsonb_array_elements(schema) field
  WHERE field->>'type' IN ('secure', 'vault')
);

-- ---------------------------------------------------------------------------
-- Durable lifecycle evidence and operator review queues.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lifecycle_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  effect_key TEXT NOT NULL,
  prospect_id UUID REFERENCES public.prospects(id) ON DELETE RESTRICT,
  lead_id UUID REFERENCES public.leads(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES public.customers(id) ON DELETE RESTRICT,
  payment_id UUID,
  actor_id UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  UNIQUE (business_id, effect_key)
);
CREATE INDEX IF NOT EXISTS lifecycle_events_timeline_idx
  ON public.lifecycle_events (business_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.lifecycle_review_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  review_type TEXT NOT NULL,
  effect_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  prospect_id UUID REFERENCES public.prospects(id) ON DELETE RESTRICT,
  lead_id UUID REFERENCES public.leads(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES public.customers(id) ON DELETE RESTRICT,
  form_id UUID,
  candidate_customer_ids UUID[] NOT NULL DEFAULT '{}',
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  UNIQUE (business_id, effect_key),
  CHECK ((status = 'open' AND resolved_at IS NULL AND resolved_by IS NULL)
      OR (status <> 'open' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS lifecycle_review_open_idx
  ON public.lifecycle_review_queue (business_id, created_at)
  WHERE status = 'open';

INSERT INTO public.lifecycle_review_queue (
  business_id, review_type, effect_key, form_id, details
)
SELECT business_id, 'form_classification_required', 'public-form:' || id, id,
       jsonb_build_object('form_table', 'public_forms', 'name', name)
FROM public.public_forms
WHERE purpose = 'unclassified' AND status = 'published'
ON CONFLICT (business_id, effect_key) DO NOTHING;

INSERT INTO public.lifecycle_review_queue (
  business_id, review_type, effect_key, form_id, details
)
SELECT business_id, 'form_classification_required', 'onboarding-form:' || id, id,
       jsonb_build_object('form_table', 'onboarding_forms', 'name', name)
FROM public.onboarding_forms
WHERE purpose = 'unclassified' AND status = 'active'
ON CONFLICT (business_id, effect_key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Append-only payment evidence and deterministic first-payment projection.
-- ---------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS customer_id UUID,
  ADD COLUMN IF NOT EXISTS lead_id UUID,
  ADD COLUMN IF NOT EXISTS currency TEXT,
  ADD COLUMN IF NOT EXISTS effective_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS evidence_key TEXT,
  ADD COLUMN IF NOT EXISTS source_type TEXT,
  ADD COLUMN IF NOT EXISTS operation_id UUID;

UPDATE public.payments p
SET customer_id = i.customer_id,
    lead_id = i.lead_id,
    currency = b.currency,
    effective_at = COALESCE(p.effective_at, p.date::TIMESTAMP AT TIME ZONE 'UTC'),
    source_type = COALESCE(NULLIF(p.source_type, ''), NULLIF(p.provider, ''), 'legacy'),
    operation_id = COALESCE(p.operation_id, p.id),
    evidence_key = COALESCE(
      NULLIF(p.evidence_key, ''),
      CASE WHEN p.provider IS NOT NULL AND p.provider_payment_id IS NOT NULL
        THEN p.provider || ':' || p.provider_payment_id
        ELSE 'legacy:' || p.id
      END
    )
FROM public.invoices i
JOIN public.businesses b ON b.id = i.business_id
WHERE i.id = p.invoice_id;

ALTER TABLE public.payments
  ALTER COLUMN customer_id SET NOT NULL,
  ALTER COLUMN currency SET NOT NULL,
  ALTER COLUMN effective_at SET NOT NULL,
  ALTER COLUMN evidence_key SET NOT NULL,
  ALTER COLUMN source_type SET NOT NULL,
  ALTER COLUMN operation_id SET NOT NULL;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_invoice_id_fkey;
ALTER TABLE public.payments ADD CONSTRAINT payments_invoice_id_fkey
  FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE RESTRICT;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_business_id_fkey;
ALTER TABLE public.payments ADD CONSTRAINT payments_business_id_fkey
  FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_user_id_fkey;
ALTER TABLE public.payments ADD CONSTRAINT payments_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;
ALTER TABLE public.payments ADD CONSTRAINT payments_invoice_business_fkey
  FOREIGN KEY (invoice_id, business_id)
  REFERENCES public.invoices(id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.payments ADD CONSTRAINT payments_customer_business_fkey
  FOREIGN KEY (customer_id, business_id)
  REFERENCES public.customers(id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.payments ADD CONSTRAINT payments_lead_business_fkey
  FOREIGN KEY (lead_id, business_id)
  REFERENCES public.leads(id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.payments ADD CONSTRAINT payments_positive_amount_check
  CHECK (amount > 0) NOT VALID;
ALTER TABLE public.payments VALIDATE CONSTRAINT payments_positive_amount_check;

CREATE UNIQUE INDEX IF NOT EXISTS payments_evidence_key_uidx
  ON public.payments (business_id, evidence_key);
CREATE UNIQUE INDEX IF NOT EXISTS payments_operation_uidx
  ON public.payments (business_id, operation_id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_id_business_uidx
  ON public.payments (id, business_id);
CREATE INDEX IF NOT EXISTS payments_first_evidence_idx
  ON public.payments (business_id, customer_id, effective_at, evidence_key);

CREATE TABLE IF NOT EXISTS public.customer_lifecycle_projection_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','projected','failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  worker_id TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  projected_at TIMESTAMPTZ,
  UNIQUE (payment_id),
  CHECK ((status = 'projected' AND projected_at IS NOT NULL)
      OR (status <> 'projected' AND projected_at IS NULL))
);
ALTER TABLE public.customer_lifecycle_projection_outbox
  ADD CONSTRAINT customer_projection_payment_business_fkey
  FOREIGN KEY (payment_id, business_id)
  REFERENCES public.payments(id, business_id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS customer_projection_pending_idx
  ON public.customer_lifecycle_projection_outbox (status, created_at)
  WHERE status IN ('pending','failed');

CREATE TABLE IF NOT EXISTS public.payment_attribution_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  payment_id UUID NOT NULL UNIQUE REFERENCES public.payments(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  candidate_lead_ids UUID[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  resolution_lead_id UUID REFERENCES public.leads(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES auth.users(id) ON DELETE RESTRICT,
  CHECK ((status = 'open' AND resolution_lead_id IS NULL AND resolved_at IS NULL AND resolved_by IS NULL)
      OR (status <> 'open' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL))
);
ALTER TABLE public.payment_attribution_reviews
  ADD CONSTRAINT payment_attribution_payment_business_fkey
  FOREIGN KEY (payment_id, business_id)
  REFERENCES public.payments(id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.payment_attribution_reviews
  ADD CONSTRAINT payment_attribution_invoice_business_fkey
  FOREIGN KEY (invoice_id, business_id)
  REFERENCES public.invoices(id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.payment_attribution_reviews
  ADD CONSTRAINT payment_attribution_customer_business_fkey
  FOREIGN KEY (customer_id, business_id)
  REFERENCES public.customers(id, business_id) ON DELETE RESTRICT;
ALTER TABLE public.payment_attribution_reviews
  ADD CONSTRAINT payment_attribution_resolution_lead_business_fkey
  FOREIGN KEY (resolution_lead_id, business_id)
  REFERENCES public.leads(id, business_id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS payment_attribution_open_idx
  ON public.payment_attribution_reviews (business_id, created_at)
  WHERE status = 'open';

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS customer_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS first_payment_id UUID;
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_first_payment_id_fkey;
ALTER TABLE public.customers ADD CONSTRAINT customers_first_payment_id_fkey
  FOREIGN KEY (first_payment_id) REFERENCES public.payments(id) ON DELETE RESTRICT;
ALTER TABLE public.customers ADD CONSTRAINT customers_payment_projection_pair_check
  CHECK ((customer_since IS NULL) = (first_payment_id IS NULL));

ALTER TABLE public.lifecycle_events DROP CONSTRAINT IF EXISTS lifecycle_events_payment_id_fkey;
ALTER TABLE public.lifecycle_events ADD CONSTRAINT lifecycle_events_payment_id_fkey
  FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE RESTRICT;
ALTER TABLE public.lifecycle_events ADD CONSTRAINT lifecycle_events_payment_business_fkey
  FOREIGN KEY (payment_id, business_id)
  REFERENCES public.payments(id, business_id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.prepare_payment_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_currency TEXT;
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF NEW.provider IS NOT NULL OR NEW.provider_payment_id IS NOT NULL
       OR NEW.provider_session_id IS NOT NULL THEN
      RAISE EXCEPTION 'provider evidence is accepted only from a trusted service adapter'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.operation_id IS NULL THEN
      RAISE EXCEPTION 'offline payment operation_id is required' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(btrim(COALESCE(NEW.method, '')), '') IS NULL THEN
      RAISE EXCEPTION 'offline payment method is required' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(btrim(COALESCE(NEW.reference, '')), '') IS NULL
       AND NULLIF(btrim(COALESCE(NEW.notes, '')), '') IS NULL THEN
      RAISE EXCEPTION 'offline payment reference or note is required' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT * INTO v_invoice FROM public.invoices WHERE id = NEW.invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invoice not found' USING ERRCODE = '23503';
  END IF;
  IF NEW.business_id <> v_invoice.business_id OR v_invoice.customer_id IS NULL THEN
    RAISE EXCEPTION 'payment invoice business/account mismatch' USING ERRCODE = '23514';
  END IF;

  NEW.customer_id := v_invoice.customer_id;
  NEW.lead_id := v_invoice.lead_id;
  SELECT currency INTO v_currency FROM public.businesses WHERE id = NEW.business_id;
  NEW.currency := COALESCE(NULLIF(NEW.currency, ''), v_currency);
  NEW.effective_at := COALESCE(NEW.effective_at, NEW.date::TIMESTAMP AT TIME ZONE 'UTC');
  NEW.source_type := COALESCE(NULLIF(NEW.source_type, ''), NULLIF(NEW.provider, ''), 'offline');
  NEW.operation_id := COALESCE(NEW.operation_id, NEW.id);
  NEW.evidence_key := COALESCE(
    NULLIF(NEW.evidence_key, ''),
    CASE WHEN NEW.provider IS NOT NULL AND NEW.provider_payment_id IS NOT NULL
      THEN NEW.provider || ':' || NEW.provider_payment_id
      ELSE 'offline:' || NEW.operation_id
    END
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_payment_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'committed payment evidence is append-only' USING ERRCODE = '55000';
END;
$$;

CREATE OR REPLACE FUNCTION public.queue_payment_projection()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.customer_lifecycle_projection_outbox (business_id, payment_id)
  VALUES (NEW.business_id, NEW.id)
  ON CONFLICT (payment_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS payments_prepare_evidence ON public.payments;
CREATE TRIGGER payments_prepare_evidence
  BEFORE INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.prepare_payment_evidence();
DROP TRIGGER IF EXISTS payments_append_only ON public.payments;
CREATE TRIGGER payments_append_only
  BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.reject_payment_mutation();
DROP TRIGGER IF EXISTS payments_queue_projection ON public.payments;
CREATE TRIGGER payments_queue_projection
  AFTER INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.queue_payment_projection();

CREATE OR REPLACE FUNCTION public.reject_lifecycle_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'lifecycle events are append-only' USING ERRCODE = '55000';
END;
$$;
DROP TRIGGER IF EXISTS lifecycle_events_append_only ON public.lifecycle_events;
CREATE TRIGGER lifecycle_events_append_only
  BEFORE UPDATE OR DELETE ON public.lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_lifecycle_event_mutation();

CREATE OR REPLACE FUNCTION public.guard_customer_payment_projection()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.customer_since IS DISTINCT FROM OLD.customer_since
      OR NEW.first_payment_id IS DISTINCT FROM OLD.first_payment_id)
     AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'customer payment projection is service-managed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS customers_guard_payment_projection ON public.customers;
CREATE TRIGGER customers_guard_payment_projection
  BEFORE UPDATE OF customer_since, first_payment_id ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_payment_projection();

-- Replace broad FOR ALL access. Owner/admin may append offline evidence;
-- service_role remains available to verified provider adapters and bypasses RLS.
DROP POLICY IF EXISTS "payments_no_workers" ON public.payments;
DROP POLICY IF EXISTS "Business members can manage payments" ON public.payments;
DROP POLICY IF EXISTS "Users can view own payments" ON public.payments;
DROP POLICY IF EXISTS "Users can insert own payments" ON public.payments;
DROP POLICY IF EXISTS "Users can delete own payments" ON public.payments;

CREATE POLICY payments_business_read ON public.payments FOR SELECT USING (
  business_id IN (
    SELECT id FROM public.businesses WHERE user_id = auth.uid()
    UNION
    SELECT business_id FROM public.business_members
    WHERE user_id = auth.uid() AND status = 'active'
  ) AND NOT public.is_business_worker(business_id)
);
CREATE POLICY payments_owner_admin_insert ON public.payments FOR INSERT WITH CHECK (
  business_id IN (
    SELECT id FROM public.businesses WHERE user_id = auth.uid()
    UNION
    SELECT business_id FROM public.business_members
    WHERE user_id = auth.uid() AND status = 'active' AND role = 'admin'
  )
);

-- New lifecycle tables are readable within the business but never directly
-- writable by client roles. Review resolution is owner/admin-only.
ALTER TABLE public.lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lifecycle_review_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_lifecycle_projection_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attribution_reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY lifecycle_events_read ON public.lifecycle_events FOR SELECT USING (
  business_id IN (
    SELECT id FROM public.businesses WHERE user_id = auth.uid()
    UNION SELECT business_id FROM public.business_members
      WHERE user_id = auth.uid() AND status = 'active'
  ) AND NOT public.is_business_worker(business_id)
);
CREATE POLICY lifecycle_review_read ON public.lifecycle_review_queue FOR SELECT USING (
  business_id IN (
    SELECT id FROM public.businesses WHERE user_id = auth.uid()
    UNION SELECT business_id FROM public.business_members
      WHERE user_id = auth.uid() AND status = 'active'
  ) AND NOT public.is_business_worker(business_id)
);
CREATE POLICY lifecycle_review_owner_admin_update ON public.lifecycle_review_queue
  FOR UPDATE USING (
    business_id IN (
      SELECT id FROM public.businesses WHERE user_id = auth.uid()
      UNION SELECT business_id FROM public.business_members
        WHERE user_id = auth.uid() AND status = 'active' AND role = 'admin'
    )
  ) WITH CHECK (
    business_id IN (
      SELECT id FROM public.businesses WHERE user_id = auth.uid()
      UNION SELECT business_id FROM public.business_members
        WHERE user_id = auth.uid() AND status = 'active' AND role = 'admin'
    )
  );
CREATE POLICY customer_projection_outbox_read
  ON public.customer_lifecycle_projection_outbox FOR SELECT USING (
    business_id IN (
      SELECT id FROM public.businesses WHERE user_id = auth.uid()
      UNION SELECT business_id FROM public.business_members
        WHERE user_id = auth.uid() AND status = 'active' AND role = 'admin'
    )
  );
CREATE POLICY payment_attribution_read ON public.payment_attribution_reviews FOR SELECT USING (
  business_id IN (
    SELECT id FROM public.businesses WHERE user_id = auth.uid()
    UNION SELECT business_id FROM public.business_members
      WHERE user_id = auth.uid() AND status = 'active'
  ) AND NOT public.is_business_worker(business_id)
);
CREATE POLICY payment_attribution_owner_admin_update ON public.payment_attribution_reviews
  FOR UPDATE USING (
    business_id IN (
      SELECT id FROM public.businesses WHERE user_id = auth.uid()
      UNION SELECT business_id FROM public.business_members
        WHERE user_id = auth.uid() AND status = 'active' AND role = 'admin'
    )
  ) WITH CHECK (
    business_id IN (
      SELECT id FROM public.businesses WHERE user_id = auth.uid()
      UNION SELECT business_id FROM public.business_members
        WHERE user_id = auth.uid() AND status = 'active' AND role = 'admin'
    )
  );

-- ---------------------------------------------------------------------------
-- Account and prospect commands.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_account_for_lead(
  p_business_id UUID,
  p_lead_id UUID,
  p_actor_id UUID
)
RETURNS TABLE (customer_id UUID, created BOOLEAN, resolution TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_customer_id UUID;
  v_candidates UUID[];
  v_email TEXT;
  v_phone TEXT;
  v_actor_id UUID := COALESCE(p_actor_id, auth.uid());
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id, v_actor_id, FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_lead FROM public.leads
  WHERE id = p_lead_id AND business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead not found' USING ERRCODE = 'P0002'; END IF;

  IF v_lead.customer_id IS NOT NULL THEN
    RETURN QUERY SELECT v_lead.customer_id, FALSE, 'linked'::TEXT;
    RETURN;
  END IF;

  v_email := NULLIF(lower(btrim(v_lead.email)), '');
  v_phone := CASE
    WHEN regexp_replace(COALESCE(v_lead.phone, ''), '[^0-9+]', '', 'g') ~ '^\+[1-9][0-9]{7,14}$'
      THEN regexp_replace(v_lead.phone, '[^0-9+]', '', 'g')
    ELSE NULL
  END;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT || ':' || COALESCE(v_email, v_phone, p_lead_id::TEXT), 0));

  SELECT COALESCE(array_agg(DISTINCT c.id), '{}') INTO v_candidates
  FROM public.customers c
  WHERE c.business_id = p_business_id
    AND (
      (v_email IS NOT NULL AND lower(btrim(c.email)) = v_email)
      OR (v_phone IS NOT NULL
          AND regexp_replace(COALESCE(c.phone, ''), '[^0-9+]', '', 'g') = v_phone)
    );

  IF cardinality(v_candidates) > 1 THEN
    INSERT INTO public.lifecycle_review_queue (
      business_id, review_type, effect_key, lead_id, candidate_customer_ids, details
    ) VALUES (
      p_business_id, 'account_identity_conflict', 'lead-account:' || p_lead_id,
      p_lead_id, v_candidates, jsonb_build_object('email', v_email, 'phone', v_phone)
    ) ON CONFLICT (business_id, effect_key) DO NOTHING;
    RETURN QUERY SELECT NULL::UUID, FALSE, 'review_required'::TEXT;
    RETURN;
  END IF;

  IF cardinality(v_candidates) = 1 THEN
    v_customer_id := v_candidates[1];
    UPDATE public.customers c SET
      email = COALESCE(NULLIF(btrim(c.email), ''), v_lead.email),
      phone = COALESCE(NULLIF(btrim(c.phone), ''), v_lead.phone),
      address = COALESCE(NULLIF(btrim(c.address), ''), v_lead.address),
      city = COALESCE(NULLIF(btrim(c.city), ''), v_lead.suburb)
    WHERE c.id = v_customer_id;
    UPDATE public.leads SET customer_id = v_customer_id WHERE id = p_lead_id;
    RETURN QUERY SELECT v_customer_id, FALSE, 'matched'::TEXT;
    RETURN;
  END IF;

  INSERT INTO public.customers (
    business_id, user_id, name, email, phone, address, city, lifecycle_stage
  ) VALUES (
    p_business_id, v_lead.user_id, v_lead.name, v_lead.email, v_lead.phone,
    v_lead.address, v_lead.suburb, 'lead'
  ) RETURNING id INTO v_customer_id;
  UPDATE public.leads SET customer_id = v_customer_id WHERE id = p_lead_id;
  RETURN QUERY SELECT v_customer_id, TRUE, 'created'::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_account_for_lead(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_account_for_lead(UUID, UUID, UUID) TO authenticated, service_role;

-- Add future claim/cancellation states without changing current sent history.
ALTER TABLE public.outreach_enrollments DROP CONSTRAINT IF EXISTS outreach_enrollments_status_check;
ALTER TABLE public.outreach_enrollments ADD CONSTRAINT outreach_enrollments_status_check
  CHECK (status IN ('active','claimed','completed','stopped','bounced','replied','unsubscribed'));
ALTER TABLE public.outreach_enrollments
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claim_token UUID,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
ALTER TABLE public.outreach_messages DROP CONSTRAINT IF EXISTS outreach_messages_status_check;
ALTER TABLE public.outreach_messages ADD CONSTRAINT outreach_messages_status_check
  CHECK (status IN ('queued','claimed','sent','delivered','opened','clicked','bounced','complained','failed','cancelled','uncertain'));
ALTER TABLE public.outreach_messages
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispatch_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS operation_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS outreach_message_operation_uidx
  ON public.outreach_messages (business_id, operation_key)
  WHERE operation_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.promote_prospect_to_lead(
  p_business_id UUID,
  p_prospect_id UUID,
  p_actor_id UUID,
  p_operation_key TEXT,
  p_explicit_lead_id UUID DEFAULT NULL
)
RETURNS TABLE (
  prospect_id UUID,
  lead_id UUID,
  customer_id UUID,
  created_lead BOOLEAN,
  conversion_event_id UUID,
  review_required BOOLEAN,
  review_reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prospect public.prospects%ROWTYPE;
  v_lead_id UUID;
  v_customer_id UUID;
  v_created BOOLEAN := FALSE;
  v_event_id UUID;
  v_account RECORD;
BEGIN
  IF NULLIF(btrim(p_operation_key), '') IS NULL THEN
    RAISE EXCEPTION 'operation key is required' USING ERRCODE = '22023';
  END IF;
  IF NOT public.lifecycle_actor_can_write(p_business_id, p_actor_id, FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_prospect FROM public.prospects
  WHERE id = p_prospect_id AND business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'prospect not found' USING ERRCODE = 'P0002'; END IF;

  IF v_prospect.lead_id IS NOT NULL THEN
    SELECT l.id, l.customer_id INTO v_lead_id, v_customer_id
    FROM public.leads l
    WHERE l.id = v_prospect.lead_id AND l.business_id = p_business_id;
  ELSE
    SELECT l.id, l.customer_id INTO v_lead_id, v_customer_id
    FROM public.leads l
    WHERE l.business_id = p_business_id
      AND l.opportunity_operation_key = p_operation_key;

    IF v_lead_id IS NULL AND p_explicit_lead_id IS NOT NULL THEN
      SELECT l.id, l.customer_id INTO v_lead_id, v_customer_id
      FROM public.leads l
      WHERE l.id = p_explicit_lead_id AND l.business_id = p_business_id
        AND l.status NOT IN ('won','lost','disqualified');
      IF v_lead_id IS NULL THEN
        RAISE EXCEPTION 'explicit lead is not an open lead in this business' USING ERRCODE = '23514';
      END IF;
    END IF;

    IF v_lead_id IS NULL THEN
      INSERT INTO public.leads (
        business_id, user_id, name, email, phone, service, notes, source,
        source_type, source_event_id, opportunity_operation_key, sources, source_refs
      ) VALUES (
        p_business_id, p_actor_id, COALESCE(NULLIF(v_prospect.name, ''), NULLIF(v_prospect.company, ''), 'Prospect'),
        v_prospect.email, v_prospect.phone, NULL, v_prospect.notes, 'prospect',
        'prospect', p_prospect_id::TEXT, p_operation_key, ARRAY['prospect']::TEXT[],
        jsonb_build_array(jsonb_build_object('source', 'prospect', 'ref', p_prospect_id, 'at', NOW()))
      )
      ON CONFLICT (business_id, source_type, source_event_id)
        WHERE source_event_id IS NOT NULL
      DO UPDATE SET last_seen_at = NOW()
      RETURNING public.leads.id, public.leads.customer_id INTO v_lead_id, v_customer_id;
      v_created := TRUE;
    END IF;

    UPDATE public.prospects SET
      lead_id = v_lead_id,
      status = 'converted'
    WHERE id = p_prospect_id;
  END IF;

  IF v_customer_id IS NULL THEN
    SELECT * INTO v_account
    FROM public.ensure_account_for_lead(p_business_id, v_lead_id, p_actor_id);
    v_customer_id := v_account.customer_id;
  END IF;

  UPDATE public.outreach_enrollments oe SET
    status = 'stopped', next_send_at = NULL, stop_reason = 'prospect_converted',
    completed_at = COALESCE(completed_at, NOW()), claim_token = NULL,
    lease_expires_at = NULL
  WHERE oe.business_id = p_business_id AND oe.prospect_id = p_prospect_id
    AND oe.status IN ('active','claimed');

  UPDATE public.outreach_messages om SET
    status = 'cancelled', cancelled_at = NOW(),
    cancellation_reason = 'prospect_converted'
  WHERE om.business_id = p_business_id AND om.prospect_id = p_prospect_id
    AND om.status IN ('queued','claimed') AND om.dispatch_started_at IS NULL;

  INSERT INTO public.lifecycle_events (
    business_id, event_type, effect_key, prospect_id, lead_id, customer_id, actor_id, payload
  ) VALUES (
    p_business_id, 'prospect_promoted', 'prospect-promoted:' || p_prospect_id,
    p_prospect_id, v_lead_id, v_customer_id, p_actor_id,
    jsonb_build_object('operation_key', p_operation_key)
  ) ON CONFLICT (business_id, effect_key) DO NOTHING
  RETURNING id INTO v_event_id;
  IF v_event_id IS NULL THEN
    SELECT le.id INTO v_event_id FROM public.lifecycle_events le
    WHERE le.business_id = p_business_id
      AND le.effect_key = 'prospect-promoted:' || p_prospect_id;
  END IF;

  RETURN QUERY SELECT p_prospect_id, v_lead_id, v_customer_id, v_created, v_event_id,
    (v_customer_id IS NULL),
    CASE WHEN v_customer_id IS NULL THEN 'account_identity_conflict'::TEXT ELSE NULL::TEXT END;
END;
$$;

REVOKE ALL ON FUNCTION public.promote_prospect_to_lead(UUID, UUID, UUID, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.promote_prospect_to_lead(UUID, UUID, UUID, TEXT, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.accept_quote_for_lead(
  p_business_id UUID,
  p_quote_id UUID,
  p_customer_id UUID DEFAULT NULL
)
RETURNS TABLE (quote_id UUID, lead_id UUID, already_accepted BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_already BOOLEAN;
BEGIN
  IF auth.role() <> 'service_role' AND NOT EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = p_business_id AND b.user_id = auth.uid()
    UNION ALL
    SELECT 1 FROM public.business_members bm
    WHERE bm.business_id = p_business_id AND bm.user_id = auth.uid()
      AND bm.status = 'active' AND bm.role IN ('admin','editor')
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_quote FROM public.quotes
  WHERE id = p_quote_id AND business_id = p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote not found' USING ERRCODE = 'P0002'; END IF;
  IF v_quote.lead_id IS NULL THEN
    RAISE EXCEPTION 'quote has no lead provenance' USING ERRCODE = '23514';
  END IF;
  IF p_customer_id IS NOT NULL AND v_quote.customer_id IS DISTINCT FROM p_customer_id THEN
    RAISE EXCEPTION 'quote account does not match token subject' USING ERRCODE = '42501';
  END IF;
  IF v_quote.status IN ('rejected','expired') THEN
    RAISE EXCEPTION 'quote can no longer be accepted' USING ERRCODE = '23514';
  END IF;

  v_already := v_quote.status = 'accepted';
  IF NOT v_already THEN
    UPDATE public.quotes SET status = 'accepted' WHERE id = p_quote_id;
    UPDATE public.leads SET status = 'awaiting_payment'
    WHERE id = v_quote.lead_id AND business_id = p_business_id
      AND status NOT IN ('won','lost','disqualified');
    INSERT INTO public.lifecycle_events (
      business_id, event_type, effect_key, lead_id, customer_id, actor_id, payload
    ) VALUES (
      p_business_id, 'quote_accepted', 'quote-accepted:' || p_quote_id,
      v_quote.lead_id, v_quote.customer_id, auth.uid(), jsonb_build_object('quote_id', p_quote_id)
    ) ON CONFLICT (business_id, effect_key) DO NOTHING;
  END IF;

  RETURN QUERY SELECT p_quote_id, v_quote.lead_id, v_already;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_quote_for_lead(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_quote_for_lead(UUID, UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_lead_stage(
  p_business_id UUID,
  p_lead_id UUID,
  p_stage TEXT,
  p_actor_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_actor_id UUID := COALESCE(p_actor_id, auth.uid());
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id, v_actor_id, FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_stage NOT IN (
    'new','contacted','quoted','lost','engaged','qualified',
    'proposal_sent','awaiting_payment','disqualified'
  ) THEN
    RAISE EXCEPTION 'invalid or payment-controlled lead stage' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_lead FROM public.leads
  WHERE id = p_lead_id AND business_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead not found' USING ERRCODE = 'P0002'; END IF;
  -- Idempotent retries are successful no-ops. Missing/forbidden cases raise,
  -- so FALSE would be indistinguishable from a denied transition to callers.
  IF v_lead.status = p_stage THEN RETURN TRUE; END IF;
  IF v_lead.status = 'won' THEN
    RAISE EXCEPTION 'won is a payment-controlled terminal stage' USING ERRCODE = '23514';
  END IF;

  UPDATE public.leads SET status = p_stage WHERE id = p_lead_id;
  INSERT INTO public.lifecycle_events (
    business_id, event_type, effect_key, lead_id, customer_id, actor_id, payload
  ) VALUES (
    p_business_id, 'lead_stage_changed',
    'lead-stage:' || p_lead_id || ':' || gen_random_uuid(),
    p_lead_id, v_lead.customer_id, v_actor_id,
    jsonb_build_object('from', v_lead.status, 'to', p_stage)
  );
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.set_lead_stage(UUID, UUID, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_lead_stage(UUID, UUID, TEXT, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_direct_lead_won()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'won' AND OLD.status IS DISTINCT FROM 'won'
     AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'won is set only by verified payment projection' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS leads_guard_direct_won ON public.leads;
CREATE TRIGGER leads_guard_direct_won
  BEFORE UPDATE OF status ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.guard_direct_lead_won();

COMMENT ON COLUMN public.customers.customer_since IS
  'Derived only from the earliest eligible immutable payment by (effective_at, evidence_key).';
COMMENT ON COLUMN public.customers.first_payment_id IS
  'Payment evidence that deterministically establishes customer_since; projector-owned.';
COMMENT ON TABLE public.lifecycle_events IS
  'Append-only lifecycle audit evidence. Client roles have SELECT only.';
COMMENT ON TABLE public.customer_lifecycle_projection_outbox IS
  'Durable at-least-once work queue; payment insert and queue insert share one transaction.';
