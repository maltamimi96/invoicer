\set ON_ERROR_STOP on
-- Runtime contract test for an explicitly isolated, backed-up local database.
-- This file is intentionally transaction-scoped and always rolls back.
BEGIN;

CREATE TEMP TABLE resolution_test_receipts (
  review_id UUID, inbound_event_id UUID, lead_id UUID, correction_id UUID,
  lifecycle_event_id UUID, replayed BOOLEAN
) ON COMMIT DROP;
GRANT ALL ON resolution_test_receipts TO authenticated, service_role;

CREATE TEMP TABLE resolution_test_baseline AS
SELECT
  (SELECT count(*) FROM public.payments) AS payments,
  (SELECT count(*) FROM public.customer_lifecycle_projection_outbox) AS projection_outbox,
  (SELECT count(*) FROM public.webhook_deliveries) AS webhook_deliveries;

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('a1000000-0000-4000-8000-000000000001','authenticated','authenticated','resolution-owner@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000002','authenticated','authenticated','resolution-admin@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000003','authenticated','authenticated','resolution-editor@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000004','authenticated','authenticated','resolution-viewer@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000005','authenticated','authenticated','resolution-worker@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000006','authenticated','authenticated','resolution-inactive@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000007','authenticated','authenticated','resolution-outsider@test.invalid',now(),now()),
('a1000000-0000-4000-8000-000000000008','authenticated','authenticated','resolution-owner-b@test.invalid',now(),now());

INSERT INTO public.businesses(id,user_id,name,currency) VALUES
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','Resolution A','AUD'),
('b1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000008','Resolution B','AUD');

INSERT INTO public.business_members(business_id,user_id,email,role,status,added_by) VALUES
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','resolution-admin@test.invalid','admin','active','a1000000-0000-4000-8000-000000000001'),
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000003','resolution-editor@test.invalid','editor','active','a1000000-0000-4000-8000-000000000001'),
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000004','resolution-viewer@test.invalid','viewer','active','a1000000-0000-4000-8000-000000000001'),
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000005','resolution-worker@test.invalid','worker','active','a1000000-0000-4000-8000-000000000001'),
('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000006','resolution-inactive@test.invalid','admin','pending','a1000000-0000-4000-8000-000000000001'),
('b1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001','resolution-owner@test.invalid','admin','active','a1000000-0000-4000-8000-000000000008');

INSERT INTO public.lifecycle_source_connections(
  id,business_id,channel_category,source_namespace,status
) VALUES
('c1000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','web','resolution:web','disabled'),
('c1000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000002','referral','resolution:referral','disabled');

-- Six typed incomplete reviews: owner/new account, admin/existing account,
-- split conflict, API-key success, legacy resolved and cross-tenant denial.
INSERT INTO public.lifecycle_review_queue(
  id,business_id,review_type,effect_key,status,details,resolved_at,resolved_by
) VALUES
('d1000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','inbound_identity_incomplete','resolution-review:1','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000001'),NULL,NULL),
('d1000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','inbound_identity_incomplete','resolution-review:2','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000002'),NULL,NULL),
('d1000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','inbound_identity_incomplete','resolution-review:3','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000003'),NULL,NULL),
('d1000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001','inbound_identity_incomplete','resolution-review:4','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000004'),NULL,NULL),
('d1000000-0000-4000-8000-000000000005','b1000000-0000-4000-8000-000000000001','inbound_identity_incomplete','resolution-review:5','resolved',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000005'),now(),'a1000000-0000-4000-8000-000000000001'),
('d1000000-0000-4000-8000-000000000006','b1000000-0000-4000-8000-000000000002','inbound_identity_incomplete','resolution-review:6','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000006'),NULL,NULL),
('d1000000-0000-4000-8000-000000000007','b1000000-0000-4000-8000-000000000001','inbound_identity_conflict','resolution-review:7','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000007'),NULL,NULL),
('d1000000-0000-4000-8000-000000000008','b1000000-0000-4000-8000-000000000001','inbound_event_conflict','resolution-review:8','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000001','reason_code','semantic_digest_conflict'),NULL,NULL),
('d1000000-0000-4000-8000-000000000009','b1000000-0000-4000-8000-000000000001','inbound_event_conflict','resolution-review:9','open',jsonb_build_object('inbound_event_id','e1000000-0000-4000-8000-000000000099','reason_code','semantic_digest_conflict'),NULL,NULL);

INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,actor_id,payload) VALUES
('f1000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','inbound_review_required','resolution-original:1','a1000000-0000-4000-8000-000000000001','{}'),
('f1000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','inbound_review_required','resolution-original:2','a1000000-0000-4000-8000-000000000001','{}'),
('f1000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','inbound_review_required','resolution-original:3','a1000000-0000-4000-8000-000000000001','{}'),
('f1000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001','inbound_review_required','resolution-original:4','a1000000-0000-4000-8000-000000000001','{}'),
('f1000000-0000-4000-8000-000000000005','b1000000-0000-4000-8000-000000000001','inbound_review_required','resolution-original:5','a1000000-0000-4000-8000-000000000001','{}'),
('f1000000-0000-4000-8000-000000000006','b1000000-0000-4000-8000-000000000002','inbound_review_required','resolution-original:6','a1000000-0000-4000-8000-000000000008','{}'),
('f1000000-0000-4000-8000-000000000007','b1000000-0000-4000-8000-000000000001','inbound_review_required','resolution-original:7','a1000000-0000-4000-8000-000000000001','{}');

INSERT INTO public.lifecycle_inbound_events(
  id,business_id,source_connection_id,external_event_id,event_class,
  normalized_name,normalized_email,normalized_phone,normalized_subject,
  normalized_summary,normalized_service,normalized_suburb,
  campaign_source,campaign_medium,campaign_name,semantic_digest,
  outcome,lifecycle_event_id,review_id,actor_id
) VALUES
('e1000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','resolution-event-1','sales','Original One',NULL,NULL,'Original subject','Original summary','Roof repair','Sydney','campaign-source','campaign-medium','campaign-name',repeat('1',64),'review_required','f1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001'),
('e1000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','resolution-event-2','sales','Original Two',NULL,NULL,'Second subject','Second summary','Gutters','Parramatta','campaign-source-2','campaign-medium-2','campaign-name-2',repeat('2',64),'review_required','f1000000-0000-4000-8000-000000000002','d1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001'),
('e1000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','resolution-event-3','sales','Original Three',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,repeat('3',64),'review_required','f1000000-0000-4000-8000-000000000003','d1000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000001'),
('e1000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','resolution-event-4','sales','Original Four',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,repeat('4',64),'review_required','f1000000-0000-4000-8000-000000000004','d1000000-0000-4000-8000-000000000004','a1000000-0000-4000-8000-000000000001'),
('e1000000-0000-4000-8000-000000000005','b1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','resolution-event-5','sales','Original Five',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,repeat('5',64),'review_required','f1000000-0000-4000-8000-000000000005','d1000000-0000-4000-8000-000000000005','a1000000-0000-4000-8000-000000000001'),
('e1000000-0000-4000-8000-000000000006','b1000000-0000-4000-8000-000000000002','c1000000-0000-4000-8000-000000000002','resolution-event-6','sales','Original Six',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,repeat('6',64),'review_required','f1000000-0000-4000-8000-000000000006','d1000000-0000-4000-8000-000000000006','a1000000-0000-4000-8000-000000000008'),
('e1000000-0000-4000-8000-000000000007','b1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','resolution-event-7','sales','Original Seven',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,repeat('7',64),'review_required','f1000000-0000-4000-8000-000000000007','d1000000-0000-4000-8000-000000000007','a1000000-0000-4000-8000-000000000001');

CREATE TEMP TABLE resolution_original_snapshot AS
SELECT id, to_jsonb(i) AS row_value
FROM public.lifecycle_inbound_events i
WHERE id::TEXT LIKE 'e1000000-%';

-- Private implementation is not executable by any client role.
DO $$
BEGIN
  IF has_function_privilege('anon','public.resolve_inbound_identity_incomplete_private_v1(uuid,uuid,uuid,uuid,text,text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.resolve_inbound_identity_incomplete_private_v1(uuid,uuid,uuid,uuid,text,text,text)','EXECUTE')
     OR has_function_privilege('service_role','public.resolve_inbound_identity_incomplete_private_v1(uuid,uuid,uuid,uuid,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'private resolver is executable by a client role';
  END IF;
END $$;

-- Editor/viewer/worker/inactive/outsider are denied and create no correction.
SET LOCAL ROLE authenticated;
DO $$
DECLARE actor UUID;
BEGIN
  FOREACH actor IN ARRAY ARRAY[
    'a1000000-0000-4000-8000-000000000003'::UUID,
    'a1000000-0000-4000-8000-000000000004'::UUID,
    'a1000000-0000-4000-8000-000000000005'::UUID,
    'a1000000-0000-4000-8000-000000000006'::UUID,
    'a1000000-0000-4000-8000-000000000007'::UUID
  ] LOOP
    PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',actor)::TEXT,true);
    BEGIN
      PERFORM * FROM public.resolve_inbound_identity_incomplete_v1(
        'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
        gen_random_uuid(),'Denied','denied@test.invalid',NULL
      );
      RAISE EXCEPTION 'non-owner/admin actor resolved review';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM public.lifecycle_inbound_review_corrections
    WHERE business_id IN (
      'b1000000-0000-4000-8000-000000000001',
      'b1000000-0000-4000-8000-000000000002'
    )
  ) THEN
    RAISE EXCEPTION 'denied actors wrote a correction';
  END IF;
END $$;

-- Owner resolves a disabled-source review; source state is not consulted or changed.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000001"}',true);
INSERT INTO resolution_test_receipts
SELECT * FROM public.resolve_inbound_identity_incomplete_v1(
  'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
  '01000000-0000-4000-8000-000000000001',' Corrected   One ','OWNER@TEST.INVALID','+61400000001'
);
RESET ROLE;

DO $$
DECLARE receipt resolution_test_receipts%ROWTYPE;
BEGIN
  SELECT * INTO receipt FROM resolution_test_receipts
  WHERE review_id='d1000000-0000-4000-8000-000000000001';
  IF receipt.replayed OR receipt.lead_id IS NULL OR receipt.correction_id IS NULL
     OR receipt.lifecycle_event_id IS NULL THEN
    RAISE EXCEPTION 'owner create receipt is incomplete';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.leads l
    JOIN public.customers c ON c.id=l.customer_id AND c.business_id=l.business_id
    WHERE l.id=receipt.lead_id AND l.business_id='b1000000-0000-4000-8000-000000000001'
      AND l.name='Corrected One' AND l.email='owner@test.invalid' AND l.phone='+61400000001'
      AND l.status='new' AND l.source='web' AND l.source_type='connection:c1000000-0000-4000-8000-000000000001'
      AND l.source_event_id='resolution-event-1' AND l.source_connection_id='c1000000-0000-4000-8000-000000000001'
      AND l.suburb='Sydney' AND l.service='Roof repair' AND l.notes='Original summary'
      AND l.utm_source='campaign-source' AND l.utm_medium='campaign-medium' AND l.utm_campaign='campaign-name'
      AND c.lifecycle_stage='lead' AND c.customer_since IS NULL AND c.first_payment_id IS NULL
  ) THEN RAISE EXCEPTION 'Lead/account provenance was not frozen correctly'; END IF;
  IF (SELECT status FROM public.lifecycle_source_connections WHERE id='c1000000-0000-4000-8000-000000000001') <> 'disabled' THEN
    RAISE EXCEPTION 'resolution changed disabled source';
  END IF;
END $$;

-- Same operation/same digest replays; changed payload under it fails. A new
-- operation returns the completed receipt even when its submitted fields are invalid.
TRUNCATE resolution_test_receipts;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000001"}',true);
INSERT INTO resolution_test_receipts SELECT * FROM public.resolve_inbound_identity_incomplete_v1(
  'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
  '01000000-0000-4000-8000-000000000001','Corrected One','owner@test.invalid','+61400000001');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.resolve_inbound_identity_incomplete_v1(
      'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
      '01000000-0000-4000-8000-000000000001','Changed','changed@test.invalid',NULL);
    RAISE EXCEPTION 'changed operation payload was accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
INSERT INTO resolution_test_receipts SELECT * FROM public.resolve_inbound_identity_incomplete_v1(
  'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
  '01000000-0000-4000-8000-000000000099','',NULL,NULL);
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM resolution_test_receipts) <> 2
     OR EXISTS (SELECT 1 FROM resolution_test_receipts WHERE NOT replayed)
     OR (SELECT count(*) FROM public.lifecycle_inbound_review_corrections WHERE review_id='d1000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'replay state machine did not converge';
  END IF;
END $$;

-- Existing compatible account is reused by an admin without enrichment.
SELECT set_config('app.lifecycle_account_writer','on',true);
INSERT INTO public.customers(id,business_id,user_id,name,email,phone,lifecycle_stage)
VALUES('aa000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001',
  'a1000000-0000-4000-8000-000000000001','Existing Account','match@test.invalid','+61400000002','lead');
SELECT set_config('app.lifecycle_account_writer','',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000002"}',true);
TRUNCATE resolution_test_receipts;
INSERT INTO resolution_test_receipts SELECT * FROM public.resolve_inbound_identity_incomplete_v1(
  'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000002',
  '02000000-0000-4000-8000-000000000002','Admin Corrected','match@test.invalid','+61400000002');
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM resolution_test_receipts x JOIN public.leads l ON l.id=x.lead_id
    WHERE l.customer_id='aa000000-0000-4000-8000-000000000001'
  ) THEN RAISE EXCEPTION 'admin did not reuse compatible account'; END IF;
  IF (SELECT name FROM public.customers WHERE id='aa000000-0000-4000-8000-000000000001') <> 'Existing Account' THEN
    RAISE EXCEPTION 'resolution enriched existing account';
  END IF;
END $$;

-- Split candidates fail atomically and leave the conflict unresolved/open.
SELECT set_config('app.lifecycle_account_writer','on',true);
INSERT INTO public.customers(id,business_id,user_id,name,email,phone,lifecycle_stage) VALUES
('aa000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','Email Candidate','split@test.invalid',NULL,'lead'),
('aa000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','Phone Candidate',NULL,'+61400000003','lead');
SELECT set_config('app.lifecycle_account_writer','',true);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.resolve_inbound_identity_incomplete_v1(
      'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000003',
      '03000000-0000-4000-8000-000000000003','Split','split@test.invalid','+61400000003');
    RAISE EXCEPTION 'split identity was resolved';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM public.lifecycle_review_queue WHERE id='d1000000-0000-4000-8000-000000000003') <> 'open'
     OR EXISTS (SELECT 1 FROM public.lifecycle_inbound_review_corrections WHERE review_id='d1000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'identity conflict did not remain unresolved';
  END IF;
END $$;

-- Conflict review, legacy-resolved review and a cross-tenant target fail closed.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000001"}',true);
DO $$
DECLARE target UUID;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'd1000000-0000-4000-8000-000000000005'::UUID,
    'd1000000-0000-4000-8000-000000000007'::UUID
  ] LOOP
    BEGIN
      PERFORM * FROM public.resolve_inbound_identity_incomplete_v1(
        'b1000000-0000-4000-8000-000000000001',target,gen_random_uuid(),
        'Fail Closed','fail@test.invalid',NULL);
      RAISE EXCEPTION 'legacy/conflict review resolved';
    EXCEPTION WHEN check_violation THEN NULL; END;
  END LOOP;
  BEGIN
    PERFORM * FROM public.resolve_inbound_identity_incomplete_v1(
      'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000006',
      gen_random_uuid(),'Cross Tenant','cross@test.invalid',NULL);
    RAISE EXCEPTION 'cross-tenant review resolved';
  EXCEPTION WHEN no_data_found THEN NULL; END;
END $$;
RESET ROLE;

-- The audited command is the only authenticated queue-write path.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000001"}',true);
DO $$ BEGIN
  BEGIN
    UPDATE public.lifecycle_review_queue SET status='dismissed',resolved_at=now(),resolved_by=auth.uid()
    WHERE id='d1000000-0000-4000-8000-000000000004';
    RAISE EXCEPTION 'direct queue update succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- API-key wrapper derives the current key owner and requires the dedicated scope.
INSERT INTO public.business_api_keys(
  id,business_id,user_id,label,key_prefix,key_hash,scopes
) VALUES
('ab000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','resolution-good','inv_good','resolution-good-hash',ARRAY['inbound_reviews:write']),
('ab000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','resolution-bad','inv_bad','resolution-bad-hash',ARRAY['leads:write']),
('ab000000-0000-4000-8000-000000000003','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','resolution-revoked','inv_revoked','resolution-revoked-hash',ARRAY['inbound_reviews:write']),
('ab000000-0000-4000-8000-000000000004','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','resolution-expired','inv_expired','resolution-expired-hash',ARRAY['inbound_reviews:write']),
('ab000000-0000-4000-8000-000000000005','b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000003','resolution-editor-key','inv_editor','resolution-editor-hash',ARRAY['inbound_reviews:write']);
UPDATE public.business_api_keys SET revoked_at=now()
WHERE id='ab000000-0000-4000-8000-000000000003';
UPDATE public.business_api_keys SET expires_at=now()-interval '1 minute'
WHERE id='ab000000-0000-4000-8000-000000000004';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.resolve_api_key_inbound_identity_incomplete_v1(
      'ab000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000001',
      'd1000000-0000-4000-8000-000000000004','04000000-0000-4000-8000-000000000040',
      'Wrong Scope','wrong-scope@test.invalid',NULL);
    RAISE EXCEPTION 'ordinary leads write scope resolved review';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
DO $$
DECLARE denied_key UUID;
BEGIN
  FOREACH denied_key IN ARRAY ARRAY[
    'ab000000-0000-4000-8000-000000000003'::UUID,
    'ab000000-0000-4000-8000-000000000004'::UUID,
    'ab000000-0000-4000-8000-000000000005'::UUID
  ] LOOP
    BEGIN
      PERFORM * FROM public.resolve_api_key_inbound_identity_incomplete_v1(
        denied_key,'b1000000-0000-4000-8000-000000000001',
        'd1000000-0000-4000-8000-000000000004',gen_random_uuid(),
        'Denied Key','denied-key@test.invalid',NULL);
      RAISE EXCEPTION 'revoked, expired or non-admin key resolved review';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
TRUNCATE resolution_test_receipts;
INSERT INTO resolution_test_receipts SELECT * FROM public.resolve_api_key_inbound_identity_incomplete_v1(
  'ab000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001',
  'd1000000-0000-4000-8000-000000000004','04000000-0000-4000-8000-000000000004',
  'API Corrected',NULL,'+61400000004');
RESET ROLE;

-- Original inbound rows are byte-for-byte unchanged; no forbidden effect was emitted.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM resolution_original_snapshot s
    JOIN public.lifecycle_inbound_events i ON i.id=s.id
    WHERE to_jsonb(i) IS DISTINCT FROM s.row_value
  ) THEN RAISE EXCEPTION 'resolution mutated original inbound evidence'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.leads l
    JOIN public.lifecycle_inbound_review_corrections c ON c.lead_id=l.id
    WHERE l.status='won'
  ) THEN RAISE EXCEPTION 'resolution created a Won Lead'; END IF;
  IF (SELECT count(*) FROM public.payments) <> (SELECT payments FROM resolution_test_baseline)
     OR (SELECT count(*) FROM public.customer_lifecycle_projection_outbox) <> (SELECT projection_outbox FROM resolution_test_baseline)
     OR (SELECT count(*) FROM public.webhook_deliveries) <> (SELECT webhook_deliveries FROM resolution_test_baseline) THEN
    RAISE EXCEPTION 'resolution emitted a payment, projection or webhook effect';
  END IF;
END $$;

-- Append-only correction rows and tenant-qualified constraints are runtime checked.
DO $$ BEGIN
  BEGIN
    UPDATE public.lifecycle_inbound_review_corrections SET corrected_name='Mutated'
    WHERE review_id='d1000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'correction mutation succeeded';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;

-- A resolved detail is separately projected; the legacy open list remains open-only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1000000-0000-4000-8000-000000000001"}',true);
DO $$
DECLARE detail JSONB;
BEGIN
  SELECT x INTO detail FROM public.read_inbound_review_detail_v2(
    'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001'
  ) x;
  IF detail IS NULL
     OR detail->>'status' IS DISTINCT FROM 'resolved'
     OR detail->'original'->>'name' IS DISTINCT FROM 'Original One'
     OR detail->'correction'->>'name' IS DISTINCT FROM 'Corrected One'
     OR detail->'resolution'->>'leadId' IS NULL THEN
    RAISE EXCEPTION 'resolved detail projection is incomplete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.read_inbound_reviews_v1(
      'b1000000-0000-4000-8000-000000000001',
      'd1000000-0000-4000-8000-000000000001',1,NULL
    )
  ) THEN RAISE EXCEPTION 'open-only reader widened to resolved rows'; END IF;
  SELECT x INTO detail FROM public.read_inbound_review_detail_v2(
    'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000008'
  ) x;
  IF detail IS NULL
     OR detail->>'status' IS DISTINCT FROM 'open'
     OR detail->>'evidenceAvailable' IS DISTINCT FROM 'true'
     OR detail->'original'->>'name' IS DISTINCT FROM 'Original One' THEN
    RAISE EXCEPTION 'semantic-conflict original evidence fallback failed';
  END IF;
  SELECT x INTO detail FROM public.read_inbound_review_detail_v2(
    'b1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000009'
  ) x;
  IF detail IS NULL
     OR detail->>'status' IS DISTINCT FROM 'open'
     OR detail->>'evidenceAvailable' IS DISTINCT FROM 'false'
     OR detail->'original' IS DISTINCT FROM 'null'::JSONB THEN
    RAISE EXCEPTION 'missing evidence did not project fail-closed';
  END IF;
END $$;
RESET ROLE;

ROLLBACK;
