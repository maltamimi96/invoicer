-- Resolve only incomplete-identity inbound reviews into one new Lead.
-- Provider calls, customer promotion, payments, sends and outbox effects are
-- deliberately outside this command.

CREATE TABLE public.lifecycle_inbound_review_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE RESTRICT,
  review_id UUID NOT NULL,
  inbound_event_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  correction_version INTEGER NOT NULL DEFAULT 1 CHECK (correction_version = 1),
  correction_digest TEXT NOT NULL CHECK (correction_digest ~ '^[0-9a-f]{64}$'),
  corrected_name TEXT NOT NULL CHECK (
    corrected_name = btrim(corrected_name)
    AND length(corrected_name) BETWEEN 1 AND 200
  ),
  corrected_email TEXT CHECK (
    corrected_email IS NULL OR (
      corrected_email = lower(btrim(corrected_email))
      AND length(corrected_email) BETWEEN 1 AND 320
      AND corrected_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    )
  ),
  corrected_phone TEXT CHECK (
    corrected_phone IS NULL OR (
      corrected_phone = btrim(corrected_phone)
      AND length(corrected_phone) BETWEEN 1 AND 32
      AND corrected_phone ~ '^\+[1-9][0-9]{7,14}$'
    )
  ),
  actor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL,
  lead_id UUID NOT NULL,
  lifecycle_event_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (id, business_id),
  UNIQUE (business_id, review_id),
  UNIQUE (business_id, inbound_event_id),
  UNIQUE (business_id, operation_id),
  CHECK (corrected_email IS NOT NULL OR corrected_phone IS NOT NULL),
  FOREIGN KEY (review_id, business_id)
    REFERENCES public.lifecycle_review_queue(id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (inbound_event_id, business_id)
    REFERENCES public.lifecycle_inbound_events(id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (customer_id, business_id)
    REFERENCES public.customers(id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (lead_id, business_id)
    REFERENCES public.leads(id, business_id) ON DELETE RESTRICT,
  FOREIGN KEY (lifecycle_event_id, business_id)
    REFERENCES public.lifecycle_events(id, business_id) ON DELETE RESTRICT
);

COMMENT ON TABLE public.lifecycle_inbound_review_corrections IS
  'Append-only, command-owned correction evidence for resolved incomplete inbound identities.';

CREATE FUNCTION public.reject_inbound_review_correction_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'inbound review corrections are append-only' USING ERRCODE = '55000';
END;
$$;

ALTER FUNCTION public.reject_inbound_review_correction_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_inbound_review_correction_mutation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER lifecycle_inbound_review_corrections_append_only
  BEFORE UPDATE OR DELETE ON public.lifecycle_inbound_review_corrections
  FOR EACH ROW EXECUTE FUNCTION public.reject_inbound_review_correction_mutation();

ALTER TABLE public.lifecycle_inbound_review_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lifecycle_inbound_review_corrections
  FROM PUBLIC, anon, authenticated, service_role;

-- A direct authenticated queue update would bypass the correction and audit
-- invariants. Existing command-owned SECURITY DEFINER writers remain intact.
DROP POLICY IF EXISTS lifecycle_review_owner_admin_update
  ON public.lifecycle_review_queue;
REVOKE UPDATE ON public.lifecycle_review_queue FROM anon, authenticated;

CREATE FUNCTION public.resolve_inbound_identity_incomplete_private_v1(
  p_expected_business_id UUID,
  p_review_id UUID,
  p_operation_id UUID,
  p_actor_id UUID,
  p_name TEXT,
  p_email TEXT,
  p_phone TEXT
)
RETURNS TABLE (
  review_id UUID,
  inbound_event_id UUID,
  lead_id UUID,
  correction_id UUID,
  lifecycle_event_id UUID,
  replayed BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_review public.lifecycle_review_queue%ROWTYPE;
  v_inbound public.lifecycle_inbound_events%ROWTYPE;
  v_connection public.lifecycle_source_connections%ROWTYPE;
  v_correction public.lifecycle_inbound_review_corrections%ROWTYPE;
  v_owner_id UUID;
  v_customer_id UUID;
  v_lead_id UUID := gen_random_uuid();
  v_correction_id UUID := gen_random_uuid();
  v_lifecycle_event_id UUID := gen_random_uuid();
  v_email_candidates UUID[] := '{}';
  v_phone_candidates UUID[] := '{}';
  v_identity_keys TEXT[] := '{}';
  v_name TEXT;
  v_email TEXT;
  v_phone TEXT;
  v_digest TEXT;
  v_original_review_event_id UUID;
  v_previous_writer TEXT := pg_catalog.current_setting('app.lifecycle_account_writer', TRUE);
BEGIN
  IF p_expected_business_id IS NULL OR p_review_id IS NULL
     OR p_operation_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;

  -- The private implementation rechecks authority even though callers do so.
  SELECT b.user_id INTO v_owner_id
  FROM public.businesses b
  WHERE b.id = p_expected_business_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;
  IF v_owner_id IS DISTINCT FROM p_actor_id THEN
    PERFORM 1
    FROM public.business_members bm
    WHERE bm.business_id = p_expected_business_id
      AND bm.user_id = p_actor_id
      AND bm.status = 'active'
      AND bm.role = 'admin'
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Frozen order: tenant-qualified review, operation key, canonical identity
  -- keys in lexical order. Candidate reads occur only after all are held.
  SELECT r.* INTO v_review
  FROM public.lifecycle_review_queue r
  WHERE r.id = p_review_id
    AND r.business_id = p_expected_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound review unavailable' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'inbound-review-operation:' || p_expected_business_id::TEXT || ':' || p_operation_id::TEXT,
    0
  ));

  IF pg_catalog.jsonb_typeof(v_review.details->'inbound_event_id') = 'string'
     AND (v_review.details->>'inbound_event_id') ~
       '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_original_review_event_id := (v_review.details->>'inbound_event_id')::UUID;
  END IF;
  IF v_original_review_event_id IS NULL THEN
    RAISE EXCEPTION 'review has no typed inbound event' USING ERRCODE = '23514';
  END IF;

  SELECT i.* INTO v_inbound
  FROM public.lifecycle_inbound_events i
  WHERE i.id = v_original_review_event_id
    AND i.business_id = p_expected_business_id
    AND i.review_id = p_review_id
    AND i.outcome = 'review_required'
    AND i.lead_id IS NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'review inbound event is inconsistent' USING ERRCODE = '23514';
  END IF;

  SELECT c.* INTO v_connection
  FROM public.lifecycle_source_connections c
  WHERE c.id = v_inbound.source_connection_id
    AND c.business_id = p_expected_business_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'review source is inconsistent' USING ERRCODE = '23514';
  END IF;

  SELECT c.* INTO v_correction
  FROM public.lifecycle_inbound_review_corrections c
  WHERE c.business_id = p_expected_business_id
    AND c.review_id = p_review_id;
  IF FOUND AND (
    v_review.status IS DISTINCT FROM 'resolved'
    OR v_review.review_type IS DISTINCT FROM 'inbound_identity_incomplete'
    OR v_review.lead_id IS DISTINCT FROM v_correction.lead_id
    OR v_review.customer_id IS DISTINCT FROM v_correction.customer_id
    OR v_correction.inbound_event_id IS DISTINCT FROM v_inbound.id
  ) THEN
    RAISE EXCEPTION 'review correction state is inconsistent' USING ERRCODE = '23514';
  END IF;
  IF FOUND AND v_correction.operation_id IS DISTINCT FROM p_operation_id THEN
    RETURN QUERY SELECT
      v_correction.review_id, v_correction.inbound_event_id,
      v_correction.lead_id, v_correction.id,
      v_correction.lifecycle_event_id, TRUE;
    RETURN;
  END IF;

  IF length(COALESCE(p_name, '')) > 200
     OR length(COALESCE(p_email, '')) > 320
     OR length(COALESCE(p_phone, '')) > 32 THEN
    RAISE EXCEPTION 'corrected identity exceeds accepted bound' USING ERRCODE = '22023';
  END IF;

  v_name := NULLIF(pg_catalog.regexp_replace(btrim(COALESCE(p_name, '')), '[[:space:]]+', ' ', 'g'), '');
  v_email := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  v_phone := NULLIF(btrim(COALESCE(p_phone, '')), '');

  IF v_name IS NULL OR length(v_name) > 200 THEN
    RAISE EXCEPTION 'corrected name is required' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NOT NULL AND (
    length(v_email) > 320
    OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
  ) THEN
    RAISE EXCEPTION 'corrected email is invalid' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT NULL AND (
    length(v_phone) > 32 OR v_phone !~ '^\+[1-9][0-9]{7,14}$'
  ) THEN
    RAISE EXCEPTION 'corrected phone is invalid' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NULL AND v_phone IS NULL THEN
    RAISE EXCEPTION 'corrected email or phone is required' USING ERRCODE = '22023';
  END IF;

  v_digest := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'version', 1,
      'business_id', p_expected_business_id,
      'review_id', p_review_id,
      'inbound_event_id', v_inbound.id,
      'name', v_name,
      'email', v_email,
      'phone', v_phone
    )::TEXT,
    'UTF8'
  )), 'hex');

  IF v_correction.id IS NOT NULL THEN
    IF v_correction.inbound_event_id IS DISTINCT FROM v_inbound.id
       OR v_correction.correction_digest IS DISTINCT FROM v_digest THEN
      RAISE EXCEPTION 'operation id was already used for different corrected identity'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT
      v_correction.review_id, v_correction.inbound_event_id,
      v_correction.lead_id, v_correction.id,
      v_correction.lifecycle_event_id, TRUE;
    RETURN;
  END IF;

  PERFORM 1
  FROM public.lifecycle_inbound_review_corrections c
  WHERE c.business_id = p_expected_business_id
    AND c.operation_id = p_operation_id;
  IF FOUND THEN
    RAISE EXCEPTION 'operation id was already used for another review' USING ERRCODE = '23505';
  END IF;

  IF v_review.status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'resolved review has no complete correction' USING ERRCODE = '23514';
  END IF;
  IF v_review.review_type IS DISTINCT FROM 'inbound_identity_incomplete' THEN
    RAISE EXCEPTION 'review type cannot be resolved by this command' USING ERRCODE = '23514';
  END IF;

  IF v_email IS NOT NULL THEN
    v_identity_keys := pg_catalog.array_append(v_identity_keys, 'email:' || v_email);
  END IF;
  IF v_phone IS NOT NULL THEN
    v_identity_keys := pg_catalog.array_append(v_identity_keys, 'phone:' || v_phone);
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'inbound-identity:' || p_expected_business_id::TEXT || ':' || keys.identity_key,
    0
  ))
  FROM pg_catalog.unnest(v_identity_keys) AS keys(identity_key)
  ORDER BY keys.identity_key;

  IF v_email IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT candidate.account_id ORDER BY candidate.account_id), '{}')
    INTO v_email_candidates
    FROM (
      SELECT c.id AS account_id
      FROM public.customers c
      WHERE c.business_id = p_expected_business_id
        AND NOT c.archived
        AND lower(btrim(c.email)) = v_email
      UNION
      SELECT ct.account_id
      FROM public.account_contacts ct
      JOIN public.customers c
        ON c.id = ct.account_id AND c.business_id = ct.business_id
      WHERE ct.business_id = p_expected_business_id
        AND NOT ct.archived AND NOT c.archived
        AND lower(btrim(ct.email)) = v_email
    ) candidate;
  END IF;

  IF v_phone IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT candidate.account_id ORDER BY candidate.account_id), '{}')
    INTO v_phone_candidates
    FROM (
      SELECT c.id AS account_id
      FROM public.customers c
      WHERE c.business_id = p_expected_business_id
        AND NOT c.archived
        AND pg_catalog.regexp_replace(btrim(COALESCE(c.phone, '')), '[[:space:]().-]+', '', 'g') = v_phone
      UNION
      SELECT ct.account_id
      FROM public.account_contacts ct
      JOIN public.customers c
        ON c.id = ct.account_id AND c.business_id = ct.business_id
      WHERE ct.business_id = p_expected_business_id
        AND NOT ct.archived AND NOT c.archived
        AND pg_catalog.regexp_replace(btrim(COALESCE(ct.phone, '')), '[[:space:]().-]+', '', 'g') = v_phone
    ) candidate;
  END IF;

  IF pg_catalog.cardinality(v_email_candidates) > 1
     OR pg_catalog.cardinality(v_phone_candidates) > 1
     OR (
       pg_catalog.cardinality(v_email_candidates) = 1
       AND pg_catalog.cardinality(v_phone_candidates) = 1
       AND v_email_candidates[1] <> v_phone_candidates[1]
     ) THEN
    RAISE EXCEPTION 'corrected identity has conflicting account candidates' USING ERRCODE = '23514';
  END IF;

  v_customer_id := COALESCE(v_email_candidates[1], v_phone_candidates[1]);
  IF v_customer_id IS NOT NULL
     AND v_email IS NOT NULL
     AND pg_catalog.cardinality(v_email_candidates) = 0
     AND EXISTS (
       SELECT 1 FROM (
         SELECT c.email AS value
         FROM public.customers c
         WHERE c.id = v_customer_id AND c.business_id = p_expected_business_id
         UNION ALL
         SELECT ct.email
         FROM public.account_contacts ct
         WHERE ct.business_id = p_expected_business_id
           AND ct.account_id = v_customer_id AND NOT ct.archived
       ) identities
       WHERE NULLIF(btrim(identities.value), '') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'corrected email conflicts with matched account' USING ERRCODE = '23514';
  END IF;
  IF v_customer_id IS NOT NULL
     AND v_phone IS NOT NULL
     AND pg_catalog.cardinality(v_phone_candidates) = 0
     AND EXISTS (
       SELECT 1 FROM (
         SELECT c.phone AS value
         FROM public.customers c
         WHERE c.id = v_customer_id AND c.business_id = p_expected_business_id
         UNION ALL
         SELECT ct.phone
         FROM public.account_contacts ct
         WHERE ct.business_id = p_expected_business_id
           AND ct.account_id = v_customer_id AND NOT ct.archived
       ) identities
       WHERE NULLIF(pg_catalog.regexp_replace(btrim(COALESCE(identities.value, '')), '[[:space:]().-]+', '', 'g'), '') IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'corrected phone conflicts with matched account' USING ERRCODE = '23514';
  END IF;

  IF v_customer_id IS NULL THEN
    PERFORM pg_catalog.set_config('app.lifecycle_account_writer', 'on', TRUE);
    INSERT INTO public.customers (
      business_id, user_id, name, email, phone, city, lifecycle_stage
    ) VALUES (
      p_expected_business_id, v_owner_id, v_name, v_email, v_phone,
      v_inbound.normalized_suburb, 'lead'
    ) RETURNING id INTO v_customer_id;
    PERFORM pg_catalog.set_config(
      'app.lifecycle_account_writer', COALESCE(v_previous_writer, ''), TRUE
    );
  END IF;

  INSERT INTO public.leads (
    id, business_id, user_id, name, email, phone, suburb, service, notes,
    status, source, utm_source, utm_medium, utm_campaign, customer_id,
    sources, source_refs, source_type, source_event_id,
    opportunity_operation_key, source_connection_id
  ) VALUES (
    v_lead_id, p_expected_business_id, v_owner_id,
    v_name, v_email, v_phone,
    v_inbound.normalized_suburb, v_inbound.normalized_service,
    COALESCE(v_inbound.normalized_summary, v_inbound.normalized_subject),
    'new', v_connection.channel_category,
    v_inbound.campaign_source, v_inbound.campaign_medium, v_inbound.campaign_name,
    v_customer_id, ARRAY[v_connection.channel_category],
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'inbound_event_id', v_inbound.id,
      'source_connection_id', v_connection.id,
      'source_namespace', v_connection.source_namespace
    )),
    'connection:' || v_connection.id::TEXT,
    v_inbound.external_event_id,
    'inbound-resolution:' || p_operation_id::TEXT,
    v_connection.id
  );

  INSERT INTO public.lifecycle_events (
    id, business_id, event_type, effect_key, lead_id, customer_id,
    actor_id, occurred_at, payload
  ) VALUES (
    v_lifecycle_event_id, p_expected_business_id,
    'inbound_identity_incomplete_resolved',
    'inbound-review-resolution:' || p_review_id::TEXT,
    v_lead_id, v_customer_id, p_actor_id,
    pg_catalog.transaction_timestamp(),
    pg_catalog.jsonb_build_object(
      'review_id', p_review_id,
      'inbound_event_id', v_inbound.id,
      'correction_id', v_correction_id,
      'source_connection_id', v_connection.id,
      'decision', 'resolved_to_new_lead'
    )
  );

  INSERT INTO public.lifecycle_inbound_review_corrections (
    id, business_id, review_id, inbound_event_id, operation_id,
    correction_version, correction_digest, corrected_name, corrected_email,
    corrected_phone, actor_id, customer_id, lead_id, lifecycle_event_id
  ) VALUES (
    v_correction_id, p_expected_business_id, p_review_id, v_inbound.id,
    p_operation_id, 1, v_digest, v_name, v_email, v_phone,
    p_actor_id, v_customer_id, v_lead_id, v_lifecycle_event_id
  );

  UPDATE public.lifecycle_review_queue r
  SET status = 'resolved',
      lead_id = v_lead_id,
      customer_id = v_customer_id,
      resolved_at = pg_catalog.transaction_timestamp(),
      resolved_by = p_actor_id
  WHERE r.id = p_review_id
    AND r.business_id = p_expected_business_id
    AND r.status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'review resolution state changed' USING ERRCODE = '40001';
  END IF;

  RETURN QUERY SELECT
    p_review_id, v_inbound.id, v_lead_id, v_correction_id,
    v_lifecycle_event_id, FALSE;
END;
$$;

ALTER FUNCTION public.resolve_inbound_identity_incomplete_private_v1(
  UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_inbound_identity_incomplete_private_v1(
  UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.resolve_inbound_identity_incomplete_v1(
  p_expected_business_id UUID,
  p_review_id UUID,
  p_operation_id UUID,
  p_name TEXT,
  p_email TEXT,
  p_phone TEXT
)
RETURNS TABLE (
  review_id UUID,
  inbound_event_id UUID,
  lead_id UUID,
  correction_id UUID,
  lifecycle_event_id UUID,
  replayed BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_actor_id UUID; v_owner_id UUID;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL OR p_expected_business_id IS NULL THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;
  SELECT b.user_id INTO v_owner_id
  FROM public.businesses b
  WHERE b.id = p_expected_business_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;
  IF v_owner_id IS DISTINCT FROM v_actor_id THEN
    PERFORM 1 FROM public.business_members bm
    WHERE bm.business_id = p_expected_business_id
      AND bm.user_id = v_actor_id
      AND bm.status = 'active'
      AND bm.role = 'admin'
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN QUERY SELECT *
  FROM public.resolve_inbound_identity_incomplete_private_v1(
    p_expected_business_id, p_review_id, p_operation_id, v_actor_id,
    p_name, p_email, p_phone
  );
END;
$$;

ALTER FUNCTION public.resolve_inbound_identity_incomplete_v1(
  UUID, UUID, UUID, TEXT, TEXT, TEXT
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_inbound_identity_incomplete_v1(
  UUID, UUID, UUID, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_inbound_identity_incomplete_v1(
  UUID, UUID, UUID, TEXT, TEXT, TEXT
) TO authenticated;

CREATE FUNCTION public.resolve_api_key_inbound_identity_incomplete_v1(
  p_api_key_id UUID,
  p_expected_business_id UUID,
  p_review_id UUID,
  p_operation_id UUID,
  p_name TEXT,
  p_email TEXT,
  p_phone TEXT
)
RETURNS TABLE (
  review_id UUID,
  inbound_event_id UUID,
  lead_id UUID,
  correction_id UUID,
  lifecycle_event_id UUID,
  replayed BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_key public.business_api_keys%ROWTYPE; v_owner_id UUID;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_api_key_id IS NULL OR p_expected_business_id IS NULL THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;

  SELECT k.* INTO v_key
  FROM public.business_api_keys k
  WHERE k.id = p_api_key_id
    AND k.business_id = p_expected_business_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;

  SELECT b.user_id INTO v_owner_id
  FROM public.businesses b
  WHERE b.id = v_key.business_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;
  IF v_owner_id IS DISTINCT FROM v_key.user_id THEN
    PERFORM 1 FROM public.business_members bm
    WHERE bm.business_id = v_key.business_id
      AND bm.user_id = v_key.user_id
      AND bm.status = 'active'
      AND bm.role = 'admin'
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_key.revoked_at IS NOT NULL
     OR (v_key.expires_at IS NOT NULL
         AND v_key.expires_at <= pg_catalog.clock_timestamp())
     OR pg_catalog.array_ndims(v_key.scopes) IS DISTINCT FROM 1
     OR pg_catalog.array_position(v_key.scopes, NULL) IS NOT NULL
     OR NOT (
       COALESCE('inbound_reviews:write' = ANY(v_key.scopes), FALSE)
       OR COALESCE('admin' = ANY(v_key.scopes), FALSE)
     ) THEN
    RAISE EXCEPTION 'inbound review resolution denied' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY SELECT *
  FROM public.resolve_inbound_identity_incomplete_private_v1(
    v_key.business_id, p_review_id, p_operation_id, v_key.user_id,
    p_name, p_email, p_phone
  );
END;
$$;

ALTER FUNCTION public.resolve_api_key_inbound_identity_incomplete_v1(
  UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_api_key_inbound_identity_incomplete_v1(
  UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_api_key_inbound_identity_incomplete_v1(
  UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT
) TO service_role;

-- The open list contract stays unchanged. This separate detail projection can
-- return one resolved incomplete-identity item without widening list parsers.
CREATE FUNCTION public.project_inbound_review_detail_v2(
  p_business_id UUID,
  p_review_id UUID
)
RETURNS SETOF JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', r.id,
    'reviewType', r.review_type,
    'status', r.status,
    'createdAt', pg_catalog.to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'reasonCode', CASE WHEN r.details->>'reason_code' IN (
      'minimum_identity_incomplete','identity_candidates_conflict',
      'matched_account_email_conflict','matched_account_phone_conflict',
      'continuation_not_open','continuation_account_conflict',
      'continuation_identity_conflict','semantic_digest_conflict'
    ) THEN r.details->>'reason_code' ELSE NULL END,
    'sourceCategory', s.channel_category,
    'evidenceAvailable', i.id IS NOT NULL AND s.id IS NOT NULL,
    'sourceNamespace', s.source_namespace,
    'original', CASE WHEN i.id IS NULL OR s.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
      'name', pg_catalog.left(i.normalized_name, 200),
      'email', pg_catalog.left(i.normalized_email, 320),
      'phone', pg_catalog.left(i.normalized_phone, 32),
      'subject', pg_catalog.left(i.normalized_subject, 200),
      'service', pg_catalog.left(i.normalized_service, 160),
      'suburb', pg_catalog.left(i.normalized_suburb, 160)
    ) END,
    'correction', CASE WHEN r.status = 'resolved' THEN pg_catalog.jsonb_build_object(
      'name', c.corrected_name,
      'email', c.corrected_email,
      'phone', c.corrected_phone
    ) ELSE NULL END,
    'resolution', CASE WHEN r.status = 'resolved' THEN pg_catalog.jsonb_build_object(
      'leadId', c.lead_id,
      'correctionId', c.id,
      'lifecycleEventId', c.lifecycle_event_id,
      'resolvedAt', pg_catalog.to_char(r.resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) ELSE NULL END
  )
  FROM public.lifecycle_review_queue r
  LEFT JOIN public.lifecycle_inbound_events i
    ON i.business_id = r.business_id
   AND i.id = CASE
     WHEN pg_catalog.jsonb_typeof(r.details->'inbound_event_id') = 'string'
       AND (r.details->>'inbound_event_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     THEN (r.details->>'inbound_event_id')::UUID ELSE NULL END
   AND (r.review_type = 'inbound_event_conflict' OR i.review_id = r.id)
  LEFT JOIN public.lifecycle_source_connections s
    ON s.id = i.source_connection_id AND s.business_id = r.business_id
  LEFT JOIN public.lifecycle_inbound_review_corrections c
    ON c.business_id = r.business_id
   AND c.review_id = r.id
   AND c.inbound_event_id = i.id
  WHERE r.business_id = p_business_id
    AND r.id = p_review_id
    AND r.review_type IN (
      'inbound_identity_incomplete','inbound_identity_conflict',
      'inbound_continuation_conflict','inbound_event_conflict'
    )
    AND (
      r.status = 'open'
      OR (
        r.status = 'resolved'
        AND r.review_type = 'inbound_identity_incomplete'
        AND c.id IS NOT NULL
        AND r.lead_id = c.lead_id
        AND r.customer_id = c.customer_id
      )
    );
$$;

CREATE FUNCTION public.read_inbound_review_detail_v2(
  p_business_id UUID,
  p_review_id UUID
)
RETURNS SETOF JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM public.authorize_inbound_review_reader_v1(p_business_id, auth.uid());
  RETURN QUERY SELECT * FROM public.project_inbound_review_detail_v2(p_business_id, p_review_id);
END;
$$;

CREATE FUNCTION public.read_api_key_inbound_review_detail_v2(
  p_api_key_id UUID,
  p_business_id UUID,
  p_actor_id UUID,
  p_review_id UUID
)
RETURNS SETOF JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_key public.business_api_keys%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_api_key_id IS NULL OR p_business_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT k.* INTO v_key FROM public.business_api_keys k
  WHERE k.id = p_api_key_id
    AND k.business_id = p_business_id
    AND k.user_id = p_actor_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM public.authorize_inbound_review_reader_v1(v_key.business_id, v_key.user_id);
  IF v_key.revoked_at IS NOT NULL
    OR (v_key.expires_at IS NOT NULL AND v_key.expires_at <= pg_catalog.clock_timestamp())
    OR pg_catalog.array_ndims(v_key.scopes) IS DISTINCT FROM 1
    OR pg_catalog.array_position(v_key.scopes, NULL) IS NOT NULL
    OR NOT (
      COALESCE('inbound_reviews:read' = ANY(v_key.scopes), FALSE)
      OR COALESCE('admin' = ANY(v_key.scopes), FALSE)
    ) THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.project_inbound_review_detail_v2(
    v_key.business_id, p_review_id
  );
END;
$$;

ALTER FUNCTION public.project_inbound_review_detail_v2(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.read_inbound_review_detail_v2(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.read_api_key_inbound_review_detail_v2(UUID, UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.project_inbound_review_detail_v2(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.read_inbound_review_detail_v2(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.read_api_key_inbound_review_detail_v2(UUID, UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_inbound_review_detail_v2(UUID, UUID)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.read_api_key_inbound_review_detail_v2(UUID, UUID, UUID, UUID)
  TO service_role;

