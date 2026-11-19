\set ON_ERROR_STOP on
BEGIN;

DO $$ BEGIN
  IF current_database() !~ '^kirei_(permissions|inbound_resolution)_test_[a-z0-9]{12}$' THEN
    RAISE EXCEPTION 'refusing non-disposable clone';
  END IF;
END $$;

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('a4000000-0000-4000-8000-000000000001','authenticated','authenticated','lead-hook-owner@test.invalid',now(),now()),
('a4000000-0000-4000-8000-000000000002','authenticated','authenticated','lead-hook-admin@test.invalid',now(),now()),
('a4000000-0000-4000-8000-000000000003','authenticated','authenticated','lead-hook-editor@test.invalid',now(),now()),
('a4000000-0000-4000-8000-000000000004','authenticated','authenticated','lead-hook-viewer@test.invalid',now(),now()),
('a4000000-0000-4000-8000-000000000005','authenticated','authenticated','lead-hook-worker@test.invalid',now(),now()),
('a4000000-0000-4000-8000-000000000006','authenticated','authenticated','lead-hook-inactive@test.invalid',now(),now()),
('a4000000-0000-4000-8000-000000000007','authenticated','authenticated','lead-hook-tenant-b@test.invalid',now(),now());
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
('b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','Lead webhook A','AUD'),
('b4000000-0000-4000-8000-000000000002','a4000000-0000-4000-8000-000000000007','Lead webhook B','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
('b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000002','lead-hook-admin@test.invalid','admin','active'),
('b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000003','lead-hook-editor@test.invalid','editor','active'),
('b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000004','lead-hook-viewer@test.invalid','viewer','active'),
('b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000005','lead-hook-worker@test.invalid','worker','active'),
('b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000006','lead-hook-inactive@test.invalid','admin','pending');
INSERT INTO public.leads(id,business_id,user_id,name,status,source,source_type) VALUES
('14000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','Webhook fixture','new','manual','manual');
INSERT INTO public.lifecycle_source_connections(
  id,business_id,channel_category,source_namespace,status,activated_at
) VALUES('c4000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001','web','test:durable-lead-hook','active',now());
INSERT INTO public.business_webhooks(id,business_id,url,label,events,secret,enabled) VALUES
('44000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001','https://one.example.invalid/hook','',ARRAY['lead.created'],'synthetic-one',true),
('44000000-0000-4000-8000-000000000002','b4000000-0000-4000-8000-000000000001','https://two.example.invalid/hook',repeat('L',250),ARRAY['lead.created'],'synthetic-two',true),
('44000000-0000-4000-8000-000000000003','b4000000-0000-4000-8000-000000000002','https://tenant-b.example.invalid/hook','Tenant B',ARRAY['lead.created'],NULL,true);

INSERT INTO public.lifecycle_events(
  id,business_id,event_type,effect_key,lead_id,actor_id,occurred_at,payload
) VALUES(
  'f4000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001',
  'inbound_lead_created','test-lead-hook-created','14000000-0000-4000-8000-000000000001',
  'a4000000-0000-4000-8000-000000000001','2026-10-25T00:00:00Z',
  jsonb_build_object('inbound_event_id','e4000000-0000-4000-8000-000000000001',
    'source_connection_id','c4000000-0000-4000-8000-000000000001','decision','created'));
INSERT INTO public.lifecycle_inbound_events(
  id,business_id,source_connection_id,external_event_id,event_class,normalized_name,
  semantic_digest,outcome,lead_id,lifecycle_event_id,actor_id
) VALUES(
  'e4000000-0000-4000-8000-000000000001','b4000000-0000-4000-8000-000000000001',
  'c4000000-0000-4000-8000-000000000001','test-lead-hook-created','sales','Webhook fixture',
  repeat('4',64),'created','14000000-0000-4000-8000-000000000001',
  'f4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001');
SET CONSTRAINTS ALL IMMEDIATE;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.lead_webhook_deliveries
      WHERE lifecycle_event_id='f4000000-0000-4000-8000-000000000001')<>2 THEN
    RAISE EXCEPTION 'fan-out count mismatch';
  END IF;
  IF EXISTS(SELECT 1 FROM public.lead_webhook_deliveries
    WHERE payload::TEXT ~* 'synthetic-one|synthetic-two|@|normalized_|response') THEN
    RAISE EXCEPTION 'payload contains forbidden destination/contact material';
  END IF;
  IF EXISTS(SELECT 1 FROM public.lead_webhook_deliveries
    WHERE business_id<>'b4000000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'cross-tenant fan-out occurred';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.lead_webhook_deliveries
      WHERE destination_id='44000000-0000-4000-8000-000000000001'
        AND destination_label='Webhook')
     OR NOT EXISTS(SELECT 1 FROM public.lead_webhook_deliveries
      WHERE destination_id='44000000-0000-4000-8000-000000000002'
        AND destination_label=repeat('L',200)) THEN
    RAISE EXCEPTION 'legacy destination labels were not safely bounded';
  END IF;
END $$;

-- Prepare both rows for permission and idempotency checks of manual retry.
UPDATE public.lead_webhook_deliveries SET status='dead_letter',attempt_count=8,
  dead_lettered_at=now(),last_error_code='http_terminal',last_status_code=400;

-- Owner/admin can see redacted rows and retry; other roles and cross-tenant
-- actors receive an exception before any operation/audit write.
SET LOCAL ROLE authenticated;
SET request.jwt.claims = '{"role":"authenticated","sub":"a4000000-0000-4000-8000-000000000001"}';
DO $$ DECLARE v_delivery UUID; v_first RECORD; v_replay RECORD; BEGIN
  IF (SELECT count(*) FROM public.read_lead_webhook_deliveries_v1(
    'b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001',NULL,50,NULL,NULL))<>2 THEN
    RAISE EXCEPTION 'owner redacted read failed';
  END IF;
  SELECT delivery_id INTO v_delivery FROM public.read_lead_webhook_deliveries_v1(
    'b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001',
    '44000000-0000-4000-8000-000000000001',50,NULL,NULL);
  SELECT * INTO v_first FROM public.retry_lead_webhook_delivery_v1(
    'b4000000-0000-4000-8000-000000000001',v_delivery,
    'a4000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000001');
  SELECT * INTO v_replay FROM public.retry_lead_webhook_delivery_v1(
    'b4000000-0000-4000-8000-000000000001',v_delivery,
    'a4000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000001');
  IF v_first.delivery_id IS NULL OR v_replay.delivery_id IS NULL
     OR v_first.status<>'pending' OR v_first.manual_retry_count<>1 OR v_first.replayed
     OR v_replay.audit_event_id IS DISTINCT FROM v_first.audit_event_id
     OR NOT v_replay.replayed THEN
    RAISE EXCEPTION 'owner retry/replay contract failed';
  END IF;
END $$;
DO $$
DECLARE v_actor UUID; v_delivery UUID;
BEGIN
  SELECT delivery_id INTO v_delivery FROM public.read_lead_webhook_deliveries_v1(
    'b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001',
    '44000000-0000-4000-8000-000000000002',50,NULL,NULL);
  FOREACH v_actor IN ARRAY ARRAY[
    'a4000000-0000-4000-8000-000000000003'::UUID,
    'a4000000-0000-4000-8000-000000000004'::UUID,
    'a4000000-0000-4000-8000-000000000005'::UUID,
    'a4000000-0000-4000-8000-000000000006'::UUID
  ] LOOP
    PERFORM set_config('request.jwt.claims',jsonb_build_object(
      'role','authenticated','sub',v_actor)::TEXT,TRUE);
    BEGIN
      PERFORM * FROM public.read_lead_webhook_deliveries_v1(
        'b4000000-0000-4000-8000-000000000001',v_actor,NULL,50,NULL,NULL);
      RAISE EXCEPTION 'non-owner/admin read was accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
      PERFORM * FROM public.retry_lead_webhook_delivery_v1(
        'b4000000-0000-4000-8000-000000000001',v_delivery,v_actor,
        gen_random_uuid());
      RAISE EXCEPTION 'non-owner/admin retry was accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;

  v_actor:='a4000000-0000-4000-8000-000000000002';
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'role','authenticated','sub',v_actor)::TEXT,TRUE);
  IF (SELECT count(*) FROM public.read_lead_webhook_deliveries_v1(
      'b4000000-0000-4000-8000-000000000001',v_actor,NULL,50,NULL,NULL))<>2 THEN
    RAISE EXCEPTION 'admin redacted read failed';
  END IF;
  PERFORM * FROM public.retry_lead_webhook_delivery_v1(
    'b4000000-0000-4000-8000-000000000001',v_delivery,v_actor,
    '46000000-0000-4000-8000-000000000002');
  BEGIN
    PERFORM * FROM public.read_lead_webhook_deliveries_v1(
      'b4000000-0000-4000-8000-000000000002',v_actor,NULL,50,NULL,NULL);
    RAISE EXCEPTION 'cross-tenant read was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM * FROM public.retry_lead_webhook_delivery_v1(
      'b4000000-0000-4000-8000-000000000002',v_delivery,v_actor,
      gen_random_uuid());
    RAISE EXCEPTION 'cross-tenant retry was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF (SELECT count(*) FROM public.lead_webhook_retry_operations
      WHERE business_id='b4000000-0000-4000-8000-000000000001')<>2
     OR (SELECT count(*) FROM public.lifecycle_events
      WHERE business_id='b4000000-0000-4000-8000-000000000001'
        AND event_type='lead_webhook_manual_retry_requested')<>2 THEN
    RAISE EXCEPTION 'manual retry evidence count mismatch';
  END IF;
END $$;

-- Unsubscribe/tombstone cancel queued work but cannot rewrite an accepted sibling.
INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,lead_id,actor_id,payload) VALUES
('f4000000-0000-4000-8000-000000000011','b4000000-0000-4000-8000-000000000001','test_fixture','lead-hook-delivered:1','14000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','{}'),
('f4000000-0000-4000-8000-000000000012','b4000000-0000-4000-8000-000000000001','test_fixture','lead-hook-delivered:2','14000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','{}');
INSERT INTO public.lead_webhook_deliveries(
  id,business_id,lifecycle_event_id,destination_id,destination_configuration_version,
  destination_label,event_name,lifecycle_event_type,occurred_at,payload,status,
  attempt_count,delivered_at
)
SELECT x.delivery_id,'b4000000-0000-4000-8000-000000000001',x.event_id,w.id,
  w.configuration_version,'accepted sibling','lead.created','inbound_lead_created',
  '2026-10-25T00:10:00Z','{"schema_version":1,"fixture":"accepted"}'::JSONB,
  'delivered',1,'2026-10-25T00:11:00Z'
FROM (VALUES
 ('d4000000-0000-4000-8000-000000000011'::UUID,'f4000000-0000-4000-8000-000000000011'::UUID,'44000000-0000-4000-8000-000000000001'::UUID),
 ('d4000000-0000-4000-8000-000000000012'::UUID,'f4000000-0000-4000-8000-000000000012'::UUID,'44000000-0000-4000-8000-000000000002'::UUID)
) x(delivery_id,event_id,destination_id)
JOIN public.business_webhooks w ON w.id=x.destination_id;
CREATE TEMP TABLE accepted_sibling_snapshot ON COMMIT DROP AS
SELECT id,to_jsonb(d) row_value FROM public.lead_webhook_deliveries d
WHERE id IN('d4000000-0000-4000-8000-000000000011','d4000000-0000-4000-8000-000000000012');
CREATE TEMP TABLE cancellation_target_snapshot ON COMMIT DROP AS
SELECT id,destination_id,status FROM public.lead_webhook_deliveries
WHERE lifecycle_event_id='f4000000-0000-4000-8000-000000000001'
  AND destination_id IN('44000000-0000-4000-8000-000000000001','44000000-0000-4000-8000-000000000002');
UPDATE public.business_webhooks SET events='{}'::TEXT[]
WHERE id='44000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SET request.jwt.claims = '{"role":"authenticated","sub":"a4000000-0000-4000-8000-000000000001"}';
SELECT public.delete_business_webhook_v1(
  'b4000000-0000-4000-8000-000000000001','44000000-0000-4000-8000-000000000002',
  'a4000000-0000-4000-8000-000000000001');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM cancellation_target_snapshot WHERE status='pending')<>2
     OR NOT EXISTS(SELECT 1 FROM cancellation_target_snapshot s
       JOIN public.lead_webhook_deliveries d ON d.id=s.id
       WHERE s.destination_id='44000000-0000-4000-8000-000000000001'
         AND d.status='canceled' AND d.last_error_code='unsubscribed')
     OR NOT EXISTS(SELECT 1 FROM cancellation_target_snapshot s
       JOIN public.lead_webhook_deliveries d ON d.id=s.id
       WHERE s.destination_id='44000000-0000-4000-8000-000000000002'
         AND d.status='canceled' AND d.last_error_code='destination_deleted')
     OR EXISTS(SELECT 1 FROM accepted_sibling_snapshot s
       JOIN public.lead_webhook_deliveries d ON d.id=s.id
       WHERE to_jsonb(d) IS DISTINCT FROM s.row_value) THEN
    RAISE EXCEPTION 'unsubscribe/tombstone cancellation or delivered preservation failed';
  END IF;
END $$;

-- Dedicated destinations make each missing canonical mapping exactly one row.
INSERT INTO public.business_webhooks(id,business_id,url,label,events,secret,enabled) VALUES
('44000000-0000-4000-8000-000000000004','b4000000-0000-4000-8000-000000000001','https://continued.example.invalid/hook','Continued',ARRAY['lead.updated'],NULL,true),
('44000000-0000-4000-8000-000000000005','b4000000-0000-4000-8000-000000000001','https://resolved.example.invalid/hook','Resolved',ARRAY['lead.created'],NULL,true);
SET CONSTRAINTS ALL DEFERRED;
INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,lead_id,actor_id,occurred_at,payload) VALUES
('f4000000-0000-4000-8000-000000000020','b4000000-0000-4000-8000-000000000001','inbound_lead_continued','test-lead-hook-continued','14000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','2026-10-25T01:00:00Z',jsonb_build_object('inbound_event_id','e4000000-0000-4000-8000-000000000020','source_connection_id','c4000000-0000-4000-8000-000000000001','decision','continued')),
('f4000000-0000-4000-8000-000000000021','b4000000-0000-4000-8000-000000000001','inbound_review_required','test-lead-hook-review',NULL,'a4000000-0000-4000-8000-000000000001','2026-10-25T01:01:00Z','{}');
SELECT set_config('app.lifecycle_account_writer','on',true);
INSERT INTO public.customers(id,business_id,user_id,name,email,lifecycle_stage) VALUES
('aa400000-0000-4000-8000-000000000021','b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','Resolved account','resolved@test.invalid','lead');
SELECT set_config('app.lifecycle_account_writer','',true);
INSERT INTO public.leads(id,business_id,user_id,name,email,status,source,source_type,customer_id) VALUES
('14000000-0000-4000-8000-000000000022','b4000000-0000-4000-8000-000000000001','a4000000-0000-4000-8000-000000000001','Resolved lead','resolved@test.invalid','new','web','connection:c4000000-0000-4000-8000-000000000001','aa400000-0000-4000-8000-000000000021');
INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,lead_id,actor_id,occurred_at,payload) VALUES
('f4000000-0000-4000-8000-000000000022','b4000000-0000-4000-8000-000000000001','inbound_identity_incomplete_resolved','test-lead-hook-resolved','14000000-0000-4000-8000-000000000022','a4000000-0000-4000-8000-000000000001','2026-10-25T01:02:00Z',jsonb_build_object('inbound_event_id','e4000000-0000-4000-8000-000000000021','source_connection_id','c4000000-0000-4000-8000-000000000001','review_id','d4000000-0000-4000-8000-000000000021','correction_id','34000000-0000-4000-8000-000000000021','decision','resolved_to_new_lead'));
INSERT INTO public.lifecycle_review_queue(id,business_id,review_type,effect_key,status,lead_id,customer_id,details,resolved_at,resolved_by) VALUES
('d4000000-0000-4000-8000-000000000021','b4000000-0000-4000-8000-000000000001','inbound_identity_incomplete','test-lead-hook-review','resolved','14000000-0000-4000-8000-000000000022','aa400000-0000-4000-8000-000000000021',jsonb_build_object('inbound_event_id','e4000000-0000-4000-8000-000000000021'),'2026-10-25T01:02:00Z','a4000000-0000-4000-8000-000000000001');
INSERT INTO public.lifecycle_inbound_events(id,business_id,source_connection_id,external_event_id,event_class,normalized_name,semantic_digest,outcome,lead_id,lifecycle_event_id,review_id,actor_id) VALUES
('e4000000-0000-4000-8000-000000000020','b4000000-0000-4000-8000-000000000001','c4000000-0000-4000-8000-000000000001','test-lead-hook-continued','sales','Webhook fixture',repeat('5',64),'continued','14000000-0000-4000-8000-000000000001','f4000000-0000-4000-8000-000000000020',NULL,'a4000000-0000-4000-8000-000000000001'),
('e4000000-0000-4000-8000-000000000021','b4000000-0000-4000-8000-000000000001','c4000000-0000-4000-8000-000000000001','test-lead-hook-review','sales','Resolved lead',repeat('6',64),'review_required',NULL,'f4000000-0000-4000-8000-000000000021','d4000000-0000-4000-8000-000000000021','a4000000-0000-4000-8000-000000000001');
INSERT INTO public.lifecycle_inbound_review_corrections(id,business_id,review_id,inbound_event_id,operation_id,correction_digest,corrected_name,corrected_email,actor_id,customer_id,lead_id,lifecycle_event_id) VALUES
('34000000-0000-4000-8000-000000000021','b4000000-0000-4000-8000-000000000001','d4000000-0000-4000-8000-000000000021','e4000000-0000-4000-8000-000000000021','36000000-0000-4000-8000-000000000021',repeat('7',64),'Resolved lead','resolved@test.invalid','a4000000-0000-4000-8000-000000000001','aa400000-0000-4000-8000-000000000021','14000000-0000-4000-8000-000000000022','f4000000-0000-4000-8000-000000000022');
SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.lead_webhook_deliveries WHERE lifecycle_event_id='f4000000-0000-4000-8000-000000000020')<>1
     OR NOT EXISTS(SELECT 1 FROM public.lead_webhook_deliveries d JOIN public.business_webhooks w ON w.id=d.destination_id
       WHERE d.lifecycle_event_id='f4000000-0000-4000-8000-000000000020' AND d.event_name='lead.updated'
         AND d.lifecycle_event_type='inbound_lead_continued' AND d.business_id='b4000000-0000-4000-8000-000000000001'
         AND d.destination_id='44000000-0000-4000-8000-000000000004' AND d.destination_configuration_version=w.configuration_version
         AND d.payload->>'event_id'='f4000000-0000-4000-8000-000000000020'
         AND d.payload->>'business_id'='b4000000-0000-4000-8000-000000000001'
         AND d.payload->>'lead_id'='14000000-0000-4000-8000-000000000001'
         AND d.payload->>'occurred_at'='2026-10-25T01:00:00+00:00'
         AND d.payload->'source'=jsonb_build_object('source_connection_id','c4000000-0000-4000-8000-000000000001','inbound_event_id','e4000000-0000-4000-8000-000000000020','review_id',NULL,'correction_id',NULL,'decision','continued')) THEN
    RAISE EXCEPTION 'continued mapping oracle failed';
  END IF;
  IF (SELECT count(*) FROM public.lead_webhook_deliveries WHERE lifecycle_event_id='f4000000-0000-4000-8000-000000000022')<>1
     OR NOT EXISTS(SELECT 1 FROM public.lead_webhook_deliveries d JOIN public.business_webhooks w ON w.id=d.destination_id
       WHERE d.lifecycle_event_id='f4000000-0000-4000-8000-000000000022' AND d.event_name='lead.created'
         AND d.lifecycle_event_type='inbound_identity_incomplete_resolved' AND d.business_id='b4000000-0000-4000-8000-000000000001'
         AND d.destination_id='44000000-0000-4000-8000-000000000005' AND d.destination_configuration_version=w.configuration_version
         AND d.payload->>'event_id'='f4000000-0000-4000-8000-000000000022'
         AND d.payload->>'business_id'='b4000000-0000-4000-8000-000000000001'
         AND d.payload->>'lead_id'='14000000-0000-4000-8000-000000000022'
         AND d.payload->>'occurred_at'='2026-10-25T01:02:00+00:00'
         AND d.payload->'source'=jsonb_build_object('source_connection_id','c4000000-0000-4000-8000-000000000001','inbound_event_id','e4000000-0000-4000-8000-000000000021','review_id','d4000000-0000-4000-8000-000000000021','correction_id','34000000-0000-4000-8000-000000000021','decision','resolved_to_new_lead')) THEN
    RAISE EXCEPTION 'resolved mapping oracle failed';
  END IF;
END $$;

ROLLBACK;
\echo 'PASS: durable Lead webhook rollback isolation and fan-out'
