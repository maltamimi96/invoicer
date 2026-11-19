-- Read-only owner/admin queue. No resolution, evidence mutation or activation.
CREATE INDEX lifecycle_review_inbound_open_page_idx
  ON public.lifecycle_review_queue (business_id, created_at DESC, id DESC)
  WHERE status = 'open' AND review_type IN (
    'inbound_identity_incomplete','inbound_identity_conflict',
    'inbound_continuation_conflict','inbound_event_conflict'
  );

-- Private helpers are callable only by their controlled owner through wrappers.
CREATE FUNCTION public.authorize_inbound_review_reader_v1(p_business_id UUID, p_actor_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_owner UUID;
BEGIN
  IF p_actor_id IS NULL OR p_business_id IS NULL THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT b.user_id INTO v_owner FROM public.businesses b WHERE b.id = p_business_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501'; END IF;
  IF v_owner IS DISTINCT FROM p_actor_id THEN
    PERFORM 1 FROM public.business_members bm
    WHERE bm.business_id = p_business_id AND bm.user_id = p_actor_id
      AND bm.status = 'active' AND bm.role = 'admin' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501'; END IF;
  END IF;
END;
$$;

CREATE FUNCTION public.project_inbound_reviews_v1(
  p_business_id UUID, p_review_id UUID, p_limit INTEGER, p_cursor JSONB
)
RETURNS SETOF JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_at TIMESTAMPTZ; v_id UUID;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50
     OR (p_review_id IS NOT NULL AND p_cursor IS NOT NULL) THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '22023';
  END IF;
  IF p_cursor IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_cursor) IS DISTINCT FROM 'object'
      OR pg_catalog.octet_length(p_cursor::TEXT) > 512 THEN
      RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_cursor)) <> 4
      OR p_cursor->'v' IS DISTINCT FROM '1'::JSONB
      OR p_cursor->>'businessId' IS DISTINCT FROM p_business_id::TEXT
      OR pg_catalog.jsonb_typeof(p_cursor->'createdAt') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(p_cursor->'id') IS DISTINCT FROM 'string'
      OR (p_cursor->>'createdAt') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$'
      OR (p_cursor->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_at := (p_cursor->>'createdAt')::TIMESTAMPTZ;
      v_id := (p_cursor->>'id')::UUID;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '22023';
    END;
  END IF;
  RETURN QUERY
  SELECT pg_catalog.jsonb_build_object(
    'id', q.id, 'reviewType', q.review_type, 'status', 'open',
    'createdAt', pg_catalog.to_char(q.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'reasonCode', CASE WHEN q.details->>'reason_code' IN (
      'minimum_identity_incomplete','identity_candidates_conflict',
      'matched_account_email_conflict','matched_account_phone_conflict',
      'continuation_not_open','continuation_account_conflict',
      'continuation_identity_conflict','semantic_digest_conflict'
    ) THEN q.details->>'reason_code' ELSE NULL END,
    'sourceCategory', c.channel_category, 'evidenceAvailable', i.id IS NOT NULL AND c.id IS NOT NULL
  ) || CASE WHEN p_review_id IS NULL THEN '{}'::JSONB ELSE pg_catalog.jsonb_build_object(
    'sourceNamespace', c.source_namespace,
    'original', CASE WHEN i.id IS NULL OR c.id IS NULL THEN NULL ELSE pg_catalog.jsonb_build_object(
      'name', pg_catalog.left(i.normalized_name, 200),
      'email', pg_catalog.left(i.normalized_email, 320),
      'phone', pg_catalog.left(i.normalized_phone, 32),
      'subject', pg_catalog.left(i.normalized_subject, 200),
      'service', pg_catalog.left(i.normalized_service, 160),
      'suburb', pg_catalog.left(i.normalized_suburb, 160)
    ) END
  ) END
  FROM (
    SELECT r.* FROM public.lifecycle_review_queue r
    WHERE r.business_id = p_business_id AND r.status = 'open'
      AND r.review_type IN ('inbound_identity_incomplete','inbound_identity_conflict',
        'inbound_continuation_conflict','inbound_event_conflict')
      AND (p_review_id IS NULL OR r.id = p_review_id)
      AND (v_at IS NULL OR (r.created_at, r.id) < (v_at, v_id))
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT CASE WHEN p_review_id IS NULL THEN p_limit + 1 ELSE 1 END
  ) q
  LEFT JOIN public.lifecycle_inbound_events i
    ON i.business_id = p_business_id AND i.id = CASE
      WHEN pg_catalog.jsonb_typeof(q.details->'inbound_event_id') = 'string'
        AND (q.details->>'inbound_event_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (q.details->>'inbound_event_id')::UUID ELSE NULL END
    AND (q.review_type = 'inbound_event_conflict' OR i.review_id = q.id)
  LEFT JOIN public.lifecycle_source_connections c
    ON c.id = i.source_connection_id AND c.business_id = p_business_id
  ORDER BY q.created_at DESC, q.id DESC;
END;
$$;

CREATE FUNCTION public.read_inbound_reviews_v1(
  p_business_id UUID, p_review_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 25, p_cursor JSONB DEFAULT NULL
)
RETURNS SETOF JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  PERFORM public.authorize_inbound_review_reader_v1(p_business_id, auth.uid());
  RETURN QUERY SELECT * FROM public.project_inbound_reviews_v1(p_business_id, p_review_id, p_limit, p_cursor);
END;
$$;

CREATE FUNCTION public.read_api_key_inbound_reviews_v1(
  p_api_key_id UUID, p_business_id UUID, p_actor_id UUID,
  p_review_id UUID DEFAULT NULL, p_limit INTEGER DEFAULT 25, p_cursor JSONB DEFAULT NULL
)
RETURNS SETOF JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_key public.business_api_keys%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_api_key_id IS NULL
    OR p_business_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT k.* INTO v_key FROM public.business_api_keys k
  WHERE k.id = p_api_key_id AND k.business_id = p_business_id AND k.user_id = p_actor_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501'; END IF;
  -- Same lock order as intake: key before business/member. No source binding needed.
  PERFORM public.authorize_inbound_review_reader_v1(v_key.business_id, v_key.user_id);
  IF v_key.revoked_at IS NOT NULL
    OR (v_key.expires_at IS NOT NULL AND v_key.expires_at <= pg_catalog.clock_timestamp())
    OR pg_catalog.array_ndims(v_key.scopes) IS DISTINCT FROM 1
    OR pg_catalog.array_position(v_key.scopes, NULL) IS NOT NULL
    OR NOT (COALESCE('inbound_reviews:read' = ANY(v_key.scopes), false)
      OR COALESCE('admin' = ANY(v_key.scopes), false)) THEN
    RAISE EXCEPTION 'Review unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.project_inbound_reviews_v1(v_key.business_id, p_review_id, p_limit, p_cursor);
END;
$$;

ALTER FUNCTION public.authorize_inbound_review_reader_v1(UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.project_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB) OWNER TO postgres;
ALTER FUNCTION public.read_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB) OWNER TO postgres;
ALTER FUNCTION public.read_api_key_inbound_reviews_v1(UUID, UUID, UUID, UUID, INTEGER, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.authorize_inbound_review_reader_v1(UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.project_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.read_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.read_api_key_inbound_reviews_v1(UUID, UUID, UUID, UUID, INTEGER, JSONB) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_inbound_reviews_v1(UUID, UUID, INTEGER, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.read_api_key_inbound_reviews_v1(UUID, UUID, UUID, UUID, INTEGER, JSONB) TO service_role;
