-- Final rollout correctness: monotonic frozen cohorts, recovery watermarks,
-- eventual projection latency, and one safe account-read command.

ALTER TABLE public.customer_lifecycle_rollout_control
  ADD COLUMN manifest_frozen_at TIMESTAMPTZ,
  ADD COLUMN recovery_cutoff_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.set_customer_lifecycle_rollout(
  p_expected_version BIGINT,p_cohort_target INTEGER,p_writer_cutover_enabled BOOLEAN,
  p_read_cutover_enabled BOOLEAN,p_ordered_business_ids UUID[],p_reason TEXT
)
RETURNS SETOF public.customer_lifecycle_rollout_control
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_count INTEGER; v_unique INTEGER; v_missing INTEGER;
  v_expected_target INTEGER;
  v_current public.customer_lifecycle_rollout_control%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF p_expected_version IS NULL OR p_cohort_target IS NULL OR p_cohort_target<0
     OR p_ordered_business_ids IS NULL OR NULLIF(btrim(COALESCE(p_reason,'')),'') IS NULL THEN
    RAISE EXCEPTION 'invalid rollout configuration' USING ERRCODE='22023';
  END IF;
  SELECT count(*)::INTEGER,count(DISTINCT x)::INTEGER INTO v_count,v_unique FROM unnest(p_ordered_business_ids) x;
  SELECT count(*)::INTEGER INTO v_missing FROM unnest(p_ordered_business_ids) x
    LEFT JOIN public.businesses b ON b.id=x WHERE b.id IS NULL;
  IF v_count<>v_unique OR v_missing>0 OR p_cohort_target>v_count OR v_count IN (3,4) THEN
    RAISE EXCEPTION 'invalid frozen cohort manifest' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_current FROM public.customer_lifecycle_rollout_control
    WHERE rollout_name='payment_lifecycle' FOR UPDATE;
  IF v_current.version<>p_expected_version THEN RAISE EXCEPTION 'stale rollout version' USING ERRCODE='40001'; END IF;
  IF v_current.auto_paused THEN RAISE EXCEPTION 'rollout is paused; use the explicit resume command' USING ERRCODE='55000'; END IF;
  IF p_read_cutover_enabled AND NOT p_writer_cutover_enabled THEN
    RAISE EXCEPTION 'read cutover requires writer cutover' USING ERRCODE='22023';
  END IF;
  IF v_current.manifest_frozen_at IS NOT NULL
     AND p_ordered_business_ids IS DISTINCT FROM v_current.ordered_business_ids THEN
    RAISE EXCEPTION 'rollout manifest is frozen' USING ERRCODE='55000';
  END IF;
  IF (v_current.writer_cutover_enabled AND NOT p_writer_cutover_enabled)
     OR (v_current.read_cutover_enabled AND NOT p_read_cutover_enabled) THEN
    RAISE EXCEPTION 'cutover flags can only be disabled by emergency pause' USING ERRCODE='55000';
  END IF;

  v_expected_target:=CASE
    WHEN v_current.cohort_target=0 THEN LEAST(1,v_count)
    WHEN v_current.cohort_target=1 THEN LEAST(2,v_count)
    WHEN v_current.cohort_target=2 THEN LEAST(5,v_count)
    WHEN v_current.cohort_target=5 AND v_count>5 THEN v_count
    ELSE v_current.cohort_target
  END;
  IF p_cohort_target<>v_current.cohort_target AND p_cohort_target<>v_expected_target THEN
    RAISE EXCEPTION 'rollout must advance exactly 0 to 1 to 2 to 5 to all' USING ERRCODE='22023';
  END IF;
  IF p_cohort_target<v_current.cohort_target THEN
    RAISE EXCEPTION 'rollout cannot move backward outside emergency rollback' USING ERRCODE='55000';
  END IF;

  RETURN QUERY UPDATE public.customer_lifecycle_rollout_control SET
    version=version+1,cohort_target=p_cohort_target,ordered_business_ids=p_ordered_business_ids,
    writer_cutover_enabled=p_writer_cutover_enabled,read_cutover_enabled=p_read_cutover_enabled,
    manifest_frozen_at=CASE WHEN p_cohort_target>0 THEN COALESCE(manifest_frozen_at,NOW()) ELSE manifest_frozen_at END,
    recovery_cutoff_at=NULL,update_reason=left(btrim(p_reason),500),updated_at=NOW()
  WHERE rollout_name='payment_lifecycle' RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.set_customer_lifecycle_rollout(BIGINT,INTEGER,BOOLEAN,BOOLEAN,UUID[],TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_customer_lifecycle_rollout(BIGINT,INTEGER,BOOLEAN,BOOLEAN,UUID[],TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.emergency_pause_customer_lifecycle_rollout(
  p_expected_version BIGINT,p_reason TEXT,p_rollback_target INTEGER DEFAULT NULL
)
RETURNS SETOF public.customer_lifecycle_rollout_control
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_current public.customer_lifecycle_rollout_control%ROWTYPE; v_target INTEGER;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_reason,'')),'') IS NULL THEN RAISE EXCEPTION 'emergency reason required' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_current FROM public.customer_lifecycle_rollout_control
    WHERE rollout_name='payment_lifecycle' FOR UPDATE;
  IF v_current.version<>p_expected_version THEN RAISE EXCEPTION 'stale rollout version' USING ERRCODE='40001'; END IF;
  v_target:=COALESCE(p_rollback_target,v_current.cohort_target);
  IF v_target>v_current.cohort_target OR v_target<0 OR v_target NOT IN (0,1,2,5,v_current.cohort_target) THEN
    RAISE EXCEPTION 'invalid emergency rollback target' USING ERRCODE='22023';
  END IF;
  RETURN QUERY UPDATE public.customer_lifecycle_rollout_control SET version=version+1,
    cohort_target=v_target,writer_cutover_enabled=FALSE,read_cutover_enabled=FALSE,
    auto_paused=TRUE,pause_reason=left(btrim(p_reason),500),paused_at=NOW(),
    recovery_cutoff_at=NOW(),update_reason='explicit emergency pause/rollback',updated_at=NOW()
  WHERE rollout_name='payment_lifecycle' RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.emergency_pause_customer_lifecycle_rollout(BIGINT,TEXT,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.emergency_pause_customer_lifecycle_rollout(BIGINT,TEXT,INTEGER) TO service_role;

-- Auto-pause also freezes the recovery population at the moment of failure.
CREATE OR REPLACE FUNCTION public.set_lifecycle_recovery_cutoff_on_pause()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF NEW.auto_paused AND NOT OLD.auto_paused AND NEW.recovery_cutoff_at IS NULL THEN NEW.recovery_cutoff_at:=NOW(); END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER lifecycle_rollout_pause_recovery_cutoff
  BEFORE UPDATE ON public.customer_lifecycle_rollout_control
  FOR EACH ROW EXECUTE FUNCTION public.set_lifecycle_recovery_cutoff_on_pause();

CREATE OR REPLACE FUNCTION public.claim_customer_lifecycle_projection(p_worker_id TEXT,p_lease_seconds INTEGER DEFAULT 60)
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
  JOIN LATERAL unnest(c.ordered_business_ids) WITH ORDINALITY u(business_id,ordinality)
    ON u.business_id=o.business_id
  WHERE (o.status IN ('pending','failed') OR (o.status='processing' AND o.lease_expires_at<NOW()))
    AND ((c.writer_cutover_enabled AND NOT c.auto_paused AND u.ordinality<=c.cohort_target)
      OR (c.auto_paused AND c.recovery_cutoff_at IS NOT NULL AND o.created_at<=c.recovery_cutoff_at))
  ORDER BY o.created_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.customer_lifecycle_projection_outbox SET status='processing',attempt_count=attempt_count+1,
    claimed_at=NOW(),lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds),worker_id=p_worker_id,last_error=NULL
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
      ON u.business_id=NEW.business_id
    WHERE c.rollout_name='payment_lifecycle' AND (
      (c.writer_cutover_enabled AND NOT c.auto_paused AND u.ordinality<=c.cohort_target)
      OR (c.auto_paused AND c.recovery_cutoff_at IS NOT NULL AND OLD.created_at<=c.recovery_cutoff_at))
  ) THEN RAISE EXCEPTION 'lifecycle projection is disabled for this business' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_customer_lifecycle_effects(
  p_worker_id TEXT,p_limit INTEGER DEFAULT 10,p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.customer_lifecycle_effect_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'service only' USING ERRCODE='42501'; END IF;
  IF NULLIF(btrim(COALESCE(p_worker_id,'')),'') IS NULL OR p_limit<1 OR p_limit>100
     OR p_lease_seconds<5 OR p_lease_seconds>300 THEN RAISE EXCEPTION 'invalid effect claim bounds' USING ERRCODE='22023'; END IF;
  PERFORM set_config('app.lifecycle_effect_dispatch','on',TRUE);
  WITH exhausted AS(
    SELECT o.id FROM public.customer_lifecycle_effect_outbox o WHERE o.status='processing'
      AND o.lease_expires_at<NOW() AND o.attempt_count>=o.max_attempts
    ORDER BY o.lease_expires_at,o.id FOR UPDATE SKIP LOCKED LIMIT p_limit
  ) UPDATE public.customer_lifecycle_effect_outbox o SET status='dead_letter',dead_lettered_at=NOW(),updated_at=NOW(),
      lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,last_error=COALESCE(last_error,'lease expired after maximum attempts')
    FROM exhausted x WHERE o.id=x.id;
  RETURN QUERY WITH candidates AS(
    SELECT o.id FROM public.customer_lifecycle_effect_outbox o
    JOIN public.payments p ON p.id=o.payment_id AND p.business_id=o.business_id
    JOIN public.customer_lifecycle_rollout_control c ON c.rollout_name='payment_lifecycle'
    JOIN LATERAL unnest(c.ordered_business_ids) WITH ORDINALITY u(business_id,ordinality)
      ON u.business_id=o.business_id
    WHERE ((o.status IN ('pending','retry') AND o.available_at<=NOW())
       OR (o.status='processing' AND o.lease_expires_at<NOW())) AND o.attempt_count<o.max_attempts
      AND ((c.writer_cutover_enabled AND NOT c.auto_paused AND u.ordinality<=c.cohort_target)
        OR (c.auto_paused AND c.recovery_cutoff_at IS NOT NULL AND p.created_at<=c.recovery_cutoff_at))
    ORDER BY o.available_at,o.created_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT p_limit
  ) UPDATE public.customer_lifecycle_effect_outbox o SET status='processing',attempt_count=o.attempt_count+1,
      claimed_at=NOW(),lease_expires_at=NOW()+make_interval(secs=>p_lease_seconds),worker_id=btrim(p_worker_id),
      claim_token=gen_random_uuid(),last_error=NULL,updated_at=NOW()
    FROM candidates c WHERE o.id=c.id RETURNING o.*;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_customer_lifecycle_effects(TEXT,INTEGER,INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_customer_lifecycle_effects(TEXT,INTEGER,INTEGER) TO service_role;

-- A fast projection attempt that returns pending is not a failure sample.
-- Eventual latency is written only once the projector commits success, using
-- payment.created_at (the evidence acceptance timestamp), never effective_at.
ALTER TABLE public.customer_lifecycle_rollout_observations ALTER COLUMN acceptance_ms DROP NOT NULL;
ALTER TABLE public.customer_lifecycle_rollout_observations
  DROP CONSTRAINT customer_lifecycle_rollout_observations_acceptance_ms_check,
  DROP CONSTRAINT customer_lifecycle_rollout_observations_projection_ms_check;
ALTER TABLE public.customer_lifecycle_rollout_observations
  ADD CONSTRAINT lifecycle_observation_acceptance_ms_check CHECK(acceptance_ms IS NULL OR acceptance_ms BETWEEN 0 AND 2147483647),
  ADD CONSTRAINT lifecycle_observation_projection_ms_check CHECK(projection_ms IS NULL OR projection_ms BETWEEN 0 AND 2147483647);

-- Evidence acceptance and eventual projection may arrive in either order. The
-- operation key joins those two measurements without turning pending work into
-- a synthetic failure or replacing the projector's authoritative latency.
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
  IF FOUND THEN RETURN FALSE; END IF;
  SELECT * INTO v_existing FROM public.customer_lifecycle_rollout_observations WHERE operation_key=p_operation_key FOR UPDATE;
  IF v_existing.business_id IS DISTINCT FROM p_business_id
    OR v_existing.is_organic IS DISTINCT FROM p_is_organic
    OR (v_existing.acceptance_ms IS NOT NULL AND v_existing.acceptance_ms IS DISTINCT FROM p_acceptance_ms)
    OR (v_existing.mismatch_kind IS NOT NULL AND
      v_existing.mismatch_kind IS DISTINCT FROM NULLIF(btrim(COALESCE(p_mismatch_kind,'')),'')) THEN
    RAISE EXCEPTION 'operation key reused with different observation' USING ERRCODE='23505';
  END IF;
  UPDATE public.customer_lifecycle_rollout_observations SET
    acceptance_ms=COALESCE(acceptance_ms,p_acceptance_ms),
    projection_ms=COALESCE(projection_ms,p_projection_ms),
    succeeded=succeeded OR p_succeeded,
    mismatch_kind=CASE WHEN succeeded OR p_succeeded THEN NULL
      ELSE COALESCE(mismatch_kind,NULLIF(btrim(COALESCE(p_mismatch_kind,'')),'')) END,
    occurred_at=LEAST(occurred_at,p_occurred_at)
  WHERE operation_key=p_operation_key;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.observe_successful_lifecycle_projection()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE v_payment public.payments%ROWTYPE; v_latency INTEGER;
BEGIN
  IF NEW.status='projected' AND OLD.status IS DISTINCT FROM 'projected' THEN
    SELECT * INTO v_payment FROM public.payments WHERE id=NEW.payment_id;
    v_latency:=LEAST(2147483647,GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (NEW.projected_at-v_payment.created_at))*1000)))::INTEGER;
    INSERT INTO public.customer_lifecycle_rollout_observations(
      operation_key,business_id,acceptance_ms,projection_ms,succeeded,mismatch_kind,is_organic,occurred_at)
    VALUES(v_payment.id,v_payment.business_id,NULL,v_latency,TRUE,NULL,TRUE,v_payment.created_at)
    ON CONFLICT(operation_key) DO UPDATE SET projection_ms=EXCLUDED.projection_ms,succeeded=TRUE,
      mismatch_kind=NULL,occurred_at=LEAST(customer_lifecycle_rollout_observations.occurred_at,EXCLUDED.occurred_at);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER customer_projection_observe_eventual_latency
  AFTER UPDATE OF status ON public.customer_lifecycle_projection_outbox
  FOR EACH ROW EXECUTE FUNCTION public.observe_successful_lifecycle_projection();

CREATE OR REPLACE FUNCTION public.list_lifecycle_accounts(
  p_business_id UUID,p_scope TEXT DEFAULT 'customer',p_include_archived BOOLEAN DEFAULT FALSE
)
RETURNS SETOF public.customers
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_read_enabled BOOLEAN:=FALSE;
BEGIN
  IF p_scope NOT IN ('customer','operational') THEN RAISE EXCEPTION 'invalid account read scope' USING ERRCODE='22023'; END IF;
  IF auth.role()<>'service_role' AND NOT EXISTS(
    SELECT 1 FROM public.businesses b WHERE b.id=p_business_id AND b.user_id=auth.uid()
    UNION ALL
    SELECT 1 FROM public.business_members m WHERE m.business_id=p_business_id
      AND m.user_id=auth.uid() AND m.status='active'
  ) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  SELECT c.read_cutover_enabled AND NOT c.auto_paused
      AND COALESCE(array_position(c.ordered_business_ids,p_business_id),2147483647)<=c.cohort_target
    INTO v_read_enabled
  FROM public.customer_lifecycle_rollout_control c WHERE c.rollout_name='payment_lifecycle';
  RETURN QUERY SELECT c.* FROM public.customers c WHERE c.business_id=p_business_id
    AND (p_include_archived OR NOT c.archived)
    AND (p_scope='operational' OR (v_read_enabled AND c.lifecycle_stage='client')
      OR (NOT v_read_enabled AND (c.lifecycle_stage='client' OR c.first_payment_id IS NOT NULL)))
    AND (p_scope='operational' OR c.lifecycle_stage='client' OR c.first_payment_id IS NOT NULL)
  ORDER BY c.name,c.id LIMIT 1000;
END;
$$;
REVOKE ALL ON FUNCTION public.list_lifecycle_accounts(UUID,TEXT,BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_lifecycle_accounts(UUID,TEXT,BOOLEAN) TO authenticated,service_role;

COMMENT ON FUNCTION public.list_lifecycle_accounts(UUID,TEXT,BOOLEAN) IS
  'Authoritative read-cutover boundary. Customer scope never returns unpaid account shells; operational scope must be labelled Account/Lead.';
