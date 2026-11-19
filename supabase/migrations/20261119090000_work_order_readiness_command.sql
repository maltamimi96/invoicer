-- Prepared-only atomic work-order readiness command.
-- Application writers are deliberately not switched to this RPC until a
-- later reviewed database apply and writer-cutover checkpoint.

CREATE OR REPLACE FUNCTION public.apply_work_order_readiness_v1(
  p_expected_business_id UUID,
  p_work_order_id UUID,
  p_actor_id UUID,
  p_address_mode TEXT,
  p_site_id UUID,
  p_custom_address TEXT,
  p_member_profile_ids UUID[]
)
RETURNS TABLE (
  work_order_id UUID,
  business_id UUID,
  site_id UUID,
  property_address TEXT,
  status TEXT,
  assignment_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_business public.businesses%ROWTYPE;
  v_work_order public.work_orders%ROWTYPE;
  v_role TEXT;
  v_member_rows INTEGER;
  v_address TEXT;
  v_status TEXT;
  v_customer_id UUID;
  v_primary_profile_id UUID;
  v_primary_user_id UUID;
  v_primary_email TEXT;
BEGIN
  IF p_expected_business_id IS NULL OR p_work_order_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT b.* INTO v_business
  FROM public.businesses b
  WHERE b.id = p_expected_business_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;

  IF v_business.user_id = p_actor_id THEN
    v_role := 'owner';
  ELSE
    SELECT bm.role INTO v_role
    FROM public.business_members bm
    WHERE bm.business_id = p_expected_business_id
      AND bm.user_id = p_actor_id
      AND bm.status = 'active'
    ORDER BY bm.id
    LIMIT 1
    FOR SHARE;
  END IF;
  IF v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT wo.* INTO v_work_order
  FROM public.work_orders wo
  WHERE wo.id = p_work_order_id
    AND wo.business_id = p_expected_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;

  IF v_work_order.customer_id IS NOT NULL THEN
    SELECT c.id INTO v_customer_id
    FROM public.customers c
    WHERE c.id = v_work_order.customer_id
      AND c.business_id = p_expected_business_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_address_mode IS NULL OR p_address_mode NOT IN ('saved_site', 'custom', 'clear', 'keep') THEN
    RAISE EXCEPTION 'Invalid address mode' USING ERRCODE = '22023';
  END IF;

  IF p_address_mode = 'keep' THEN
    IF p_site_id IS NOT NULL OR p_custom_address IS NOT NULL THEN
      RAISE EXCEPTION 'Keep mode does not accept address values' USING ERRCODE = '22023';
    END IF;
    v_address := v_work_order.property_address;
  ELSIF p_address_mode = 'saved_site' THEN
    IF p_site_id IS NULL OR p_custom_address IS NOT NULL
      OR v_work_order.customer_id IS NULL THEN
      RAISE EXCEPTION 'Invalid saved site selection' USING ERRCODE = '22023';
    END IF;
    SELECT pg_catalog.concat_ws(', ',
      NULLIF(pg_catalog.btrim(s.address), ''),
      NULLIF(pg_catalog.btrim(s.city), ''),
      NULLIF(pg_catalog.btrim(s.postcode), ''),
      NULLIF(pg_catalog.btrim(s.country), '')
    ) INTO v_address
    FROM public.sites s
    WHERE s.id = p_site_id
      AND s.business_id = p_expected_business_id
      AND s.account_id = v_work_order.customer_id
      AND s.archived = false
    FOR SHARE;
    IF NOT FOUND OR pg_catalog.length(v_address) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Invalid saved site selection' USING ERRCODE = '22023';
    END IF;
  ELSIF p_address_mode = 'custom' THEN
    IF p_site_id IS NOT NULL THEN
      RAISE EXCEPTION 'Custom address cannot include a site' USING ERRCODE = '22023';
    END IF;
    v_address := NULLIF(pg_catalog.btrim(p_custom_address), '');
    IF v_address IS NULL OR pg_catalog.length(v_address) > 500 THEN
      RAISE EXCEPTION 'Invalid custom address' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF p_site_id IS NOT NULL OR p_custom_address IS NOT NULL THEN
      RAISE EXCEPTION 'Clear mode does not accept address values' USING ERRCODE = '22023';
    END IF;
    v_address := NULL;
  END IF;

  IF p_member_profile_ids IS NOT NULL THEN
    IF pg_catalog.cardinality(p_member_profile_ids) > 50
      OR (pg_catalog.cardinality(p_member_profile_ids) > 0
        AND pg_catalog.array_ndims(p_member_profile_ids) IS DISTINCT FROM 1)
      OR pg_catalog.array_position(p_member_profile_ids, NULL) IS NOT NULL
      OR (SELECT pg_catalog.count(DISTINCT candidate)
          FROM pg_catalog.unnest(p_member_profile_ids) AS candidate)
         IS DISTINCT FROM pg_catalog.cardinality(p_member_profile_ids) THEN
      RAISE EXCEPTION 'Invalid worker selection' USING ERRCODE = '22023';
    END IF;

    SELECT pg_catalog.count(*) INTO v_member_rows
    FROM (
      SELECT mp.id
      FROM public.member_profiles mp
      WHERE mp.business_id = p_expected_business_id
        AND mp.is_active = true
        AND mp.id = ANY(p_member_profile_ids)
      ORDER BY mp.id
      FOR SHARE
    ) allowed_profiles;
    IF v_member_rows IS DISTINCT FROM pg_catalog.cardinality(p_member_profile_ids) THEN
      RAISE EXCEPTION 'Invalid worker selection' USING ERRCODE = '22023';
    END IF;

    IF pg_catalog.cardinality(p_member_profile_ids) > 0 THEN
      SELECT mp.id, mp.user_id, mp.email
      INTO v_primary_profile_id, v_primary_user_id, v_primary_email
      FROM public.member_profiles mp
      WHERE mp.business_id = p_expected_business_id
        AND mp.is_active = true
        AND mp.id = (
          SELECT pg_catalog.min(worker_id::TEXT)::UUID
          FROM pg_catalog.unnest(p_member_profile_ids) AS worker(worker_id)
        )
      FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid worker selection' USING ERRCODE = '22023';
      END IF;
    END IF;

    DELETE FROM public.work_order_assignments wa
    WHERE wa.work_order_id = p_work_order_id
      AND wa.business_id = p_expected_business_id;

    INSERT INTO public.work_order_assignments (
      work_order_id, business_id, member_profile_id, assigned_by
    )
    SELECT p_work_order_id, p_expected_business_id, worker.worker_id, p_actor_id
    FROM pg_catalog.unnest(p_member_profile_ids) AS worker(worker_id);

    v_status := CASE
      WHEN pg_catalog.cardinality(p_member_profile_ids) > 0 AND v_work_order.status = 'draft'
        THEN 'assigned'
      WHEN pg_catalog.cardinality(p_member_profile_ids) = 0 AND v_work_order.status = 'assigned'
        THEN 'draft'
      ELSE v_work_order.status
    END;
  ELSE
    v_status := v_work_order.status;
  END IF;

  UPDATE public.work_orders wo
  SET site_id = CASE
        WHEN p_address_mode = 'keep' THEN wo.site_id
        WHEN p_address_mode = 'saved_site' THEN p_site_id
        ELSE NULL
      END,
      property_address = CASE
        WHEN p_address_mode = 'keep' THEN wo.property_address
        ELSE v_address
      END,
      -- Multi-worker assignments are authoritative. Mirror one deterministic
      -- selected profile into legacy fields for booking/worker compatibility;
      -- empty clears them and null preserves them.
      assigned_to = CASE
        WHEN p_member_profile_ids IS NULL THEN wo.assigned_to
        WHEN pg_catalog.cardinality(p_member_profile_ids) = 0 THEN NULL
        ELSE v_primary_user_id
      END,
      assigned_to_email = CASE
        WHEN p_member_profile_ids IS NULL THEN wo.assigned_to_email
        WHEN pg_catalog.cardinality(p_member_profile_ids) = 0 THEN NULL
        ELSE v_primary_email
      END,
      assigned_to_profile_id = CASE
        WHEN p_member_profile_ids IS NULL THEN wo.assigned_to_profile_id
        WHEN pg_catalog.cardinality(p_member_profile_ids) = 0 THEN NULL
        ELSE v_primary_profile_id
      END,
      status = v_status
  WHERE wo.id = p_work_order_id
    AND wo.business_id = p_expected_business_id;

  RETURN QUERY
  SELECT wo.id, wo.business_id, wo.site_id, wo.property_address, wo.status,
    (SELECT pg_catalog.count(*)::INTEGER
     FROM public.work_order_assignments wa
     WHERE wa.work_order_id = wo.id AND wa.business_id = wo.business_id)
  FROM public.work_orders wo
  WHERE wo.id = p_work_order_id AND wo.business_id = p_expected_business_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_work_order_readiness_v1(
  p_expected_business_id UUID,
  p_work_order_id UUID,
  p_address_mode TEXT,
  p_site_id UUID,
  p_custom_address TEXT,
  p_member_profile_ids UUID[]
)
RETURNS TABLE (
  work_order_id UUID, business_id UUID, site_id UUID, property_address TEXT,
  status TEXT, assignment_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.apply_work_order_readiness_v1(
    p_expected_business_id, p_work_order_id, auth.uid(), p_address_mode,
    p_site_id, p_custom_address, p_member_profile_ids
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_api_key_work_order_readiness_v1(
  p_api_key_id UUID,
  p_expected_business_id UUID,
  p_actor_id UUID,
  p_work_order_id UUID,
  p_address_mode TEXT,
  p_site_id UUID,
  p_custom_address TEXT,
  p_member_profile_ids UUID[]
)
RETURNS TABLE (
  work_order_id UUID, business_id UUID, site_id UUID, property_address TEXT,
  status TEXT, assignment_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_key public.business_api_keys%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_api_key_id IS NULL
    OR p_expected_business_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;
  SELECT k.* INTO v_key
  FROM public.business_api_keys k
  WHERE k.id = p_api_key_id
    AND k.business_id = p_expected_business_id
    AND k.user_id = p_actor_id
  FOR SHARE;
  IF NOT FOUND OR v_key.revoked_at IS NOT NULL
    OR (v_key.expires_at IS NOT NULL AND v_key.expires_at <= pg_catalog.clock_timestamp())
    OR pg_catalog.array_ndims(v_key.scopes) IS DISTINCT FROM 1
    OR pg_catalog.array_position(v_key.scopes, NULL) IS NOT NULL
    OR NOT (COALESCE('work_orders:write' = ANY(v_key.scopes), false)
      OR COALESCE('admin' = ANY(v_key.scopes), false)) THEN
    RAISE EXCEPTION 'Work order readiness unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.apply_work_order_readiness_v1(
    p_expected_business_id, p_work_order_id, p_actor_id, p_address_mode,
    p_site_id, p_custom_address, p_member_profile_ids
  );
END;
$$;

ALTER FUNCTION public.apply_work_order_readiness_v1(UUID, UUID, UUID, TEXT, UUID, TEXT, UUID[]) OWNER TO postgres;
ALTER FUNCTION public.set_work_order_readiness_v1(UUID, UUID, TEXT, UUID, TEXT, UUID[]) OWNER TO postgres;
ALTER FUNCTION public.set_api_key_work_order_readiness_v1(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, UUID[]) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.apply_work_order_readiness_v1(UUID, UUID, UUID, TEXT, UUID, TEXT, UUID[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_work_order_readiness_v1(UUID, UUID, TEXT, UUID, TEXT, UUID[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_api_key_work_order_readiness_v1(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, UUID[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_work_order_readiness_v1(UUID, UUID, TEXT, UUID, TEXT, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_api_key_work_order_readiness_v1(UUID, UUID, UUID, UUID, TEXT, UUID, TEXT, UUID[]) TO service_role;

