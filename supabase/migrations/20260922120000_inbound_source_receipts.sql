-- Slice 1a: source-owned inbound enquiry receipts.
--
-- Provider adapters are deliberately absent. Connections default disabled and
-- contain routing identity only: credentials and raw provider payloads do not
-- belong in this boundary.

CREATE TABLE public.lifecycle_source_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  channel_category TEXT NOT NULL CHECK (
    channel_category IN (
      'web','landing_form','facebook','email','phone','whatsapp','referral','other'
    )
  ),
  source_namespace TEXT NOT NULL CHECK (
    source_namespace ~ '^[a-z0-9][a-z0-9:_-]{0,127}$'
  ),
  status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled','active')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ,
  UNIQUE (business_id, source_namespace),
  UNIQUE (id, business_id),
  CHECK ((status = 'disabled') OR activated_at IS NOT NULL)
);

COMMENT ON TABLE public.lifecycle_source_connections IS
  'Service-owned, secret-free source namespaces. No connection is seeded or enabled by this migration.';

CREATE OR REPLACE FUNCTION public.guard_lifecycle_source_connection_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.channel_category IS DISTINCT FROM OLD.channel_category
     OR NEW.source_namespace IS DISTINCT FROM OLD.source_namespace
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'source connection identity is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER lifecycle_source_connections_immutable
  BEFORE UPDATE ON public.lifecycle_source_connections
  FOR EACH ROW EXECUTE FUNCTION public.guard_lifecycle_source_connection_identity();

ALTER TABLE public.leads
  ADD COLUMN source_connection_id UUID;

ALTER TABLE public.leads
  ADD CONSTRAINT leads_source_connection_business_fkey
  FOREIGN KEY (source_connection_id, business_id)
  REFERENCES public.lifecycle_source_connections (id, business_id)
  ON DELETE RESTRICT;

CREATE INDEX leads_source_connection_idx
  ON public.leads (business_id, source_connection_id)
  WHERE source_connection_id IS NOT NULL;

CREATE UNIQUE INDEX lifecycle_events_id_business_uidx
  ON public.lifecycle_events (id, business_id);
CREATE UNIQUE INDEX lifecycle_review_queue_id_business_uidx
  ON public.lifecycle_review_queue (id, business_id);

CREATE TABLE public.lifecycle_inbound_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  source_connection_id UUID NOT NULL,
  external_event_id TEXT NOT NULL CHECK (
    external_event_id = btrim(external_event_id)
    AND length(external_event_id) BETWEEN 1 AND 500
  ),
  event_class TEXT NOT NULL CHECK (event_class IN ('sales','non_sales')),
  provider_occurred_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  normalized_name TEXT CHECK (normalized_name IS NULL OR length(normalized_name) BETWEEN 1 AND 200),
  normalized_email TEXT CHECK (normalized_email IS NULL OR length(normalized_email) <= 320),
  normalized_phone TEXT CHECK (normalized_phone IS NULL OR length(normalized_phone) <= 32),
  normalized_subject TEXT CHECK (normalized_subject IS NULL OR length(normalized_subject) <= 200),
  normalized_summary TEXT CHECK (normalized_summary IS NULL OR length(normalized_summary) <= 1000),
  normalized_service TEXT CHECK (normalized_service IS NULL OR length(normalized_service) <= 160),
  normalized_suburb TEXT CHECK (normalized_suburb IS NULL OR length(normalized_suburb) <= 160),
  campaign_source TEXT CHECK (campaign_source IS NULL OR length(campaign_source) <= 100),
  campaign_medium TEXT CHECK (campaign_medium IS NULL OR length(campaign_medium) <= 100),
  campaign_name TEXT CHECK (campaign_name IS NULL OR length(campaign_name) <= 160),
  semantic_digest TEXT NOT NULL CHECK (semantic_digest ~ '^[0-9a-f]{64}$'),
  identity_digest TEXT CHECK (identity_digest IS NULL OR identity_digest ~ '^[0-9a-f]{64}$'),
  outcome TEXT NOT NULL CHECK (
    outcome IN ('non_sales','review_required','created','continued')
  ),
  lead_id UUID,
  lifecycle_event_id UUID NOT NULL,
  review_id UUID,
  actor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, source_connection_id, external_event_id),
  UNIQUE (id, business_id),
  FOREIGN KEY (source_connection_id, business_id)
    REFERENCES public.lifecycle_source_connections (id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (lead_id, business_id)
    REFERENCES public.leads (id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (lifecycle_event_id, business_id)
    REFERENCES public.lifecycle_events (id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (review_id, business_id)
    REFERENCES public.lifecycle_review_queue (id, business_id) ON DELETE RESTRICT
);

CREATE INDEX lifecycle_inbound_events_timeline_idx
  ON public.lifecycle_inbound_events (business_id, received_at DESC);

ALTER TABLE public.lifecycle_source_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lifecycle_inbound_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.lifecycle_source_connections FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lifecycle_source_connections TO service_role;

REVOKE ALL ON public.lifecycle_inbound_events FROM anon, authenticated;
GRANT SELECT ON public.lifecycle_inbound_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lifecycle_inbound_events TO service_role;

CREATE POLICY lifecycle_inbound_events_owner_admin_read
  ON public.lifecycle_inbound_events FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = lifecycle_inbound_events.business_id AND b.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = lifecycle_inbound_events.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
        AND bm.role = 'admin'
    )
  );

-- Replace, do not supplement, the permissive review read policy. PostgreSQL
-- ORs permissive policies, so a second inbound-only policy would not narrow it.
DROP POLICY IF EXISTS lifecycle_review_read ON public.lifecycle_review_queue;
CREATE POLICY lifecycle_review_read ON public.lifecycle_review_queue FOR SELECT USING (
  (
    EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id = lifecycle_review_queue.business_id AND b.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = lifecycle_review_queue.business_id
        AND bm.user_id = auth.uid()
        AND bm.status = 'active'
    )
  )
  AND CASE
    WHEN lifecycle_review_queue.review_type IN (
      'inbound_identity_incomplete',
      'inbound_identity_conflict',
      'inbound_continuation_conflict',
      'inbound_event_conflict'
    ) THEN (
      EXISTS (
        SELECT 1 FROM public.businesses b
        WHERE b.id = lifecycle_review_queue.business_id AND b.user_id = auth.uid()
      )
      OR EXISTS (
        SELECT 1 FROM public.business_members bm
        WHERE bm.business_id = lifecycle_review_queue.business_id
          AND bm.user_id = auth.uid()
          AND bm.status = 'active'
          AND bm.role = 'admin'
      )
    )
    ELSE NOT public.is_business_worker(lifecycle_review_queue.business_id)
  END
);

CREATE OR REPLACE FUNCTION public.record_inbound_enquiry_v1(
  p_source_connection_id UUID,
  p_expected_business_id UUID,
  p_actor_id UUID,
  p_external_event_id TEXT,
  p_event_class TEXT,
  p_occurred_at TIMESTAMPTZ,
  p_name TEXT,
  p_email TEXT,
  p_phone TEXT,
  p_subject TEXT,
  p_summary TEXT,
  p_service TEXT,
  p_suburb TEXT,
  p_campaign_source TEXT,
  p_campaign_medium TEXT,
  p_campaign_name TEXT,
  p_explicit_continuation_lead_id UUID
)
RETURNS TABLE (
  inbound_event_id UUID,
  business_id UUID,
  source_connection_id UUID,
  outcome TEXT,
  lead_id UUID,
  lifecycle_event_id UUID,
  review_required BOOLEAN,
  replayed BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_connection public.lifecycle_source_connections%ROWTYPE;
  v_existing public.lifecycle_inbound_events%ROWTYPE;
  v_lead public.leads%ROWTYPE;
  v_owner_id UUID;
  v_inbound_id UUID := gen_random_uuid();
  v_lifecycle_event_id UUID;
  v_review_id UUID;
  v_lead_id UUID;
  v_customer_id UUID;
  v_email_candidates UUID[] := '{}';
  v_phone_candidates UUID[] := '{}';
  v_identity_keys TEXT[] := '{}';
  v_external_event_id TEXT;
  v_name TEXT;
  v_email TEXT;
  v_phone TEXT;
  v_subject TEXT;
  v_summary TEXT;
  v_service TEXT;
  v_suburb TEXT;
  v_campaign_source TEXT;
  v_campaign_medium TEXT;
  v_campaign_name TEXT;
  v_semantic_digest TEXT;
  v_identity_digest TEXT;
  v_reason TEXT;
  v_review_type TEXT;
  v_source_type TEXT;
  v_email_valid BOOLEAN;
  v_phone_valid BOOLEAN;
  v_previous_writer TEXT := current_setting('app.lifecycle_account_writer', TRUE);
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service only' USING ERRCODE = '42501';
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'actor is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_connection
  FROM public.lifecycle_source_connections c
  WHERE c.id = p_source_connection_id
    AND c.business_id = p_expected_business_id
    AND c.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'active source connection not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT b.user_id INTO v_owner_id
  FROM public.businesses b WHERE b.id = v_connection.business_id;
  IF NOT FOUND OR NOT (
    p_actor_id = v_owner_id
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id = v_connection.business_id
        AND bm.user_id = p_actor_id
        AND bm.status = 'active'
        AND bm.role IN ('admin','editor')
    )
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_event_class IS NULL OR p_event_class NOT IN ('sales','non_sales') THEN
    RAISE EXCEPTION 'event class is required' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(p_external_event_id, '')) > 500
     OR length(COALESCE(p_name, '')) > 200
     OR length(COALESCE(p_email, '')) > 320
     OR length(COALESCE(p_phone, '')) > 32
     OR length(COALESCE(p_subject, '')) > 200
     OR length(COALESCE(p_summary, '')) > 1000
     OR length(COALESCE(p_service, '')) > 160
     OR length(COALESCE(p_suburb, '')) > 160
     OR length(COALESCE(p_campaign_source, '')) > 100
     OR length(COALESCE(p_campaign_medium, '')) > 100
     OR length(COALESCE(p_campaign_name, '')) > 160 THEN
    RAISE EXCEPTION 'inbound field exceeds accepted bound' USING ERRCODE = '22023';
  END IF;

  v_external_event_id := NULLIF(btrim(COALESCE(p_external_event_id, '')), '');
  IF v_external_event_id IS NULL THEN
    RAISE EXCEPTION 'external event id is required' USING ERRCODE = '22023';
  END IF;
  v_name := NULLIF(regexp_replace(btrim(COALESCE(p_name, '')), '[[:space:]]+', ' ', 'g'), '');
  v_email := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  v_phone := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_subject := NULLIF(regexp_replace(btrim(COALESCE(p_subject, '')), '[[:space:]]+', ' ', 'g'), '');
  v_summary := NULLIF(regexp_replace(btrim(COALESCE(p_summary, '')), '[[:space:]]+', ' ', 'g'), '');
  v_service := NULLIF(regexp_replace(btrim(COALESCE(p_service, '')), '[[:space:]]+', ' ', 'g'), '');
  v_suburb := NULLIF(regexp_replace(btrim(COALESCE(p_suburb, '')), '[[:space:]]+', ' ', 'g'), '');
  v_campaign_source := NULLIF(lower(regexp_replace(btrim(COALESCE(p_campaign_source, '')), '[[:space:]]+', ' ', 'g')), '');
  v_campaign_medium := NULLIF(lower(regexp_replace(btrim(COALESCE(p_campaign_medium, '')), '[[:space:]]+', ' ', 'g')), '');
  v_campaign_name := NULLIF(regexp_replace(btrim(COALESCE(p_campaign_name, '')), '[[:space:]]+', ' ', 'g'), '');

  IF length(COALESCE(v_name, '')) > 200
     OR length(COALESCE(v_email, '')) > 320
     OR length(COALESCE(v_phone, '')) > 32
     OR length(COALESCE(v_subject, '')) > 200
     OR length(COALESCE(v_summary, '')) > 1000
     OR length(COALESCE(v_service, '')) > 160
     OR length(COALESCE(v_suburb, '')) > 160
     OR length(COALESCE(v_campaign_source, '')) > 100
     OR length(COALESCE(v_campaign_medium, '')) > 100
     OR length(COALESCE(v_campaign_name, '')) > 160 THEN
    RAISE EXCEPTION 'normalized inbound field exceeds storage bound' USING ERRCODE = '22023';
  END IF;

  v_email_valid := v_email IS NOT NULL
    AND v_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$';
  v_phone_valid := v_phone IS NOT NULL AND v_phone ~ '^\+[1-9][0-9]{7,14}$';
  v_identity_digest := CASE WHEN v_email_valid OR v_phone_valid THEN
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
      'email', CASE WHEN v_email_valid THEN v_email END,
      'phone', CASE WHEN v_phone_valid THEN v_phone END
    )::TEXT, 'UTF8')), 'hex')
  END;
  v_semantic_digest := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'event_class', p_event_class,
    'occurred_at_epoch', CASE
      WHEN p_occurred_at IS NULL THEN NULL
      ELSE extract(epoch FROM p_occurred_at)
    END,
    'name', v_name,
    'email', v_email,
    'phone', v_phone,
    'subject', v_subject,
    'summary', v_summary,
    'service', v_service,
    'suburb', v_suburb,
    'campaign_source', v_campaign_source,
    'campaign_medium', v_campaign_medium,
    'campaign_name', v_campaign_name,
    'continuation_lead_id', p_explicit_continuation_lead_id
  )::TEXT, 'UTF8')), 'hex');

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'inbound-event:' || v_connection.business_id::TEXT || ':' ||
    v_connection.id::TEXT || ':' || v_external_event_id, 0
  ));

  SELECT * INTO v_existing
  FROM public.lifecycle_inbound_events e
  WHERE e.business_id = v_connection.business_id
    AND e.source_connection_id = v_connection.id
    AND e.external_event_id = v_external_event_id;
  IF FOUND THEN
    IF v_existing.semantic_digest = v_semantic_digest THEN
      RETURN QUERY SELECT
        v_existing.id, v_existing.business_id, v_existing.source_connection_id,
        v_existing.outcome, v_existing.lead_id, v_existing.lifecycle_event_id,
        v_existing.review_id IS NOT NULL, TRUE;
      RETURN;
    END IF;

    INSERT INTO public.lifecycle_review_queue (
      business_id, review_type, effect_key, details
    ) VALUES (
      v_connection.business_id,
      'inbound_event_conflict',
      'inbound-conflict:' || v_existing.id::TEXT || ':' || v_semantic_digest,
      jsonb_build_object(
        'inbound_event_id', v_existing.id,
        'reason_code', 'semantic_digest_conflict'
      )
    )
    ON CONFLICT ON CONSTRAINT lifecycle_review_queue_business_id_effect_key_key DO NOTHING;

    INSERT INTO public.lifecycle_events (
      business_id, event_type, effect_key, actor_id, occurred_at, payload
    ) VALUES (
      v_connection.business_id,
      'inbound_event_semantic_conflict',
      'inbound-conflict:' || v_existing.id::TEXT || ':' || v_semantic_digest,
      p_actor_id,
      now(),
      jsonb_build_object(
        'inbound_event_id', v_existing.id,
        'source_connection_id', v_connection.id,
        'decision', 'conflict'
      )
    )
    ON CONFLICT ON CONSTRAINT lifecycle_events_business_id_effect_key_key DO NOTHING
    RETURNING id INTO v_lifecycle_event_id;

    IF v_lifecycle_event_id IS NULL THEN
      SELECT e.id INTO v_lifecycle_event_id
      FROM public.lifecycle_events e
      WHERE e.business_id = v_connection.business_id
        AND e.effect_key = 'inbound-conflict:' || v_existing.id::TEXT || ':' || v_semantic_digest;
    END IF;

    RETURN QUERY SELECT
      v_existing.id, v_existing.business_id, v_existing.source_connection_id,
      'conflict'::TEXT, NULL::UUID, v_lifecycle_event_id, TRUE, FALSE;
    RETURN;
  END IF;

  IF p_event_class = 'non_sales' THEN
    v_reason := 'non_sales';
  ELSIF v_name IS NULL OR NOT (v_email_valid OR v_phone_valid) THEN
    v_reason := 'minimum_identity_incomplete';
    v_review_type := 'inbound_identity_incomplete';
  ELSE
    IF v_email_valid THEN
      v_identity_keys := array_append(v_identity_keys, 'email:' || v_email);
    END IF;
    IF v_phone_valid THEN
      v_identity_keys := array_append(v_identity_keys, 'phone:' || v_phone);
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(
      'inbound-identity:' || v_connection.business_id::TEXT || ':' || keys.identity_key, 0
    ))
    FROM unnest(v_identity_keys) AS keys(identity_key)
    ORDER BY keys.identity_key;

    -- Re-read candidates only after both identity locks are held. Email and
    -- phone are resolved independently across account and contact identities.
    IF v_email_valid THEN
      SELECT COALESCE(array_agg(DISTINCT candidate.account_id ORDER BY candidate.account_id), '{}')
      INTO v_email_candidates
      FROM (
        SELECT c.id AS account_id
        FROM public.customers c
        WHERE c.business_id = v_connection.business_id
          AND NOT c.archived AND lower(btrim(c.email)) = v_email
        UNION
        SELECT ct.account_id
        FROM public.account_contacts ct
        JOIN public.customers c ON c.id = ct.account_id AND c.business_id = ct.business_id
        WHERE ct.business_id = v_connection.business_id
          AND NOT ct.archived AND NOT c.archived AND lower(btrim(ct.email)) = v_email
      ) candidate;
    END IF;
    IF v_phone_valid THEN
      SELECT COALESCE(array_agg(DISTINCT candidate.account_id ORDER BY candidate.account_id), '{}')
      INTO v_phone_candidates
      FROM (
        SELECT c.id AS account_id
        FROM public.customers c
        WHERE c.business_id = v_connection.business_id
          AND NOT c.archived
          AND regexp_replace(btrim(COALESCE(c.phone, '')), '[[:space:]().-]+', '', 'g') = v_phone
        UNION
        SELECT ct.account_id
        FROM public.account_contacts ct
        JOIN public.customers c ON c.id = ct.account_id AND c.business_id = ct.business_id
        WHERE ct.business_id = v_connection.business_id
          AND NOT ct.archived AND NOT c.archived
          AND regexp_replace(btrim(COALESCE(ct.phone, '')), '[[:space:]().-]+', '', 'g') = v_phone
      ) candidate;
    END IF;

    IF cardinality(v_email_candidates) > 1 OR cardinality(v_phone_candidates) > 1
       OR (cardinality(v_email_candidates) = 1 AND cardinality(v_phone_candidates) = 1
           AND v_email_candidates[1] <> v_phone_candidates[1]) THEN
      v_reason := 'identity_candidates_conflict';
      v_review_type := 'inbound_identity_conflict';
    ELSE
      v_customer_id := COALESCE(v_email_candidates[1], v_phone_candidates[1]);

      IF v_customer_id IS NOT NULL AND v_email_valid AND cardinality(v_email_candidates) = 0
         AND EXISTS (
           SELECT 1 FROM (
             SELECT c.email AS value FROM public.customers c WHERE c.id = v_customer_id
             UNION ALL
             SELECT ct.email FROM public.account_contacts ct
             WHERE ct.business_id = v_connection.business_id AND ct.account_id = v_customer_id AND NOT ct.archived
           ) identities
           WHERE NULLIF(btrim(identities.value), '') IS NOT NULL
         ) THEN
        v_reason := 'matched_account_email_conflict';
        v_review_type := 'inbound_identity_conflict';
      ELSIF v_customer_id IS NOT NULL AND v_phone_valid AND cardinality(v_phone_candidates) = 0
         AND EXISTS (
           SELECT 1 FROM (
             SELECT c.phone AS value FROM public.customers c WHERE c.id = v_customer_id
             UNION ALL
             SELECT ct.phone FROM public.account_contacts ct
             WHERE ct.business_id = v_connection.business_id AND ct.account_id = v_customer_id AND NOT ct.archived
           ) identities
           WHERE NULLIF(btrim(identities.value), '') IS NOT NULL
         ) THEN
        v_reason := 'matched_account_phone_conflict';
        v_review_type := 'inbound_identity_conflict';
      END IF;
    END IF;
  END IF;

  IF p_event_class = 'sales' AND v_reason IS NULL
     AND p_explicit_continuation_lead_id IS NOT NULL THEN
    SELECT * INTO v_lead
    FROM public.leads l
    WHERE l.id = p_explicit_continuation_lead_id
      AND l.business_id = v_connection.business_id
      AND l.status NOT IN ('won','lost','disqualified')
    FOR UPDATE;
    IF NOT FOUND THEN
      v_reason := 'continuation_not_open';
      v_review_type := 'inbound_continuation_conflict';
    ELSIF v_lead.customer_id IS NOT NULL THEN
      IF v_customer_id IS DISTINCT FROM v_lead.customer_id THEN
        v_reason := 'continuation_account_conflict';
        v_review_type := 'inbound_continuation_conflict';
      ELSE
        v_lead_id := v_lead.id;
      END IF;
    ELSIF v_customer_id IS NOT NULL OR NOT (
      (v_email_valid AND lower(btrim(COALESCE(v_lead.email, ''))) = v_email)
      OR (v_phone_valid
          AND regexp_replace(btrim(COALESCE(v_lead.phone, '')), '[[:space:]().-]+', '', 'g') = v_phone)
    ) OR (
      v_email_valid
      AND NULLIF(lower(btrim(COALESCE(v_lead.email, ''))), '') IS NOT NULL
      AND lower(btrim(v_lead.email)) <> v_email
    ) OR (
      v_phone_valid
      AND NULLIF(regexp_replace(btrim(COALESCE(v_lead.phone, '')), '[[:space:]().-]+', '', 'g'), '') IS NOT NULL
      AND regexp_replace(btrim(v_lead.phone), '[[:space:]().-]+', '', 'g') <> v_phone
    ) THEN
      v_reason := 'continuation_identity_conflict';
      v_review_type := 'inbound_continuation_conflict';
    ELSE
      v_lead_id := v_lead.id;
    END IF;
  END IF;

  IF p_event_class = 'sales' AND v_reason IS NULL
     AND p_explicit_continuation_lead_id IS NULL THEN
    IF v_customer_id IS NULL THEN
      PERFORM set_config('app.lifecycle_account_writer', 'on', TRUE);
      INSERT INTO public.customers (
        business_id, user_id, name, email, phone, city, lifecycle_stage
      ) VALUES (
        v_connection.business_id, v_owner_id, v_name,
        CASE WHEN v_email_valid THEN v_email END,
        CASE WHEN v_phone_valid THEN v_phone END,
        v_suburb, 'lead'
      ) RETURNING id INTO v_customer_id;
      PERFORM set_config('app.lifecycle_account_writer', COALESCE(v_previous_writer, ''), TRUE);
    END IF;

    v_source_type := 'connection:' || v_connection.id::TEXT;
    INSERT INTO public.leads (
      business_id, user_id, name, email, phone, suburb, service, notes,
      status, source, utm_source, utm_medium, utm_campaign, customer_id,
      sources, source_refs, source_type, source_event_id,
      opportunity_operation_key, source_connection_id
    ) VALUES (
      v_connection.business_id, v_owner_id, v_name,
      CASE WHEN v_email_valid THEN v_email END,
      CASE WHEN v_phone_valid THEN v_phone END,
      v_suburb, v_service, COALESCE(v_summary, v_subject),
      'new', v_connection.channel_category, v_campaign_source,
      v_campaign_medium, v_campaign_name, v_customer_id,
      ARRAY[v_connection.channel_category],
      jsonb_build_array(jsonb_build_object(
        'inbound_event_id', v_inbound_id,
        'source_connection_id', v_connection.id
      )),
      v_source_type, v_external_event_id, v_inbound_id::TEXT, v_connection.id
    ) RETURNING id INTO v_lead_id;
  END IF;

  IF v_review_type IS NOT NULL THEN
    INSERT INTO public.lifecycle_review_queue (
      business_id, review_type, effect_key, details
    ) VALUES (
      v_connection.business_id, v_review_type,
      'inbound-review:' || v_inbound_id::TEXT,
      jsonb_build_object('inbound_event_id', v_inbound_id, 'reason_code', v_reason)
    ) RETURNING id INTO v_review_id;
  END IF;

  INSERT INTO public.lifecycle_events (
    business_id, event_type, effect_key, lead_id, customer_id,
    actor_id, occurred_at, payload
  ) VALUES (
    v_connection.business_id,
    CASE
      WHEN p_event_class = 'non_sales' THEN 'inbound_non_sales_recorded'
      WHEN v_review_id IS NOT NULL THEN 'inbound_review_required'
      WHEN p_explicit_continuation_lead_id IS NOT NULL THEN 'inbound_lead_continued'
      ELSE 'inbound_lead_created'
    END,
    'inbound-event:' || v_inbound_id::TEXT,
    v_lead_id, CASE WHEN v_review_id IS NULL THEN v_customer_id END,
    p_actor_id, COALESCE(p_occurred_at, now()),
    jsonb_build_object(
      'inbound_event_id', v_inbound_id,
      'source_connection_id', v_connection.id,
      'decision', CASE
        WHEN p_event_class = 'non_sales' THEN 'non_sales'
        WHEN v_review_id IS NOT NULL THEN 'review_required'
        WHEN p_explicit_continuation_lead_id IS NOT NULL THEN 'continued'
        ELSE 'created'
      END
    )
  ) RETURNING id INTO v_lifecycle_event_id;

  INSERT INTO public.lifecycle_inbound_events (
    id, business_id, source_connection_id, external_event_id, event_class,
    provider_occurred_at, normalized_name, normalized_email, normalized_phone,
    normalized_subject, normalized_summary, normalized_service, normalized_suburb,
    campaign_source, campaign_medium, campaign_name, semantic_digest,
    identity_digest, outcome, lead_id, lifecycle_event_id, review_id, actor_id
  ) VALUES (
    v_inbound_id, v_connection.business_id, v_connection.id, v_external_event_id,
    p_event_class, p_occurred_at, v_name, v_email, v_phone, v_subject, v_summary,
    v_service, v_suburb, v_campaign_source, v_campaign_medium, v_campaign_name,
    v_semantic_digest, v_identity_digest,
    CASE
      WHEN p_event_class = 'non_sales' THEN 'non_sales'
      WHEN v_review_id IS NOT NULL THEN 'review_required'
      WHEN p_explicit_continuation_lead_id IS NOT NULL THEN 'continued'
      ELSE 'created'
    END,
    v_lead_id, v_lifecycle_event_id, v_review_id, p_actor_id
  );

  RETURN QUERY SELECT
    v_inbound_id, v_connection.business_id, v_connection.id,
    CASE
      WHEN p_event_class = 'non_sales' THEN 'non_sales'
      WHEN v_review_id IS NOT NULL THEN 'review_required'
      WHEN p_explicit_continuation_lead_id IS NOT NULL THEN 'continued'
      ELSE 'created'
    END,
    v_lead_id, v_lifecycle_event_id, v_review_id IS NOT NULL, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.record_inbound_enquiry_v1(
  UUID,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,UUID
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_inbound_enquiry_v1(
  UUID,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,UUID
) TO service_role;

COMMENT ON FUNCTION public.record_inbound_enquiry_v1(
  UUID,UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,UUID
) IS 'Records one bounded normalized source event; no provider route or raw payload is accepted.';
