-- Final lifecycle integrity pass: concurrency-safe evidence commands,
-- provider gross/account binding, resolver-only attribution, and legacy form
-- quarantine with response-time eligibility checks.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS provider_gross_amount NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS surcharge_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS provider_account_id TEXT,
  ADD COLUMN IF NOT EXISTS provider_evidence_review_required BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS provider_evidence_legacy BOOLEAN NOT NULL DEFAULT FALSE;

-- Revolut historically recorded the provider order total directly as `amount`
-- and never supported a surcharge, so its gross is safely derivable. Stripe's
-- historical rows do not retain the captured gross, surcharge, or connected
-- account. Preserve those rows as immutable evidence and quarantine their
-- unknown provider tuple instead of manufacturing values from current settings.
INSERT INTO public.lifecycle_review_queue(business_id,review_type,effect_key,details)
SELECT p.business_id,'legacy_provider_evidence_review','legacy-provider-payment:'||p.id,
  jsonb_build_object(
    'payment_id',p.id,'invoice_id',p.invoice_id,'provider',p.provider,
    'provider_payment_id',p.provider_payment_id,'credited_amount',p.amount,
    'reason','historical provider gross, surcharge, or account attribution is unavailable')
FROM public.payments p
WHERE p.evidence_kind='payment'
  AND (p.provider IS NOT NULL OR p.provider_payment_id IS NOT NULL)
  AND NOT (lower(btrim(COALESCE(p.provider,'')))='revolut' AND p.amount>0)
  AND p.provider_gross_amount IS NULL
ON CONFLICT(business_id,effect_key) DO NOTHING;

-- The append-only trigger protects application evidence. This bounded migration
-- rewrite only fills newly-added provenance columns and is transactionally
-- restored before the constraint is installed.
ALTER TABLE public.payments DISABLE TRIGGER payments_append_only;
UPDATE public.payments p SET
  provider_gross_amount=p.amount,
  surcharge_amount=0,
  provider_account_id=NULL,
  provider_evidence_review_required=FALSE,
  provider_evidence_legacy=TRUE
WHERE p.evidence_kind='payment'
  AND lower(btrim(COALESCE(p.provider,'')))='revolut'
  AND p.amount>0
  AND p.provider_gross_amount IS NULL;
UPDATE public.payments p SET
  provider_gross_amount=NULL,
  surcharge_amount=0,
  provider_account_id=NULL,
  provider_evidence_review_required=TRUE,
  provider_evidence_legacy=TRUE
WHERE p.evidence_kind='payment'
  AND (p.provider IS NOT NULL OR p.provider_payment_id IS NOT NULL)
  AND NOT (lower(btrim(COALESCE(p.provider,'')))='revolut' AND p.amount>0)
  AND p.provider_gross_amount IS NULL;
ALTER TABLE public.payments ENABLE TRIGGER payments_append_only;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_provider_amount_shape_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_provider_amount_shape_check CHECK(
  (evidence_kind<>'payment' AND provider_gross_amount IS NULL AND surcharge_amount=0
    AND provider_account_id IS NULL AND NOT provider_evidence_review_required
    AND NOT provider_evidence_legacy)
  OR
  (evidence_kind='payment' AND provider IS NULL AND provider_payment_id IS NULL
    AND provider_gross_amount IS NULL AND surcharge_amount=0 AND provider_account_id IS NULL
    AND NOT provider_evidence_review_required AND NOT provider_evidence_legacy)
  OR
  (evidence_kind='payment' AND provider_evidence_review_required AND provider_evidence_legacy
    AND provider_gross_amount IS NULL AND surcharge_amount=0 AND provider_account_id IS NULL)
  OR
  (evidence_kind='payment' AND lower(btrim(provider))='stripe' AND NOT provider_evidence_review_required
    AND provider_gross_amount IS NOT NULL
    AND provider_account_id IS NOT NULL AND provider_gross_amount>0 AND surcharge_amount>=0
    AND abs(provider_gross_amount-(amount+surcharge_amount))<0.01)
  OR
  (evidence_kind='payment' AND lower(btrim(provider))='revolut' AND NOT provider_evidence_review_required
    AND provider_gross_amount=amount AND provider_gross_amount>0 AND surcharge_amount=0
    AND provider_account_id IS NULL)
) NOT VALID;
ALTER TABLE public.payments VALIDATE CONSTRAINT payments_provider_amount_shape_check;

CREATE OR REPLACE FUNCTION public.record_offline_payment(
  p_business_id UUID,p_invoice_id UUID,p_amount NUMERIC,p_effective_at TIMESTAMPTZ,
  p_method TEXT,p_reference TEXT,p_notes TEXT,p_operation_id UUID,p_actor_id UUID
)
RETURNS TABLE(payment_id UUID,outbox_id UUID,already_recorded BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_existing public.payments%ROWTYPE; v_payment_id UUID; v_outbox_id UUID;
  v_method TEXT:=NULLIF(btrim(COALESCE(p_method,'')),'');
  v_reference TEXT:=NULLIF(btrim(COALESCE(p_reference,'')),'');
  v_notes TEXT:=NULLIF(btrim(COALESCE(p_notes,'')),'');
  v_previous_ingest TEXT:=current_setting('app.payment_ingest',TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,TRUE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR p_amount IS NULL OR p_amount<=0 OR p_effective_at IS NULL OR v_method IS NULL
     OR (v_reference IS NULL AND v_notes IS NULL) THEN
    RAISE EXCEPTION 'amount, effective time, method, reference/note and operation id are required' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':offline:'||p_operation_id::TEXT,0));
  SELECT * INTO v_existing FROM public.payments WHERE business_id=p_business_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF v_existing.invoice_id<>p_invoice_id OR v_existing.user_id IS DISTINCT FROM p_actor_id
       OR v_existing.amount<>p_amount
       OR v_existing.effective_at<>p_effective_at OR v_existing.method IS DISTINCT FROM v_method
       OR v_existing.reference IS DISTINCT FROM v_reference OR v_existing.notes IS DISTINCT FROM v_notes
       OR v_existing.evidence_kind<>'payment' OR v_existing.evidence_status<>'committed'
       OR v_existing.provider IS NOT NULL OR v_existing.evidence_key<>'offline:'||p_operation_id
       OR v_existing.source_type<>'offline' THEN
      RAISE EXCEPTION 'operation id was already used for different evidence' USING ERRCODE='23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_existing.id;
    RETURN QUERY SELECT v_existing.id,v_outbox_id,TRUE; RETURN;
  END IF;
  PERFORM set_config('app.payment_ingest','on',TRUE);
  INSERT INTO public.payments(invoice_id,user_id,business_id,amount,date,method,reference,notes,
    effective_at,evidence_key,source_type,operation_id,evidence_kind,evidence_status)
  VALUES(p_invoice_id,p_actor_id,p_business_id,p_amount,p_effective_at::DATE,v_method,v_reference,v_notes,
    p_effective_at,'offline:'||p_operation_id,'offline',p_operation_id,'payment','committed')
  RETURNING id INTO v_payment_id;
  PERFORM set_config('app.payment_ingest',COALESCE(v_previous_ingest,''),TRUE);
  SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_payment_id;
  RETURN QUERY SELECT v_payment_id,v_outbox_id,FALSE;
END;
$$;

DROP FUNCTION IF EXISTS public.record_provider_payment(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,NUMERIC,NUMERIC);
CREATE FUNCTION public.record_provider_payment(
  p_business_id UUID,p_invoice_id UUID,p_provider TEXT,p_provider_payment_id TEXT,
  p_provider_final_status TEXT,p_amount NUMERIC,p_currency TEXT,p_effective_at TIMESTAMPTZ,
  p_operation_id UUID,p_actor_id UUID DEFAULT NULL,p_provider_session_id TEXT DEFAULT NULL,
  p_provider_fee NUMERIC DEFAULT NULL,p_provider_platform_fee NUMERIC DEFAULT NULL,
  p_provider_gross_amount NUMERIC DEFAULT NULL,p_surcharge_amount NUMERIC DEFAULT 0,
  p_provider_account_id TEXT DEFAULT NULL
)
RETURNS TABLE(payment_id UUID,outbox_id UUID,already_recorded BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_existing public.payments%ROWTYPE; v_invoice public.invoices%ROWTYPE;
  v_business public.businesses%ROWTYPE; v_payment_id UUID; v_outbox_id UUID;
  v_provider TEXT:=lower(btrim(COALESCE(p_provider,'')));
  v_provider_id TEXT:=NULLIF(btrim(COALESCE(p_provider_payment_id,'')),'');
  v_status TEXT:=lower(btrim(COALESCE(p_provider_final_status,'')));
  v_session TEXT:=NULLIF(btrim(COALESCE(p_provider_session_id,'')),'');
  v_account TEXT:=NULLIF(btrim(COALESCE(p_provider_account_id,'')),'');
  v_previous_ingest TEXT:=current_setting('app.payment_ingest',TRUE);
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'trusted provider ingestion only' USING ERRCODE='42501'; END IF;
  IF v_provider NOT IN ('stripe','revolut') OR v_status NOT IN ('succeeded','completed','captured')
     OR v_provider_id IS NULL OR p_operation_id IS NULL OR p_amount IS NULL OR p_amount<=0
     OR p_effective_at IS NULL OR p_currency IS NULL
     OR upper(p_currency)!~'^[A-Z]{3}$' OR p_provider_gross_amount IS NULL
     OR p_provider_gross_amount<=0 OR COALESCE(p_surcharge_amount,0)<0
     OR abs(p_provider_gross_amount-(p_amount+COALESCE(p_surcharge_amount,0)))>=0.01
     OR COALESCE(p_provider_fee,0)<0 OR COALESCE(p_provider_platform_fee,0)<0 THEN
    RAISE EXCEPTION 'provider payment is not authoritative final evidence' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_invoice FROM public.invoices WHERE id=p_invoice_id AND business_id=p_business_id;
  SELECT * INTO v_business FROM public.businesses WHERE id=p_business_id;
  IF v_invoice.id IS NULL OR v_business.id IS NULL OR v_invoice.currency<>upper(p_currency) THEN
    RAISE EXCEPTION 'provider currency/invoice mismatch' USING ERRCODE='23514';
  END IF;
  IF v_provider='stripe' AND (v_account IS NULL OR v_business.stripe_account_id IS NULL
     OR v_account<>v_business.stripe_account_id) THEN
    RAISE EXCEPTION 'Stripe connected account does not match invoice business' USING ERRCODE='42501';
  END IF;
  IF v_provider='revolut' AND (v_account IS NOT NULL OR COALESCE(p_surcharge_amount,0)<>0
     OR p_provider_gross_amount<>p_amount) THEN
    RAISE EXCEPTION 'Revolut evidence must credit its exact gross amount' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':'||v_provider||':'||v_provider_id,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':operation:'||p_operation_id::TEXT,0));
  SELECT * INTO v_existing FROM public.payments WHERE business_id=p_business_id
    AND (evidence_key=v_provider||':'||v_provider_id OR operation_id=p_operation_id)
    ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    IF v_existing.provider_evidence_legacy THEN
      IF v_existing.invoice_id<>p_invoice_id OR v_existing.amount<>p_amount
         OR v_existing.currency<>upper(p_currency)
         OR lower(btrim(COALESCE(v_existing.provider,'')))<>v_provider
         OR NULLIF(btrim(COALESCE(v_existing.provider_payment_id,'')),'') IS DISTINCT FROM v_provider_id
         OR v_existing.evidence_kind<>'payment' OR v_existing.evidence_status<>'committed'
         OR v_existing.evidence_key<>v_provider||':'||v_provider_id
         OR (v_existing.provider_gross_amount IS NOT NULL
           AND v_existing.provider_gross_amount IS DISTINCT FROM p_provider_gross_amount)
         OR (v_existing.provider_gross_amount IS NOT NULL
           AND v_existing.surcharge_amount IS DISTINCT FROM COALESCE(p_surcharge_amount,0))
         OR (v_existing.provider_account_id IS NOT NULL
           AND v_existing.provider_account_id IS DISTINCT FROM v_account) THEN
        RAISE EXCEPTION 'provider idempotency key conflicts with different legacy evidence' USING ERRCODE='23505';
      END IF;
    ELSIF v_existing.invoice_id<>p_invoice_id OR v_existing.user_id IS DISTINCT FROM p_actor_id
       OR v_existing.amount<>p_amount
       OR v_existing.currency<>upper(p_currency) OR v_existing.effective_at<>p_effective_at
       OR v_existing.provider IS DISTINCT FROM v_provider OR v_existing.provider_payment_id IS DISTINCT FROM v_provider_id
       OR v_existing.provider_final_status IS DISTINCT FROM v_status
       OR v_existing.provider_session_id IS DISTINCT FROM v_session
       OR v_existing.provider_fee IS DISTINCT FROM p_provider_fee
       OR v_existing.provider_platform_fee IS DISTINCT FROM p_provider_platform_fee
       OR v_existing.provider_gross_amount IS DISTINCT FROM p_provider_gross_amount
       OR v_existing.surcharge_amount IS DISTINCT FROM COALESCE(p_surcharge_amount,0)
       OR v_existing.provider_account_id IS DISTINCT FROM v_account
       OR v_existing.operation_id<>p_operation_id OR v_existing.evidence_kind<>'payment'
       OR v_existing.evidence_status<>'committed' OR v_existing.evidence_key<>v_provider||':'||v_provider_id
       OR v_existing.method<>'card' OR v_existing.source_type<>v_provider THEN
      RAISE EXCEPTION 'provider idempotency key conflicts with different evidence' USING ERRCODE='23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_existing.id;
    RETURN QUERY SELECT v_existing.id,v_outbox_id,TRUE; RETURN;
  END IF;
  PERFORM set_config('app.payment_ingest','on',TRUE);
  INSERT INTO public.payments(invoice_id,user_id,business_id,amount,date,method,provider,
    provider_payment_id,provider_session_id,provider_fee,provider_platform_fee,effective_at,
    evidence_key,source_type,operation_id,currency,evidence_kind,evidence_status,
    provider_final_status,provider_gross_amount,surcharge_amount,provider_account_id)
  VALUES(p_invoice_id,p_actor_id,p_business_id,p_amount,p_effective_at::DATE,'card',v_provider,
    v_provider_id,v_session,p_provider_fee,p_provider_platform_fee,p_effective_at,
    v_provider||':'||v_provider_id,v_provider,p_operation_id,upper(p_currency),'payment','committed',
    v_status,p_provider_gross_amount,COALESCE(p_surcharge_amount,0),v_account)
  RETURNING id INTO v_payment_id;
  PERFORM set_config('app.payment_ingest',COALESCE(v_previous_ingest,''),TRUE);
  SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_payment_id;
  RETURN QUERY SELECT v_payment_id,v_outbox_id,FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.record_provider_payment(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_provider_payment(UUID,UUID,TEXT,TEXT,TEXT,NUMERIC,TEXT,TIMESTAMPTZ,UUID,UUID,TEXT,NUMERIC,NUMERIC,NUMERIC,NUMERIC,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.record_payment_reversal(
  p_business_id UUID,p_original_payment_id UUID,p_kind TEXT,p_amount NUMERIC,
  p_effective_at TIMESTAMPTZ,p_operation_id UUID,p_reason TEXT,p_actor_id UUID DEFAULT NULL,
  p_provider TEXT DEFAULT NULL,p_provider_event_id TEXT DEFAULT NULL
)
RETURNS TABLE(payment_id UUID,outbox_id UUID,already_recorded BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_original public.payments%ROWTYPE; v_existing public.payments%ROWTYPE;
  v_payment_id UUID; v_outbox_id UUID; v_evidence_key TEXT;
  v_provider TEXT:=NULLIF(lower(btrim(COALESCE(p_provider,''))),'');
  v_provider_event TEXT:=NULLIF(btrim(COALESCE(p_provider_event_id,'')),'');
  v_reason TEXT:=NULLIF(btrim(COALESCE(p_reason,'')),'');
  v_reversed NUMERIC;
  v_previous_ingest TEXT:=current_setting('app.payment_ingest',TRUE);
BEGIN
  IF p_kind NOT IN ('refund','reversal','dispute','correction') OR p_amount IS NULL OR p_amount<=0
     OR p_effective_at IS NULL OR p_operation_id IS NULL OR v_reason IS NULL THEN
    RAISE EXCEPTION 'invalid reversal evidence' USING ERRCODE='22023';
  END IF;
  IF auth.role()='service_role' THEN
    IF v_provider NOT IN ('stripe','revolut') OR v_provider_event IS NULL THEN
      RAISE EXCEPTION 'provider reversal requires supported provider event identity' USING ERRCODE='22023';
    END IF;
    v_evidence_key:=v_provider||':'||v_provider_event;
  ELSE
    IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,TRUE)
       OR v_provider IS NOT NULL OR v_provider_event IS NOT NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
    v_evidence_key:='offline:'||p_operation_id;
  END IF;
  SELECT * INTO v_original FROM public.payments WHERE id=p_original_payment_id
    AND business_id=p_business_id AND evidence_kind='payment' AND evidence_status='committed';
  IF NOT FOUND THEN RAISE EXCEPTION 'original committed payment not found' USING ERRCODE='P0002'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':'||v_evidence_key,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':operation:'||p_operation_id::TEXT,0));
  SELECT * INTO v_existing FROM public.payments WHERE business_id=p_business_id
    AND (operation_id=p_operation_id OR evidence_key=v_evidence_key) ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    IF v_existing.reverses_payment_id<>p_original_payment_id OR v_existing.user_id IS DISTINCT FROM p_actor_id
       OR v_existing.evidence_kind<>p_kind
       OR v_existing.amount<>p_amount OR v_existing.effective_at<>p_effective_at
       OR v_existing.reversal_reason IS DISTINCT FROM v_reason
       OR v_existing.provider IS DISTINCT FROM v_provider
       OR v_existing.provider_payment_id IS DISTINCT FROM v_provider_event
       OR v_existing.operation_id<>p_operation_id OR v_existing.evidence_key<>v_evidence_key
       OR v_existing.invoice_id<>v_original.invoice_id OR v_existing.currency<>v_original.currency
       OR v_existing.evidence_status<>'committed' OR v_existing.method<>p_kind
       OR v_existing.source_type<>COALESCE(v_provider,'offline')
       OR v_existing.provider_final_status<>'committed' THEN
      RAISE EXCEPTION 'reversal idempotency key conflicts with different evidence' USING ERRCODE='23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_existing.id;
    RETURN QUERY SELECT v_existing.id,v_outbox_id,TRUE; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':original-payment:'||p_original_payment_id::TEXT,0));
  SELECT COALESCE(sum(p.amount),0) INTO v_reversed FROM public.payments p
  WHERE p.business_id=p_business_id AND p.reverses_payment_id=p_original_payment_id
    AND p.evidence_status='committed';
  IF v_reversed+p_amount>v_original.amount THEN
    RAISE EXCEPTION 'reversal evidence exceeds the original payment amount' USING ERRCODE='23514';
  END IF;
  PERFORM set_config('app.payment_ingest','on',TRUE);
  INSERT INTO public.payments(invoice_id,user_id,business_id,amount,date,method,provider,
    provider_payment_id,effective_at,evidence_key,source_type,operation_id,currency,evidence_kind,
    evidence_status,reverses_payment_id,reversal_reason,provider_final_status)
  VALUES(v_original.invoice_id,p_actor_id,p_business_id,p_amount,p_effective_at::DATE,p_kind,
    v_provider,v_provider_event,p_effective_at,v_evidence_key,COALESCE(v_provider,'offline'),
    p_operation_id,v_original.currency,p_kind,'committed',p_original_payment_id,v_reason,'committed')
  RETURNING id INTO v_payment_id;
  PERFORM set_config('app.payment_ingest',COALESCE(v_previous_ingest,''),TRUE);
  SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_payment_id;
  RETURN QUERY SELECT v_payment_id,v_outbox_id,FALSE;
END;
$$;

-- Attribution reviews are mutable only inside the resolver, including for the
-- service role. The resolver still validates account, tenant, and lead state.
CREATE OR REPLACE FUNCTION public.guard_payment_attribution_command()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF current_user<>'postgres' OR current_setting('app.attribution_resolver',TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'payment attribution review must use the resolver command' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payment_attribution_command_guard ON public.payment_attribution_reviews;
CREATE TRIGGER payment_attribution_command_guard BEFORE UPDATE ON public.payment_attribution_reviews
  FOR EACH ROW EXECUTE FUNCTION public.guard_payment_attribution_command();

CREATE OR REPLACE FUNCTION public.resolve_payment_attribution_review(
  p_business_id UUID,p_review_id UUID,p_lead_id UUID,p_dismissal_reason TEXT,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_review public.payment_attribution_reviews%ROWTYPE;
  v_previous_projector TEXT:=current_setting('app.lifecycle_projector',TRUE);
  v_previous_resolver TEXT:=current_setting('app.attribution_resolver',TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,TRUE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_review FROM public.payment_attribution_reviews WHERE id=p_review_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'review not found' USING ERRCODE='P0002'; END IF;
  IF v_review.status<>'open' THEN RETURN TRUE; END IF;
  PERFORM set_config('app.attribution_resolver','on',TRUE);
  IF p_lead_id IS NULL THEN
    IF NULLIF(btrim(COALESCE(p_dismissal_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'dismissal reason required' USING ERRCODE='22023'; END IF;
    UPDATE public.payment_attribution_reviews SET status='dismissed',dismissal_reason=btrim(p_dismissal_reason),
      resolved_at=NOW(),resolved_by=p_actor_id WHERE id=p_review_id;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM public.leads l WHERE l.id=p_lead_id AND l.business_id=p_business_id
      AND l.customer_id=v_review.customer_id AND l.status NOT IN ('lost','disqualified')) THEN
      RAISE EXCEPTION 'resolution lead must be an eligible opportunity for the payment account' USING ERRCODE='23514';
    END IF;
    PERFORM set_config('app.lifecycle_projector','on',TRUE);
    UPDATE public.leads SET status='won' WHERE id=p_lead_id;
    UPDATE public.payment_attribution_reviews SET status='resolved',resolution_lead_id=p_lead_id,
      resolved_at=NOW(),resolved_by=p_actor_id WHERE id=p_review_id;
    INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,payment_id,actor_id,payload)
    VALUES(p_business_id,'payment_attribution_resolved','payment-attribution-resolved:'||v_review.payment_id,
      p_lead_id,v_review.customer_id,v_review.payment_id,p_actor_id,jsonb_build_object('review_id',p_review_id))
    ON CONFLICT(business_id,effect_key) DO NOTHING;
    PERFORM set_config('app.lifecycle_projector',COALESCE(v_previous_projector,''),TRUE);
  END IF;
  PERFORM set_config('app.attribution_resolver',COALESCE(v_previous_resolver,''),TRUE);
  RETURN TRUE;
END;
$$;

-- Quarantine legacy form state before enforcing response-time eligibility.
INSERT INTO public.lifecycle_review_queue(business_id,review_type,effect_key,form_id,details)
SELECT f.business_id,'legacy_public_form_quarantined','legacy-public-form:'||f.id,f.id,
  jsonb_build_object('previous_status',f.status,'purpose',f.purpose,'action','archived')
FROM public.public_forms f WHERE f.status='published' AND f.purpose<>'qualification'
ON CONFLICT(business_id,effect_key) DO NOTHING;
UPDATE public.public_forms SET status='archived'
WHERE status='published' AND purpose<>'qualification';

INSERT INTO public.lifecycle_review_queue(business_id,review_type,effect_key,details)
SELECT f.business_id,'legacy_onboarding_form_quarantined','legacy-onboarding-form:'||f.id,
  jsonb_build_object('form_id',f.id,'previous_status',f.status,'purpose',f.purpose,'action','archived')
FROM public.onboarding_forms f WHERE f.status='active' AND f.purpose<>'customer_onboarding'
ON CONFLICT(business_id,effect_key) DO NOTHING;
UPDATE public.onboarding_forms SET status='archived'
WHERE status='active' AND purpose<>'customer_onboarding';

ALTER TABLE public.onboarding_requests
  ADD COLUMN IF NOT EXISTS eligibility_revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS eligibility_reason TEXT;
UPDATE public.onboarding_requests r SET eligibility_revoked_at=COALESCE(r.eligibility_revoked_at,NOW()),
  eligibility_reason=COALESCE(r.eligibility_reason,'legacy request is not bound to an active onboarding form and verified paid Customer')
WHERE r.lead_id IS NOT NULL OR r.customer_id IS NULL
   OR NOT EXISTS(SELECT 1 FROM public.onboarding_forms f WHERE f.id=r.form_id AND f.business_id=r.business_id
     AND f.status='active' AND f.purpose='customer_onboarding')
   OR NOT EXISTS(SELECT 1 FROM public.customers c WHERE c.id=r.customer_id AND c.business_id=r.business_id
     AND c.lifecycle_stage='client' AND c.first_payment_id IS NOT NULL);

CREATE OR REPLACE FUNCTION public.guard_paid_customer_onboarding()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_request public.onboarding_requests%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='onboarding_requests' THEN
    IF NEW.eligibility_revoked_at IS NOT NULL OR NEW.lead_id IS NOT NULL OR NEW.customer_id IS NULL
       OR NOT EXISTS(SELECT 1 FROM public.onboarding_forms f WHERE f.id=NEW.form_id AND f.business_id=NEW.business_id
         AND f.status='active' AND f.purpose='customer_onboarding')
       OR NOT EXISTS(SELECT 1 FROM public.customers c WHERE c.id=NEW.customer_id AND c.business_id=NEW.business_id
         AND c.lifecycle_stage='client' AND c.first_payment_id IS NOT NULL) THEN
      RAISE EXCEPTION 'customer onboarding requires an active onboarding form and verified paid Customer' USING ERRCODE='42501';
    END IF;
  ELSE
    SELECT * INTO v_request FROM public.onboarding_requests r WHERE r.id=NEW.request_id AND r.business_id=NEW.business_id;
    IF NOT FOUND OR v_request.eligibility_revoked_at IS NOT NULL
       OR NEW.form_id<>v_request.form_id OR NEW.customer_id IS DISTINCT FROM v_request.customer_id
       OR NEW.lead_id IS DISTINCT FROM v_request.lead_id
       OR NOT EXISTS(SELECT 1 FROM public.onboarding_forms f WHERE f.id=v_request.form_id
         AND f.business_id=v_request.business_id AND f.status='active' AND f.purpose='customer_onboarding')
       OR NOT EXISTS(SELECT 1 FROM public.customers c WHERE c.id=v_request.customer_id
         AND c.business_id=v_request.business_id AND c.lifecycle_stage='client' AND c.first_payment_id IS NOT NULL) THEN
      RAISE EXCEPTION 'onboarding response requires a currently eligible paid-Customer request' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_qualification_public_submission()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.public_forms f WHERE f.id=NEW.form_id AND f.business_id=NEW.business_id
    AND f.status='published' AND f.purpose='qualification') THEN
    RAISE EXCEPTION 'public submission requires a published qualification form' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS public_form_submissions_qualification_guard ON public.public_form_submissions;
CREATE TRIGGER public_form_submissions_qualification_guard
  BEFORE INSERT OR UPDATE OF business_id,form_id ON public.public_form_submissions
  FOR EACH ROW EXECUTE FUNCTION public.guard_qualification_public_submission();
