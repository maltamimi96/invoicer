-- Lifecycle database hardening. All changes are additive and fail closed.

-- ---------------------------------------------------------------------------
-- Account shells are command-owned. New rows are unpaid by default and only
-- the payment projector may ever establish Customer state.
-- ---------------------------------------------------------------------------
ALTER TABLE public.customers ALTER COLUMN lifecycle_stage SET DEFAULT 'lead';

CREATE OR REPLACE FUNCTION public.guard_customer_account_insert()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('app.lifecycle_account_writer',TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'accounts must be created through a trusted lifecycle command'
      USING ERRCODE='42501';
  END IF;
  IF NEW.lifecycle_stage <> 'lead' OR NEW.customer_since IS NOT NULL
     OR NEW.first_payment_id IS NOT NULL THEN
    RAISE EXCEPTION 'new accounts must start as unpaid lead shells'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS customers_guard_account_insert ON public.customers;
CREATE TRIGGER customers_guard_account_insert
  BEFORE INSERT ON public.customers FOR EACH ROW
  EXECUTE FUNCTION public.guard_customer_account_insert();

CREATE OR REPLACE FUNCTION public.ensure_account_for_lead(
  p_business_id UUID,p_lead_id UUID,p_actor_id UUID
)
RETURNS TABLE(customer_id UUID,created BOOLEAN,resolution TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_lead public.leads%ROWTYPE; v_customer_id UUID; v_candidates UUID[];
  v_email TEXT; v_phone TEXT;
  v_actor_id UUID:=COALESCE(p_actor_id,auth.uid());
  v_previous_writer TEXT:=current_setting('app.lifecycle_account_writer',TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,v_actor_id,FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_lead FROM public.leads
   WHERE id=p_lead_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead not found' USING ERRCODE='P0002'; END IF;
  IF v_lead.customer_id IS NOT NULL THEN
    RETURN QUERY SELECT v_lead.customer_id,FALSE,'linked'::TEXT; RETURN;
  END IF;
  v_email:=NULLIF(lower(btrim(v_lead.email)),'');
  v_phone:=CASE WHEN regexp_replace(COALESCE(v_lead.phone,''),'[^0-9+]','','g')
                    ~ '^\+[1-9][0-9]{7,14}$'
                THEN regexp_replace(v_lead.phone,'[^0-9+]','','g') END;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_business_id::TEXT||':'||COALESCE(v_email,v_phone,p_lead_id::TEXT),0));
  SELECT COALESCE(array_agg(DISTINCT c.id),'{}') INTO v_candidates
    FROM public.customers c WHERE c.business_id=p_business_id AND
      ((v_email IS NOT NULL AND lower(btrim(c.email))=v_email) OR
       (v_phone IS NOT NULL AND regexp_replace(COALESCE(c.phone,''),'[^0-9+]','','g')=v_phone));
  IF cardinality(v_candidates)>1 THEN
    INSERT INTO public.lifecycle_review_queue(
      business_id,review_type,effect_key,lead_id,candidate_customer_ids,details)
    VALUES(p_business_id,'account_identity_conflict','lead-account:'||p_lead_id,
      p_lead_id,v_candidates,jsonb_build_object('email',v_email,'phone',v_phone))
    ON CONFLICT(business_id,effect_key) DO NOTHING;
    RETURN QUERY SELECT NULL::UUID,FALSE,'review_required'::TEXT; RETURN;
  END IF;
  IF cardinality(v_candidates)=1 THEN
    v_customer_id:=v_candidates[1];
    UPDATE public.customers c SET
      email=COALESCE(NULLIF(btrim(c.email),''),v_lead.email),
      phone=COALESCE(NULLIF(btrim(c.phone),''),v_lead.phone),
      address=COALESCE(NULLIF(btrim(c.address),''),v_lead.address),
      city=COALESCE(NULLIF(btrim(c.city),''),v_lead.suburb)
    WHERE c.id=v_customer_id;
    UPDATE public.leads SET customer_id=v_customer_id WHERE id=p_lead_id;
    RETURN QUERY SELECT v_customer_id,FALSE,'matched'::TEXT; RETURN;
  END IF;
  PERFORM set_config('app.lifecycle_account_writer','on',TRUE);
  INSERT INTO public.customers(
    business_id,user_id,name,email,phone,address,city,lifecycle_stage)
  VALUES(p_business_id,v_lead.user_id,v_lead.name,v_lead.email,v_lead.phone,
    v_lead.address,v_lead.suburb,'lead') RETURNING id INTO v_customer_id;
  PERFORM set_config('app.lifecycle_account_writer',COALESCE(v_previous_writer,''),TRUE);
  UPDATE public.leads SET customer_id=v_customer_id WHERE id=p_lead_id;
  RETURN QUERY SELECT v_customer_id,TRUE,'created'::TEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_account_for_lead(UUID,UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_account_for_lead(UUID,UUID,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.create_lead_account(
  p_business_id UUID,p_actor_id UUID,p_operation_key TEXT,p_name TEXT,
  p_email TEXT DEFAULT NULL,p_phone TEXT DEFAULT NULL,p_address TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL,p_postcode TEXT DEFAULT NULL,p_country TEXT DEFAULT NULL,
  p_company TEXT DEFAULT NULL,p_tax_number TEXT DEFAULT NULL,p_notes TEXT DEFAULT NULL
)
RETURNS TABLE(lead_id UUID,customer_id UUID,already_created BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_owner_id UUID; v_lead public.leads%ROWTYPE; v_account RECORD;
  v_key TEXT; v_email TEXT:=NULLIF(lower(btrim(COALESCE(p_email,''))),'');
  v_phone TEXT:=NULLIF(regexp_replace(COALESCE(p_phone,''),'[^0-9+]','','g'),'');
  v_previous_writer TEXT:=current_setting('app.lifecycle_account_writer',TRUE);
BEGIN
  IF p_actor_id IS NULL OR NULLIF(btrim(p_name),'') IS NULL
     OR NULLIF(btrim(p_operation_key),'') IS NULL THEN
    RAISE EXCEPTION 'actor, operation id and name are required' USING ERRCODE='22023';
  END IF;
  BEGIN v_key:=(btrim(p_operation_key)::UUID)::TEXT;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'operation id must be a UUID' USING ERRCODE='22023';
  END;
  SELECT b.user_id INTO v_owner_id FROM public.businesses b WHERE b.id=p_business_id;
  IF NOT FOUND OR NOT (
    (auth.role()<>'service_role' AND p_actor_id=auth.uid()
      AND public.lifecycle_actor_can_write(p_business_id,p_actor_id,FALSE))
    OR
    (auth.role()='service_role' AND (
      p_actor_id=v_owner_id OR EXISTS(SELECT 1 FROM public.business_members bm
        WHERE bm.business_id=p_business_id AND bm.user_id=p_actor_id
          AND bm.status='active' AND bm.role IN ('admin','editor'))
    ))
  ) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_business_id::TEXT||':'||v_key,0));
  SELECT * INTO v_lead FROM public.leads
    WHERE business_id=p_business_id AND opportunity_operation_key=v_key FOR UPDATE;
  IF FOUND THEN
    IF lower(btrim(v_lead.name))<>lower(btrim(p_name))
       OR (v_email IS NOT NULL AND lower(btrim(COALESCE(v_lead.email,'')))<>v_email)
       OR (v_phone IS NOT NULL AND regexp_replace(COALESCE(v_lead.phone,''),'[^0-9+]','','g')<>v_phone) THEN
      RAISE EXCEPTION 'operation id was already used for a different account identity'
        USING ERRCODE='23505';
    END IF;
    IF v_lead.customer_id IS NULL THEN
      SELECT * INTO v_account FROM public.ensure_account_for_lead(p_business_id,v_lead.id,p_actor_id);
      IF v_account.customer_id IS NULL THEN
        RAISE EXCEPTION 'account identity requires review' USING ERRCODE='23514';
      END IF;
      v_lead.customer_id:=v_account.customer_id;
    END IF;
    RETURN QUERY SELECT v_lead.id,v_lead.customer_id,TRUE; RETURN;
  END IF;
  INSERT INTO public.leads(
    business_id,user_id,name,email,phone,address,suburb,notes,status,source,source_type,
    opportunity_operation_key)
  VALUES(p_business_id,v_owner_id,btrim(p_name),NULLIF(btrim(COALESCE(p_email,'')),''),
    NULLIF(btrim(COALESCE(p_phone,'')),''),NULLIF(btrim(COALESCE(p_address,'')),''),
    NULLIF(btrim(COALESCE(p_city,'')),''),NULLIF(btrim(COALESCE(p_notes,'')),''),
    'new','manual','manual',v_key) RETURNING * INTO v_lead;
  SELECT * INTO v_account FROM public.ensure_account_for_lead(p_business_id,v_lead.id,p_actor_id);
  IF v_account.customer_id IS NULL THEN
    RAISE EXCEPTION 'account identity requires review' USING ERRCODE='23514';
  END IF;
  UPDATE public.customers c SET
    postcode=COALESCE(NULLIF(btrim(c.postcode),''),NULLIF(btrim(COALESCE(p_postcode,'')),'')),
    country=COALESCE(NULLIF(btrim(c.country),''),NULLIF(btrim(COALESCE(p_country,'')),'')),
    company=COALESCE(NULLIF(btrim(c.company),''),NULLIF(btrim(COALESCE(p_company,'')),'')),
    tax_number=COALESCE(NULLIF(btrim(c.tax_number),''),NULLIF(btrim(COALESCE(p_tax_number,'')),'')),
    notes=COALESCE(NULLIF(btrim(c.notes),''),NULLIF(btrim(COALESCE(p_notes,'')),''))
  WHERE c.id=v_account.customer_id AND c.business_id=p_business_id;
  RETURN QUERY SELECT v_lead.id,v_account.customer_id,FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.create_lead_account(UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_lead_account(UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) TO authenticated,service_role;

-- INSERT protection complements the existing UPDATE-only projection guards.
CREATE OR REPLACE FUNCTION public.guard_direct_lead_won()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF ((NEW.status='won' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'won'))
      OR (TG_OP='UPDATE' AND OLD.status='won' AND NEW.status IS DISTINCT FROM 'won'))
     AND (current_user<>'postgres' OR current_setting('app.lifecycle_projector',TRUE) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'won is a payment-projector-managed terminal state' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS leads_guard_direct_won ON public.leads;
CREATE TRIGGER leads_guard_direct_won BEFORE INSERT OR UPDATE OF status ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.guard_direct_lead_won();

CREATE OR REPLACE FUNCTION public.guard_invoice_financial_projection()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF ((TG_OP='INSERT' AND (NEW.amount_paid<>0 OR NEW.status IN ('paid','partial')))
      OR (TG_OP='UPDATE' AND (NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
        OR (NEW.status IS DISTINCT FROM OLD.status AND
          (NEW.status IN ('paid','partial') OR OLD.status IN ('paid','partial'))))))
     AND (current_user<>'postgres' OR current_setting('app.lifecycle_projector',TRUE) IS DISTINCT FROM 'on') THEN
    RAISE EXCEPTION 'invoice paid state is projector-managed' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invoices_guard_financial_projection ON public.invoices;
CREATE TRIGGER invoices_guard_financial_projection
  BEFORE INSERT OR UPDATE OF amount_paid,status ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_financial_projection();

-- Stage A: evidence, exact invoice/parent ledger projection and outbox enqueue
-- all commit or roll back together. Stage B remains the lifecycle projector.
CREATE OR REPLACE FUNCTION public.project_payment_financials_stage_a()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_invoice public.invoices%ROWTYPE; v_parent public.invoices%ROWTYPE;
  v_net NUMERIC; v_parent_net NUMERIC;
  v_previous_projector TEXT:=current_setting('app.lifecycle_projector',TRUE);
BEGIN
  IF current_user<>'postgres' OR current_setting('app.payment_ingest',TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'financial projection requires trusted payment ingestion' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('app.lifecycle_projector','on',TRUE);
  SELECT * INTO v_invoice FROM public.invoices WHERE id=NEW.invoice_id FOR UPDATE;
  SELECT COALESCE(SUM(CASE WHEN p.evidence_kind='payment' THEN p.amount ELSE -p.amount END),0)
    INTO v_net FROM public.payments p
    WHERE p.invoice_id=NEW.invoice_id AND p.evidence_status='committed';
  UPDATE public.invoices i SET amount_paid=GREATEST(v_net,0),
    status=CASE WHEN v_invoice.status='cancelled' THEN v_invoice.status
      WHEN v_net>=i.total-0.01 THEN 'paid' WHEN v_net>0.01 THEN 'partial'
      WHEN v_invoice.status='draft' THEN v_invoice.status ELSE 'sent' END
    WHERE i.id=NEW.invoice_id;
  IF v_invoice.parent_invoice_id IS NOT NULL THEN
    SELECT * INTO v_parent FROM public.invoices WHERE id=v_invoice.parent_invoice_id FOR UPDATE;
    SELECT COALESCE((SELECT SUM(CASE WHEN p.evidence_kind='payment' THEN p.amount ELSE -p.amount END)
      FROM public.payments p WHERE p.invoice_id=v_parent.id AND p.evidence_status='committed'),0)
      + COALESCE((SELECT SUM(i.amount_paid) FROM public.invoices i WHERE i.parent_invoice_id=v_parent.id),0)
      INTO v_parent_net;
    UPDATE public.invoices i SET amount_paid=GREATEST(v_parent_net,0),
      status=CASE WHEN v_parent.status='cancelled' THEN v_parent.status
        WHEN v_parent_net>=i.total-0.01 THEN 'paid' WHEN v_parent_net>0.01 THEN 'partial'
        WHEN v_parent.status='draft' THEN v_parent.status ELSE 'sent' END
      WHERE i.id=v_parent.id;
  END IF;
  PERFORM set_config('app.lifecycle_projector',COALESCE(v_previous_projector,''),TRUE);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payments_stage_a_financials ON public.payments;
CREATE TRIGGER payments_stage_a_financials AFTER INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.project_payment_financials_stage_a();

-- Existing committed evidence must enter the same idempotent projection queue.
INSERT INTO public.customer_lifecycle_projection_outbox(business_id,payment_id)
SELECT p.business_id,p.id FROM public.payments p
WHERE p.evidence_status='committed'
ON CONFLICT(payment_id) DO NOTHING;

DROP POLICY IF EXISTS payment_attribution_owner_admin_update ON public.payment_attribution_reviews;

-- Promotion/rebase audit rows must take all provenance from the same winning
-- first-payment row, even when outbox claims are processed out of order.
CREATE OR REPLACE FUNCTION public.normalize_customer_promotion_event()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_winner public.payments%ROWTYPE;
BEGIN
  IF NEW.event_type IN ('customer_promoted','customer_first_payment_rebased') THEN
    SELECT * INTO v_winner FROM public.payments WHERE id=NEW.payment_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'promotion event payment evidence is missing' USING ERRCODE='23503'; END IF;
    NEW.business_id:=v_winner.business_id;
    NEW.customer_id:=v_winner.customer_id;
    NEW.lead_id:=v_winner.lead_id;
    NEW.actor_id:=v_winner.user_id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS lifecycle_events_normalize_customer_promotion ON public.lifecycle_events;
CREATE TRIGGER lifecycle_events_normalize_customer_promotion
  BEFORE INSERT ON public.lifecycle_events FOR EACH ROW
  EXECUTE FUNCTION public.normalize_customer_promotion_event();

CREATE OR REPLACE FUNCTION public.guard_payment_attribution_resolution()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.status='resolved' AND OLD.status='open' AND NOT EXISTS(
    SELECT 1 FROM public.leads l WHERE l.id=NEW.resolution_lead_id
      AND l.business_id=NEW.business_id AND l.customer_id=NEW.customer_id
      AND l.status NOT IN ('lost','disqualified')) THEN
    RAISE EXCEPTION 'resolution lead must be an eligible open opportunity for the payment account'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payment_attribution_resolution_guard ON public.payment_attribution_reviews;
CREATE TRIGGER payment_attribution_resolution_guard
  BEFORE UPDATE ON public.payment_attribution_reviews FOR EACH ROW
  EXECUTE FUNCTION public.guard_payment_attribution_resolution();

CREATE OR REPLACE FUNCTION public.project_customer_lifecycle_payment_now(
  p_outbox_id UUID,p_worker_id TEXT DEFAULT 'synchronous'
)
RETURNS TABLE(payment_id UUID,customer_id UUID,lead_id UUID,customer_since TIMESTAMPTZ,review_required BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_outbox public.customer_lifecycle_projection_outbox%ROWTYPE; v_payment public.payments%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(p_worker_id),'') IS NULL THEN RAISE EXCEPTION 'worker id required' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_outbox FROM public.customer_lifecycle_projection_outbox WHERE id=p_outbox_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'projection outbox row not found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=v_outbox.payment_id;
  IF v_outbox.status='projected' THEN
    RETURN QUERY SELECT v_payment.id,v_payment.customer_id,v_payment.lead_id,
      (SELECT c.customer_since FROM public.customers c WHERE c.id=v_payment.customer_id),
      (v_payment.evidence_kind='payment' AND v_payment.lead_id IS NULL);
    RETURN;
  END IF;
  IF v_outbox.status='processing' AND v_outbox.lease_expires_at>=NOW() THEN
    RAISE EXCEPTION 'projection is leased by another worker' USING ERRCODE='55000';
  END IF;
  UPDATE public.customer_lifecycle_projection_outbox SET status='processing',
    attempt_count=attempt_count+1,claimed_at=NOW(),lease_expires_at=NOW()+interval '60 seconds',
    worker_id=p_worker_id,last_error=NULL WHERE id=p_outbox_id;
  RETURN QUERY SELECT * FROM public.project_customer_lifecycle_payment(p_outbox_id,p_worker_id);
END;
$$;
REVOKE ALL ON FUNCTION public.project_customer_lifecycle_payment_now(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.project_customer_lifecycle_payment_now(UUID,TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- Quote acceptance is a guarded transition. Both recipient capabilities and
-- explicit staff-on-behalf acceptance require sent, unexpired terms.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_quote_acceptance_projection()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF ((TG_OP='INSERT' AND NEW.status='accepted')
      OR (TG_OP='UPDATE' AND NEW.status='accepted' AND OLD.status IS DISTINCT FROM 'accepted'))
     AND (TG_OP='INSERT' OR OLD.status<>'sent' OR NEW.expiry_date<current_date) THEN
    RAISE EXCEPTION 'only a sent, unexpired quote can be accepted' USING ERRCODE='23514';
  END IF;
  IF ((TG_OP='INSERT' AND (NEW.status='accepted' OR NEW.invoice_id IS NOT NULL
       OR NEW.accepted_capability_id IS NOT NULL))
      OR (TG_OP='UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status AND NEW.status='accepted'
       OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
       OR NEW.accepted_capability_id IS DISTINCT FROM OLD.accepted_capability_id)))
     AND NOT (current_user='postgres' AND (
       current_setting('app.quote_acceptance',TRUE)='on'
       OR (NEW.accepted_capability_id IS NOT NULL AND EXISTS(
         SELECT 1 FROM public.quote_acceptance_capabilities c
         WHERE c.id=NEW.accepted_capability_id AND c.business_id=NEW.business_id
           AND c.quote_id=NEW.id AND c.customer_id=NEW.customer_id
           AND c.lead_id=NEW.lead_id AND c.consumed_at IS NOT NULL
           AND c.revoked_at IS NULL AND c.expires_at>NOW()
       ))
     )) THEN
    RAISE EXCEPTION 'quote acceptance must use a trusted acceptance command' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS quotes_guard_acceptance ON public.quotes;
CREATE TRIGGER quotes_guard_acceptance
  BEFORE INSERT OR UPDATE OF status,invoice_id,accepted_capability_id ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.guard_quote_acceptance_projection();

CREATE OR REPLACE FUNCTION public.accept_quote_for_lead(
  p_business_id UUID,p_quote_id UUID,p_customer_id UUID DEFAULT NULL
)
RETURNS TABLE(quote_id UUID,lead_id UUID,already_accepted BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_quote public.quotes%ROWTYPE; v_previous TEXT:=current_setting('app.quote_acceptance',TRUE);
BEGIN
  IF auth.role()<>'service_role' AND NOT EXISTS(
    SELECT 1 FROM public.businesses b WHERE b.id=p_business_id AND b.user_id=auth.uid()
    UNION ALL SELECT 1 FROM public.business_members bm WHERE bm.business_id=p_business_id
      AND bm.user_id=auth.uid() AND bm.status='active' AND bm.role IN ('admin','editor')) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_quote FROM public.quotes WHERE id=p_quote_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote not found' USING ERRCODE='P0002'; END IF;
  IF v_quote.lead_id IS NULL THEN RAISE EXCEPTION 'quote has no lead provenance' USING ERRCODE='23514'; END IF;
  IF p_customer_id IS NOT NULL AND v_quote.customer_id IS DISTINCT FROM p_customer_id THEN
    RAISE EXCEPTION 'quote account does not match token subject' USING ERRCODE='42501';
  END IF;
  IF v_quote.status='accepted' THEN RETURN QUERY SELECT v_quote.id,v_quote.lead_id,TRUE; RETURN; END IF;
  IF v_quote.status<>'sent' OR v_quote.expiry_date<current_date THEN
    RAISE EXCEPTION 'only a sent, unexpired quote can be accepted' USING ERRCODE='23514';
  END IF;
  PERFORM set_config('app.quote_acceptance','on',TRUE);
  UPDATE public.quotes SET status='accepted' WHERE id=p_quote_id;
  PERFORM set_config('app.quote_acceptance',COALESCE(v_previous,''),TRUE);
  UPDATE public.leads SET status='awaiting_payment' WHERE id=v_quote.lead_id
    AND business_id=p_business_id AND status NOT IN ('won','lost','disqualified');
  INSERT INTO public.lifecycle_events(business_id,event_type,effect_key,lead_id,customer_id,actor_id,payload)
  VALUES(p_business_id,'quote_accepted','quote-accepted:'||p_quote_id,v_quote.lead_id,
    v_quote.customer_id,auth.uid(),jsonb_build_object('quote_id',p_quote_id))
  ON CONFLICT(business_id,effect_key) DO NOTHING;
  RETURN QUERY SELECT v_quote.id,v_quote.lead_id,FALSE;
END;
$$;

-- Patch both capability commands below after their bodies are redefined by
-- the following migration-local wrapper guards.
CREATE OR REPLACE FUNCTION public.enforce_quote_capability_eligibility()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_quote public.quotes%ROWTYPE;
BEGIN
  SELECT * INTO v_quote FROM public.quotes WHERE id=NEW.quote_id AND business_id=NEW.business_id;
  IF NOT FOUND OR v_quote.status<>'sent' OR v_quote.expiry_date<current_date THEN
    RAISE EXCEPTION 'acceptance capability requires a sent, unexpired quote' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS quote_capabilities_eligibility ON public.quote_acceptance_capabilities;
CREATE TRIGGER quote_capabilities_eligibility BEFORE INSERT ON public.quote_acceptance_capabilities
  FOR EACH ROW EXECUTE FUNCTION public.enforce_quote_capability_eligibility();

CREATE OR REPLACE FUNCTION public.convert_accepted_quote_to_invoice(
  p_business_id UUID,p_quote_id UUID,p_actor_id UUID,p_due_days INTEGER DEFAULT 30
)
RETURNS TABLE(quote_id UUID,invoice_id UUID,invoice_number TEXT,already_converted BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_quote public.quotes%ROWTYPE; v_invoice public.invoices%ROWTYPE;
  v_prefix TEXT; v_next INTEGER; v_previous TEXT:=current_setting('app.quote_acceptance',TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  IF p_due_days<0 OR p_due_days>365 THEN RAISE EXCEPTION 'invalid due days' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_quote FROM public.quotes WHERE id=p_quote_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote not found' USING ERRCODE='P0002'; END IF;
  IF v_quote.status<>'accepted' OR v_quote.expiry_date<current_date
     OR v_quote.customer_id IS NULL OR v_quote.lead_id IS NULL THEN
    RAISE EXCEPTION 'invoice requires an accepted, unexpired attributed quote' USING ERRCODE='23514';
  END IF;
  IF v_quote.invoice_id IS NOT NULL THEN
    SELECT * INTO v_invoice FROM public.invoices WHERE id=v_quote.invoice_id
      AND business_id=p_business_id AND customer_id=v_quote.customer_id AND lead_id=v_quote.lead_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'linked invoice provenance is invalid' USING ERRCODE='23514'; END IF;
    RETURN QUERY SELECT v_quote.id,v_invoice.id,v_invoice.number,TRUE; RETURN;
  END IF;
  UPDATE public.businesses SET invoice_next_number=invoice_next_number+1 WHERE id=p_business_id
    RETURNING invoice_prefix,invoice_next_number-1 INTO v_prefix,v_next;
  INSERT INTO public.invoices(
    business_id,user_id,number,status,customer_id,lead_id,issue_date,due_date,line_items,
    subtotal,discount_type,discount_value,discount_amount,tax_total,total,amount_paid,
    notes,terms,site_id,property_address,currency)
  VALUES(p_business_id,v_quote.user_id,COALESCE(v_prefix,'INV')||'-'||lpad(v_next::TEXT,4,'0'),
    'draft',v_quote.customer_id,v_quote.lead_id,current_date,current_date+p_due_days,
    v_quote.line_items,v_quote.subtotal,v_quote.discount_type,v_quote.discount_value,
    v_quote.discount_amount,v_quote.tax_total,v_quote.total,0,v_quote.notes,v_quote.terms,
    v_quote.site_id,v_quote.property_address,v_quote.currency) RETURNING * INTO v_invoice;
  PERFORM set_config('app.quote_acceptance','on',TRUE);
  UPDATE public.quotes SET invoice_id=v_invoice.id WHERE id=v_quote.id;
  PERFORM set_config('app.quote_acceptance',COALESCE(v_previous,''),TRUE);
  RETURN QUERY SELECT v_quote.id,v_invoice.id,v_invoice.number,FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.convert_accepted_quote_to_invoice(UUID,UUID,UUID,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.convert_accepted_quote_to_invoice(UUID,UUID,UUID,INTEGER) TO authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Form classification and invite capabilities.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS public_forms_id_business_uidx ON public.public_forms(id,business_id);
CREATE UNIQUE INDEX IF NOT EXISTS public_form_invites_id_business_uidx ON public.public_form_invites(id,business_id);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_forms_id_business_uidx ON public.onboarding_forms(id,business_id);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_requests_id_business_uidx ON public.onboarding_requests(id,business_id);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_responses_id_business_uidx ON public.onboarding_responses(id,business_id);

DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.public_form_invites i JOIN public.public_forms f ON f.id=i.form_id WHERE f.business_id<>i.business_id)
     OR EXISTS(SELECT 1 FROM public.public_form_invites i JOIN public.leads l ON l.id=i.lead_id WHERE l.business_id<>i.business_id)
     OR EXISTS(SELECT 1 FROM public.public_form_invites i JOIN public.customers c ON c.id=i.customer_id WHERE c.business_id<>i.business_id)
     OR EXISTS(SELECT 1 FROM public.public_form_submissions s JOIN public.public_forms f ON f.id=s.form_id WHERE f.business_id<>s.business_id)
     OR EXISTS(SELECT 1 FROM public.onboarding_requests r JOIN public.onboarding_forms f ON f.id=r.form_id WHERE f.business_id<>r.business_id)
     OR EXISTS(SELECT 1 FROM public.onboarding_requests r JOIN public.leads l ON l.id=r.lead_id WHERE l.business_id<>r.business_id)
     OR EXISTS(SELECT 1 FROM public.onboarding_requests r JOIN public.customers c ON c.id=r.customer_id WHERE c.business_id<>r.business_id)
     OR EXISTS(SELECT 1 FROM public.onboarding_responses r JOIN public.onboarding_requests q ON q.id=r.request_id WHERE q.business_id<>r.business_id) THEN
    RAISE EXCEPTION 'cross-tenant form relationships require reconciliation before migration' USING ERRCODE='23514';
  END IF;
END $$;

ALTER TABLE public.public_form_invites DROP CONSTRAINT IF EXISTS public_form_invites_form_id_fkey;
ALTER TABLE public.public_form_invites DROP CONSTRAINT IF EXISTS public_form_invites_lead_id_fkey;
ALTER TABLE public.public_form_invites DROP CONSTRAINT IF EXISTS public_form_invites_customer_id_fkey;
ALTER TABLE public.public_form_invites ADD CONSTRAINT public_form_invites_form_business_fkey
  FOREIGN KEY(form_id,business_id) REFERENCES public.public_forms(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.public_form_invites ADD CONSTRAINT public_form_invites_lead_business_fkey
  FOREIGN KEY(lead_id,business_id) REFERENCES public.leads(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.public_form_invites ADD CONSTRAINT public_form_invites_customer_business_fkey
  FOREIGN KEY(customer_id,business_id) REFERENCES public.customers(id,business_id) ON DELETE CASCADE;

ALTER TABLE public.public_form_submissions DROP CONSTRAINT IF EXISTS public_form_submissions_form_id_fkey;
ALTER TABLE public.public_form_submissions DROP CONSTRAINT IF EXISTS public_form_submissions_lead_id_fkey;
ALTER TABLE public.public_form_submissions DROP CONSTRAINT IF EXISTS public_form_submissions_customer_id_fkey;
ALTER TABLE public.public_form_submissions DROP CONSTRAINT IF EXISTS public_form_submissions_invite_id_fkey;
ALTER TABLE public.public_form_submissions ADD CONSTRAINT public_form_submissions_form_business_fkey
  FOREIGN KEY(form_id,business_id) REFERENCES public.public_forms(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.public_form_submissions ADD CONSTRAINT public_form_submissions_lead_business_fkey
  FOREIGN KEY(lead_id,business_id) REFERENCES public.leads(id,business_id) ON DELETE SET NULL;
ALTER TABLE public.public_form_submissions ADD CONSTRAINT public_form_submissions_customer_business_fkey
  FOREIGN KEY(customer_id,business_id) REFERENCES public.customers(id,business_id) ON DELETE SET NULL;
ALTER TABLE public.public_form_submissions ADD CONSTRAINT public_form_submissions_invite_business_fkey
  FOREIGN KEY(invite_id,business_id) REFERENCES public.public_form_invites(id,business_id) ON DELETE SET NULL;

ALTER TABLE public.onboarding_requests DROP CONSTRAINT IF EXISTS onboarding_requests_form_id_fkey;
ALTER TABLE public.onboarding_requests DROP CONSTRAINT IF EXISTS onboarding_requests_lead_id_fkey;
ALTER TABLE public.onboarding_requests DROP CONSTRAINT IF EXISTS onboarding_requests_customer_id_fkey;
ALTER TABLE public.onboarding_requests ADD CONSTRAINT onboarding_requests_form_business_fkey
  FOREIGN KEY(form_id,business_id) REFERENCES public.onboarding_forms(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.onboarding_requests ADD CONSTRAINT onboarding_requests_lead_business_fkey
  FOREIGN KEY(lead_id,business_id) REFERENCES public.leads(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.onboarding_requests ADD CONSTRAINT onboarding_requests_customer_business_fkey
  FOREIGN KEY(customer_id,business_id) REFERENCES public.customers(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.onboarding_responses DROP CONSTRAINT IF EXISTS onboarding_responses_request_id_fkey;
ALTER TABLE public.onboarding_responses DROP CONSTRAINT IF EXISTS onboarding_responses_form_id_fkey;
ALTER TABLE public.onboarding_responses DROP CONSTRAINT IF EXISTS onboarding_responses_lead_id_fkey;
ALTER TABLE public.onboarding_responses DROP CONSTRAINT IF EXISTS onboarding_responses_customer_id_fkey;
ALTER TABLE public.onboarding_responses ADD CONSTRAINT onboarding_responses_request_business_fkey
  FOREIGN KEY(request_id,business_id) REFERENCES public.onboarding_requests(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.onboarding_responses ADD CONSTRAINT onboarding_responses_form_business_fkey
  FOREIGN KEY(form_id,business_id) REFERENCES public.onboarding_forms(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.onboarding_responses ADD CONSTRAINT onboarding_responses_lead_business_fkey
  FOREIGN KEY(lead_id,business_id) REFERENCES public.leads(id,business_id) ON DELETE CASCADE;
ALTER TABLE public.onboarding_responses ADD CONSTRAINT onboarding_responses_customer_business_fkey
  FOREIGN KEY(customer_id,business_id) REFERENCES public.customers(id,business_id) ON DELETE CASCADE;

CREATE OR REPLACE FUNCTION public.guard_paid_customer_onboarding()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_request public.onboarding_requests%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='onboarding_requests' THEN
    IF NEW.lead_id IS NOT NULL OR NEW.customer_id IS NULL
       OR NOT EXISTS(SELECT 1 FROM public.onboarding_forms f WHERE f.id=NEW.form_id
         AND f.business_id=NEW.business_id AND f.status='active' AND f.purpose='customer_onboarding')
       OR NOT EXISTS(SELECT 1 FROM public.customers c WHERE c.id=NEW.customer_id
         AND c.business_id=NEW.business_id AND c.lifecycle_stage='client' AND c.first_payment_id IS NOT NULL) THEN
      RAISE EXCEPTION 'customer onboarding requires an active onboarding form and verified paid Customer'
        USING ERRCODE='42501';
    END IF;
  ELSE
    SELECT * INTO v_request FROM public.onboarding_requests r WHERE r.id=NEW.request_id
      AND r.business_id=NEW.business_id;
    IF NOT FOUND OR NEW.form_id<>v_request.form_id
       OR NEW.customer_id IS DISTINCT FROM v_request.customer_id
       OR NEW.lead_id IS DISTINCT FROM v_request.lead_id THEN
      RAISE EXCEPTION 'onboarding response must preserve request tenant and subject binding'
        USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS onboarding_requests_paid_customer_guard ON public.onboarding_requests;
CREATE TRIGGER onboarding_requests_paid_customer_guard BEFORE INSERT OR UPDATE OF business_id,form_id,customer_id,lead_id
  ON public.onboarding_requests FOR EACH ROW EXECUTE FUNCTION public.guard_paid_customer_onboarding();
DROP TRIGGER IF EXISTS onboarding_responses_binding_guard ON public.onboarding_responses;
CREATE TRIGGER onboarding_responses_binding_guard BEFORE INSERT OR UPDATE OF business_id,request_id,form_id,customer_id,lead_id
  ON public.onboarding_responses FOR EACH ROW EXECUTE FUNCTION public.guard_paid_customer_onboarding();

CREATE EXTENSION IF NOT EXISTS pgcrypto;
ALTER TABLE public.public_form_invites ADD COLUMN IF NOT EXISTS token_hash TEXT;
ALTER TABLE public.public_form_invites ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
UPDATE public.public_form_invites SET token_hash=encode(digest(token,'sha256'),'hex')
  WHERE token_hash IS NULL AND token IS NOT NULL;
ALTER TABLE public.public_form_invites DROP CONSTRAINT IF EXISTS public_form_invites_token_key;
ALTER TABLE public.public_form_invites ALTER COLUMN token DROP NOT NULL;
UPDATE public.public_form_invites SET token=NULL WHERE token IS NOT NULL;
ALTER TABLE public.public_form_invites ALTER COLUMN token_hash SET NOT NULL;
ALTER TABLE public.public_form_invites ADD CONSTRAINT public_form_invites_token_hash_check
  CHECK(token_hash~'^[0-9a-f]{64}$');
CREATE UNIQUE INDEX IF NOT EXISTS public_form_invites_token_hash_uidx ON public.public_form_invites(token_hash);
ALTER TABLE public.public_form_invites DROP CONSTRAINT IF EXISTS public_form_invites_subject_check;
ALTER TABLE public.public_form_invites ADD CONSTRAINT public_form_invites_subject_check
  CHECK((lead_id IS NOT NULL)<>(customer_id IS NOT NULL));
ALTER TABLE public.public_form_invites ADD CONSTRAINT public_form_invites_lifecycle_check
  CHECK(submitted_at IS NULL OR revoked_at IS NULL);

CREATE OR REPLACE FUNCTION public.guard_form_purpose_and_publication()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF ((TG_OP='INSERT' AND NEW.purpose<>'unclassified')
      OR (TG_OP='UPDATE' AND NEW.purpose IS DISTINCT FROM OLD.purpose))
     AND NOT (current_user='postgres' AND current_setting('app.form_classification',TRUE)='on')
     AND NOT (NEW.purpose='customer_onboarding' AND EXISTS(
       SELECT 1 FROM jsonb_array_elements(NEW.schema) f WHERE f->>'type' IN ('secure','vault'))) THEN
    RAISE EXCEPTION 'form purpose must use the owner/admin classification command' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='public_forms' AND NEW.status='published' AND NEW.purpose<>'qualification' THEN
    RAISE EXCEPTION 'only qualification forms may be published anonymously' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='onboarding_forms' AND NEW.status='active' AND NEW.purpose<>'customer_onboarding' THEN
    RAISE EXCEPTION 'active onboarding forms require customer_onboarding purpose' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS zz_public_forms_lifecycle_guard ON public.public_forms;
CREATE TRIGGER zz_public_forms_lifecycle_guard BEFORE INSERT OR UPDATE OF purpose,status,schema
  ON public.public_forms FOR EACH ROW EXECUTE FUNCTION public.guard_form_purpose_and_publication();
DROP TRIGGER IF EXISTS zz_onboarding_forms_lifecycle_guard ON public.onboarding_forms;
CREATE TRIGGER zz_onboarding_forms_lifecycle_guard BEFORE INSERT OR UPDATE OF purpose,status,schema
  ON public.onboarding_forms FOR EACH ROW EXECUTE FUNCTION public.guard_form_purpose_and_publication();

CREATE OR REPLACE FUNCTION public.classify_form_purpose(
  p_business_id UUID,p_form_kind TEXT,p_form_id UUID,p_purpose public.form_purpose,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_previous TEXT:=current_setting('app.form_classification',TRUE);
BEGIN
  IF NOT (
       (auth.role()<>'service_role' AND public.lifecycle_actor_can_write(p_business_id,p_actor_id,TRUE))
       OR (auth.role()='service_role' AND EXISTS(
         SELECT 1 FROM public.businesses b WHERE b.id=p_business_id AND b.user_id=p_actor_id
         UNION ALL SELECT 1 FROM public.business_members bm WHERE bm.business_id=p_business_id
           AND bm.user_id=p_actor_id AND bm.status='active' AND bm.role='admin'))
     ) OR p_purpose='unclassified' OR p_form_kind NOT IN ('public','onboarding') THEN
    RAISE EXCEPTION 'forbidden or invalid form classification' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('app.form_classification','on',TRUE);
  IF p_form_kind='public' THEN
    UPDATE public.public_forms SET purpose=p_purpose WHERE id=p_form_id AND business_id=p_business_id;
  ELSE
    UPDATE public.onboarding_forms SET purpose=p_purpose WHERE id=p_form_id AND business_id=p_business_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'form not found' USING ERRCODE='P0002'; END IF;
  PERFORM set_config('app.form_classification',COALESCE(v_previous,''),TRUE);
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.classify_form_purpose(UUID,TEXT,UUID,public.form_purpose,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.classify_form_purpose(UUID,TEXT,UUID,public.form_purpose,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_public_form_invite_mutation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF current_user<>'postgres' OR current_setting('app.form_invite_command',TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'form invitations must use trusted commands' USING ERRCODE='42501';
  END IF;
  RETURN COALESCE(NEW,OLD);
END;
$$;
DROP TRIGGER IF EXISTS public_form_invites_command_guard ON public.public_form_invites;
CREATE TRIGGER public_form_invites_command_guard BEFORE INSERT OR UPDATE OR DELETE
  ON public.public_form_invites FOR EACH ROW EXECUTE FUNCTION public.guard_public_form_invite_mutation();

CREATE OR REPLACE FUNCTION public.issue_public_form_invite(
  p_business_id UUID,p_form_id UUID,p_lead_id UUID,p_customer_id UUID,
  p_token_hash TEXT,p_expires_at TIMESTAMPTZ,p_actor_id UUID
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_form public.public_forms%ROWTYPE; v_id UUID;
  v_previous TEXT:=current_setting('app.form_invite_command',TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,FALSE) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
  END IF;
  IF (p_lead_id IS NOT NULL)=(p_customer_id IS NOT NULL)
     OR lower(p_token_hash)!~'^[0-9a-f]{64}$' OR p_expires_at<=NOW() THEN
    RAISE EXCEPTION 'invalid invitation' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_form FROM public.public_forms WHERE id=p_form_id AND business_id=p_business_id FOR SHARE;
  IF NOT FOUND OR v_form.status<>'published' OR v_form.purpose<>'qualification' THEN
    RAISE EXCEPTION 'invites require a published qualification form' USING ERRCODE='23514';
  END IF;
  IF p_lead_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.leads WHERE id=p_lead_id AND business_id=p_business_id) THEN
    RAISE EXCEPTION 'invite lead is outside this business' USING ERRCODE='23514';
  END IF;
  IF p_customer_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.customers WHERE id=p_customer_id AND business_id=p_business_id) THEN
    RAISE EXCEPTION 'invite account is outside this business' USING ERRCODE='23514';
  END IF;
  PERFORM set_config('app.form_invite_command','on',TRUE);
  INSERT INTO public.public_form_invites(
    business_id,form_id,lead_id,customer_id,token,token_hash,created_by,expires_at)
  VALUES(p_business_id,p_form_id,p_lead_id,p_customer_id,NULL,lower(p_token_hash),p_actor_id,p_expires_at)
  RETURNING id INTO v_id;
  PERFORM set_config('app.form_invite_command',COALESCE(v_previous,''),TRUE);
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_public_form_invite(UUID,UUID,UUID,UUID,TEXT,TIMESTAMPTZ,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_public_form_invite(UUID,UUID,UUID,UUID,TEXT,TIMESTAMPTZ,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.revoke_public_form_invite(
  p_business_id UUID,p_invite_id UUID,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_previous TEXT:=current_setting('app.form_invite_command',TRUE);
BEGIN
  IF NOT public.lifecycle_actor_can_write(p_business_id,p_actor_id,FALSE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  PERFORM set_config('app.form_invite_command','on',TRUE);
  UPDATE public.public_form_invites SET revoked_at=NOW() WHERE id=p_invite_id
    AND business_id=p_business_id AND submitted_at IS NULL AND revoked_at IS NULL;
  PERFORM set_config('app.form_invite_command',COALESCE(v_previous,''),TRUE);
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_public_form_invite(UUID,UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_public_form_invite(UUID,UUID,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.consume_public_form_invite(
  p_token_hash TEXT,p_form_id UUID,p_answers JSONB,p_meta JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE(submission_id UUID,business_id UUID,form_id UUID,lead_id UUID,customer_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_invite public.public_form_invites%ROWTYPE; v_submission UUID;
  v_previous TEXT:=current_setting('app.form_invite_command',TRUE);
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF lower(p_token_hash)!~'^[0-9a-f]{64}$' OR jsonb_typeof(p_answers)<>'object'
     OR jsonb_typeof(p_meta)<>'object' THEN RAISE EXCEPTION 'invalid submission' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_invite FROM public.public_form_invites i
    WHERE i.token_hash=lower(p_token_hash) AND i.form_id=p_form_id FOR UPDATE;
  IF NOT FOUND OR v_invite.expires_at<=NOW() OR v_invite.revoked_at IS NOT NULL
     OR v_invite.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invitation is invalid, expired, revoked or already used' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.public_forms f WHERE f.id=v_invite.form_id
      AND f.business_id=v_invite.business_id AND f.status='published' AND f.purpose='qualification') THEN
    RAISE EXCEPTION 'invitation form is no longer eligible' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.public_form_submissions(business_id,form_id,answers,lead_id,customer_id,invite_id,meta)
  VALUES(v_invite.business_id,v_invite.form_id,p_answers,v_invite.lead_id,v_invite.customer_id,v_invite.id,p_meta)
  RETURNING id INTO v_submission;
  PERFORM set_config('app.form_invite_command','on',TRUE);
  UPDATE public.public_form_invites SET submitted_at=NOW() WHERE id=v_invite.id;
  PERFORM set_config('app.form_invite_command',COALESCE(v_previous,''),TRUE);
  RETURN QUERY SELECT v_submission,v_invite.business_id,v_invite.form_id,v_invite.lead_id,v_invite.customer_id;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_public_form_invite(TEXT,UUID,JSONB,JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_public_form_invite(TEXT,UUID,JSONB,JSONB) TO service_role;

-- Viewers are read-only. Owner/admin/editor retain ordinary non-lifecycle
-- document edits; the triggers above still force sensitive transitions through
-- commands. Existing worker-specific SELECT policies remain intact.
DROP POLICY IF EXISTS customers_no_workers ON public.customers;
DROP POLICY IF EXISTS invoices_no_workers ON public.invoices;
DROP POLICY IF EXISTS quotes_no_workers ON public.quotes;
DROP POLICY IF EXISTS leads_no_workers ON public.leads;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers','invoices','quotes','leads'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_member_read ON public.%I',t,t);
    EXECUTE format($policy$
      CREATE POLICY %I_member_read ON public.%I FOR SELECT USING(
        (EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=business_id AND b.user_id=auth.uid())
         OR EXISTS(SELECT 1 FROM public.business_members bm WHERE bm.business_id=business_id
           AND bm.user_id=auth.uid() AND bm.status='active'))
        AND NOT public.is_business_worker(business_id))$policy$,t,t);
  END LOOP;
END $$;

DO $$
DECLARE t TEXT; op TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers','invoices','quotes','leads'] LOOP
    FOREACH op IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',t||'_writer_'||lower(op),t);
      IF op='INSERT' THEN
        EXECUTE format($policy$
          CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK(
            EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=business_id AND b.user_id=auth.uid())
            OR EXISTS(SELECT 1 FROM public.business_members bm WHERE bm.business_id=business_id
              AND bm.user_id=auth.uid() AND bm.status='active' AND bm.role IN ('admin','editor')))$policy$,
          t||'_writer_insert',t);
      ELSIF op='UPDATE' THEN
        EXECUTE format($policy$
          CREATE POLICY %I ON public.%I FOR UPDATE USING(
            EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=business_id AND b.user_id=auth.uid())
            OR EXISTS(SELECT 1 FROM public.business_members bm WHERE bm.business_id=business_id
              AND bm.user_id=auth.uid() AND bm.status='active' AND bm.role IN ('admin','editor')))
          WITH CHECK(
            EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=business_id AND b.user_id=auth.uid())
            OR EXISTS(SELECT 1 FROM public.business_members bm WHERE bm.business_id=business_id
              AND bm.user_id=auth.uid() AND bm.status='active' AND bm.role IN ('admin','editor')))$policy$,
          t||'_writer_update',t);
      ELSE
        EXECUTE format($policy$
          CREATE POLICY %I ON public.%I FOR DELETE USING(
            EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=business_id AND b.user_id=auth.uid())
            OR EXISTS(SELECT 1 FROM public.business_members bm WHERE bm.business_id=business_id
              AND bm.user_id=auth.uid() AND bm.status='active' AND bm.role IN ('admin','editor')))$policy$,
          t||'_writer_delete',t);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMENT ON FUNCTION public.create_lead_account(UUID,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT)
  IS 'Idempotently creates one open opportunity and one unpaid operational account shell.';
