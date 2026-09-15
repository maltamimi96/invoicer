-- Manual owner/admin corrections apply only to offline ledger evidence.
-- Provider-backed originals can be reversed only by a trusted provider event.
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
       OR v_provider IS NOT NULL OR v_provider_event IS NOT NULL THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
    END IF;
    v_evidence_key:='offline:'||p_operation_id;
  END IF;

  SELECT * INTO v_original FROM public.payments WHERE id=p_original_payment_id
    AND business_id=p_business_id AND evidence_kind='payment' AND evidence_status='committed';
  IF NOT FOUND THEN RAISE EXCEPTION 'original committed payment not found' USING ERRCODE='P0002'; END IF;
  IF auth.role()<>'service_role'
     AND (v_original.provider IS NOT NULL OR v_original.source_type<>'offline') THEN
    RAISE EXCEPTION 'provider-backed payments require trusted provider reversal evidence' USING ERRCODE='42501';
  END IF;
  IF auth.role()='service_role'
     AND (v_original.provider IS NULL OR v_original.source_type<>v_provider OR v_original.provider<>v_provider) THEN
    RAISE EXCEPTION 'provider reversal must match the original provider evidence' USING ERRCODE='42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':'||v_evidence_key,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':operation:'||p_operation_id::TEXT,0));
  SELECT * INTO v_existing FROM public.payments WHERE business_id=p_business_id
    AND (operation_id=p_operation_id OR evidence_key=v_evidence_key) ORDER BY created_at LIMIT 1;
  IF FOUND THEN
    IF v_existing.reverses_payment_id<>p_original_payment_id OR v_existing.user_id IS DISTINCT FROM p_actor_id
       OR v_existing.evidence_kind<>p_kind OR v_existing.amount<>p_amount
       OR v_existing.effective_at<>p_effective_at OR v_existing.reversal_reason IS DISTINCT FROM v_reason
       OR v_existing.provider IS DISTINCT FROM v_provider OR v_existing.provider_payment_id IS DISTINCT FROM v_provider_event
       OR v_existing.operation_id<>p_operation_id OR v_existing.evidence_key<>v_evidence_key
       OR v_existing.invoice_id<>v_original.invoice_id OR v_existing.currency<>v_original.currency
       OR v_existing.evidence_status<>'committed' OR v_existing.method<>p_kind
       OR v_existing.source_type<>COALESCE(v_provider,'offline') OR v_existing.provider_final_status<>'committed' THEN
      RAISE EXCEPTION 'reversal idempotency key conflicts with different evidence' USING ERRCODE='23505';
    END IF;
    SELECT o.id INTO v_outbox_id FROM public.customer_lifecycle_projection_outbox o WHERE o.payment_id=v_existing.id;
    RETURN QUERY SELECT v_existing.id,v_outbox_id,TRUE; RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':original-payment:'||p_original_payment_id::TEXT,0));
  SELECT COALESCE(sum(p.amount),0) INTO v_reversed FROM public.payments p
  WHERE p.business_id=p_business_id AND p.reverses_payment_id=p_original_payment_id AND p.evidence_status='committed';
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
