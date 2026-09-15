-- Close the remaining payment delivery and rollout-operations gates without
-- changing any live cohort. All rollout controls default closed and are
-- writable only through service-role commands.

ALTER TABLE public.customer_lifecycle_effect_outbox
  DROP CONSTRAINT customer_lifecycle_effect_outbox_effect_type_check;
ALTER TABLE public.customer_lifecycle_effect_outbox
  ADD CONSTRAINT customer_lifecycle_effect_outbox_effect_type_check
  CHECK(effect_type IN ('payment_receipt','payment_webhook','customer_webhook','invoice_webhook'))
  NOT VALID;
ALTER TABLE public.customer_lifecycle_effect_outbox
  VALIDATE CONSTRAINT customer_lifecycle_effect_outbox_effect_type_check;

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
    SELECT e.*,'payment_webhook','payment.received' FROM evidence e WHERE e.evidence_kind='payment'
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

-- Webhook responses are untrusted and may contain secrets or internal data.
-- Erase legacy response/error bodies and accept only a small diagnostic
-- vocabulary for future delivery rows.
UPDATE public.webhook_deliveries SET response_body=NULL,
  error=CASE
    WHEN error IS NULL THEN NULL
    WHEN status_code BETWEEN 100 AND 599 THEN 'Webhook endpoint returned HTTP '||status_code
    ELSE 'Webhook delivery failed'
  END
WHERE response_body IS NOT NULL OR error IS NOT NULL;

CREATE OR REPLACE FUNCTION public.sanitize_webhook_delivery_diagnostics()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.response_body IS NOT NULL THEN
    RAISE EXCEPTION 'webhook response bodies cannot be persisted' USING ERRCODE='23514';
  END IF;
  IF NEW.error IS NOT NULL AND NEW.error !~
    '^(Webhook endpoint returned HTTP [1-5][0-9]{2}|Webhook destination was rejected by policy|Webhook redirect refused|Webhook delivery failed)$' THEN
    NEW.error:='Webhook delivery failed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER webhook_deliveries_sanitize_diagnostics
  BEFORE INSERT OR UPDATE OF response_body,error,status_code ON public.webhook_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.sanitize_webhook_delivery_diagnostics();
ALTER TABLE public.webhook_deliveries
  ADD CONSTRAINT webhook_deliveries_no_response_body_check CHECK(response_body IS NULL) NOT VALID;
ALTER TABLE public.webhook_deliveries VALIDATE CONSTRAINT webhook_deliveries_no_response_body_check;
ALTER TABLE public.webhook_deliveries
  ADD CONSTRAINT webhook_deliveries_safe_error_check CHECK(error IS NULL OR error ~
    '^(Webhook endpoint returned HTTP [1-5][0-9]{2}|Webhook destination was rejected by policy|Webhook redirect refused|Webhook delivery failed)$') NOT VALID;
ALTER TABLE public.webhook_deliveries VALIDATE CONSTRAINT webhook_deliveries_safe_error_check;

-- Signed operational thresholds for the one-minute worker schedule.
DROP VIEW public.customer_lifecycle_effect_health;
CREATE VIEW public.customer_lifecycle_effect_health WITH (security_invoker=TRUE) AS
SELECT b.id AS business_id,
  e.ready_count,e.processing_count,e.dead_letter_count,e.expired_lease_count,
  e.stale_expired_lease_count,e.oldest_outstanding_at,e.lag_seconds,
  e.last_delivered_at,e.last_dead_lettered_at,
  p.projection_backlog_count,p.projection_expired_lease_count,
  p.projection_stale_expired_lease_count,p.oldest_unprojected_at,p.projection_lag_seconds,
  w.last_started_at AS last_worker_started_at,w.last_completed_at AS last_worker_completed_at,
  w.last_failed_at AS last_worker_failed_at,(w.current_run_token IS NOT NULL) AS worker_running,
  w.last_error AS worker_last_error,
  CASE WHEN w.current_run_token IS NOT NULL AND w.current_started_at>=NOW()-interval '3 minutes'
    THEN FALSE ELSE COALESCE(w.last_completed_at<NOW()-interval '3 minutes',TRUE) END AS scheduler_missed_run,
  COALESCE(e.oldest_outstanding_at<NOW()-interval '3 minutes'
    OR p.oldest_unprojected_at<NOW()-interval '3 minutes',FALSE) AS backlog_breach,
  (e.stale_expired_lease_count+p.projection_stale_expired_lease_count>0) AS lease_breach,
  (CASE WHEN w.current_run_token IS NOT NULL AND w.current_started_at>=NOW()-interval '3 minutes'
    THEN FALSE ELSE COALESCE(w.last_completed_at<NOW()-interval '3 minutes',TRUE) END)
    OR COALESCE(e.oldest_outstanding_at<NOW()-interval '3 minutes'
      OR p.oldest_unprojected_at<NOW()-interval '3 minutes',FALSE)
    OR e.stale_expired_lease_count+p.projection_stale_expired_lease_count>0 AS missed_run,
  CASE
    WHEN e.dead_letter_count>0 THEN 'dead_letter'
    WHEN e.stale_expired_lease_count+p.projection_stale_expired_lease_count>0 THEN 'expired_lease'
    WHEN CASE WHEN w.current_run_token IS NOT NULL AND w.current_started_at>=NOW()-interval '3 minutes'
      THEN FALSE ELSE COALESCE(w.last_completed_at<NOW()-interval '3 minutes',TRUE) END THEN 'missed_run'
    WHEN e.oldest_outstanding_at<NOW()-interval '3 minutes'
      OR p.oldest_unprojected_at<NOW()-interval '3 minutes' THEN 'backlog'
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
    count(*) FILTER(WHERE o.status='processing' AND o.lease_expires_at<NOW()-interval '5 minutes')::INTEGER AS stale_expired_lease_count,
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
    count(*) FILTER(WHERE p.status='processing' AND p.lease_expires_at<NOW()-interval '5 minutes')::INTEGER AS projection_stale_expired_lease_count,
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

CREATE TABLE public.customer_lifecycle_rollout_control (
  rollout_name TEXT PRIMARY KEY CHECK(rollout_name='payment_lifecycle'),
  version BIGINT NOT NULL DEFAULT 0 CHECK(version>=0),
  cohort_target INTEGER NOT NULL DEFAULT 0 CHECK(cohort_target>=0),
  ordered_business_ids UUID[] NOT NULL DEFAULT '{}',
  writer_cutover_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  read_cutover_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  auto_paused BOOLEAN NOT NULL DEFAULT FALSE,
  pause_reason TEXT,
  paused_at TIMESTAMPTZ,
  acceptance_p95_ms NUMERIC,
  acceptance_p99_ms NUMERIC,
  projection_p95_ms NUMERIC,
  projection_p99_ms NUMERIC,
  projection_within_10s_pct NUMERIC,
  rolling_error_pct NUMERIC,
  rolling_sample_count INTEGER NOT NULL DEFAULT 0,
  acceptance_p99_breach_started_at TIMESTAMPTZ,
  last_evaluated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  update_reason TEXT NOT NULL DEFAULT 'initially closed',
  CHECK((NOT auto_paused) OR (NOT writer_cutover_enabled AND NOT read_cutover_enabled)),
  CHECK((pause_reason IS NULL AND paused_at IS NULL) OR (pause_reason IS NOT NULL AND paused_at IS NOT NULL))
);
INSERT INTO public.customer_lifecycle_rollout_control(rollout_name) VALUES('payment_lifecycle');
ALTER TABLE public.customer_lifecycle_rollout_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_lifecycle_rollout_control FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.customer_lifecycle_rollout_control TO service_role;

CREATE TABLE public.customer_lifecycle_rollout_observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_key UUID NOT NULL UNIQUE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  acceptance_ms INTEGER NOT NULL CHECK(acceptance_ms BETWEEN 0 AND 3600000),
  projection_ms INTEGER CHECK(projection_ms BETWEEN 0 AND 3600000),
  succeeded BOOLEAN NOT NULL,
  mismatch_kind TEXT,
  is_organic BOOLEAN NOT NULL DEFAULT TRUE,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(succeeded OR mismatch_kind IS NOT NULL),
  CHECK(mismatch_kind IS NULL OR length(btrim(mismatch_kind)) BETWEEN 1 AND 200)
);
CREATE INDEX lifecycle_rollout_observation_window_idx
  ON public.customer_lifecycle_rollout_observations(occurred_at DESC);
ALTER TABLE public.customer_lifecycle_rollout_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_lifecycle_rollout_observations FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.customer_lifecycle_rollout_observations TO service_role;

CREATE TABLE public.customer_lifecycle_ops_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_key TEXT NOT NULL UNIQUE,
  severity TEXT NOT NULL CHECK(severity IN ('warning','critical')),
  alert_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','retry','delivered','dead_letter')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  max_attempts INTEGER NOT NULL DEFAULT 8 CHECK(max_attempts BETWEEN 1 AND 20),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  worker_id TEXT,
  claim_token UUID,
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(
    (status IN ('pending','retry') AND worker_id IS NULL AND claim_token IS NULL AND lease_expires_at IS NULL AND delivered_at IS NULL AND dead_lettered_at IS NULL)
    OR (status='processing' AND worker_id IS NOT NULL AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND delivered_at IS NULL AND dead_lettered_at IS NULL)
    OR (status='delivered' AND worker_id IS NULL AND claim_token IS NULL AND lease_expires_at IS NULL AND delivered_at IS NOT NULL AND dead_lettered_at IS NULL)
    OR (status='dead_letter' AND worker_id IS NULL AND claim_token IS NULL AND lease_expires_at IS NULL AND delivered_at IS NULL AND dead_lettered_at IS NOT NULL)
  )
);
CREATE INDEX lifecycle_ops_alert_ready_idx ON public.customer_lifecycle_ops_alerts(available_at,created_at,id)
  WHERE status IN ('pending','retry');
ALTER TABLE public.customer_lifecycle_ops_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_lifecycle_ops_alerts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.customer_lifecycle_ops_alerts TO service_role;

CREATE OR REPLACE FUNCTION public.set_customer_lifecycle_rollout(
  p_expected_version BIGINT,p_cohort_target INTEGER,p_writer_cutover_enabled BOOLEAN,
  p_read_cutover_enabled BOOLEAN,p_ordered_business_ids UUID[],p_reason TEXT
)
RETURNS SETOF public.customer_lifecycle_rollout_control
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_count INTEGER; v_unique INTEGER; v_missing INTEGER; v_current public.customer_lifecycle_rollout_control%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF p_expected_version IS NULL OR p_cohort_target IS NULL OR p_cohort_target<0
     OR p_ordered_business_ids IS NULL OR NULLIF(btrim(COALESCE(p_reason,'')),'') IS NULL THEN
    RAISE EXCEPTION 'invalid rollout configuration' USING ERRCODE='22023';
  END IF;
  SELECT count(*)::INTEGER,count(DISTINCT x)::INTEGER INTO v_count,v_unique
    FROM unnest(p_ordered_business_ids) x;
  SELECT count(*)::INTEGER INTO v_missing FROM unnest(p_ordered_business_ids) x
    LEFT JOIN public.businesses b ON b.id=x WHERE b.id IS NULL;
  IF v_count<>v_unique OR v_missing>0 OR p_cohort_target>v_count
     OR (p_cohort_target NOT IN (0,1,2,5) AND p_cohort_target<>v_count) THEN
    RAISE EXCEPTION 'invalid integer cohort manifest or target' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_current FROM public.customer_lifecycle_rollout_control
    WHERE rollout_name='payment_lifecycle' FOR UPDATE;
  IF v_current.version<>p_expected_version THEN RAISE EXCEPTION 'stale rollout version' USING ERRCODE='40001'; END IF;
  IF v_current.auto_paused AND (p_writer_cutover_enabled OR p_read_cutover_enabled) THEN
    RAISE EXCEPTION 'rollout is auto-paused' USING ERRCODE='55000';
  END IF;
  RETURN QUERY UPDATE public.customer_lifecycle_rollout_control SET
    version=version+1,cohort_target=p_cohort_target,ordered_business_ids=p_ordered_business_ids,
    writer_cutover_enabled=p_writer_cutover_enabled,read_cutover_enabled=p_read_cutover_enabled,
    update_reason=left(btrim(p_reason),500),updated_at=NOW()
  WHERE rollout_name='payment_lifecycle' RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.set_customer_lifecycle_rollout(BIGINT,INTEGER,BOOLEAN,BOOLEAN,UUID[],TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_customer_lifecycle_rollout(BIGINT,INTEGER,BOOLEAN,BOOLEAN,UUID[],TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.resume_customer_lifecycle_rollout(p_expected_version BIGINT,p_reason TEXT)
RETURNS SETOF public.customer_lifecycle_rollout_control
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'reason required' USING ERRCODE='22023'; END IF;
  RETURN QUERY UPDATE public.customer_lifecycle_rollout_control SET version=version+1,
    auto_paused=FALSE,pause_reason=NULL,paused_at=NULL,update_reason=left(btrim(p_reason),500),updated_at=NOW()
  WHERE rollout_name='payment_lifecycle' AND version=p_expected_version AND auto_paused RETURNING *;
  IF NOT FOUND THEN RAISE EXCEPTION 'stale version or rollout not paused' USING ERRCODE='40001'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.resume_customer_lifecycle_rollout(BIGINT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resume_customer_lifecycle_rollout(BIGINT,TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.get_customer_lifecycle_rollout_business(p_business_id UUID)
RETURNS TABLE(version BIGINT,cohort_rank INTEGER,in_cohort BOOLEAN,writer_enabled BOOLEAN,read_enabled BOOLEAN,auto_paused BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT c.version,u.ordinality::INTEGER,
    COALESCE(u.ordinality<=c.cohort_target,FALSE),
    COALESCE(u.ordinality<=c.cohort_target,FALSE) AND c.writer_cutover_enabled AND NOT c.auto_paused,
    COALESCE(u.ordinality<=c.cohort_target,FALSE) AND c.read_cutover_enabled AND NOT c.auto_paused,
    c.auto_paused
  FROM public.customer_lifecycle_rollout_control c
  LEFT JOIN LATERAL unnest(c.ordered_business_ids) WITH ORDINALITY u(business_id,ordinality)
    ON u.business_id=p_business_id
  WHERE c.rollout_name='payment_lifecycle';
END;
$$;
REVOKE ALL ON FUNCTION public.get_customer_lifecycle_rollout_business(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_customer_lifecycle_rollout_business(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_customer_lifecycle_projection(
  p_worker_id TEXT,p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.customer_lifecycle_projection_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_row public.customer_lifecycle_projection_outbox%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(p_worker_id),'') IS NULL OR p_lease_seconds<5 OR p_lease_seconds>300 THEN
    RAISE EXCEPTION 'invalid worker lease' USING ERRCODE='22023';
  END IF;
  SELECT o.* INTO v_row FROM public.customer_lifecycle_projection_outbox o
  JOIN public.customer_lifecycle_rollout_control c ON c.rollout_name='payment_lifecycle'
    AND c.writer_cutover_enabled AND NOT c.auto_paused
  JOIN LATERAL unnest(c.ordered_business_ids) WITH ORDINALITY u(business_id,ordinality)
    ON u.business_id=o.business_id AND u.ordinality<=c.cohort_target
  WHERE o.status IN ('pending','failed') OR (o.status='processing' AND o.lease_expires_at<NOW())
  ORDER BY o.created_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.customer_lifecycle_projection_outbox SET status='processing',
    attempt_count=attempt_count+1,claimed_at=NOW(),
    lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds),worker_id=p_worker_id,last_error=NULL
  WHERE id=v_row.id RETURNING * INTO v_row;
  RETURN NEXT v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_lifecycle_projection(TEXT,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_customer_lifecycle_projection(TEXT,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_customer_lifecycle_projection_rollout()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.status='projected' AND OLD.status IS DISTINCT FROM 'projected' AND NOT EXISTS(
    SELECT 1 FROM public.customer_lifecycle_rollout_control c
    JOIN LATERAL unnest(c.ordered_business_ids) WITH ORDINALITY u(business_id,ordinality)
      ON u.business_id=NEW.business_id AND u.ordinality<=c.cohort_target
    WHERE c.rollout_name='payment_lifecycle' AND c.writer_cutover_enabled AND NOT c.auto_paused
  ) THEN
    RAISE EXCEPTION 'lifecycle projection is disabled for this business' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER customer_projection_rollout_guard
  BEFORE UPDATE OF status ON public.customer_lifecycle_projection_outbox
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_lifecycle_projection_rollout();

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
    JOIN public.customer_lifecycle_rollout_control c ON c.rollout_name='payment_lifecycle'
      AND c.writer_cutover_enabled AND NOT c.auto_paused
    JOIN LATERAL unnest(c.ordered_business_ids) WITH ORDINALITY u(business_id,ordinality)
      ON u.business_id=o.business_id AND u.ordinality<=c.cohort_target
    WHERE ((o.status IN ('pending','retry') AND o.available_at<=NOW())
       OR (o.status='processing' AND o.lease_expires_at<NOW())) AND o.attempt_count<o.max_attempts
    ORDER BY o.available_at,o.created_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT p_limit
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

CREATE OR REPLACE FUNCTION public.record_customer_lifecycle_rollout_observation(
  p_operation_key UUID,p_business_id UUID,p_acceptance_ms INTEGER,p_projection_ms INTEGER,
  p_succeeded BOOLEAN,p_mismatch_kind TEXT DEFAULT NULL,p_is_organic BOOLEAN DEFAULT TRUE,
  p_occurred_at TIMESTAMPTZ DEFAULT NOW()
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_existing public.customer_lifecycle_rollout_observations%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF p_operation_key IS NULL OR p_business_id IS NULL OR p_acceptance_ms IS NULL OR p_succeeded IS NULL
     OR p_occurred_at<NOW()-interval '30 days' OR p_occurred_at>NOW()+interval '5 minutes' THEN
    RAISE EXCEPTION 'invalid rollout observation' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.customer_lifecycle_rollout_observations(
    operation_key,business_id,acceptance_ms,projection_ms,succeeded,mismatch_kind,is_organic,occurred_at)
  VALUES(p_operation_key,p_business_id,p_acceptance_ms,p_projection_ms,p_succeeded,
    NULLIF(btrim(COALESCE(p_mismatch_kind,'')),''),p_is_organic,p_occurred_at)
  ON CONFLICT(operation_key) DO NOTHING;
  IF FOUND THEN
    DELETE FROM public.customer_lifecycle_rollout_observations WHERE id IN(
      SELECT id FROM public.customer_lifecycle_rollout_observations
      WHERE occurred_at<NOW()-interval '30 days' ORDER BY occurred_at LIMIT 1000);
    RETURN FALSE;
  END IF;
  SELECT * INTO v_existing FROM public.customer_lifecycle_rollout_observations WHERE operation_key=p_operation_key;
  IF v_existing.business_id IS DISTINCT FROM p_business_id
    OR v_existing.acceptance_ms IS DISTINCT FROM p_acceptance_ms
    OR v_existing.projection_ms IS DISTINCT FROM p_projection_ms
    OR v_existing.succeeded IS DISTINCT FROM p_succeeded
    OR v_existing.mismatch_kind IS DISTINCT FROM NULLIF(btrim(COALESCE(p_mismatch_kind,'')),'')
    OR v_existing.is_organic IS DISTINCT FROM p_is_organic
    OR v_existing.occurred_at IS DISTINCT FROM p_occurred_at THEN
    RAISE EXCEPTION 'operation key reused with different observation' USING ERRCODE='23505';
  END IF;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.record_customer_lifecycle_rollout_observation(UUID,UUID,INTEGER,INTEGER,BOOLEAN,TEXT,BOOLEAN,TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_customer_lifecycle_rollout_observation(UUID,UUID,INTEGER,INTEGER,BOOLEAN,TEXT,BOOLEAN,TIMESTAMPTZ) TO service_role;

CREATE VIEW public.customer_lifecycle_rollout_health WITH (security_invoker=TRUE) AS
WITH metrics AS(
  SELECT count(*)::INTEGER AS sample_count,
    round(100.0*count(*) FILTER(WHERE NOT succeeded)/NULLIF(count(*),0),2) AS error_pct,
    percentile_cont(0.95) WITHIN GROUP(ORDER BY acceptance_ms) AS acceptance_p95_ms,
    percentile_cont(0.99) WITHIN GROUP(ORDER BY acceptance_ms) AS acceptance_p99_ms,
    percentile_cont(0.95) WITHIN GROUP(ORDER BY projection_ms) FILTER(WHERE projection_ms IS NOT NULL) AS projection_p95_ms,
    percentile_cont(0.99) WITHIN GROUP(ORDER BY projection_ms) FILTER(WHERE projection_ms IS NOT NULL) AS projection_p99_ms,
    round(100.0*count(*) FILTER(WHERE projection_ms<=10000)/NULLIF(count(*) FILTER(WHERE projection_ms IS NOT NULL),0),2) AS projection_within_10s_pct,
    count(*) FILTER(WHERE mismatch_kind IS NOT NULL)::INTEGER AS mismatch_count
  FROM public.customer_lifecycle_rollout_observations WHERE occurred_at>=NOW()-interval '15 minutes'
), queue_health AS(
  SELECT bool_or(dead_letter_count>0) AS has_dead_letter,
    bool_or(lease_breach) AS has_lease_breach,bool_or(scheduler_missed_run) AS scheduler_missed_run,
    greatest(max(lag_seconds),max(projection_lag_seconds)) AS oldest_queue_seconds
  FROM public.customer_lifecycle_effect_health
)
SELECT c.*,m.sample_count,m.error_pct,m.acceptance_p95_ms AS rolling_acceptance_p95_ms,
  m.acceptance_p99_ms AS rolling_acceptance_p99_ms,m.projection_p95_ms AS rolling_projection_p95_ms,
  m.projection_p99_ms AS rolling_projection_p99_ms,m.projection_within_10s_pct AS rolling_projection_within_10s_pct,
  m.mismatch_count,q.has_dead_letter,q.has_lease_breach,q.scheduler_missed_run,q.oldest_queue_seconds
FROM public.customer_lifecycle_rollout_control c CROSS JOIN metrics m CROSS JOIN queue_health q
WHERE auth.role()='service_role';
GRANT SELECT ON public.customer_lifecycle_rollout_health TO service_role;

CREATE OR REPLACE FUNCTION public.evaluate_customer_lifecycle_rollout_health()
RETURNS SETOF public.customer_lifecycle_rollout_control
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_health RECORD; v_reason TEXT; v_now TIMESTAMPTZ:=NOW(); v_version BIGINT;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_health FROM public.customer_lifecycle_rollout_health;
  IF v_health.mismatch_count>0 THEN v_reason:='lifecycle mismatch observed';
  ELSIF COALESCE(v_health.error_pct,0)>1 THEN v_reason:='rolling lifecycle error rate exceeds 1 percent';
  ELSIF COALESCE(v_health.has_dead_letter,FALSE) THEN v_reason:='lifecycle delivery dead letter exists';
  ELSIF COALESCE(v_health.has_lease_breach,FALSE) THEN v_reason:='lifecycle lease expired for more than 5 minutes';
  ELSIF COALESCE(v_health.oldest_queue_seconds,0)>300 THEN v_reason:='lifecycle queue item exceeds 5 minutes';
  ELSIF COALESCE(v_health.scheduler_missed_run,FALSE) THEN v_reason:='lifecycle scheduler has no success within 3 minutes';
  ELSIF v_health.projection_within_10s_pct IS NOT NULL AND v_health.projection_within_10s_pct<99 THEN
    v_reason:='less than 99 percent of lifecycle projections completed within 10 seconds';
  END IF;

  UPDATE public.customer_lifecycle_rollout_control SET
    acceptance_p95_ms=v_health.rolling_acceptance_p95_ms,
    acceptance_p99_ms=v_health.rolling_acceptance_p99_ms,
    projection_p95_ms=v_health.rolling_projection_p95_ms,
    projection_p99_ms=v_health.rolling_projection_p99_ms,
    projection_within_10s_pct=v_health.rolling_projection_within_10s_pct,
    rolling_error_pct=v_health.error_pct,rolling_sample_count=v_health.sample_count,
    acceptance_p99_breach_started_at=CASE
      WHEN v_health.rolling_acceptance_p99_ms>5000 THEN COALESCE(acceptance_p99_breach_started_at,v_now)
      ELSE NULL END,
    last_evaluated_at=v_now,updated_at=v_now
  WHERE rollout_name='payment_lifecycle';

  SELECT version INTO v_version FROM public.customer_lifecycle_rollout_control WHERE rollout_name='payment_lifecycle';
  IF v_reason IS NULL AND v_health.rolling_acceptance_p99_ms>5000
     AND (SELECT acceptance_p99_breach_started_at<=v_now-interval '15 minutes'
          FROM public.customer_lifecycle_rollout_control WHERE rollout_name='payment_lifecycle') THEN
    v_reason:='acceptance p99 exceeded 5 seconds for 15 minutes';
  END IF;
  IF v_reason IS NOT NULL THEN
    UPDATE public.customer_lifecycle_rollout_control SET version=version+1,
      writer_cutover_enabled=FALSE,read_cutover_enabled=FALSE,auto_paused=TRUE,
      pause_reason=COALESCE(pause_reason,v_reason),paused_at=COALESCE(paused_at,v_now),
      update_reason=CASE WHEN auto_paused THEN update_reason ELSE 'automatic SLO pause' END,updated_at=v_now
    WHERE rollout_name='payment_lifecycle' AND NOT auto_paused RETURNING version INTO v_version;
    IF FOUND THEN
      INSERT INTO public.customer_lifecycle_ops_alerts(alert_key,severity,alert_type,payload)
      VALUES('rollout-auto-pause:'||v_version,'critical','lifecycle_rollout_auto_paused',
        jsonb_build_object('schema_version',1,'rollout','payment_lifecycle','version',v_version,
          'reason',v_reason,'observed_at',v_now,'metrics',jsonb_build_object(
            'sample_count',v_health.sample_count,'error_pct',v_health.error_pct,
            'acceptance_p95_ms',v_health.rolling_acceptance_p95_ms,
            'acceptance_p99_ms',v_health.rolling_acceptance_p99_ms,
            'projection_p95_ms',v_health.rolling_projection_p95_ms,
            'projection_p99_ms',v_health.rolling_projection_p99_ms,
            'projection_within_10s_pct',v_health.rolling_projection_within_10s_pct,
            'oldest_queue_seconds',v_health.oldest_queue_seconds)))
      ON CONFLICT(alert_key) DO NOTHING;
    END IF;
  END IF;
  RETURN QUERY SELECT * FROM public.customer_lifecycle_rollout_control WHERE rollout_name='payment_lifecycle';
END;
$$;
REVOKE ALL ON FUNCTION public.evaluate_customer_lifecycle_rollout_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.evaluate_customer_lifecycle_rollout_health() TO service_role;

CREATE OR REPLACE FUNCTION public.claim_customer_lifecycle_ops_alerts(
  p_worker_id TEXT,p_limit INTEGER DEFAULT 10,p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.customer_lifecycle_ops_alerts
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_worker_id,'')),'') IS NULL OR p_limit<1 OR p_limit>100
     OR p_lease_seconds<5 OR p_lease_seconds>300 THEN RAISE EXCEPTION 'invalid alert claim bounds' USING ERRCODE='22023'; END IF;
  WITH exhausted AS(
    SELECT a.id FROM public.customer_lifecycle_ops_alerts a
    WHERE a.status='processing' AND a.lease_expires_at<NOW() AND a.attempt_count>=a.max_attempts
    ORDER BY a.lease_expires_at,a.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  ) UPDATE public.customer_lifecycle_ops_alerts a SET status='dead_letter',dead_lettered_at=NOW(),
    worker_id=NULL,claim_token=NULL,lease_expires_at=NULL,
    last_error=COALESCE(last_error,'lease expired after maximum attempts'),updated_at=NOW()
  FROM exhausted x WHERE a.id=x.id;
  RETURN QUERY WITH candidates AS(
    SELECT a.id FROM public.customer_lifecycle_ops_alerts a
    WHERE ((a.status IN ('pending','retry') AND a.available_at<=NOW())
      OR (a.status='processing' AND a.lease_expires_at<NOW())) AND a.attempt_count<a.max_attempts
    ORDER BY a.available_at,a.created_at,a.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  ) UPDATE public.customer_lifecycle_ops_alerts a SET status='processing',attempt_count=a.attempt_count+1,
    worker_id=btrim(p_worker_id),claim_token=gen_random_uuid(),claimed_at=NOW(),
    lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds),last_error=NULL,updated_at=NOW()
  FROM candidates c WHERE a.id=c.id RETURNING a.*;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_lifecycle_ops_alerts(TEXT,INTEGER,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_customer_lifecycle_ops_alerts(TEXT,INTEGER,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_customer_lifecycle_ops_alert(
  p_alert_id UUID,p_worker_id TEXT,p_claim_token UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  UPDATE public.customer_lifecycle_ops_alerts SET status='delivered',delivered_at=NOW(),
    worker_id=NULL,claim_token=NULL,lease_expires_at=NULL,last_error=NULL,updated_at=NOW()
  WHERE id=p_alert_id AND status='processing' AND worker_id=btrim(p_worker_id)
    AND claim_token=p_claim_token AND lease_expires_at>=NOW();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_customer_lifecycle_ops_alert(UUID,TEXT,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_customer_lifecycle_ops_alert(UUID,TEXT,UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_customer_lifecycle_ops_alert(
  p_alert_id UUID,p_worker_id TEXT,p_claim_token UUID,p_error TEXT,p_retry_after_seconds INTEGER DEFAULT NULL
)
RETURNS TABLE(status TEXT,next_available_at TIMESTAMPTZ,attempt_count INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_row public.customer_lifecycle_ops_alerts%ROWTYPE; v_delay INTEGER;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_error,'')),'') IS NULL
     OR (p_retry_after_seconds IS NOT NULL AND (p_retry_after_seconds<5 OR p_retry_after_seconds>86400)) THEN
    RAISE EXCEPTION 'invalid alert failure details' USING ERRCODE='22023';
  END IF;
  SELECT a.* INTO v_row FROM public.customer_lifecycle_ops_alerts a WHERE a.id=p_alert_id
    AND a.status='processing' AND a.worker_id=btrim(p_worker_id) AND a.claim_token=p_claim_token
    AND a.lease_expires_at>=NOW() FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_row.attempt_count>=v_row.max_attempts THEN
    UPDATE public.customer_lifecycle_ops_alerts a SET status='dead_letter',dead_lettered_at=NOW(),
      worker_id=NULL,claim_token=NULL,lease_expires_at=NULL,last_error=left(btrim(p_error),2000),updated_at=NOW()
    WHERE a.id=p_alert_id RETURNING a.* INTO v_row;
  ELSE
    v_delay:=COALESCE(p_retry_after_seconds,LEAST(3600,15*power(2,LEAST(v_row.attempt_count-1,8))::INTEGER));
    UPDATE public.customer_lifecycle_ops_alerts a SET status='retry',available_at=NOW()+make_interval(secs=>v_delay),
      worker_id=NULL,claim_token=NULL,claimed_at=NULL,lease_expires_at=NULL,
      last_error=left(btrim(p_error),2000),updated_at=NOW()
    WHERE a.id=p_alert_id RETURNING a.* INTO v_row;
  END IF;
  RETURN QUERY SELECT v_row.status,v_row.available_at,v_row.attempt_count;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_customer_lifecycle_ops_alert(UUID,TEXT,UUID,TEXT,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_customer_lifecycle_ops_alert(UUID,TEXT,UUID,TEXT,INTEGER) TO service_role;

COMMENT ON TABLE public.customer_lifecycle_rollout_control IS
  'Fail-closed integer-cohort writer/read rollout state. Deployment approval remains an external owner gate.';
COMMENT ON TABLE public.customer_lifecycle_ops_alerts IS
  'Durable handoff queue for lifecycle rollout alerts; delivery uses leased claim-token fencing.';
