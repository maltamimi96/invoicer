\set ON_ERROR_STOP on

DO $$
BEGIN
  IF current_database() !~ '^kirei_inbound_resolution_test_[a-z0-9_]+$' THEN
    RAISE EXCEPTION 'refusing non-disposable database %', current_database();
  END IF;
  IF to_regprocedure('public.resolve_api_key_inbound_identity_incomplete_v1(uuid,uuid,uuid,uuid,text,text,text)') IS NULL
     OR to_regprocedure('public.record_inbound_enquiry_v1(uuid,uuid,uuid,text,text,timestamptz,text,text,text,text,text,text,text,text,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'required reviewed migrations are not applied';
  END IF;
  IF to_regnamespace('inbound_resolution_concurrency_harness') IS NOT NULL THEN
    RAISE EXCEPTION 'concurrency harness already exists; use a fresh disposable database';
  END IF;
END $$;

CREATE SCHEMA inbound_resolution_concurrency_harness;
CREATE TABLE inbound_resolution_concurrency_harness.barriers (
  case_name TEXT PRIMARY KEY,
  released BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE inbound_resolution_concurrency_harness.runs (
  case_name TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  result JSONB,
  PRIMARY KEY (case_name,worker_name)
);
INSERT INTO inbound_resolution_concurrency_harness.barriers(case_name)
VALUES ('resolution_resolution'),('resolution_intake');
GRANT USAGE ON SCHEMA inbound_resolution_concurrency_harness TO service_role;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA inbound_resolution_concurrency_harness TO service_role;

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('a2000000-0000-4000-8000-000000000001','authenticated','authenticated','concurrency-owner@test.invalid',now(),now());
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
('b2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','Inbound concurrency fixture','AUD');
INSERT INTO public.lifecycle_source_connections(
  id,business_id,channel_category,source_namespace,status,activated_at
) VALUES (
  'c2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001',
  'web','concurrency:web','active',now()
);
INSERT INTO public.business_api_keys(
  id,business_id,user_id,label,key_prefix,key_hash,scopes
) VALUES (
  'ab200000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001',
  'a2000000-0000-4000-8000-000000000001','concurrency resolver',
  'inv_concurrency','inbound-resolution-concurrency-key',ARRAY['inbound_reviews:write']
);

INSERT INTO public.lifecycle_review_queue(
  id,business_id,review_type,effect_key,details
) VALUES
('d2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','inbound_identity_incomplete','concurrency-review:resolution-resolution',jsonb_build_object('inbound_event_id','e2000000-0000-4000-8000-000000000001')),
('d2000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000001','inbound_identity_incomplete','concurrency-review:resolution-intake',jsonb_build_object('inbound_event_id','e2000000-0000-4000-8000-000000000002'));
INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,actor_id,payload) VALUES
('f2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','inbound_review_required','concurrency-original:1','a2000000-0000-4000-8000-000000000001','{}'),
('f2000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000001','inbound_review_required','concurrency-original:2','a2000000-0000-4000-8000-000000000001','{}');
INSERT INTO public.lifecycle_inbound_events(
  id,business_id,source_connection_id,external_event_id,event_class,
  normalized_name,semantic_digest,outcome,lifecycle_event_id,review_id,actor_id
) VALUES
('e2000000-0000-4000-8000-000000000001','b2000000-0000-4000-8000-000000000001','c2000000-0000-4000-8000-000000000001','concurrency-original-1','sales','Incomplete race one',repeat('8',64),'review_required','f2000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001'),
('e2000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000001','c2000000-0000-4000-8000-000000000001','concurrency-original-2','sales','Incomplete race two',repeat('9',64),'review_required','f2000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000002','a2000000-0000-4000-8000-000000000001');

