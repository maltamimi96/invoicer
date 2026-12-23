\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Synthetic hosted-CI fixtures only, including viewers and multiple tenants.
INSERT INTO auth.users(id,aud,role,email) VALUES
 ('ec100000-0000-0000-0000-000000000001','authenticated','authenticated','status-owner@example.test'),
 ('ec100000-0000-0000-0000-000000000002','authenticated','authenticated','status-worker@example.test'),
 ('ec100000-0000-0000-0000-000000000003','authenticated','authenticated','status-viewer@example.test'),
 ('ec100000-0000-0000-0000-000000000004','authenticated','authenticated','status-outsider@example.test');
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','Status fixture','AUD'),
 ('ec200000-0000-0000-0000-000000000002','ec100000-0000-0000-0000-000000000004','Other status fixture','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002','status-worker@example.test','worker','active'),
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000003','status-viewer@example.test','viewer','active');
INSERT INTO public.member_profiles(id,business_id,user_id,email,name) VALUES
 ('ec300000-0000-0000-0000-000000000001','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002','status-worker@example.test','Worker');
INSERT INTO public.work_orders(id,business_id,user_id,number,title,assigned_to_profile_id) VALUES
 ('ec400000-0000-0000-0000-000000000001','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','STATUS-1','Assigned job','ec300000-0000-0000-0000-000000000001'),
 ('ec400000-0000-0000-0000-000000000002','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','STATUS-2','Other job',NULL);
SELECT ok(NOT has_table_privilege('authenticated','public.field_message_receipts','SELECT'),'raw receipts private');
SELECT ok(NOT has_table_privilege('authenticated','public.field_chat_typing','SELECT'),'raw typing private');
SELECT ok(NOT has_table_privilege('service_role','public.field_message_receipts','UPDATE'),'no service receipt writes');
SELECT is((SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='field_chat_typing'),5::bigint,'typing schema contains identity, scope and expiry only');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_create_conversation('ec200000-0000-0000-0000-000000000001','group',ARRAY['ec100000-0000-0000-0000-000000000002'::uuid,'ec100000-0000-0000-0000-000000000003'::uuid],'Status crew',gen_random_uuid()) AS id \gset crew_
SELECT public.staff_create_conversation('ec200000-0000-0000-0000-000000000001','direct',ARRAY['ec100000-0000-0000-0000-000000000002'::uuid],NULL,gen_random_uuid()) AS id \gset direct_
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',NULL)->'latest_id','null'::jsonb,'empty thread latest id null');
SELECT public.field_send_message('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',gen_random_uuid(),'Receipt test') AS id \gset message_
SELECT public.field_send_message('ec200000-0000-0000-0000-000000000001','staff',:'direct_id',gen_random_uuid(),'Other thread') AS id \gset other_
SELECT public.field_send_message('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001',gen_random_uuid(),'Job status') AS id \gset jobmessage_
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',NULL) AS body \gset initial_
SELECT is(:'initial_body'::jsonb->'receipts',jsonb_build_array(jsonb_build_object('id',:'message_id','total',2,'delivered',0,'seen',0)),'original group audience starts without acknowledgements');
SELECT is(:'initial_body'::jsonb->>'latest_id',:'message_id','latest ID scoped to target thread');
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'other_id'::uuid],'{}','{}',NULL)->'receipts','[]'::jsonb,'other-thread message cannot produce counts');
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}',ARRAY[:'message_id'::uuid],ARRAY[:'message_id'::uuid],NULL);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_message_receipts),0::bigint,'sender cannot acknowledge on behalf of recipients');
SELECT id FROM public.field_message_alerts WHERE message_id=:'message_id' AND user_id='ec100000-0000-0000-0000-000000000002' \gset worker_alert_
SELECT id FROM public.field_message_alerts WHERE message_id=:'message_id' AND user_id='ec100000-0000-0000-0000-000000000003' \gset viewer_alert_
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT public.field_read_alerts('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid]);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'direct_id','{}',ARRAY[:'message_id'::uuid],ARRAY[:'message_id'::uuid],NULL);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_message_receipts),0::bigint,'manual read and wrong-thread acks create no receipts');
SET LOCAL ROLE authenticated;
SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001',ARRAY[:'worker_alert_id'::uuid,:'viewer_alert_id'::uuid,gen_random_uuid()]);
SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001',ARRAY[:'worker_alert_id'::uuid]);
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',true)->'receipts','[]'::jsonb,'recipient cannot read sender counts');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_message_receipts),1::bigint,'bulk delivery accepts only caller original alert, once');
SELECT ok((SELECT seen_at IS NULL FROM public.field_message_receipts),'delivery never means seen');
SELECT delivered_at FROM public.field_message_receipts \gset delivery_
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',NULL) AS body \gset partial_
SELECT is(:'partial_body'::jsonb->'receipts'->0,jsonb_build_object('id',:'message_id','total',2,'delivered',1,'seen',0),'group partial delivery counted without identities');
SELECT is(:'partial_body'::jsonb->'typing',jsonb_build_array('ec100000-0000-0000-0000-000000000002'::text),'other writable participant typing visible');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',NULL)->'typing','[]'::jsonb,'self typing hidden');
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}',ARRAY[:'message_id'::uuid],NULL);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}',ARRAY[:'message_id'::uuid],'{}',NULL);
RESET ROLE;
SELECT is((SELECT delivered_at FROM public.field_message_receipts),:'delivery_delivered_at'::timestamptz,'delivery timestamp stable after seen and retry');
SELECT seen_at FROM public.field_message_receipts \gset seen_
SELECT ok(:'seen_seen_at'::timestamptz>=:'delivery_delivered_at'::timestamptz,'seen is monotonic after delivery');
UPDATE public.field_chat_typing SET expires_at=clock_timestamp()-interval '1 second';
SET LOCAL ROLE authenticated;
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}',ARRAY[:'message_id'::uuid],NULL);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',NULL)->'typing','[]'::jsonb,'expired typing disappears without a cleanup worker');
RESET ROLE;
SELECT is((SELECT seen_at FROM public.field_message_receipts),:'seen_seen_at'::timestamptz,'seen retry preserves first timestamp');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000003"}',true);
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,%L,%L,%L,true)','ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}'),'42501','Message access denied','viewer cannot advertise typing');
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}',ARRAY[:'message_id'::uuid],false);
RESET ROLE;
SELECT ok((SELECT delivered_at=seen_at FROM public.field_message_receipts WHERE alert_id=:'viewer_alert_id'),'viewer seen implies delivery without separate delivery call');
SELECT ok((SELECT read_at IS NULL FROM public.field_message_alerts WHERE id=:'viewer_alert_id'),'seen acknowledgement does not mark alert read');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',NULL)->'receipts'->0,jsonb_build_object('id',:'message_id','total',2,'delivered',2,'seen',2),'group complete after each original recipient sees');
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,array_fill(gen_random_uuid(),ARRAY[201]),%L,%L,NULL)','ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}'),'22023','Invalid message list','receipt read batch bounded');
SELECT throws_ok($$SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001',array_fill(gen_random_uuid(),ARRAY[201]))$$,'22023','Invalid alert list','bulk delivery batch bounded');
SELECT throws_ok($$SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001',ARRAY[NULL::uuid])$$,'22023','Invalid alert list','null alert ID rejected');
SELECT public.staff_revoke_participant('ec200000-0000-0000-0000-000000000001',:'crew_id','ec100000-0000-0000-0000-000000000003');
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',NULL)->'receipts'->0,jsonb_build_object('id',:'message_id','total',1,'delivered',1,'seen',1),'revoked recipient removed from every count');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',false);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_chat_typing),0::bigint,'false clears own typing');
SET LOCAL ROLE authenticated;
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_revoke_participant('ec200000-0000-0000-0000-000000000001',:'crew_id','ec100000-0000-0000-0000-000000000002');
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',NULL) AS body \gset revoked_
SELECT is(:'revoked_body'::jsonb->'typing','[]'::jsonb,'revocation hides unexpired typing immediately');
SELECT is(:'revoked_body'::jsonb->'receipts','[]'::jsonb,'zero remaining audience omitted');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,%L,%L,%L,NULL)','ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}'),'42501','Message access denied','revoked participant cannot poll');
SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001',ARRAY[:'worker_alert_id'::uuid]);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000004"}',true);
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,%L,%L,%L,NULL)','ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}'),'42501','Message access denied','cross-business thread rejected');
SELECT throws_ok($$SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001','{}')$$,'42501','Message access denied','cross-business bulk ack rejected');
SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000002',ARRAY[:'worker_alert_id'::uuid]);
SELECT throws_ok('SELECT * FROM public.field_message_receipts','42501','permission denied for table field_message_receipts','recipient identities inaccessible');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001','{}')$$,'42501','permission denied for function field_chat_delivered','anonymous delivery denied');
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,%L,%L,%L,NULL)','ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}'),'42501','permission denied for function field_chat_status','anonymous status denied');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_message_receipts),2::bigint,'invalid and revoked bulk calls created no receipts');
-- Late participation cannot create a new audience for an earlier message.
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000004','status-outsider@example.test','editor','active');
INSERT INTO public.staff_conversation_participants(business_id,conversation_id,user_id) VALUES('ec200000-0000-0000-0000-000000000001',:'crew_id','ec100000-0000-0000-0000-000000000004');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000004"}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id','{}',ARRAY[:'message_id'::uuid],ARRAY[:'message_id'::uuid],NULL);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid],'{}','{}',NULL)->'receipts','[]'::jsonb,'late participant never becomes an original recipient');
-- Legacy messages without metadata/alerts are tolerated, never backfilled.
SELECT (public.staff_send_message('ec200000-0000-0000-0000-000000000001',:'direct_id','Legacy status',gen_random_uuid())).id AS id \gset legacy_
RESET ROLE;
UPDATE public.staff_conversation_messages SET created_at=clock_timestamp() WHERE id=:'legacy_id';
SET LOCAL ROLE authenticated;
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','staff',:'direct_id',ARRAY[:'legacy_id'::uuid],'{}','{}',NULL) AS body \gset legacy_status_
SELECT is(:'legacy_status_body'::jsonb->>'latest_id',:'legacy_id','latest id includes legacy messages without metadata');
SELECT is(:'legacy_status_body'::jsonb->'receipts','[]'::jsonb,'legacy message with no alert audience excluded');
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001',ARRAY[:'jobmessage_id'::uuid],'{}','{}',NULL)->>'latest_id',:'jobmessage_id','job latest id is scoped to work order');
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,%L,array_fill(gen_random_uuid(),ARRAY[201]),%L,NULL)','ec200000-0000-0000-0000-000000000001','staff',:'direct_id','{}','{}'),'22023','Invalid message list','delivered array independently bounded');
SELECT throws_ok(format('SELECT public.field_chat_status(%L,%L,%L,%L,%L,array_fill(gen_random_uuid(),ARRAY[201]),NULL)','ec200000-0000-0000-0000-000000000001','staff',:'direct_id','{}','{}'),'22023','Invalid message list','seen array independently bounded');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001','{}',ARRAY[:'jobmessage_id'::uuid],'{}',true);
RESET ROLE;
SELECT ok((SELECT expires_at>clock_timestamp() AND expires_at<=clock_timestamp()+interval '7 seconds' FROM public.field_chat_typing WHERE kind='job'),'typing expiry is bounded to seven seconds');
SELECT id FROM public.field_message_alerts WHERE message_id=:'jobmessage_id' AND user_id='ec100000-0000-0000-0000-000000000002' \gset job_alert_
SELECT ok((SELECT read_at IS NULL FROM public.field_message_alerts WHERE id=:'job_alert_id'),'automatic delivery does not change read_at');
SELECT ok((SELECT seen_at IS NULL FROM public.field_message_receipts WHERE alert_id=:'job_alert_id'),'automatic delivery does not mark seen');
UPDATE public.work_orders SET assigned_to_profile_id=NULL WHERE id='ec400000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001',ARRAY[:'job_alert_id'::uuid]);
SELECT throws_ok($$SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001','{}','{}','{}',NULL)$$,'42501','Message access denied','worker reassignment revokes job status access');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001',ARRAY[:'jobmessage_id'::uuid],'{}','{}',NULL) AS body \gset reassigned_
SELECT is(:'reassigned_body'::jsonb->'typing','[]'::jsonb,'reassigned worker typing hidden');
SELECT is(:'reassigned_body'::jsonb->'receipts'->0,jsonb_build_object('id',:'jobmessage_id','total',1,'delivered',0,'seen',0),'job counts remove reassigned worker and exclude late business member');
RESET ROLE;
DELETE FROM public.work_order_updates WHERE id=:'jobmessage_id';
SET LOCAL ROLE authenticated;
SELECT is(public.field_chat_status('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001',ARRAY[:'jobmessage_id'::uuid],'{}','{}',NULL)->'receipts','[]'::jsonb,'deleted source message omitted');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000003"}',true);
SELECT public.field_chat_status('ec200000-0000-0000-0000-000000000001','job','ec400000-0000-0000-0000-000000000001','{}',ARRAY[:'jobmessage_id'::uuid],ARRAY[:'jobmessage_id'::uuid],NULL);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_message_receipts),3::bigint,'deleted messages and late participants never gain acknowledgements');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated"}',true);
SELECT throws_ok($$SELECT public.field_chat_delivered('ec200000-0000-0000-0000-000000000001','{}')$$,'42501','Message access denied','missing user identity fails closed');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
