-- Dormant API-key adapters. This migration creates no binding or connection.
CREATE UNIQUE INDEX business_api_keys_id_business_uidx
  ON public.business_api_keys (id, business_id);

CREATE TABLE public.lifecycle_api_key_source_bindings (
  api_key_id UUID PRIMARY KEY,
  business_id UUID NOT NULL,
  source_connection_id UUID NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  FOREIGN KEY (api_key_id, business_id)
    REFERENCES public.business_api_keys (id, business_id) ON DELETE CASCADE,
  FOREIGN KEY (source_connection_id, business_id)
    REFERENCES public.lifecycle_source_connections (id, business_id) ON DELETE RESTRICT
);

COMMENT ON TABLE public.lifecycle_api_key_source_bindings IS
  'Default-disabled credential/source bindings. No setup, activation or provider-authentication capability is exposed.';

CREATE FUNCTION public.guard_inbound_api_key_binding_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.api_key_id IS DISTINCT FROM OLD.api_key_id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.source_connection_id IS DISTINCT FROM OLD.source_connection_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'inbound binding identity is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.guard_inbound_api_key_binding_identity() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_inbound_api_key_binding_identity() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER lifecycle_api_key_source_bindings_immutable
  BEFORE UPDATE ON public.lifecycle_api_key_source_bindings
  FOR EACH ROW EXECUTE FUNCTION public.guard_inbound_api_key_binding_identity();

ALTER TABLE public.lifecycle_api_key_source_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lifecycle_api_key_source_bindings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.lifecycle_api_key_source_bindings TO service_role;

CREATE FUNCTION public.record_api_key_inbound_enquiry_v1(
  p_api_key_id UUID,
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
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_key public.business_api_keys%ROWTYPE;
  v_binding public.lifecycle_api_key_source_bindings%ROWTYPE;
  v_connection public.lifecycle_source_connections%ROWTYPE;
  v_owner UUID;
BEGIN
  IF p_api_key_id IS NULL OR p_expected_business_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
  END IF;

  -- Fixed lock order: key, binding, source, business, then membership.
  -- SHARE blocks revocation/configuration/role updates until this call commits.
  SELECT k.* INTO v_key FROM public.business_api_keys k
  WHERE k.id = p_api_key_id
    AND k.business_id = p_expected_business_id AND k.user_id = p_actor_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
  END IF;

  SELECT b.* INTO v_binding FROM public.lifecycle_api_key_source_bindings b
  WHERE b.api_key_id = v_key.id AND b.business_id = v_key.business_id AND b.enabled
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
  END IF;

  SELECT c.* INTO v_connection FROM public.lifecycle_source_connections c
  WHERE c.id = v_binding.source_connection_id
    AND c.business_id = v_key.business_id AND c.status = 'active'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
  END IF;

  SELECT b.user_id INTO v_owner FROM public.businesses b
  WHERE b.id = v_key.business_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
  END IF;
  IF v_key.user_id IS DISTINCT FROM v_owner THEN
    PERFORM 1 FROM public.business_members bm
    WHERE bm.business_id = v_key.business_id AND bm.user_id = v_key.user_id
      AND bm.status = 'active' AND bm.role IN ('admin', 'editor')
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Recheck time after acquiring locks; do not let a wait extend an expired key.
  IF v_key.revoked_at IS NOT NULL
     OR (v_key.expires_at IS NOT NULL AND v_key.expires_at <= pg_catalog.clock_timestamp())
     OR NOT (COALESCE('leads:write' = ANY(v_key.scopes), false)
       OR COALESCE('admin' = ANY(v_key.scopes), false)) THEN
    RAISE EXCEPTION 'inbound access denied' USING ERRCODE = '42501';
  END IF;

  -- Authority comes from the locked rows, never an envelope or caller label.
  -- The canonical command independently validates the current actor as well.
  RETURN QUERY SELECT * FROM public.record_inbound_enquiry_v1(
    v_connection.id, v_key.business_id, v_key.user_id,
    p_external_event_id, p_event_class, p_occurred_at,
    p_name, p_email, p_phone, p_subject, p_summary, p_service, p_suburb,
    p_campaign_source, p_campaign_medium, p_campaign_name,
    p_explicit_continuation_lead_id
  );
END;
$$;

ALTER FUNCTION public.record_api_key_inbound_enquiry_v1(
  UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_api_key_inbound_enquiry_v1(
  UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_api_key_inbound_enquiry_v1(
  UUID, UUID, UUID, TEXT, TEXT, TIMESTAMPTZ,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID
) TO service_role;
