-- Durable post-payment side effects. Lifecycle projection commits business
-- truth and these delivery intents in one transaction; workers deliver them
-- at-least-once using the stable effect_key as the provider idempotency key.

CREATE TABLE public.customer_lifecycle_effect_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL,
  effect_key TEXT NOT NULL,
  effect_type TEXT NOT NULL
    CHECK(effect_type IN ('payment_receipt','customer_webhook','invoice_webhook')),
  payment_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  invoice_id UUID NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','processing','retry','delivered','dead_letter')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  max_attempts INTEGER NOT NULL DEFAULT 8 CHECK(max_attempts BETWEEN 1 AND 20),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  worker_id TEXT,
  claim_token UUID,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,
  UNIQUE(business_id,effect_key),
  CONSTRAINT lifecycle_effect_payment_business_fkey
    FOREIGN KEY(payment_id,business_id) REFERENCES public.payments(id,business_id) ON DELETE RESTRICT,
  CONSTRAINT lifecycle_effect_customer_business_fkey
    FOREIGN KEY(customer_id,business_id) REFERENCES public.customers(id,business_id) ON DELETE RESTRICT,
  CONSTRAINT lifecycle_effect_invoice_business_fkey
    FOREIGN KEY(invoice_id,business_id) REFERENCES public.invoices(id,business_id) ON DELETE RESTRICT,
  CONSTRAINT lifecycle_effect_state_check CHECK(
    (status IN ('pending','retry') AND claimed_at IS NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL AND delivered_at IS NULL AND dead_lettered_at IS NULL)
    OR
    (status='processing' AND claimed_at IS NOT NULL AND lease_expires_at IS NOT NULL
      AND worker_id IS NOT NULL AND claim_token IS NOT NULL
      AND delivered_at IS NULL AND dead_lettered_at IS NULL)
    OR
    (status='delivered' AND delivered_at IS NOT NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL AND dead_lettered_at IS NULL)
    OR
    (status='dead_letter' AND dead_lettered_at IS NOT NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL AND delivered_at IS NULL)
  )
);
CREATE INDEX lifecycle_effect_ready_idx
  ON public.customer_lifecycle_effect_outbox(available_at,created_at,id)
  WHERE status IN ('pending','retry');
CREATE INDEX lifecycle_effect_expired_lease_idx
  ON public.customer_lifecycle_effect_outbox(lease_expires_at,id)
  WHERE status='processing';
CREATE INDEX lifecycle_effect_business_health_idx
  ON public.customer_lifecycle_effect_outbox(business_id,status,created_at);

ALTER TABLE public.customer_lifecycle_effect_outbox ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.customer_lifecycle_effect_outbox TO authenticated,service_role;
CREATE POLICY lifecycle_effect_outbox_read ON public.customer_lifecycle_effect_outbox
  FOR SELECT USING(business_id IN(
    SELECT id FROM public.businesses WHERE user_id=auth.uid()
    UNION
    SELECT business_id FROM public.business_members
      WHERE user_id=auth.uid() AND status='active' AND role='admin'
  ));

CREATE OR REPLACE FUNCTION public.guard_customer_lifecycle_effect_outbox()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF current_user<>'postgres'
       OR current_setting('app.lifecycle_effect_enqueue',TRUE) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'lifecycle effects must be transactionally enqueued by projection' USING ERRCODE='42501';
    END IF;
  ELSIF TG_OP='UPDATE' THEN
    IF current_user<>'postgres'
       OR current_setting('app.lifecycle_effect_dispatch',TRUE) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'lifecycle effects must use dispatcher commands' USING ERRCODE='42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'lifecycle effect history cannot be deleted' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER lifecycle_effect_outbox_command_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.customer_lifecycle_effect_outbox
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_lifecycle_effect_outbox();

CREATE OR REPLACE FUNCTION public.enqueue_customer_lifecycle_payment_effects(
  p_business_id UUID,p_payment_id UUID
)
RETURNS INTEGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_inserted INTEGER; v_previous TEXT:=current_setting('app.lifecycle_effect_enqueue',TRUE);
BEGIN
  IF current_user<>'postgres' THEN RAISE EXCEPTION 'projector only' USING ERRCODE='42501'; END IF;
  PERFORM set_config('app.lifecycle_effect_enqueue','on',TRUE);
  WITH evidence AS(
    SELECT p.business_id,p.id AS payment_id,p.customer_id,p.invoice_id,p.lead_id,
      p.amount,p.currency,p.effective_at,p.method,p.evidence_kind,p.evidence_key,p.provider,
      i.number AS invoice_number,i.status AS invoice_status,i.total AS invoice_total,
      i.amount_paid,c.name AS customer_name,c.email AS customer_email
    FROM public.payments p
    JOIN public.invoices i ON i.id=p.invoice_id AND i.business_id=p.business_id
    JOIN public.customers c ON c.id=p.customer_id AND c.business_id=p.business_id
    WHERE p.id=p_payment_id AND p.business_id=p_business_id AND p.evidence_status='committed'
  ), effects AS(
    SELECT e.*,'payment_receipt'::TEXT AS effect_type,'payment.receipt'::TEXT AS event_name
      FROM evidence e WHERE e.evidence_kind='payment'
    UNION ALL
    SELECT e.*,'customer_webhook','customer.updated' FROM evidence e
    UNION ALL
    SELECT e.*,'invoice_webhook','invoice.updated' FROM evidence e
  )
  INSERT INTO public.customer_lifecycle_effect_outbox(
    business_id,effect_key,effect_type,payment_id,customer_id,invoice_id,payload)
  SELECT business_id,effect_type||':'||payment_id,effect_type,payment_id,customer_id,invoice_id,
    jsonb_build_object(
      'schema_version',1,'event',event_name,'business_id',business_id,
      'payment_id',payment_id,'customer_id',customer_id,'invoice_id',invoice_id,'lead_id',lead_id,
      'payment',jsonb_build_object('amount',amount,'currency',currency,'effective_at',effective_at,
        'method',method,'evidence_kind',evidence_kind,'evidence_key',evidence_key,'provider',provider),
      'invoice',jsonb_build_object('number',invoice_number,'status',invoice_status,
        'total',invoice_total,'amount_paid',amount_paid),
      'customer',jsonb_build_object('name',customer_name,'email',customer_email))
  FROM effects
  ON CONFLICT(business_id,effect_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  PERFORM set_config('app.lifecycle_effect_enqueue',COALESCE(v_previous,''),TRUE);
  RETURN v_inserted;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_customer_lifecycle_payment_effects(UUID,UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.queue_customer_lifecycle_effects_after_projection()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.status='projected' AND OLD.status IS DISTINCT FROM 'projected' THEN
    PERFORM public.enqueue_customer_lifecycle_payment_effects(NEW.business_id,NEW.payment_id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER customer_projection_queue_delivery_effects
  AFTER UPDATE OF status ON public.customer_lifecycle_projection_outbox
  FOR EACH ROW EXECUTE FUNCTION public.queue_customer_lifecycle_effects_after_projection();

-- Pre-outbox projections may already have sent best-effort notifications. Do
-- not replay historical receipts or webhooks and risk duplicate customer mail;
-- preserve that uncertainty for explicit review instead.
INSERT INTO public.lifecycle_review_queue(business_id,review_type,effect_key,customer_id,details)
SELECT o.business_id,'legacy_payment_effect_delivery_unknown','legacy-payment-effects:'||o.payment_id,
  p.customer_id,jsonb_build_object('payment_id',o.payment_id,'invoice_id',p.invoice_id,
    'projected_at',o.projected_at,'action','review_before_replay')
FROM public.customer_lifecycle_projection_outbox o
JOIN public.payments p ON p.id=o.payment_id AND p.business_id=o.business_id
WHERE o.status='projected'
ON CONFLICT(business_id,effect_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.claim_customer_lifecycle_effects(
  p_worker_id TEXT,p_limit INTEGER DEFAULT 10,p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.customer_lifecycle_effect_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_worker_id,'')),'') IS NULL OR p_limit<1 OR p_limit>100
     OR p_lease_seconds<5 OR p_lease_seconds>300 THEN
    RAISE EXCEPTION 'invalid effect claim bounds' USING ERRCODE='22023';
  END IF;
  PERFORM set_config('app.lifecycle_effect_dispatch','on',TRUE);
  WITH exhausted AS(
    SELECT o.id FROM public.customer_lifecycle_effect_outbox o
    WHERE o.status='processing' AND o.lease_expires_at<NOW() AND o.attempt_count>=o.max_attempts
    ORDER BY o.lease_expires_at,o.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  )
  UPDATE public.customer_lifecycle_effect_outbox o SET status='dead_letter',
    dead_lettered_at=NOW(),updated_at=NOW(),lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
    last_error=COALESCE(last_error,'lease expired after maximum attempts')
  FROM exhausted x WHERE o.id=x.id;
  RETURN QUERY
  WITH candidates AS(
    SELECT o.id FROM public.customer_lifecycle_effect_outbox o
    WHERE ((o.status IN ('pending','retry') AND o.available_at<=NOW())
       OR (o.status='processing' AND o.lease_expires_at<NOW()))
      AND o.attempt_count<o.max_attempts
    ORDER BY o.available_at,o.created_at,o.id
    FOR UPDATE SKIP LOCKED LIMIT p_limit
  )
  UPDATE public.customer_lifecycle_effect_outbox o SET status='processing',
    attempt_count=o.attempt_count+1,claimed_at=NOW(),
    lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds),worker_id=btrim(p_worker_id),
    claim_token=gen_random_uuid(),last_error=NULL,updated_at=NOW()
  FROM candidates c WHERE o.id=c.id RETURNING o.*;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_lifecycle_effects(TEXT,INTEGER,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_customer_lifecycle_effects(TEXT,INTEGER,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_customer_lifecycle_effect(
  p_effect_id UUID,p_worker_id TEXT,p_claim_token UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  PERFORM set_config('app.lifecycle_effect_dispatch','on',TRUE);
  UPDATE public.customer_lifecycle_effect_outbox SET status='delivered',delivered_at=NOW(),
    updated_at=NOW(),lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,last_error=NULL
  WHERE id=p_effect_id AND status='processing' AND worker_id=btrim(p_worker_id)
    AND claim_token=p_claim_token AND lease_expires_at>=NOW();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_customer_lifecycle_effect(UUID,TEXT,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_customer_lifecycle_effect(UUID,TEXT,UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_customer_lifecycle_effect(
  p_effect_id UUID,p_worker_id TEXT,p_claim_token UUID,p_error TEXT,
  p_retry_after_seconds INTEGER DEFAULT NULL
)
RETURNS TABLE(status TEXT,next_available_at TIMESTAMPTZ,attempt_count INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_row public.customer_lifecycle_effect_outbox%ROWTYPE; v_delay INTEGER;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_error,'')),'') IS NULL
     OR (p_retry_after_seconds IS NOT NULL AND (p_retry_after_seconds<5 OR p_retry_after_seconds>86400)) THEN
    RAISE EXCEPTION 'invalid effect failure details' USING ERRCODE='22023';
  END IF;
  SELECT o.* INTO v_row FROM public.customer_lifecycle_effect_outbox o
    WHERE o.id=p_effect_id AND o.status='processing' AND o.worker_id=btrim(p_worker_id)
      AND o.claim_token=p_claim_token AND o.lease_expires_at>=NOW() FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.lifecycle_effect_dispatch','on',TRUE);
  IF v_row.attempt_count>=v_row.max_attempts THEN
    UPDATE public.customer_lifecycle_effect_outbox o SET status='dead_letter',
      dead_lettered_at=NOW(),updated_at=NOW(),lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
      last_error=left(btrim(p_error),2000) WHERE o.id=p_effect_id RETURNING o.* INTO v_row;
  ELSE
    v_delay:=COALESCE(p_retry_after_seconds,
      LEAST(3600,15*power(2,LEAST(v_row.attempt_count-1,8))::INTEGER));
    UPDATE public.customer_lifecycle_effect_outbox o SET status='retry',
      available_at=NOW()+make_interval(secs=>v_delay),updated_at=NOW(),
      claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
      last_error=left(btrim(p_error),2000) WHERE o.id=p_effect_id RETURNING o.* INTO v_row;
  END IF;
  RETURN QUERY SELECT v_row.status,v_row.available_at,v_row.attempt_count;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_customer_lifecycle_effect(UUID,TEXT,UUID,TEXT,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_customer_lifecycle_effect(UUID,TEXT,UUID,TEXT,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.retry_dead_letter_customer_lifecycle_effect(p_effect_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  PERFORM set_config('app.lifecycle_effect_dispatch','on',TRUE);
  UPDATE public.customer_lifecycle_effect_outbox SET status='pending',attempt_count=0,
    available_at=NOW(),claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
    last_error=NULL,dead_lettered_at=NULL,updated_at=NOW()
  WHERE id=p_effect_id AND status='dead_letter';
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.retry_dead_letter_customer_lifecycle_effect(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.retry_dead_letter_customer_lifecycle_effect(UUID) TO service_role;

-- One durable singleton distinguishes an idle, healthy queue from a scheduler
-- that has stopped invoking the dispatcher. Run tokens fence overlapping or
-- stale completion calls in the same way that effect claim tokens do.
CREATE TABLE public.customer_lifecycle_effect_worker_status (
  worker_name TEXT PRIMARY KEY CHECK(worker_name='effect_dispatcher'),
  current_run_token UUID,
  current_worker_id TEXT,
  current_started_at TIMESTAMPTZ,
  last_started_at TIMESTAMPTZ,
  last_completed_at TIMESTAMPTZ,
  last_failed_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lifecycle_effect_worker_current_check CHECK(
    (current_run_token IS NULL AND current_worker_id IS NULL AND current_started_at IS NULL)
    OR
    (current_run_token IS NOT NULL AND current_worker_id IS NOT NULL AND current_started_at IS NOT NULL)
  )
);
INSERT INTO public.customer_lifecycle_effect_worker_status(worker_name)
VALUES('effect_dispatcher');
REVOKE ALL ON public.customer_lifecycle_effect_worker_status FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.customer_lifecycle_effect_worker_status TO service_role;

CREATE OR REPLACE FUNCTION public.begin_customer_lifecycle_effect_run(p_worker_id TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_token UUID:=gen_random_uuid();
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_worker_id,'')),'') IS NULL THEN
    RAISE EXCEPTION 'worker id is required' USING ERRCODE='22023';
  END IF;
  UPDATE public.customer_lifecycle_effect_worker_status SET
    current_run_token=v_token,current_worker_id=btrim(p_worker_id),current_started_at=NOW(),
    last_started_at=NOW(),updated_at=NOW()
  WHERE worker_name='effect_dispatcher'
    AND (current_run_token IS NULL OR current_started_at<NOW()-interval '15 minutes');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'effect dispatcher run already active' USING ERRCODE='55000';
  END IF;
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_customer_lifecycle_effect_run(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.begin_customer_lifecycle_effect_run(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.finish_customer_lifecycle_effect_run(
  p_worker_id TEXT,p_run_token UUID,p_error TEXT DEFAULT NULL
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  UPDATE public.customer_lifecycle_effect_worker_status SET
    last_completed_at=CASE WHEN NULLIF(btrim(COALESCE(p_error,'')),'') IS NULL THEN NOW() ELSE last_completed_at END,
    last_failed_at=CASE WHEN NULLIF(btrim(COALESCE(p_error,'')),'') IS NOT NULL THEN NOW() ELSE last_failed_at END,
    last_error=CASE WHEN NULLIF(btrim(COALESCE(p_error,'')),'') IS NULL THEN NULL ELSE left(btrim(p_error),2000) END,
    current_run_token=NULL,current_worker_id=NULL,current_started_at=NULL,updated_at=NOW()
  WHERE worker_name='effect_dispatcher' AND current_worker_id=btrim(p_worker_id)
    AND current_run_token=p_run_token;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_customer_lifecycle_effect_run(TEXT,UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finish_customer_lifecycle_effect_run(TEXT,UUID,TEXT) TO service_role;

CREATE VIEW public.customer_lifecycle_effect_health WITH (security_invoker=TRUE) AS
SELECT b.id AS business_id,
  e.ready_count,e.processing_count,e.dead_letter_count,e.expired_lease_count,
  e.oldest_outstanding_at,e.lag_seconds,e.last_delivered_at,e.last_dead_lettered_at,
  p.projection_backlog_count,p.projection_expired_lease_count,p.oldest_unprojected_at,
  p.projection_lag_seconds,
  w.last_started_at AS last_worker_started_at,w.last_completed_at AS last_worker_completed_at,
  w.last_failed_at AS last_worker_failed_at,(w.current_run_token IS NOT NULL) AS worker_running,
  w.last_error AS worker_last_error,
  COALESCE(w.last_started_at<NOW()-interval '15 minutes',TRUE) AS scheduler_missed_run,
  COALESCE(w.last_started_at<NOW()-interval '15 minutes',TRUE)
    OR COALESCE(e.oldest_outstanding_at<NOW()-interval '15 minutes'
      OR p.oldest_unprojected_at<NOW()-interval '15 minutes',FALSE) AS missed_run,
  CASE
    WHEN e.dead_letter_count>0 THEN 'dead_letter'
    WHEN e.expired_lease_count>0 OR p.projection_expired_lease_count>0 THEN 'expired_lease'
    WHEN COALESCE(w.last_started_at<NOW()-interval '15 minutes',TRUE)
      OR e.oldest_outstanding_at<NOW()-interval '15 minutes'
      OR p.oldest_unprojected_at<NOW()-interval '15 minutes' THEN 'missed_run'
    WHEN e.ready_count+e.processing_count>0 OR p.projection_backlog_count>0 THEN 'backlog'
    ELSE 'healthy'
  END AS health_status
FROM public.businesses b
CROSS JOIN public.customer_lifecycle_effect_worker_status w
LEFT JOIN LATERAL(
  SELECT
    count(*) FILTER(WHERE o.status IN ('pending','retry'))::INTEGER AS ready_count,
    count(*) FILTER(WHERE o.status='processing')::INTEGER AS processing_count,
    count(*) FILTER(WHERE o.status='dead_letter')::INTEGER AS dead_letter_count,
    count(*) FILTER(WHERE o.status='processing' AND o.lease_expires_at<NOW())::INTEGER AS expired_lease_count,
    min(o.created_at) FILTER(WHERE o.status IN ('pending','retry','processing')) AS oldest_outstanding_at,
    COALESCE(EXTRACT(EPOCH FROM NOW()-min(o.created_at)
      FILTER(WHERE o.status IN ('pending','retry','processing'))),0)::BIGINT AS lag_seconds,
    max(o.delivered_at) AS last_delivered_at,max(o.dead_lettered_at) AS last_dead_lettered_at
  FROM public.customer_lifecycle_effect_outbox o WHERE o.business_id=b.id
) e ON TRUE
LEFT JOIN LATERAL(
  SELECT
    count(*) FILTER(WHERE p.status IN ('pending','failed'))::INTEGER AS projection_backlog_count,
    count(*) FILTER(WHERE p.status='processing' AND p.lease_expires_at<NOW())::INTEGER AS projection_expired_lease_count,
    min(p.created_at) FILTER(WHERE p.status IN ('pending','failed','processing')) AS oldest_unprojected_at,
    COALESCE(EXTRACT(EPOCH FROM NOW()-min(p.created_at)
      FILTER(WHERE p.status IN ('pending','failed','processing'))),0)::BIGINT AS projection_lag_seconds
  FROM public.customer_lifecycle_projection_outbox p WHERE p.business_id=b.id
) p ON TRUE
WHERE auth.role()='service_role' OR b.id IN(
  SELECT id FROM public.businesses WHERE user_id=auth.uid()
  UNION
  SELECT business_id FROM public.business_members
    WHERE user_id=auth.uid() AND status='active' AND role='admin'
);
GRANT SELECT ON public.customer_lifecycle_effect_health TO authenticated,service_role;

COMMENT ON TABLE public.customer_lifecycle_effect_outbox IS
  'Durable post-payment delivery intents. effect_key is the downstream idempotency key; delivered means the adapter acknowledged delivery.';
