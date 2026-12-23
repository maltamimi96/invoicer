\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
INSERT INTO auth.users(id,aud,role,email) VALUES
 ('ed100000-0000-0000-0000-000000000001','authenticated','authenticated','push-owner@example.test'),
 ('ed100000-0000-0000-0000-000000000002','authenticated','authenticated','push-member@example.test');
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('ed200000-0000-0000-0000-000000000001','ed100000-0000-0000-0000-000000000001','Push fixture','AUD'),
 ('ed200000-0000-0000-0000-000000000002','ed100000-0000-0000-0000-000000000001','Other fixture','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('ed200000-0000-0000-0000-000000000001','ed100000-0000-0000-0000-000000000002','push-member@example.test','worker','active');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000002"}',true);
SELECT lives_ok($$SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',true)$$,'active member opts in');
SELECT throws_ok($$SELECT public.field_push_device('ed200000-0000-0000-0000-000000000002','ExpoPushToken[fixture_token_123456]',true)$$,'42501','Business access denied','cannot enable another business');
SELECT throws_ok('SELECT * FROM public.field_push_devices','42501','permission denied for table field_push_devices','tokens not readable by clients');
SELECT throws_ok('SELECT * FROM public.field_push_claim()','42501','permission denied for function field_push_claim','claim restricted to service role');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000001"}',true);
SELECT throws_ok($$SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',true)$$,'42501','Device unavailable','other account cannot take over device');
SELECT public.staff_create_conversation('ed200000-0000-0000-0000-000000000001','direct',ARRAY['ed100000-0000-0000-0000-000000000002'::uuid],NULL,gen_random_uuid()) AS id \gset conversation_
SELECT public.field_send_message('ed200000-0000-0000-0000-000000000001','staff',:'conversation_id',gen_random_uuid(),'Synthetic message') AS id \gset message_
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_push_outbox WHERE alert_id IN (SELECT id FROM public.field_message_alerts WHERE message_id=:'message_id')),1::bigint,'opted-in recipient gets exactly one queue item');
SET LOCAL ROLE service_role;
SELECT * FROM public.field_push_claim(1) \gset first_
SELECT ok(public.field_push_authorize(:'first_id',gen_random_uuid()) IS NULL,'incorrect lease cannot authorize');
SELECT ok(public.field_push_authorize(:'first_id',:'first_lease_id') IS NOT NULL,'current recipient authorized');
SELECT ok(public.field_push_authorize(:'first_id',:'first_lease_id') IS NULL,'same lease cannot send twice');
SELECT public.field_push_finish(:'first_id',:'first_lease_id','ticket','synthetic-ticket');
RESET ROLE;
SELECT is((SELECT state FROM public.field_push_outbox WHERE id=:'first_id'),'receipt','ticket stored for polling');
UPDATE public.field_push_outbox SET available_at=now() WHERE id=:'first_id';
SET LOCAL ROLE service_role;
SELECT * FROM public.field_push_claim(1) \gset receipt_
SELECT is(:'receipt_phase'::text,'receipt','ticket claim is receipt only');
SELECT ok(public.field_push_authorize(:'receipt_id',:'receipt_lease_id') IS NOT NULL,'receipt rechecks access');
SELECT public.field_push_finish(:'receipt_id',:'receipt_lease_id','invalid_token');
RESET ROLE;
SELECT ok(NOT (SELECT enabled FROM public.field_push_devices WHERE token='ExpoPushToken[fixture_token_123456]'),'invalid token disabled');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000002"}',true);
SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000001"}',true);
SELECT public.field_send_message('ed200000-0000-0000-0000-000000000001','staff',:'conversation_id',gen_random_uuid(),'Another synthetic message') AS id \gset second_
RESET ROLE;
UPDATE public.business_members SET status='pending' WHERE user_id='ed100000-0000-0000-0000-000000000002';
SET LOCAL ROLE service_role;
SELECT * FROM public.field_push_claim(1) \gset revoked_
SELECT ok(public.field_push_authorize(:'revoked_id',:'revoked_lease_id') IS NULL,'revoked member cannot receive queued push');
RESET ROLE;
SELECT is((SELECT state FROM public.field_push_outbox WHERE id=:'revoked_id'),'cancelled','revocation cancels stale item');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000002"}',true);
SELECT lives_ok($$SELECT public.field_push_device(NULL,'ExpoPushToken[fixture_token_123456]',false)$$,'same user can unregister after revocation');
SELECT throws_ok($$SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',true)$$,'42501','Business access denied','revoked user cannot reenable');
RESET ROLE;
-- Business switches invalidate queued generations and keep one row per token.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000001"}',true);
SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[owner_fixture_123456]',true);
SELECT public.field_push_device('ed200000-0000-0000-0000-000000000002','ExpoPushToken[owner_fixture_123456]',true);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_push_devices WHERE token='ExpoPushToken[owner_fixture_123456]'),1::bigint,'one row per device token across business switches');
SELECT is((SELECT business_id FROM public.field_push_devices WHERE token='ExpoPushToken[owner_fixture_123456]'),'ed200000-0000-0000-0000-000000000002'::uuid,'only current business enabled');
UPDATE public.business_members SET status='active' WHERE user_id='ed100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000002"}',true);
SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000001"}',true);
SELECT public.field_send_message('ed200000-0000-0000-0000-000000000001','staff',:'conversation_id',gen_random_uuid(),'Read before push') AS id \gset read_
RESET ROLE;
UPDATE public.field_message_alerts SET read_at=now() WHERE message_id=:'read_id';
SET LOCAL ROLE service_role;
SELECT * FROM public.field_push_claim(1) \gset readclaim_
SELECT ok(public.field_push_authorize(:'readclaim_id',:'readclaim_lease_id') IS NULL,'read alert cancels delivery');
RESET ROLE;
-- Simulate a crash after authorization before a ticket was persisted.
UPDATE public.field_push_outbox SET state='sending',ticket_id=NULL,lease_until=now()-interval '1 minute' WHERE id=:'readclaim_id';
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*) FROM public.field_push_claim(1)),0::bigint,'ambiguous expired send is not reclaimed');
RESET ROLE;
SELECT is((SELECT state FROM public.field_push_outbox WHERE id=:'readclaim_id'),'unknown','ambiguous send retained for investigation without duplicate delivery');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000002"}',true);
SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',false);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ed100000-0000-0000-0000-000000000001"}',true);
SELECT lives_ok($$SELECT public.field_push_device('ed200000-0000-0000-0000-000000000001','ExpoPushToken[fixture_token_123456]',true)$$,'explicitly released device can register for its next user');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
