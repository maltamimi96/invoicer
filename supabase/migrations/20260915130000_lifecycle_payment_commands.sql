-- Prospect -> Lead -> Customer lifecycle: trusted money commands, projector,
-- quote-scoped acceptance capabilities and outreach dispatch boundary.

-- ---------------------------------------------------------------------------
-- Immutable document currency and hardened provenance.
-- ---------------------------------------------------------------------------
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS currency TEXT;

UPDATE public.quotes q SET currency = b.currency
FROM public.businesses b WHERE b.id = q.business_id AND q.currency IS NULL;
UPDATE public.invoices i SET currency = b.currency
FROM public.businesses b WHERE b.id = i.business_id AND i.currency IS NULL;

ALTER TABLE public.quotes ALTER COLUMN currency SET NOT NULL;
ALTER TABLE public.invoices ALTER COLUMN currency SET NOT NULL;
ALTER TABLE public.quotes ADD CONSTRAINT quotes_currency_check
  CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE public.invoices ADD CONSTRAINT invoices_currency_check
  CHECK (currency ~ '^[A-Z]{3}$');

CREATE OR REPLACE FUNCTION public.default_document_currency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.currency IS NULL OR btrim(NEW.currency) = '' THEN
    SELECT upper(currency) INTO NEW.currency
    FROM public.businesses WHERE id = NEW.business_id;
  ELSE
    NEW.currency := upper(NEW.currency);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS quotes_default_currency ON public.quotes;
CREATE TRIGGER quotes_default_currency
  BEFORE INSERT ON public.quotes FOR EACH ROW
  EXECUTE FUNCTION public.default_document_currency();
DROP TRIGGER IF EXISTS invoices_default_currency ON public.invoices;
CREATE TRIGGER invoices_default_currency
  BEFORE INSERT ON public.invoices FOR EACH ROW
  EXECUTE FUNCTION public.default_document_currency();

CREATE OR REPLACE FUNCTION public.enforce_document_lead_provenance()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_parent public.invoices%ROWTYPE;
  v_parent_id UUID;
  v_has_payment BOOLEAN := FALSE;
BEGIN
  v_parent_id := NULLIF(to_jsonb(NEW)->>'parent_invoice_id', '')::UUID;

  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'quotes' AND OLD.status = 'accepted'
       AND (NEW.business_id IS DISTINCT FROM OLD.business_id
         OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
         OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
         OR NEW.currency IS DISTINCT FROM OLD.currency) THEN
      RAISE EXCEPTION 'accepted quote provenance is immutable' USING ERRCODE = '55000';
    END IF;

    IF TG_TABLE_NAME = 'invoices' THEN
      SELECT EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = OLD.id)
      INTO v_has_payment;
      IF v_has_payment AND (
        NEW.business_id IS DISTINCT FROM OLD.business_id
        OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
        OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
        OR NEW.parent_invoice_id IS DISTINCT FROM OLD.parent_invoice_id
        OR NEW.currency IS DISTINCT FROM OLD.currency
      ) THEN
        RAISE EXCEPTION 'paid invoice provenance is immutable' USING ERRCODE = '55000';
      END IF;
    END IF;

    IF TG_TABLE_NAME = 'work_orders' AND EXISTS (
      SELECT 1 FROM public.invoices i
      JOIN public.payments p ON p.invoice_id = i.id
      WHERE i.work_order_id = OLD.id
    ) AND (
      NEW.business_id IS DISTINCT FROM OLD.business_id
      OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
      OR NEW.lead_id IS DISTINCT FROM OLD.lead_id
    ) THEN
      RAISE EXCEPTION 'work order provenance with payment evidence is immutable' USING ERRCODE = '55000';
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'invoices' AND v_parent_id IS NOT NULL THEN
    SELECT * INTO v_parent FROM public.invoices WHERE id = v_parent_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'parent invoice not found' USING ERRCODE = '23503'; END IF;
    IF v_parent.business_id <> NEW.business_id
       OR v_parent.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION 'child invoice must share parent business and account' USING ERRCODE = '23514';
    END IF;
    IF NEW.lead_id IS NULL THEN NEW.lead_id := v_parent.lead_id; END IF;
    IF NEW.lead_id IS DISTINCT FROM v_parent.lead_id THEN
      RAISE EXCEPTION 'child invoice lead must exactly match parent provenance' USING ERRCODE = '23514';
    END IF;
    IF NEW.currency IS DISTINCT FROM v_parent.currency THEN
      RAISE EXCEPTION 'child invoice currency must exactly match parent' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.lead_id IS NOT NULL THEN
    SELECT * INTO v_lead FROM public.leads
    WHERE id = NEW.lead_id AND business_id = NEW.business_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'lead does not belong to document business' USING ERRCODE = '23514'; END IF;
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
  BEFORE INSERT OR UPDATE OF business_id, customer_id, lead_id, currency, status
  ON public.quotes FOR EACH ROW EXECUTE FUNCTION public.enforce_document_lead_provenance();
DROP TRIGGER IF EXISTS invoices_lead_provenance ON public.invoices;
CREATE TRIGGER invoices_lead_provenance
  BEFORE INSERT OR UPDATE OF business_id, customer_id, lead_id, parent_invoice_id, currency
  ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.enforce_document_lead_provenance();
DROP TRIGGER IF EXISTS work_orders_lead_provenance ON public.work_orders;
CREATE TRIGGER work_orders_lead_provenance
  BEFORE INSERT OR UPDATE OF business_id, customer_id, lead_id
  ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_document_lead_provenance();

-- ---------------------------------------------------------------------------
-- Typed, append-only payment evidence. Refund/reversal rows reduce balances
-- but never erase the historical Customer fact established by a payment row.
-- ---------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS evidence_kind TEXT NOT NULL DEFAULT 'payment',
  ADD COLUMN IF NOT EXISTS evidence_status TEXT NOT NULL DEFAULT 'committed',
  ADD COLUMN IF NOT EXISTS reverses_payment_id UUID,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT,
  ADD COLUMN IF NOT EXISTS provider_final_status TEXT;

ALTER TABLE public.payments ADD CONSTRAINT payments_evidence_kind_check
  CHECK (evidence_kind IN ('payment','refund','reversal','dispute','correction'));
ALTER TABLE public.payments ADD CONSTRAINT payments_evidence_status_check
  CHECK (evidence_status IN ('committed','pending','failed'));
ALTER TABLE public.payments ADD CONSTRAINT payments_reversal_shape_check CHECK (
  (evidence_kind = 'payment' AND reverses_payment_id IS NULL AND reversal_reason IS NULL)
  OR
  (evidence_kind <> 'payment' AND reverses_payment_id IS NOT NULL
    AND NULLIF(btrim(reversal_reason), '') IS NOT NULL)
);
ALTER TABLE public.payments ADD CONSTRAINT payments_reverses_payment_fkey
  FOREIGN KEY (reverses_payment_id, business_id)
  REFERENCES public.payments(id, business_id) ON DELETE RESTRICT;

ALTER TABLE public.payment_attribution_reviews
  ADD COLUMN IF NOT EXISTS dismissal_reason TEXT;
ALTER TABLE public.payment_attribution_reviews
  DROP CONSTRAINT IF EXISTS payment_attribution_reviews_check;
ALTER TABLE public.payment_attribution_reviews
  ADD CONSTRAINT payment_attribution_reviews_resolution_check CHECK (
    (status='open' AND resolution_lead_id IS NULL AND resolved_at IS NULL
      AND resolved_by IS NULL AND dismissal_reason IS NULL)
    OR
    (status='resolved' AND resolution_lead_id IS NOT NULL AND resolved_at IS NOT NULL
      AND resolved_by IS NOT NULL AND dismissal_reason IS NULL)
    OR
    (status='dismissed' AND resolution_lead_id IS NULL AND resolved_at IS NOT NULL
      AND resolved_by IS NOT NULL AND NULLIF(btrim(dismissal_reason),'') IS NOT NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS payments_id_customer_business_uidx
  ON public.payments (id, customer_id, business_id);
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_first_payment_id_fkey;
ALTER TABLE public.customers ADD CONSTRAINT customers_first_payment_account_fkey
  FOREIGN KEY (first_payment_id, id, business_id)
  REFERENCES public.payments(id, customer_id, business_id) ON DELETE RESTRICT;

-- Actors are audit metadata, not ownership. Retain money when a user leaves.
ALTER TABLE public.payments ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_user_id_fkey;
ALTER TABLE public.payments ADD CONSTRAINT payments_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- Direct writes, including service-role table writes, fail unless a dedicated
-- SECURITY DEFINER command enables a transaction-local capability.
CREATE OR REPLACE FUNCTION public.prepare_payment_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE;
  v_original public.payments%ROWTYPE;
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('app.payment_ingest', TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'payment evidence must use a trusted ingestion command' USING ERRCODE = '42501';
  END IF;

  IF NEW.evidence_kind = 'payment' THEN
    SELECT * INTO v_invoice FROM public.invoices WHERE id = NEW.invoice_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found' USING ERRCODE = '23503'; END IF;
    IF v_invoice.status = 'cancelled' THEN
      RAISE EXCEPTION 'cancelled invoice cannot receive payment evidence' USING ERRCODE = '55000';
    END IF;
    IF NEW.business_id <> v_invoice.business_id OR v_invoice.customer_id IS NULL THEN
      RAISE EXCEPTION 'payment invoice business/account mismatch' USING ERRCODE = '23514';
    END IF;
    NEW.customer_id := v_invoice.customer_id;
    NEW.lead_id := v_invoice.lead_id;
    NEW.currency := v_invoice.currency;
  ELSE
    SELECT * INTO v_original FROM public.payments
    WHERE id = NEW.reverses_payment_id AND business_id = NEW.business_id;
    IF NOT FOUND OR v_original.evidence_kind <> 'payment' THEN
      RAISE EXCEPTION 'reversal must reference an original payment in this business' USING ERRCODE = '23514';
    END IF;
    NEW.invoice_id := v_original.invoice_id;
    NEW.customer_id := v_original.customer_id;
    NEW.lead_id := v_original.lead_id;
    NEW.currency := v_original.currency;
  END IF;

  IF NEW.amount <= 0 OR NEW.effective_at IS NULL OR NEW.operation_id IS NULL
     OR NULLIF(btrim(NEW.evidence_key), '') IS NULL THEN
    RAISE EXCEPTION 'incomplete committed payment evidence' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS payments_owner_admin_insert ON public.payments;

CREATE OR REPLACE FUNCTION public.payment_command_result(p_payment_id UUID)
RETURNS TABLE (payment_id UUID, outbox_id UUID, already_recorded BOOLEAN)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.id, o.id, FALSE
  FROM public.payments p
  JOIN public.customer_lifecycle_projection_outbox o ON o.payment_id = p.id
  WHERE p.id = p_payment_id;
$$;
REVOKE ALL ON FUNCTION public.payment_command_result(UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.record_offline_payment(
  p_business_id UUID,
  p_invoice_id UUID,
  p_amount NUMERIC,
  p_effective_at TIMESTAMPTZ,
  p_method TEXT,
  p_reference TEXT,
  p_notes TEXT,
  p_operation_id UUID,
  p_actor_id UUID
)
RETURNS TABLE (payment_id UUID, outbox_id UUID, already_recorded BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.payments%ROWTYPE;
  v_payment_id UUID;
  v_outbox_id UUID;
  v_previous_ingest TEXT := current_setting('app.payment_ingest', TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id, p_actor_id, TRUE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_operation_id IS NULL OR p_amount <= 0 OR p_effective_at IS NULL
     OR NULLIF(btrim(p_method), '') IS NULL
     OR (NULLIF(btrim(COALESCE(p_reference,'')), '') IS NULL
       AND NULLIF(btrim(COALESCE(p_notes,'')), '') IS NULL) THEN
    RAISE EXCEPTION 'amount, effective time, method, reference/note and operation id are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing FROM public.payments
  WHERE business_id = p_business_id AND operation_id = p_operation_id;
  IF FOUND THEN
    IF v_existing.invoice_id <> p_invoice_id OR v_existing.amount <> p_amount
       OR v_existing.evidence_kind <> 'payment' OR v_existing.provider IS NOT NULL THEN
      RAISE EXCEPTION 'operation id was already used for different evidence' USING ERRCODE = '23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o
    WHERE o.payment_id = v_existing.id;
    RETURN QUERY SELECT v_existing.id, v_outbox_id, TRUE;
    RETURN;
  END IF;

  PERFORM set_config('app.payment_ingest', 'on', TRUE);
  INSERT INTO public.payments (
    invoice_id, user_id, business_id, amount, date, method, reference, notes,
    effective_at, evidence_key, source_type, operation_id,
    evidence_kind, evidence_status
  ) VALUES (
    p_invoice_id, p_actor_id, p_business_id, p_amount, p_effective_at::DATE,
    btrim(p_method), NULLIF(btrim(COALESCE(p_reference,'')), ''),
    NULLIF(btrim(COALESCE(p_notes,'')), ''), p_effective_at,
    'offline:' || p_operation_id, 'offline', p_operation_id, 'payment', 'committed'
  ) RETURNING id INTO v_payment_id;
  PERFORM set_config('app.payment_ingest', COALESCE(v_previous_ingest,''), TRUE);
  SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o
  WHERE o.payment_id = v_payment_id;
  RETURN QUERY SELECT v_payment_id, v_outbox_id, FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.record_offline_payment(UUID,UUID,NUMERIC,TIMESTAMPTZ,TEXT,TEXT,TEXT,UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_offline_payment(UUID,UUID,NUMERIC,TIMESTAMPTZ,TEXT,TEXT,TEXT,UUID,UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_provider_payment(
  p_business_id UUID,
  p_invoice_id UUID,
  p_provider TEXT,
  p_provider_payment_id TEXT,
  p_provider_final_status TEXT,
  p_amount NUMERIC,
  p_currency TEXT,
  p_effective_at TIMESTAMPTZ,
  p_operation_id UUID,
  p_actor_id UUID DEFAULT NULL,
  p_provider_session_id TEXT DEFAULT NULL,
  p_provider_fee NUMERIC DEFAULT NULL,
  p_provider_platform_fee NUMERIC DEFAULT NULL
)
RETURNS TABLE (payment_id UUID, outbox_id UUID, already_recorded BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.payments%ROWTYPE;
  v_invoice public.invoices%ROWTYPE;
  v_payment_id UUID;
  v_outbox_id UUID;
  v_provider TEXT := lower(btrim(p_provider));
  v_previous_ingest TEXT := current_setting('app.payment_ingest', TRUE);
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'trusted provider ingestion only' USING ERRCODE = '42501';
  END IF;
  IF v_provider NOT IN ('stripe','revolut')
     OR lower(btrim(p_provider_final_status)) NOT IN ('succeeded','completed','captured')
     OR NULLIF(btrim(p_provider_payment_id), '') IS NULL
     OR p_operation_id IS NULL OR p_amount <= 0 OR p_effective_at IS NULL
     OR upper(p_currency) !~ '^[A-Z]{3}$'
     OR COALESCE(p_provider_fee,0) < 0 OR COALESCE(p_provider_platform_fee,0) < 0 THEN
    RAISE EXCEPTION 'provider payment is not authoritative final evidence' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_invoice FROM public.invoices
  WHERE id = p_invoice_id AND business_id = p_business_id;
  IF NOT FOUND OR v_invoice.currency <> upper(p_currency) THEN
    RAISE EXCEPTION 'provider currency/invoice mismatch' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_existing FROM public.payments
  WHERE business_id = p_business_id
    AND (evidence_key = v_provider || ':' || p_provider_payment_id
      OR operation_id = p_operation_id)
  ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    IF v_existing.invoice_id <> p_invoice_id OR v_existing.amount <> p_amount
       OR v_existing.currency <> upper(p_currency)
       OR v_existing.evidence_key <> v_provider || ':' || p_provider_payment_id THEN
      RAISE EXCEPTION 'provider idempotency key conflicts with different evidence' USING ERRCODE = '23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o
    WHERE o.payment_id = v_existing.id;
    RETURN QUERY SELECT v_existing.id, v_outbox_id, TRUE;
    RETURN;
  END IF;

  PERFORM set_config('app.payment_ingest', 'on', TRUE);
  INSERT INTO public.payments (
    invoice_id,user_id,business_id,amount,date,method,provider,provider_payment_id,provider_session_id,
    provider_fee,provider_platform_fee,
    effective_at,evidence_key,source_type,operation_id,currency,
    evidence_kind,evidence_status,provider_final_status
  ) VALUES (
    p_invoice_id,p_actor_id,p_business_id,p_amount,p_effective_at::DATE,'card',
    v_provider,p_provider_payment_id,NULLIF(btrim(COALESCE(p_provider_session_id,'')),''),
    p_provider_fee,p_provider_platform_fee,p_effective_at,
    v_provider || ':' || p_provider_payment_id,v_provider,p_operation_id,upper(p_currency),
    'payment','committed',lower(btrim(p_provider_final_status))
  ) RETURNING id INTO v_payment_id;
  PERFORM set_config('app.payment_ingest', COALESCE(v_previous_ingest,''), TRUE);
  SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o
  WHERE o.payment_id = v_payment_id;
  RETURN QUERY SELECT v_payment_id, v_outbox_id, FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.record_provider_payment(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,NUMERIC,NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_provider_payment(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,NUMERIC,NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION public.record_payment_reversal(
  p_business_id UUID,
  p_original_payment_id UUID,
  p_kind TEXT,
  p_amount NUMERIC,
  p_effective_at TIMESTAMPTZ,
  p_operation_id UUID,
  p_reason TEXT,
  p_actor_id UUID DEFAULT NULL,
  p_provider TEXT DEFAULT NULL,
  p_provider_event_id TEXT DEFAULT NULL
)
RETURNS TABLE (payment_id UUID, outbox_id UUID, already_recorded BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_original public.payments%ROWTYPE;
  v_existing public.payments%ROWTYPE;
  v_payment_id UUID;
  v_outbox_id UUID;
  v_evidence_key TEXT;
  v_previous_ingest TEXT := current_setting('app.payment_ingest', TRUE);
BEGIN
  IF p_kind NOT IN ('refund','reversal','dispute','correction')
     OR p_amount <= 0 OR p_effective_at IS NULL OR p_operation_id IS NULL
     OR NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'invalid reversal evidence' USING ERRCODE = '22023';
  END IF;
  IF auth.role() = 'service_role' THEN
    IF p_provider IS NULL OR p_provider_event_id IS NULL THEN
      RAISE EXCEPTION 'provider reversal requires provider event identity' USING ERRCODE = '22023';
    END IF;
    v_evidence_key := lower(btrim(p_provider)) || ':' || btrim(p_provider_event_id);
  ELSE
    IF NOT public.lifecycle_actor_can_write(p_business_id, p_actor_id, TRUE)
       OR p_provider IS NOT NULL OR p_provider_event_id IS NOT NULL THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    v_evidence_key := 'offline:' || p_operation_id;
  END IF;

  SELECT * INTO v_original FROM public.payments
  WHERE id = p_original_payment_id AND business_id = p_business_id
    AND evidence_kind = 'payment' AND evidence_status = 'committed';
  IF NOT FOUND THEN RAISE EXCEPTION 'original committed payment not found' USING ERRCODE = 'P0002'; END IF;

  SELECT * INTO v_existing FROM public.payments
  WHERE business_id = p_business_id
    AND (operation_id = p_operation_id OR evidence_key = v_evidence_key)
  ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    IF v_existing.reverses_payment_id <> p_original_payment_id
       OR v_existing.evidence_kind <> p_kind OR v_existing.amount <> p_amount THEN
      RAISE EXCEPTION 'reversal idempotency key conflicts with different evidence' USING ERRCODE = '23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o
    WHERE o.payment_id = v_existing.id;
    RETURN QUERY SELECT v_existing.id, v_outbox_id, TRUE;
    RETURN;
  END IF;

  PERFORM set_config('app.payment_ingest', 'on', TRUE);
  INSERT INTO public.payments (
    invoice_id,user_id,business_id,amount,date,method,provider,provider_payment_id,
    effective_at,evidence_key,source_type,operation_id,currency,evidence_kind,
    evidence_status,reverses_payment_id,reversal_reason,provider_final_status
  ) VALUES (
    v_original.invoice_id,p_actor_id,p_business_id,p_amount,p_effective_at::DATE,
    p_kind,NULLIF(lower(btrim(COALESCE(p_provider,''))),''),
    NULLIF(btrim(COALESCE(p_provider_event_id,'')),''),p_effective_at,v_evidence_key,
    COALESCE(NULLIF(lower(btrim(COALESCE(p_provider,''))),''),'offline'),p_operation_id,
    v_original.currency,p_kind,'committed',p_original_payment_id,btrim(p_reason),'committed'
  ) RETURNING id INTO v_payment_id;
  PERFORM set_config('app.payment_ingest', COALESCE(v_previous_ingest,''), TRUE);
  SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o
  WHERE o.payment_id = v_payment_id;
  RETURN QUERY SELECT v_payment_id, v_outbox_id, FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.record_payment_reversal(UUID,UUID,TEXT,NUMERIC,TIMESTAMPTZ,UUID,TEXT,UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_payment_reversal(UUID,UUID,TEXT,NUMERIC,TIMESTAMPTZ,UUID,TEXT,UUID,TEXT,TEXT) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Leased projector. Effects and acknowledgement are one transaction, so a
-- crash cannot commit effects without also acknowledging this attempt.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_customer_payment_projection()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.customer_since IS DISTINCT FROM OLD.customer_since
      OR NEW.first_payment_id IS DISTINCT FROM OLD.first_payment_id
      OR NEW.lifecycle_stage IS DISTINCT FROM OLD.lifecycle_stage)
     AND (current_user <> 'postgres'
       OR current_setting('app.lifecycle_projector', TRUE) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'customer payment projection is projector-managed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS customers_guard_payment_projection ON public.customers;
CREATE TRIGGER customers_guard_payment_projection
  BEFORE UPDATE OF customer_since, first_payment_id, lifecycle_stage ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_payment_projection();

CREATE OR REPLACE FUNCTION public.guard_direct_lead_won()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status = 'won' AND OLD.status IS DISTINCT FROM 'won'
     AND (current_user <> 'postgres'
       OR current_setting('app.lifecycle_projector', TRUE) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'won is set only by verified payment projection' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_invoice_financial_projection()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
      OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('paid','partial')))
     AND (current_user <> 'postgres'
       OR current_setting('app.lifecycle_projector', TRUE) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'invoice paid state is projector-managed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invoices_guard_financial_projection ON public.invoices;
CREATE TRIGGER invoices_guard_financial_projection
  BEFORE UPDATE OF amount_paid, status ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_financial_projection();

CREATE OR REPLACE FUNCTION public.claim_customer_lifecycle_projection(
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.customer_lifecycle_projection_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_row public.customer_lifecycle_projection_outbox%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(p_worker_id),'') IS NULL OR p_lease_seconds < 5 OR p_lease_seconds > 300 THEN
    RAISE EXCEPTION 'invalid worker lease' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_row FROM public.customer_lifecycle_projection_outbox o
  WHERE o.status IN ('pending','failed')
     OR (o.status='processing' AND o.lease_expires_at < NOW())
  ORDER BY o.created_at, o.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.customer_lifecycle_projection_outbox SET
    status='processing', attempt_count=attempt_count+1, claimed_at=NOW(),
    lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds), worker_id=p_worker_id,
    last_error=NULL
  WHERE id=v_row.id RETURNING * INTO v_row;
  RETURN NEXT v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_lifecycle_projection(TEXT,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_customer_lifecycle_projection(TEXT,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.project_customer_lifecycle_payment(
  p_outbox_id UUID,
  p_worker_id TEXT
)
RETURNS TABLE (payment_id UUID, customer_id UUID, lead_id UUID, customer_since TIMESTAMPTZ, review_required BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_outbox public.customer_lifecycle_projection_outbox%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_first public.payments%ROWTYPE;
  v_previous UUID;
  v_net NUMERIC;
  v_status TEXT;
  v_parent_id UUID;
  v_parent_total NUMERIC;
  v_parent_status TEXT;
  v_parent_net NUMERIC;
  v_lead_closed INTEGER := 0;
  v_candidates UUID[];
  v_previous_projector TEXT := current_setting('app.lifecycle_projector', TRUE);
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_outbox FROM public.customer_lifecycle_projection_outbox
  WHERE id=p_outbox_id FOR UPDATE;
  IF NOT FOUND OR v_outbox.status <> 'processing' OR v_outbox.worker_id <> p_worker_id
     OR v_outbox.lease_expires_at < NOW() THEN
    RAISE EXCEPTION 'projection claim is missing or expired' USING ERRCODE='55000';
  END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=v_outbox.payment_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment evidence missing' USING ERRCODE='P0002'; END IF;

  PERFORM set_config('app.lifecycle_projector','on',TRUE);

  SELECT COALESCE(SUM(CASE WHEN p.evidence_kind='payment' THEN p.amount ELSE -p.amount END),0)
  INTO v_net FROM public.payments p
  WHERE p.invoice_id=v_payment.invoice_id AND p.evidence_status='committed';
  SELECT status,parent_invoice_id INTO v_status,v_parent_id
  FROM public.invoices WHERE id=v_payment.invoice_id FOR UPDATE;
  UPDATE public.invoices i SET amount_paid=GREATEST(v_net,0),
    status=CASE WHEN v_status='cancelled' THEN v_status
                WHEN v_net >= i.total-0.01 THEN 'paid'
                WHEN v_net > 0.01 THEN 'partial'
                WHEN v_status='draft' THEN v_status ELSE 'sent' END
  WHERE i.id=v_payment.invoice_id;

  -- A child/progress payment also changes the aggregate parent balance. Rebase
  -- the parent from immutable evidence plus every child's projected balance in
  -- this same transaction; never count a child payment twice.
  IF v_parent_id IS NOT NULL THEN
    SELECT total,status INTO v_parent_total,v_parent_status
    FROM public.invoices WHERE id=v_parent_id FOR UPDATE;
    SELECT
      COALESCE((SELECT SUM(CASE WHEN p.evidence_kind='payment' THEN p.amount ELSE -p.amount END)
        FROM public.payments p
        WHERE p.invoice_id=v_parent_id AND p.evidence_status='committed'),0)
      + COALESCE((SELECT SUM(i.amount_paid) FROM public.invoices i
        WHERE i.parent_invoice_id=v_parent_id),0)
    INTO v_parent_net;
    UPDATE public.invoices i SET amount_paid=GREATEST(v_parent_net,0),
      status=CASE WHEN v_parent_status='cancelled' THEN v_parent_status
                  WHEN v_parent_net>=v_parent_total-0.01 THEN 'paid'
                  WHEN v_parent_net>0.01 THEN 'partial'
                  WHEN v_parent_status='draft' THEN v_parent_status ELSE 'sent' END
    WHERE i.id=v_parent_id;
  END IF;

  IF v_payment.evidence_kind='payment' AND v_payment.evidence_status='committed' THEN
    SELECT * INTO v_first FROM public.payments p
    WHERE p.business_id=v_payment.business_id AND p.customer_id=v_payment.customer_id
      AND p.evidence_kind='payment' AND p.evidence_status='committed' AND p.amount>0
    ORDER BY p.effective_at ASC, p.evidence_key ASC LIMIT 1;
    SELECT c.first_payment_id INTO v_previous FROM public.customers c
    WHERE c.id=v_payment.customer_id FOR UPDATE;
    UPDATE public.customers SET lifecycle_stage='client', customer_since=v_first.effective_at,
      first_payment_id=v_first.id WHERE id=v_payment.customer_id;

    INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payment_id,actor_id,payload)
    VALUES(v_payment.business_id,'customer_promoted','customer-promoted:'||v_payment.customer_id,
      v_payment.lead_id,v_payment.customer_id,v_first.id,v_payment.user_id,'{}')
    ON CONFLICT(business_id,effect_key) DO NOTHING;
    IF v_previous IS NOT NULL AND v_previous<>v_first.id THEN
      INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payment_id,actor_id,payload)
      VALUES(v_payment.business_id,'customer_first_payment_rebased',
        'customer-rebased:'||v_payment.customer_id||':'||v_previous||':'||v_first.id,
        v_payment.lead_id,v_payment.customer_id,v_first.id,v_payment.user_id,
        jsonb_build_object('previous_payment_id',v_previous,'first_payment_id',v_first.id))
      ON CONFLICT(business_id,effect_key) DO NOTHING;
    END IF;

    IF v_payment.lead_id IS NOT NULL THEN
      UPDATE public.leads l SET status='won'
      WHERE l.id=v_payment.lead_id AND l.business_id=v_payment.business_id
        AND l.customer_id=v_payment.customer_id AND l.status NOT IN ('lost','disqualified');
      GET DIAGNOSTICS v_lead_closed = ROW_COUNT;
      IF v_lead_closed > 0 THEN
        INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payment_id,actor_id,payload)
        VALUES(v_payment.business_id,'lead_won','lead-won:'||v_payment.id||':'||v_payment.lead_id,
          v_payment.lead_id,v_payment.customer_id,v_payment.id,v_payment.user_id,'{}')
        ON CONFLICT(business_id,effect_key) DO NOTHING;
      END IF;
    ELSE
      SELECT COALESCE(array_agg(l.id ORDER BY l.created_at),'{}') INTO v_candidates
      FROM public.leads l WHERE l.business_id=v_payment.business_id
        AND l.customer_id=v_payment.customer_id AND l.status NOT IN ('won','lost','disqualified');
      INSERT INTO public.payment_attribution_reviews(
        business_id,payment_id,invoice_id,customer_id,candidate_lead_ids
      ) VALUES(v_payment.business_id,v_payment.id,v_payment.invoice_id,v_payment.customer_id,v_candidates)
      ON CONFLICT ON CONSTRAINT payment_attribution_reviews_payment_id_key DO NOTHING;
    END IF;
  ELSE
    INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payment_id,actor_id,payload)
    VALUES(v_payment.business_id,'payment_'||v_payment.evidence_kind,
      'payment-adjustment:'||v_payment.id,v_payment.lead_id,v_payment.customer_id,
      v_payment.id,v_payment.user_id,jsonb_build_object('reverses_payment_id',v_payment.reverses_payment_id))
    ON CONFLICT(business_id,effect_key) DO NOTHING;
  END IF;

  UPDATE public.customer_lifecycle_projection_outbox SET status='projected',projected_at=NOW(),
    lease_expires_at=NULL,last_error=NULL WHERE id=p_outbox_id;
  PERFORM set_config('app.lifecycle_projector',COALESCE(v_previous_projector,''),TRUE);
  RETURN QUERY SELECT v_payment.id,v_payment.customer_id,v_payment.lead_id,
    (SELECT c.customer_since FROM public.customers c WHERE c.id=v_payment.customer_id),
    (v_payment.evidence_kind='payment' AND v_payment.lead_id IS NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.project_customer_lifecycle_payment(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.project_customer_lifecycle_payment(UUID,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_customer_lifecycle_projection(
  p_outbox_id UUID,p_worker_id TEXT,p_error TEXT
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  UPDATE public.customer_lifecycle_projection_outbox SET status='failed',last_error=left(p_error,2000),
    lease_expires_at=NULL WHERE id=p_outbox_id AND status='processing' AND worker_id=p_worker_id;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_customer_lifecycle_projection(UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_customer_lifecycle_projection(UUID,TEXT,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_payment_attribution_review(
  p_business_id UUID,p_review_id UUID,p_lead_id UUID,p_dismissal_reason TEXT,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_review public.payment_attribution_reviews%ROWTYPE;
  v_previous_projector TEXT := current_setting('app.lifecycle_projector', TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,TRUE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_review FROM public.payment_attribution_reviews
  WHERE id=p_review_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'review not found' USING ERRCODE='P0002'; END IF;
  IF v_review.status<>'open' THEN RETURN TRUE; END IF;
  IF p_lead_id IS NULL THEN
    IF NULLIF(btrim(COALESCE(p_dismissal_reason,'')),'') IS NULL THEN
      RAISE EXCEPTION 'dismissal reason required' USING ERRCODE='22023';
    END IF;
    UPDATE public.payment_attribution_reviews SET status='dismissed',dismissal_reason=btrim(p_dismissal_reason),
      resolved_at=NOW(),resolved_by=p_actor_id WHERE id=p_review_id;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM public.leads l WHERE l.id=p_lead_id
      AND l.business_id=p_business_id AND l.customer_id=v_review.customer_id) THEN
      RAISE EXCEPTION 'resolution lead must belong to payment account and business' USING ERRCODE='23514';
    END IF;
    PERFORM set_config('app.lifecycle_projector','on',TRUE);
    UPDATE public.leads SET status='won' WHERE id=p_lead_id AND status NOT IN ('lost','disqualified');
    UPDATE public.payment_attribution_reviews SET status='resolved',resolution_lead_id=p_lead_id,
      resolved_at=NOW(),resolved_by=p_actor_id WHERE id=p_review_id;
    INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payment_id,actor_id,payload)
    VALUES(p_business_id,'payment_attribution_resolved','payment-attribution-resolved:'||v_review.payment_id,
      p_lead_id,v_review.customer_id,v_review.payment_id,p_actor_id,jsonb_build_object('review_id',p_review_id))
    ON CONFLICT(business_id,effect_key) DO NOTHING;
    PERFORM set_config('app.lifecycle_projector',COALESCE(v_previous_projector,''),TRUE);
  END IF;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_payment_attribution_review(UUID,UUID,UUID,TEXT,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_payment_attribution_review(UUID,UUID,UUID,TEXT,UUID) TO authenticated,service_role;

-- Parent rollup must use net evidence and may only run inside the projector.
CREATE OR REPLACE FUNCTION public.reconcile_parent_invoice()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_parent UUID; v_total NUMERIC; v_collected NUMERIC; v_old_status TEXT;
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('app.lifecycle_projector',TRUE) IS DISTINCT FROM 'on' THEN RETURN NULL; END IF;
  v_parent:=COALESCE(NEW.parent_invoice_id,OLD.parent_invoice_id);
  IF v_parent IS NULL THEN RETURN NULL; END IF;
  SELECT total,status INTO v_total,v_old_status FROM public.invoices WHERE id=v_parent FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COALESCE((SELECT SUM(CASE WHEN evidence_kind='payment' THEN amount ELSE -amount END)
    FROM public.payments WHERE invoice_id=v_parent AND evidence_status='committed'),0)
    + COALESCE((SELECT SUM(amount_paid) FROM public.invoices WHERE parent_invoice_id=v_parent),0)
  INTO v_collected;
  UPDATE public.invoices SET amount_paid=GREATEST(v_collected,0),
    status=CASE WHEN v_old_status='cancelled' THEN v_old_status
                WHEN v_collected>=v_total-0.01 THEN 'paid'
                WHEN v_collected>0.01 THEN 'partial'
                WHEN v_old_status='draft' THEN v_old_status ELSE 'sent' END
  WHERE id=v_parent;
  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- Quote-scoped hashed acceptance capabilities.
-- ---------------------------------------------------------------------------
CREATE TABLE public.quote_acceptance_capabilities(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  quote_id UUID NOT NULL REFERENCES public.quotes(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(expires_at>created_at),
  CHECK(revoked_at IS NULL OR consumed_at IS NULL)
);
CREATE UNIQUE INDEX quote_acceptance_capability_active_uidx
  ON public.quote_acceptance_capabilities(quote_id)
  WHERE revoked_at IS NULL AND consumed_at IS NULL;
ALTER TABLE public.quote_acceptance_capabilities ENABLE ROW LEVEL SECURITY;
CREATE POLICY quote_acceptance_capability_staff_read ON public.quote_acceptance_capabilities
FOR SELECT USING(public.lifecycle_actor_can_write(business_id,auth.uid(),FALSE));

ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS accepted_capability_id UUID
  REFERENCES public.quote_acceptance_capabilities(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.create_quote_acceptance_capability(
  p_business_id UUID,p_quote_id UUID,p_token_hash TEXT,p_expires_at TIMESTAMPTZ,p_actor_id UUID
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_quote public.quotes%ROWTYPE; v_id UUID;
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  IF lower(p_token_hash)!~'^[0-9a-f]{64}$' OR p_expires_at<=NOW() OR p_expires_at>NOW()+interval '30 days' THEN
    RAISE EXCEPTION 'invalid capability' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_quote FROM public.quotes WHERE id=p_quote_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND OR v_quote.customer_id IS NULL OR v_quote.lead_id IS NULL OR v_quote.status NOT IN ('draft','sent') THEN
    RAISE EXCEPTION 'quote is not eligible for acceptance capability' USING ERRCODE='23514';
  END IF;
  UPDATE public.quote_acceptance_capabilities SET revoked_at=NOW()
  WHERE quote_id=p_quote_id AND revoked_at IS NULL AND consumed_at IS NULL;
  INSERT INTO public.quote_acceptance_capabilities(
    business_id,quote_id,customer_id,lead_id,token_hash,expires_at,created_by
  ) VALUES(p_business_id,p_quote_id,v_quote.customer_id,v_quote.lead_id,lower(p_token_hash),p_expires_at,p_actor_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_quote_acceptance_capability(UUID,UUID,TEXT,TIMESTAMPTZ,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_quote_acceptance_capability(UUID,UUID,TEXT,TIMESTAMPTZ,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.consume_quote_acceptance_capability(
  p_token_hash TEXT,p_quote_id UUID,p_create_deposit BOOLEAN DEFAULT FALSE,
  p_deposit_percent NUMERIC DEFAULT NULL
)
RETURNS TABLE(quote_id UUID,lead_id UUID,invoice_id UUID,deposit_invoice_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_cap public.quote_acceptance_capabilities%ROWTYPE;
  v_quote public.quotes%ROWTYPE;
  v_parent_id UUID; v_deposit_id UUID; v_percent NUMERIC; v_parent_number TEXT; v_deposit_number TEXT;
  v_prefix TEXT; v_num INTEGER; v_deposit_total NUMERIC;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_cap FROM public.quote_acceptance_capabilities c
  WHERE c.token_hash=lower(p_token_hash) AND c.quote_id=p_quote_id FOR UPDATE;
  IF NOT FOUND OR v_cap.expires_at<=NOW() OR v_cap.revoked_at IS NOT NULL OR v_cap.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'acceptance capability is invalid, expired, revoked or consumed' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_quote FROM public.quotes WHERE id=v_cap.quote_id AND business_id=v_cap.business_id FOR UPDATE;
  IF NOT FOUND OR v_quote.customer_id<>v_cap.customer_id OR v_quote.lead_id<>v_cap.lead_id
     OR v_quote.status NOT IN ('draft','sent') THEN
    RAISE EXCEPTION 'capability binding no longer matches quote' USING ERRCODE='42501';
  END IF;

  IF p_create_deposit THEN
    v_percent:=COALESCE(p_deposit_percent,
      (SELECT deposit_percent FROM public.businesses WHERE id=v_cap.business_id));
    IF v_percent IS NULL OR v_percent<=0 OR v_percent>100 THEN
      RAISE EXCEPTION 'valid deposit percentage required' USING ERRCODE='22023';
    END IF;
    UPDATE public.businesses SET invoice_next_number=invoice_next_number+2
    WHERE id=v_cap.business_id
    RETURNING invoice_prefix,invoice_next_number-2 INTO v_prefix,v_num;
    v_parent_number:=COALESCE(v_prefix,'INV')||'-'||lpad(v_num::TEXT,4,'0');
    v_deposit_number:=COALESCE(v_prefix,'INV')||'-'||lpad((v_num+1)::TEXT,4,'0');
    v_deposit_total:=round(v_quote.total*v_percent/100,2);
    INSERT INTO public.invoices(
      business_id,user_id,number,status,customer_id,lead_id,issue_date,due_date,line_items,
      subtotal,discount_type,discount_value,discount_amount,tax_total,total,notes,terms,currency
    ) VALUES(
      v_cap.business_id,v_quote.user_id,v_parent_number,'sent',v_cap.customer_id,v_cap.lead_id,
      current_date,current_date+7,v_quote.line_items,v_quote.subtotal,v_quote.discount_type,
      v_quote.discount_value,v_quote.discount_amount,v_quote.tax_total,v_quote.total,v_quote.notes,v_quote.terms,v_quote.currency
    ) RETURNING id INTO v_parent_id;
    INSERT INTO public.invoices(
      business_id,user_id,number,status,customer_id,lead_id,parent_invoice_id,issue_date,due_date,
      line_items,subtotal,tax_total,total,notes,currency
    ) VALUES(
      v_cap.business_id,v_quote.user_id,v_deposit_number,'sent',v_cap.customer_id,v_cap.lead_id,v_parent_id,
      current_date,current_date+7,jsonb_build_array(jsonb_build_object('description','Deposit for quote '||v_quote.number,'quantity',1,'unit_price',v_deposit_total,'tax_rate',0)),
      v_deposit_total,0,v_deposit_total,'Deposit '||v_percent||'% for quote '||v_quote.number,v_quote.currency
    ) RETURNING id INTO v_deposit_id;
  END IF;

  UPDATE public.quote_acceptance_capabilities SET consumed_at=NOW() WHERE id=v_cap.id;
  UPDATE public.quotes SET status='accepted',invoice_id=v_parent_id,accepted_capability_id=v_cap.id WHERE id=v_quote.id;
  UPDATE public.leads SET status='awaiting_payment' WHERE id=v_cap.lead_id AND business_id=v_cap.business_id
    AND status NOT IN ('won','lost','disqualified');
  INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payload)
  VALUES(v_cap.business_id,'quote_accepted','quote-accepted:'||v_quote.id,v_cap.lead_id,v_cap.customer_id,
    jsonb_build_object('capability_id',v_cap.id,'invoice_id',v_parent_id,'deposit_invoice_id',v_deposit_id))
  ON CONFLICT(business_id,effect_key) DO NOTHING;
  RETURN QUERY SELECT v_quote.id,v_cap.lead_id,v_parent_id,v_deposit_id;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_quote_acceptance_capability(TEXT,UUID,BOOLEAN,NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_quote_acceptance_capability(TEXT,UUID,BOOLEAN,NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_quote_acceptance_capability(
  p_business_id UUID,p_capability_id UUID,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,TRUE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  UPDATE public.quote_acceptance_capabilities SET revoked_at=NOW()
  WHERE id=p_capability_id AND business_id=p_business_id AND consumed_at IS NULL AND revoked_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_quote_acceptance_capability(UUID,UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_quote_acceptance_capability(UUID,UUID,UUID) TO authenticated,service_role;

-- Account-wide portal tokens may no longer invoke the older acceptance RPC.
REVOKE EXECUTE ON FUNCTION public.accept_quote_for_lead(UUID,UUID,UUID) FROM service_role;

-- ---------------------------------------------------------------------------
-- Outreach leased claim and irreversible dispatch-start boundary.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_next_outreach_dispatch(
  p_business_id UUID,p_worker_id TEXT,p_lease_seconds INTEGER DEFAULT 60
)
RETURNS TABLE(enrollment_id UUID,claim_token UUID,prospect_id UUID,campaign_id UUID,sequence_id UUID,current_step INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_row public.outreach_enrollments%ROWTYPE; v_token UUID:=gen_random_uuid();
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(p_worker_id),'') IS NULL OR p_lease_seconds<5 OR p_lease_seconds>300 THEN RAISE EXCEPTION 'invalid lease' USING ERRCODE='22023'; END IF;
  SELECT oe.* INTO v_row FROM public.outreach_enrollments oe
  JOIN public.outreach_campaigns c ON c.id=oe.campaign_id AND c.status='running'
  JOIN public.prospects p ON p.id=oe.prospect_id AND p.business_id=p_business_id
  WHERE oe.business_id=p_business_id AND oe.next_send_at<=NOW()
    AND p.status<>'converted' AND p.lead_id IS NULL
    AND (oe.status='active' OR (oe.status='claimed' AND oe.lease_expires_at<NOW()))
  ORDER BY oe.next_send_at,oe.id FOR UPDATE OF oe SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.outreach_enrollments SET status='claimed',claimed_at=NOW(),claim_token=v_token,
    lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds)
  WHERE id=v_row.id;
  RETURN QUERY SELECT v_row.id,v_token,v_row.prospect_id,v_row.campaign_id,v_row.sequence_id,v_row.current_step;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_next_outreach_dispatch(UUID,TEXT,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_next_outreach_dispatch(UUID,TEXT,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.begin_outreach_dispatch(
  p_business_id UUID,p_enrollment_id UUID,p_claim_token UUID,p_operation_key TEXT,
  p_subject TEXT,p_body_preview TEXT
)
RETURNS TABLE(message_id UUID,prospect_id UUID,recipient TEXT,dispatch_state TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_enrollment public.outreach_enrollments%ROWTYPE; v_prospect public.prospects%ROWTYPE; v_step public.outreach_sequence_steps%ROWTYPE; v_message public.outreach_messages%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(p_operation_key),'') IS NULL THEN RAISE EXCEPTION 'operation key required' USING ERRCODE='22023'; END IF;
  SELECT p.* INTO v_prospect FROM public.prospects p
  JOIN public.outreach_enrollments oe ON oe.prospect_id=p.id
  WHERE oe.id=p_enrollment_id AND oe.business_id=p_business_id FOR UPDATE OF p;
  IF NOT FOUND OR v_prospect.status='converted' OR v_prospect.lead_id IS NOT NULL THEN RAISE EXCEPTION 'prospect is no longer sendable' USING ERRCODE='55000'; END IF;
  SELECT * INTO v_enrollment FROM public.outreach_enrollments
  WHERE id=p_enrollment_id AND business_id=p_business_id FOR UPDATE;
  IF v_enrollment.status<>'claimed' OR v_enrollment.claim_token<>p_claim_token OR v_enrollment.lease_expires_at<NOW() THEN RAISE EXCEPTION 'dispatch claim invalid or expired' USING ERRCODE='55000'; END IF;
  SELECT * INTO v_message FROM public.outreach_messages
  WHERE business_id=p_business_id AND operation_key=p_operation_key;
  IF FOUND THEN
    RETURN QUERY SELECT v_message.id,v_message.prospect_id,v_message.recipient,
      CASE WHEN v_message.dispatch_started_at IS NULL THEN 'queued' ELSE 'already_started' END;
    RETURN;
  END IF;
  SELECT * INTO v_step FROM public.outreach_sequence_steps
  WHERE sequence_id=v_enrollment.sequence_id AND step_order=v_enrollment.current_step+1;
  IF NOT FOUND THEN RAISE EXCEPTION 'outreach step missing' USING ERRCODE='P0002'; END IF;
  INSERT INTO public.outreach_messages(
    business_id,enrollment_id,campaign_id,prospect_id,step_id,step_order,recipient,
    subject,body_preview,status,claimed_at,dispatch_started_at,operation_key
  ) VALUES(
    p_business_id,v_enrollment.id,v_enrollment.campaign_id,v_prospect.id,v_step.id,v_step.step_order,
    v_prospect.email,p_subject,left(p_body_preview,200),'claimed',NOW(),NOW(),p_operation_key
  ) RETURNING * INTO v_message;
  RETURN QUERY SELECT v_message.id,v_message.prospect_id,v_message.recipient,'started'::TEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_outreach_dispatch(UUID,UUID,UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.begin_outreach_dispatch(UUID,UUID,UUID,TEXT,TEXT,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.finalize_outreach_dispatch(
  p_business_id UUID,p_message_id UUID,p_claim_token UUID,p_provider_id TEXT,
  p_next_send_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_message public.outreach_messages%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_message FROM public.outreach_messages WHERE id=p_message_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'message missing' USING ERRCODE='P0002'; END IF;
  IF v_message.status='sent' AND v_message.resend_id=p_provider_id THEN RETURN TRUE; END IF;
  UPDATE public.outreach_enrollments SET current_step=v_message.step_order,
    status=CASE WHEN p_next_send_at IS NULL THEN 'completed' ELSE 'active' END,
    next_send_at=p_next_send_at,completed_at=CASE WHEN p_next_send_at IS NULL THEN NOW() ELSE NULL END,
    claim_token=NULL,lease_expires_at=NULL
  WHERE id=v_message.enrollment_id AND business_id=p_business_id AND claim_token=p_claim_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim no longer owns message' USING ERRCODE='55000'; END IF;
  UPDATE public.outreach_messages SET status='sent',resend_id=p_provider_id,sent_at=NOW()
  WHERE id=p_message_id;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_outreach_dispatch(UUID,UUID,UUID,TEXT,TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_outreach_dispatch(UUID,UUID,UUID,TEXT,TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_outreach_dispatch(
  p_business_id UUID,p_message_id UUID,p_claim_token UUID,p_error TEXT,p_uncertain BOOLEAN DEFAULT FALSE
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_message public.outreach_messages%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_message FROM public.outreach_messages WHERE id=p_message_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'message missing' USING ERRCODE='P0002'; END IF;
  UPDATE public.outreach_messages SET status=CASE WHEN p_uncertain THEN 'uncertain' ELSE 'failed' END,
    error=left(p_error,2000) WHERE id=p_message_id;
  UPDATE public.outreach_enrollments SET status=CASE WHEN p_uncertain THEN 'stopped' ELSE 'active' END,
    stop_reason=CASE WHEN p_uncertain THEN 'provider_acceptance_uncertain' ELSE p_error END,
    next_send_at=CASE WHEN p_uncertain THEN NULL ELSE NOW()+interval '15 minutes' END,
    claim_token=NULL,lease_expires_at=NULL
  WHERE id=v_message.enrollment_id AND business_id=p_business_id AND claim_token=p_claim_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim no longer owns message' USING ERRCODE='55000'; END IF;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_outreach_dispatch(UUID,UUID,UUID,TEXT,BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_outreach_dispatch(UUID,UUID,UUID,TEXT,BOOLEAN) TO service_role;

COMMENT ON FUNCTION public.begin_outreach_dispatch(UUID,UUID,UUID,TEXT,TEXT,TEXT) IS
  'Commits the irreversible provider-dispatch boundary. already_started means reconcile; never send again.';
