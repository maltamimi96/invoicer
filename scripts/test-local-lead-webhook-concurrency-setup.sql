\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() !~ '^kirei_inbound_resolution_test_[a-z0-9]{12}$' THEN
    RAISE EXCEPTION 'refusing non-disposable resolution clone';
  END IF;
  IF to_regnamespace('lead_webhook_concurrency_harness') IS NOT NULL THEN
    RAISE EXCEPTION 'concurrency harness already exists';
  END IF;
END $$;

CREATE SCHEMA lead_webhook_concurrency_harness;
CREATE TABLE lead_webhook_concurrency_harness.claims(
  worker_name TEXT NOT NULL,delivery_id UUID NOT NULL,claim_token UUID NOT NULL,
  attempt_count INTEGER NOT NULL,PRIMARY KEY(worker_name,delivery_id)
);
CREATE TABLE lead_webhook_concurrency_harness.manual_results(
  worker_name TEXT PRIMARY KEY,succeeded BOOLEAN NOT NULL,sqlstate TEXT
);
CREATE TABLE lead_webhook_concurrency_harness.ordering_barriers(
  case_name TEXT PRIMARY KEY,released BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO lead_webhook_concurrency_harness.ordering_barriers(case_name)
VALUES('management_before_claim'),('claim_before_management');
GRANT USAGE ON SCHEMA lead_webhook_concurrency_harness TO authenticated;
GRANT INSERT ON lead_webhook_concurrency_harness.manual_results TO authenticated;
INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('a5000000-0000-4000-8000-000000000001','authenticated','authenticated','lead-hook-race@test.invalid',now(),now());
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
('b5000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001','Lead hook race','AUD');
INSERT INTO public.leads(id,business_id,user_id,name,status,source,source_type) VALUES
('15000000-0000-4000-8000-000000000001','b5000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001','Race Lead','new','manual','manual');
INSERT INTO public.business_webhooks(id,business_id,url,label,events,secret,enabled) VALUES
('45000000-0000-4000-8000-000000000001','b5000000-0000-4000-8000-000000000001','https://race-one.example.invalid/hook','Race one',ARRAY['lead.created'],NULL,true),
('45000000-0000-4000-8000-000000000002','b5000000-0000-4000-8000-000000000001','https://race-two.example.invalid/hook','Race two',ARRAY['lead.created'],NULL,true),
('45000000-0000-4000-8000-000000000003','b5000000-0000-4000-8000-000000000001','https://manage-first.example.invalid/hook','Manage first',ARRAY['lead.created'],NULL,true),
('45000000-0000-4000-8000-000000000004','b5000000-0000-4000-8000-000000000001','https://claim-first.example.invalid/hook','Claim first',ARRAY['lead.created'],NULL,true);
INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,lead_id,actor_id,payload)
SELECT ('f5000000-0000-4000-8000-'||lpad(g::TEXT,12,'0'))::UUID,
  'b5000000-0000-4000-8000-000000000001','concurrency_fixture','lead-hook-race:'||g,
  '15000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001','{}'::JSONB
FROM generate_series(1,12) g;
INSERT INTO public.lifecycle_events(id,business_id,event_type,effect_key,lead_id,actor_id,payload) VALUES
('f5000000-0000-4000-8000-000000000020','b5000000-0000-4000-8000-000000000001','concurrency_fixture','lead-hook-race:20','15000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001','{}'),
('f5000000-0000-4000-8000-000000000021','b5000000-0000-4000-8000-000000000001','concurrency_fixture','lead-hook-race:21','15000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001','{}');
INSERT INTO public.lead_webhook_deliveries(
  id,business_id,lifecycle_event_id,destination_id,destination_configuration_version,
  destination_label,event_name,lifecycle_event_type,occurred_at,payload)
SELECT ('d5000000-0000-4000-8000-'||lpad(g::TEXT,12,'0'))::UUID,
  'b5000000-0000-4000-8000-000000000001',
  ('f5000000-0000-4000-8000-'||lpad(g::TEXT,12,'0'))::UUID,
  CASE WHEN g%2=0 THEN '45000000-0000-4000-8000-000000000002'::UUID
       ELSE '45000000-0000-4000-8000-000000000001'::UUID END,
  w.configuration_version,w.label,'lead.created','inbound_lead_created',now(),
  jsonb_build_object('schema_version',1,'fixture',g)
FROM generate_series(1,12) g
JOIN public.business_webhooks w ON w.id=CASE WHEN g%2=0
  THEN '45000000-0000-4000-8000-000000000002'::UUID
  ELSE '45000000-0000-4000-8000-000000000001'::UUID END;
-- One expired, exhausted claim must dead-letter without a ninth send.
UPDATE public.lead_webhook_deliveries SET status='processing',attempt_count=8,
  claimed_at=now()-interval '2 minutes',lease_expires_at=now()-interval '1 minute',
  worker_id='expired-worker',claim_token='55000000-0000-4000-8000-000000000001'
WHERE id='d5000000-0000-4000-8000-000000000011';
-- A separate dead letter is reserved for the different-operation retry race.
UPDATE public.lead_webhook_deliveries SET status='dead_letter',attempt_count=8,
  dead_lettered_at=now(),last_error_code='http_terminal',last_status_code=400
WHERE id='d5000000-0000-4000-8000-000000000012';
INSERT INTO public.lead_webhook_deliveries(
 id,business_id,lifecycle_event_id,destination_id,destination_configuration_version,
 destination_label,event_name,lifecycle_event_type,occurred_at,payload
)
SELECT x.delivery_id,'b5000000-0000-4000-8000-000000000001',x.event_id,w.id,
 w.configuration_version,w.label,'lead.created','inbound_lead_created',now(),
 jsonb_build_object('schema_version',1,'race_case',x.race_case)
FROM (VALUES
 ('d5000000-0000-4000-8000-000000000020'::UUID,'f5000000-0000-4000-8000-000000000020'::UUID,'45000000-0000-4000-8000-000000000003'::UUID,'management_before_claim'),
 ('d5000000-0000-4000-8000-000000000021'::UUID,'f5000000-0000-4000-8000-000000000021'::UUID,'45000000-0000-4000-8000-000000000004'::UUID,'claim_before_management')
) x(delivery_id,event_id,destination_id,race_case)
JOIN public.business_webhooks w ON w.id=x.destination_id;
