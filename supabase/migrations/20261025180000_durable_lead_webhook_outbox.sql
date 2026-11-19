-- Durable, per-destination delivery for the three canonical inbound Lead events.
-- No worker is scheduled by this migration and no historical event is replayed.

ALTER TABLE public.business_webhooks
  ADD COLUMN configuration_version UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN deleted_at TIMESTAMPTZ;

CREATE UNIQUE INDEX business_webhooks_id_business_uidx
  ON public.business_webhooks(id,business_id);

ALTER TABLE public.business_webhooks
  ADD CONSTRAINT business_webhooks_deleted_state_check CHECK(
    deleted_at IS NULL OR (
      enabled=FALSE AND events='{}'::TEXT[] AND secret IS NULL
      AND url='https://deleted.invalid/'
    )
  );

CREATE TABLE public.lead_webhook_deliveries(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  lifecycle_event_id UUID NOT NULL,
  destination_id UUID NOT NULL,
  destination_configuration_version UUID NOT NULL,
  destination_label TEXT NOT NULL CHECK(
    destination_label=btrim(destination_label)
    AND length(destination_label) BETWEEN 1 AND 200
  ),
  event_name TEXT NOT NULL CHECK(event_name IN ('lead.created','lead.updated')),
  lifecycle_event_type TEXT NOT NULL CHECK(lifecycle_event_type IN(
    'inbound_lead_created','inbound_identity_incomplete_resolved','inbound_lead_continued'
  )),
  occurred_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL CHECK(
    pg_catalog.jsonb_typeof(payload)='object'
    AND pg_catalog.octet_length(payload::TEXT)<=4096
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN(
    'pending','processing','retry','delivered','dead_letter','canceled'
  )),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 8),
  max_attempts INTEGER NOT NULL DEFAULT 8 CHECK(max_attempts=8),
  manual_retry_count INTEGER NOT NULL DEFAULT 0 CHECK(manual_retry_count BETWEEN 0 AND 3),
  last_manual_retry_at TIMESTAMPTZ,
  available_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  claimed_at TIMESTAMPTZ,
  lease_expires_at TIMESTAMPTZ,
  worker_id TEXT CHECK(worker_id IS NULL OR (
    worker_id=btrim(worker_id) AND length(worker_id) BETWEEN 1 AND 128
  )),
  claim_token UUID,
  last_status_code INTEGER CHECK(last_status_code IS NULL OR last_status_code BETWEEN 100 AND 599),
  last_error_code TEXT CHECK(last_error_code IS NULL OR last_error_code IN(
    'network_error','timeout','http_retryable','http_terminal',
    'destination_policy_rejected','redirect_refused','lease_expired',
    'destination_changed','destination_disabled','destination_deleted','unsubscribed'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  delivered_at TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  UNIQUE(business_id,lifecycle_event_id,destination_id),
  UNIQUE(id,business_id),
  CONSTRAINT lead_webhook_event_business_fkey
    FOREIGN KEY(lifecycle_event_id,business_id)
    REFERENCES public.lifecycle_events(id,business_id) ON DELETE RESTRICT,
  CONSTRAINT lead_webhook_destination_business_fkey
    FOREIGN KEY(destination_id,business_id)
    REFERENCES public.business_webhooks(id,business_id) ON DELETE RESTRICT,
  CONSTRAINT lead_webhook_delivery_state_check CHECK(
    (status IN ('pending','retry')
      AND claimed_at IS NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL
      AND delivered_at IS NULL AND dead_lettered_at IS NULL AND canceled_at IS NULL)
    OR (status='processing'
      AND attempt_count BETWEEN 1 AND max_attempts
      AND claimed_at IS NOT NULL AND lease_expires_at IS NOT NULL
      AND worker_id IS NOT NULL AND claim_token IS NOT NULL
      AND delivered_at IS NULL AND dead_lettered_at IS NULL AND canceled_at IS NULL)
    OR (status='delivered'
      AND delivered_at IS NOT NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL
      AND dead_lettered_at IS NULL AND canceled_at IS NULL)
    OR (status='dead_letter'
      AND dead_lettered_at IS NOT NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL
      AND delivered_at IS NULL AND canceled_at IS NULL)
    OR (status='canceled'
      AND canceled_at IS NOT NULL AND lease_expires_at IS NULL
      AND worker_id IS NULL AND claim_token IS NULL
      AND delivered_at IS NULL AND dead_lettered_at IS NULL)
  )
);

CREATE INDEX lead_webhook_ready_idx
  ON public.lead_webhook_deliveries(available_at,created_at,id)
  WHERE status IN ('pending','retry');
CREATE INDEX lead_webhook_expired_lease_idx
  ON public.lead_webhook_deliveries(lease_expires_at,id)
  WHERE status='processing';
CREATE INDEX lead_webhook_business_status_idx
  ON public.lead_webhook_deliveries(business_id,status,created_at DESC,id DESC);
CREATE INDEX lead_webhook_destination_idx
  ON public.lead_webhook_deliveries(business_id,destination_id,created_at DESC,id DESC);

CREATE TABLE public.lead_webhook_retry_operations(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  delivery_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  actor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  audit_event_id UUID NOT NULL,
  resulting_status TEXT NOT NULL CHECK(resulting_status='pending'),
  resulting_manual_retry_count INTEGER NOT NULL CHECK(resulting_manual_retry_count BETWEEN 1 AND 3),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE(delivery_id,operation_id),
  UNIQUE(audit_event_id,business_id),
  CONSTRAINT lead_webhook_retry_delivery_business_fkey
    FOREIGN KEY(delivery_id,business_id)
    REFERENCES public.lead_webhook_deliveries(id,business_id) ON DELETE RESTRICT,
  CONSTRAINT lead_webhook_retry_audit_business_fkey
    FOREIGN KEY(audit_event_id,business_id)
    REFERENCES public.lifecycle_events(id,business_id) ON DELETE RESTRICT
);

CREATE OR REPLACE FUNCTION public.lead_webhook_actor_is_owner_admin(
  p_business_id UUID,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
  SELECT p_business_id IS NOT NULL AND p_actor_id IS NOT NULL
    AND (auth.role()='service_role' OR p_actor_id=auth.uid())
    AND (
      EXISTS(SELECT 1 FROM public.businesses b
        WHERE b.id=p_business_id AND b.user_id=p_actor_id)
      OR EXISTS(SELECT 1 FROM public.business_members bm
        WHERE bm.business_id=p_business_id AND bm.user_id=p_actor_id
          AND bm.status='active' AND bm.role='admin')
    );
$$;
REVOKE ALL ON FUNCTION public.lead_webhook_actor_is_owner_admin(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lead_webhook_actor_is_owner_admin(UUID,UUID)
  TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_business_webhook_destination_v1()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'webhook destinations must use delete_business_webhook_v1'
      USING ERRCODE='42501';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'webhook destination identity is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted webhook destination is immutable' USING ERRCODE='55000';
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     AND current_setting('app.lead_webhook_destination_delete',TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'webhook destination deletion must use its command' USING ERRCODE='42501';
  END IF;
  IF NEW.url IS DISTINCT FROM OLD.url OR NEW.secret IS DISTINCT FROM OLD.secret
     OR NEW.events IS DISTINCT FROM OLD.events THEN
    NEW.configuration_version:=gen_random_uuid();
  ELSIF NEW.configuration_version IS DISTINCT FROM OLD.configuration_version THEN
    RAISE EXCEPTION 'webhook configuration version is command-owned' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER business_webhooks_destination_guard_v1
  BEFORE UPDATE OR DELETE ON public.business_webhooks
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_webhook_destination_v1();
REVOKE ALL ON FUNCTION public.guard_business_webhook_destination_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.cancel_ineligible_lead_webhook_deliveries_v1()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.lead_webhook_deliveries d
  SET status='canceled',canceled_at=pg_catalog.transaction_timestamp(),
      updated_at=pg_catalog.transaction_timestamp(),last_error_code=CASE
        WHEN NEW.deleted_at IS NOT NULL THEN 'destination_deleted'
        WHEN NOT NEW.enabled THEN 'destination_disabled'
        WHEN NOT (d.event_name=ANY(NEW.events)) THEN 'unsubscribed'
        ELSE 'destination_changed' END,
      claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL
  WHERE d.business_id=NEW.business_id AND d.destination_id=NEW.id
    AND d.status IN ('pending','retry')
    AND (NOT NEW.enabled OR NEW.deleted_at IS NOT NULL
      OR d.destination_configuration_version IS DISTINCT FROM NEW.configuration_version
      OR NOT (d.event_name=ANY(NEW.events)));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_ineligible_lead_webhook_deliveries_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER business_webhooks_cancel_queued_lead_v1
  AFTER UPDATE OF enabled,events,url,secret,deleted_at ON public.business_webhooks
  FOR EACH ROW EXECUTE FUNCTION public.cancel_ineligible_lead_webhook_deliveries_v1();

CREATE OR REPLACE FUNCTION public.enqueue_canonical_lead_webhooks_v1()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  v_event_name TEXT; v_decision TEXT; v_lead_status TEXT;
  v_inbound_id UUID; v_connection_id UUID; v_review_id UUID; v_correction_id UUID;
  v_payload JSONB;
BEGIN
  IF NEW.event_type NOT IN(
    'inbound_lead_created','inbound_identity_incomplete_resolved','inbound_lead_continued'
  ) THEN RETURN NEW; END IF;
  IF NEW.lead_id IS NULL THEN
    RAISE EXCEPTION 'canonical Lead webhook event requires Lead provenance' USING ERRCODE='23514';
  END IF;
  SELECT l.status INTO v_lead_status FROM public.leads l
  WHERE l.id=NEW.lead_id AND l.business_id=NEW.business_id;
  IF NOT FOUND OR length(v_lead_status)>64 THEN
    RAISE EXCEPTION 'canonical Lead webhook event has invalid tenant/Lead status' USING ERRCODE='23514';
  END IF;
  BEGIN
    v_inbound_id:=NULLIF(NEW.payload->>'inbound_event_id','')::UUID;
    v_connection_id:=NULLIF(NEW.payload->>'source_connection_id','')::UUID;
    v_review_id:=NULLIF(NEW.payload->>'review_id','')::UUID;
    v_correction_id:=NULLIF(NEW.payload->>'correction_id','')::UUID;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'canonical Lead webhook source identifiers are invalid' USING ERRCODE='23514';
  END;
  v_decision:=NEW.payload->>'decision';
  IF v_inbound_id IS NULL OR v_connection_id IS NULL THEN
    RAISE EXCEPTION 'canonical Lead webhook source identifiers are required' USING ERRCODE='23514';
  END IF;

  IF NEW.event_type IN('inbound_lead_created','inbound_lead_continued') THEN
    v_event_name:=CASE WHEN NEW.event_type='inbound_lead_created' THEN 'lead.created' ELSE 'lead.updated' END;
    IF v_decision IS DISTINCT FROM (CASE WHEN NEW.event_type='inbound_lead_created' THEN 'created' ELSE 'continued' END)
       OR v_review_id IS NOT NULL OR v_correction_id IS NOT NULL
       OR NOT EXISTS(
         SELECT 1 FROM public.lifecycle_inbound_events i
         WHERE i.id=v_inbound_id AND i.business_id=NEW.business_id
           AND i.source_connection_id=v_connection_id AND i.lead_id=NEW.lead_id
           AND i.lifecycle_event_id=NEW.id
           AND i.outcome=CASE WHEN NEW.event_type='inbound_lead_created' THEN 'created' ELSE 'continued' END
           AND i.review_id IS NULL
       ) THEN
      RAISE EXCEPTION 'canonical inbound Lead event evidence mismatch' USING ERRCODE='23514';
    END IF;
  ELSE
    v_event_name:='lead.created';
    IF v_decision IS DISTINCT FROM 'resolved_to_new_lead'
       OR v_review_id IS NULL OR v_correction_id IS NULL
       OR NOT EXISTS(
         SELECT 1 FROM public.lifecycle_inbound_review_corrections c
         JOIN public.lifecycle_inbound_events i
           ON i.id=c.inbound_event_id AND i.business_id=c.business_id
         WHERE c.id=v_correction_id AND c.business_id=NEW.business_id
           AND c.review_id=v_review_id AND c.inbound_event_id=v_inbound_id
           AND c.lead_id=NEW.lead_id AND c.lifecycle_event_id=NEW.id
           AND i.source_connection_id=v_connection_id
       ) THEN
      RAISE EXCEPTION 'canonical resolved Lead event evidence mismatch' USING ERRCODE='23514';
    END IF;
  END IF;

  v_payload:=pg_catalog.jsonb_build_object(
    'schema_version',1,'event_id',NEW.id,'event_name',v_event_name,
    'lifecycle_event_type',NEW.event_type,'business_id',NEW.business_id,
    'lead_id',NEW.lead_id,'occurred_at',NEW.occurred_at,
    'lead',pg_catalog.jsonb_build_object('status',v_lead_status),
    'source',pg_catalog.jsonb_build_object(
      'source_connection_id',v_connection_id,'inbound_event_id',v_inbound_id,
      'review_id',v_review_id,'correction_id',v_correction_id,'decision',v_decision));
  IF pg_catalog.octet_length(v_payload::TEXT)>4096 THEN
    RAISE EXCEPTION 'canonical Lead webhook payload exceeds bound' USING ERRCODE='22001';
  END IF;

  INSERT INTO public.lead_webhook_deliveries(
    business_id,lifecycle_event_id,destination_id,destination_configuration_version,
    destination_label,event_name,lifecycle_event_type,occurred_at,payload)
  SELECT NEW.business_id,NEW.id,w.id,w.configuration_version,
    COALESCE(NULLIF(pg_catalog.left(btrim(w.label),200),''),'Webhook'),
    v_event_name,NEW.event_type,NEW.occurred_at,v_payload
  FROM public.business_webhooks w
  WHERE w.business_id=NEW.business_id AND w.enabled AND w.deleted_at IS NULL
    AND v_event_name=ANY(w.events)
  ON CONFLICT(business_id,lifecycle_event_id,destination_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_canonical_lead_webhooks_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER lifecycle_events_enqueue_lead_webhooks_v1
  AFTER INSERT ON public.lifecycle_events
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_canonical_lead_webhooks_v1();

CREATE OR REPLACE FUNCTION public.claim_lead_webhook_deliveries_v1(
  p_worker_id TEXT,p_limit INTEGER DEFAULT 5,p_lease_seconds INTEGER DEFAULT 60
)
RETURNS TABLE(
  delivery_id UUID,event_id UUID,business_id UUID,destination_id UUID,event_name TEXT,
  occurred_at TIMESTAMPTZ,payload JSONB,destination_url TEXT,signing_secret TEXT,
  configuration_version UUID,claim_token UUID,attempt_count INTEGER,lease_expires_at TIMESTAMPTZ
) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service only' USING ERRCODE='42501';
  END IF;
  IF NULLIF(btrim(COALESCE(p_worker_id,'')),'') IS NULL OR length(btrim(p_worker_id))>128
     OR p_limit IS NULL OR p_limit<1 OR p_limit>5
     OR p_lease_seconds IS NULL OR p_lease_seconds<20 OR p_lease_seconds>60 THEN
    RAISE EXCEPTION 'invalid Lead webhook claim bounds' USING ERRCODE='22023';
  END IF;

  UPDATE public.lead_webhook_deliveries d SET
    status='canceled',canceled_at=pg_catalog.transaction_timestamp(),
    updated_at=pg_catalog.transaction_timestamp(),last_error_code=CASE
      WHEN w.deleted_at IS NOT NULL THEN 'destination_deleted'
      WHEN NOT w.enabled THEN 'destination_disabled'
      WHEN NOT (d.event_name=ANY(w.events)) THEN 'unsubscribed'
      ELSE 'destination_changed' END,
    claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL
  FROM public.business_webhooks w
  WHERE w.id=d.destination_id AND w.business_id=d.business_id
    AND ((d.status IN('pending','retry')) OR (d.status='processing' AND d.lease_expires_at<NOW()))
    AND (w.deleted_at IS NOT NULL OR NOT w.enabled
      OR d.destination_configuration_version IS DISTINCT FROM w.configuration_version
      OR NOT (d.event_name=ANY(w.events)));

  UPDATE public.lead_webhook_deliveries d SET
    status='dead_letter',dead_lettered_at=pg_catalog.transaction_timestamp(),
    updated_at=pg_catalog.transaction_timestamp(),last_error_code='lease_expired',
    claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL
  WHERE d.status='processing' AND d.lease_expires_at<NOW()
    AND d.attempt_count>=d.max_attempts;

  RETURN QUERY
  WITH candidates AS(
    SELECT d.id,w.id AS webhook_id
    FROM public.lead_webhook_deliveries d
    JOIN public.business_webhooks w
      ON w.id=d.destination_id AND w.business_id=d.business_id
    WHERE ((d.status IN('pending','retry') AND d.available_at<=NOW())
      OR (d.status='processing' AND d.lease_expires_at<NOW()))
      AND d.attempt_count<d.max_attempts
      AND w.enabled AND w.deleted_at IS NULL
      AND d.destination_configuration_version=w.configuration_version
      AND d.event_name=ANY(w.events)
    ORDER BY d.available_at,d.created_at,d.id
    FOR UPDATE OF d,w SKIP LOCKED LIMIT p_limit
  ), claimed AS(
    UPDATE public.lead_webhook_deliveries d SET
      status='processing',attempt_count=d.attempt_count+1,
      claimed_at=pg_catalog.transaction_timestamp(),
      lease_expires_at=pg_catalog.transaction_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
      worker_id=btrim(p_worker_id),claim_token=gen_random_uuid(),
      last_status_code=NULL,last_error_code=NULL,updated_at=pg_catalog.transaction_timestamp()
    FROM candidates c WHERE d.id=c.id RETURNING d.*
  )
  SELECT d.id,d.lifecycle_event_id,d.business_id,d.destination_id,d.event_name,
    d.occurred_at,d.payload,w.url,w.secret,d.destination_configuration_version,
    d.claim_token,d.attempt_count,d.lease_expires_at
  FROM claimed d JOIN public.business_webhooks w
    ON w.id=d.destination_id AND w.business_id=d.business_id
  ORDER BY d.created_at,d.id;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_lead_webhook_deliveries_v1(TEXT,INTEGER,INTEGER) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_lead_webhook_deliveries_v1(TEXT,INTEGER,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_lead_webhook_delivery_v1(
  p_expected_business_id UUID,p_delivery_id UUID,p_worker_id TEXT,p_claim_token UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service only' USING ERRCODE='42501';
  END IF;
  UPDATE public.lead_webhook_deliveries d SET
    status='delivered',delivered_at=pg_catalog.transaction_timestamp(),
    updated_at=pg_catalog.transaction_timestamp(),claimed_at=NULL,
    lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,last_error_code=NULL
  WHERE d.id=p_delivery_id AND d.business_id=p_expected_business_id
    AND d.status='processing' AND d.worker_id=btrim(p_worker_id)
    AND d.claim_token=p_claim_token AND d.lease_expires_at>=NOW();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_lead_webhook_delivery_v1(
  p_expected_business_id UUID,p_delivery_id UUID,p_worker_id TEXT,p_claim_token UUID,
  p_error_code TEXT,p_status_code INTEGER DEFAULT NULL,p_retry_after_seconds INTEGER DEFAULT NULL
)
RETURNS TABLE(status TEXT,next_available_at TIMESTAMPTZ,attempt_count INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_row public.lead_webhook_deliveries%ROWTYPE; v_delay INTEGER; v_eligible BOOLEAN;
  v_cancel_reason TEXT;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service only' USING ERRCODE='42501';
  END IF;
  IF p_error_code IS NULL
     OR p_error_code NOT IN('network_error','timeout','http_retryable','http_terminal',
      'destination_policy_rejected','redirect_refused')
     OR (p_status_code IS NOT NULL AND (p_status_code<100 OR p_status_code>599))
     OR (p_error_code IN('http_retryable','http_terminal') AND p_status_code IS NULL)
     OR (p_error_code='http_retryable' AND p_status_code NOT IN(408,425,429)
       AND NOT (p_status_code BETWEEN 500 AND 599))
     OR (p_error_code='http_terminal' AND NOT (p_status_code BETWEEN 400 AND 499
       AND p_status_code NOT IN(408,425,429)))
     OR (p_error_code NOT IN('http_retryable','http_terminal') AND p_status_code IS NOT NULL)
     OR (p_retry_after_seconds IS NOT NULL AND (p_retry_after_seconds<5 OR p_retry_after_seconds>3600)) THEN
    RAISE EXCEPTION 'invalid Lead webhook failure details' USING ERRCODE='22023';
  END IF;
  SELECT d.* INTO v_row FROM public.lead_webhook_deliveries d
  WHERE d.id=p_delivery_id AND d.business_id=p_expected_business_id
    AND d.status='processing' AND d.worker_id=btrim(p_worker_id)
    AND d.claim_token=p_claim_token AND d.lease_expires_at>=NOW() FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT w.enabled AND w.deleted_at IS NULL
      AND w.configuration_version=v_row.destination_configuration_version
      AND v_row.event_name=ANY(w.events),
    CASE WHEN w.deleted_at IS NOT NULL THEN 'destination_deleted'
      WHEN NOT w.enabled THEN 'destination_disabled'
      WHEN NOT (v_row.event_name=ANY(w.events)) THEN 'unsubscribed'
      ELSE 'destination_changed' END
  INTO v_eligible,v_cancel_reason FROM public.business_webhooks w
  WHERE w.id=v_row.destination_id AND w.business_id=v_row.business_id;
  IF v_eligible IS DISTINCT FROM TRUE THEN
    UPDATE public.lead_webhook_deliveries d SET status='canceled',
      canceled_at=pg_catalog.transaction_timestamp(),updated_at=pg_catalog.transaction_timestamp(),
      claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
      last_status_code=p_status_code,last_error_code=COALESCE(v_cancel_reason,'destination_deleted')
    WHERE d.id=v_row.id RETURNING d.* INTO v_row;
  ELSIF p_error_code IN('http_terminal','destination_policy_rejected','redirect_refused')
     OR v_row.attempt_count>=v_row.max_attempts THEN
    UPDATE public.lead_webhook_deliveries d SET status='dead_letter',
      dead_lettered_at=pg_catalog.transaction_timestamp(),updated_at=pg_catalog.transaction_timestamp(),
      claimed_at=NULL,lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
      last_status_code=p_status_code,last_error_code=p_error_code
    WHERE d.id=v_row.id RETURNING d.* INTO v_row;
  ELSE
    v_delay:=COALESCE(p_retry_after_seconds,
      LEAST(3600,15*power(2,LEAST(v_row.attempt_count-1,8))::INTEGER));
    UPDATE public.lead_webhook_deliveries d SET status='retry',
      available_at=pg_catalog.transaction_timestamp()+pg_catalog.make_interval(secs=>v_delay),
      updated_at=pg_catalog.transaction_timestamp(),claimed_at=NULL,
      lease_expires_at=NULL,worker_id=NULL,claim_token=NULL,
      last_status_code=p_status_code,last_error_code=p_error_code
    WHERE d.id=v_row.id RETURNING d.* INTO v_row;
  END IF;
  RETURN QUERY SELECT v_row.status,v_row.available_at,v_row.attempt_count;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID,TEXT,INTEGER,INTEGER) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fail_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID,TEXT,INTEGER,INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.read_lead_webhook_deliveries_v1(
  p_expected_business_id UUID,p_actor_id UUID,p_destination_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,p_before_created_at TIMESTAMPTZ DEFAULT NULL,p_before_id UUID DEFAULT NULL
)
RETURNS TABLE(
  delivery_id UUID,event_id UUID,destination_id UUID,destination_label TEXT,event_name TEXT,
  lifecycle_event_type TEXT,status TEXT,attempt_count INTEGER,max_attempts INTEGER,
  manual_retry_count INTEGER,last_status_code INTEGER,last_error_code TEXT,
  available_at TIMESTAMPTZ,created_at TIMESTAMPTZ,delivered_at TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,canceled_at TIMESTAMPTZ
) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT public.lead_webhook_actor_is_owner_admin(p_expected_business_id,p_actor_id) THEN
    RAISE EXCEPTION 'Lead webhook deliveries unavailable' USING ERRCODE='42501';
  END IF;
  IF p_limit IS NULL OR p_limit<1 OR p_limit>50
     OR ((p_before_created_at IS NULL)<>(p_before_id IS NULL)) THEN
    RAISE EXCEPTION 'invalid Lead webhook read bounds' USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT d.id,d.lifecycle_event_id,d.destination_id,d.destination_label,d.event_name,
    d.lifecycle_event_type,d.status,d.attempt_count,d.max_attempts,d.manual_retry_count,
    d.last_status_code,d.last_error_code,d.available_at,d.created_at,d.delivered_at,
    d.dead_lettered_at,d.canceled_at
  FROM public.lead_webhook_deliveries d
  WHERE d.business_id=p_expected_business_id
    AND (p_destination_id IS NULL OR d.destination_id=p_destination_id)
    AND (p_before_created_at IS NULL OR (d.created_at,d.id)<(p_before_created_at,p_before_id))
  ORDER BY d.created_at DESC,d.id DESC LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.read_lead_webhook_deliveries_v1(UUID,UUID,UUID,INTEGER,TIMESTAMPTZ,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_lead_webhook_deliveries_v1(UUID,UUID,UUID,INTEGER,TIMESTAMPTZ,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.retry_lead_webhook_delivery_v1(
  p_expected_business_id UUID,p_delivery_id UUID,p_actor_id UUID,p_operation_id UUID
)
RETURNS TABLE(
  delivery_id UUID,status TEXT,manual_retry_count INTEGER,audit_event_id UUID,replayed BOOLEAN
) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_row public.lead_webhook_deliveries%ROWTYPE; v_op public.lead_webhook_retry_operations%ROWTYPE;
  v_audit UUID:=gen_random_uuid();
BEGIN
  IF p_operation_id IS NULL OR NOT public.lead_webhook_actor_is_owner_admin(
      p_expected_business_id,p_actor_id) THEN
    RAISE EXCEPTION 'Lead webhook retry unavailable' USING ERRCODE='42501';
  END IF;
  SELECT o.* INTO v_op FROM public.lead_webhook_retry_operations o
  WHERE o.business_id=p_expected_business_id AND o.delivery_id=p_delivery_id
    AND o.operation_id=p_operation_id;
  IF FOUND THEN
    RETURN QUERY SELECT v_op.delivery_id,v_op.resulting_status,
      v_op.resulting_manual_retry_count,v_op.audit_event_id,TRUE;
    RETURN;
  END IF;
  SELECT d.* INTO v_row FROM public.lead_webhook_deliveries d
  WHERE d.id=p_delivery_id AND d.business_id=p_expected_business_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead webhook retry unavailable' USING ERRCODE='55000';
  END IF;
  SELECT o.* INTO v_op FROM public.lead_webhook_retry_operations o
  WHERE o.business_id=p_expected_business_id AND o.delivery_id=p_delivery_id
    AND o.operation_id=p_operation_id;
  IF FOUND THEN
    RETURN QUERY SELECT v_op.delivery_id,v_op.resulting_status,
      v_op.resulting_manual_retry_count,v_op.audit_event_id,TRUE;
    RETURN;
  END IF;
  IF v_row.status<>'dead_letter' OR v_row.manual_retry_count>=3
     OR (v_row.last_manual_retry_at IS NOT NULL
       AND v_row.last_manual_retry_at>pg_catalog.transaction_timestamp()-interval '5 minutes')
     OR NOT EXISTS(
       SELECT 1 FROM public.business_webhooks w
       WHERE w.id=v_row.destination_id AND w.business_id=v_row.business_id
         AND w.enabled AND w.deleted_at IS NULL
         AND w.configuration_version=v_row.destination_configuration_version
         AND v_row.event_name=ANY(w.events)
     ) THEN
    RAISE EXCEPTION 'Lead webhook retry unavailable' USING ERRCODE='55000';
  END IF;
  UPDATE public.lead_webhook_deliveries d SET status='pending',attempt_count=0,
    manual_retry_count=d.manual_retry_count+1,last_manual_retry_at=pg_catalog.transaction_timestamp(),
    available_at=pg_catalog.transaction_timestamp(),claimed_at=NULL,lease_expires_at=NULL,
    worker_id=NULL,claim_token=NULL,last_status_code=NULL,last_error_code=NULL,
    dead_lettered_at=NULL,updated_at=pg_catalog.transaction_timestamp()
  WHERE d.id=v_row.id RETURNING d.* INTO v_row;
  INSERT INTO public.lifecycle_events(
    id,business_id,event_type,effect_key,lead_id,actor_id,occurred_at,payload)
  SELECT v_audit,v_row.business_id,'lead_webhook_manual_retry_requested',
    'lead-webhook-retry:'||v_row.id::TEXT||':'||p_operation_id::TEXT,
    e.lead_id,p_actor_id,pg_catalog.transaction_timestamp(),
    pg_catalog.jsonb_build_object('delivery_id',v_row.id,'event_id',v_row.lifecycle_event_id,
      'destination_id',v_row.destination_id,'operation_id',p_operation_id)
  FROM public.lifecycle_events e
  WHERE e.id=v_row.lifecycle_event_id AND e.business_id=v_row.business_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lead webhook source event unavailable' USING ERRCODE='23503'; END IF;
  INSERT INTO public.lead_webhook_retry_operations(
    business_id,delivery_id,operation_id,actor_id,audit_event_id,
    resulting_status,resulting_manual_retry_count)
  VALUES(v_row.business_id,v_row.id,p_operation_id,p_actor_id,v_audit,
    v_row.status,v_row.manual_retry_count);
  RETURN QUERY SELECT v_row.id,v_row.status,v_row.manual_retry_count,v_audit,FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.retry_lead_webhook_delivery_v1(UUID,UUID,UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.retry_lead_webhook_delivery_v1(UUID,UUID,UUID,UUID) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.delete_business_webhook_v1(
  p_expected_business_id UUID,p_webhook_id UUID,p_actor_id UUID
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_previous TEXT:=current_setting('app.lead_webhook_destination_delete',TRUE);
  v_deleted BOOLEAN;
BEGIN
  IF NOT public.lead_webhook_actor_is_owner_admin(p_expected_business_id,p_actor_id) THEN
    RAISE EXCEPTION 'Webhook destination unavailable' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('app.lead_webhook_destination_delete','on',TRUE);
  UPDATE public.business_webhooks w SET enabled=FALSE,events='{}'::TEXT[],secret=NULL,
    url='https://deleted.invalid/',deleted_at=pg_catalog.transaction_timestamp(),
    updated_at=pg_catalog.transaction_timestamp()
  WHERE w.id=p_webhook_id AND w.business_id=p_expected_business_id AND w.deleted_at IS NULL;
  v_deleted:=FOUND;
  PERFORM set_config('app.lead_webhook_destination_delete',COALESCE(v_previous,''),TRUE);
  RETURN v_deleted;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_business_webhook_v1(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delete_business_webhook_v1(UUID,UUID,UUID) TO authenticated,service_role;

ALTER TABLE public.lead_webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_webhook_retry_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY lead_webhook_delivery_owner_admin_read ON public.lead_webhook_deliveries
  FOR SELECT USING(public.lead_webhook_actor_is_owner_admin(business_id,auth.uid()));
CREATE POLICY lead_webhook_retry_operation_owner_admin_read ON public.lead_webhook_retry_operations
  FOR SELECT USING(public.lead_webhook_actor_is_owner_admin(business_id,auth.uid()));

REVOKE ALL ON public.lead_webhook_deliveries FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON public.lead_webhook_retry_operations FROM PUBLIC,anon,authenticated,service_role;
REVOKE DELETE ON public.business_webhooks FROM PUBLIC,anon,authenticated,service_role;

COMMENT ON TABLE public.lead_webhook_deliveries IS
  'At-least-once, per-destination delivery queue for three canonical inbound Lead lifecycle events. Payload and IDs are immutable; no URL, secret or raw diagnostic is persisted.';
COMMENT ON COLUMN public.lead_webhook_deliveries.lifecycle_event_id IS
  'Stable external event ID. Delivery id is the stable per-destination idempotency key.';
