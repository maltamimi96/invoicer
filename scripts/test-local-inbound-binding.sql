\set ON_ERROR_STOP on
-- Synthetic key/source fixtures only; no actual token is created or persisted.
BEGIN;
SET LOCAL statement_timeout='30s';
INSERT INTO auth.users(id,email) VALUES ('a8100000-0000-4000-8000-000000000001','binding@test.invalid');
INSERT INTO public.businesses(id,user_id,name) VALUES
('a8200000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000001','Rollback binding test');
INSERT INTO public.lifecycle_source_connections(id,business_id,channel_category,source_namespace,status,activated_at)
VALUES ('a8300000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000001','web','rollback-binding','active',now());
INSERT INTO public.business_api_keys(id,business_id,user_id,label,key_prefix,key_hash,scopes)
VALUES ('a8400000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000001',
'a8100000-0000-4000-8000-000000000001','Rollback only','fixture','not-a-real-token',ARRAY['leads:write']);
INSERT INTO public.lifecycle_api_key_source_bindings(api_key_id,business_id,source_connection_id)
VALUES ('a8400000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000001','a8300000-0000-4000-8000-000000000001');
CREATE FUNCTION pg_temp.test_binding(event_key text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $$
SELECT to_jsonb(r) FROM public.record_api_key_inbound_enquiry_v1(
'a8400000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000001',
'a8100000-0000-4000-8000-000000000001',event_key,'sales',NULL,
'Binding Fixture','binding-person@test.invalid',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL) r;
$$;
CREATE FUNCTION pg_temp.expect_binding_denied() RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE blocked boolean := false;
BEGIN
  BEGIN PERFORM pg_temp.test_binding('denied');
  EXCEPTION WHEN insufficient_privilege THEN blocked := true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'unauthorized binding accepted'; END IF;
END $$;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT pg_temp.expect_binding_denied();
RESET ROLE;
UPDATE public.lifecycle_api_key_source_bindings SET enabled=true WHERE api_key_id='a8400000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
DO $$ DECLARE first_result jsonb; retry jsonb;
BEGIN
  first_result := pg_temp.test_binding('valid');
  retry := pg_temp.test_binding('valid');
  IF first_result->>'outcome' <> 'created' OR retry->>'replayed' <> 'true'
    OR first_result->>'lead_id' IS DISTINCT FROM retry->>'lead_id' THEN
    RAISE EXCEPTION 'binding creation/replay failed';
  END IF;
END $$;
RESET ROLE;
UPDATE public.business_api_keys SET revoked_at=now() WHERE id='a8400000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_binding_denied();
RESET ROLE;
UPDATE public.business_api_keys SET revoked_at=NULL,expires_at=now()-interval '1 hour' WHERE id='a8400000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_binding_denied();
RESET ROLE;
UPDATE public.business_api_keys SET expires_at=NULL,scopes=ARRAY['leads:read'] WHERE id='a8400000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_binding_denied();
RESET ROLE;
UPDATE public.business_api_keys SET scopes=ARRAY['leads:write'] WHERE id='a8400000-0000-4000-8000-000000000001';
UPDATE public.lifecycle_source_connections SET status='disabled' WHERE id='a8300000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT pg_temp.expect_binding_denied();
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.leads WHERE business_id='a8200000-0000-4000-8000-000000000001') <> 1
    OR (SELECT count(*) FROM public.lifecycle_inbound_events WHERE business_id='a8200000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'denied/replay calls created extra records';
  END IF;
END $$;
ROLLBACK;
\echo 'PASS: disabled binding, create/replay, revoked/expired/read-only key, disabled source; all rolled back'
