\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Synthetic, disposable hosted-CI fixtures only. Never run against live data.
INSERT INTO auth.users(id,aud,role,email) VALUES
 ('f1000000-0000-0000-0000-000000000001','authenticated','authenticated','chat-owner@example.test'),
 ('f1000000-0000-0000-0000-000000000002','authenticated','authenticated','chat-worker@example.test'),
 ('f1000000-0000-0000-0000-000000000003','authenticated','authenticated','chat-viewer@example.test'),
 ('f1000000-0000-0000-0000-000000000004','authenticated','authenticated','chat-outsider@example.test'),
 ('f1000000-0000-0000-0000-000000000005','authenticated','authenticated','chat-pending@example.test'),
 ('f1000000-0000-0000-0000-000000000006','authenticated','authenticated','chat-editor@example.test');
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001','Chat fixtures','AUD'),
 ('f2000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000004','Other chat fixtures','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000002','chat-worker@example.test','worker','active'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000003','chat-viewer@example.test','viewer','active'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000005','chat-pending@example.test','worker','pending'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000006','chat-editor@example.test','editor','active');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000002'::uuid],NULL,'f3000000-0000-0000-0000-000000000001') AS id \gset direct_
SELECT is(public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000002'::uuid],NULL,'f3000000-0000-0000-0000-000000000001'),:'direct_id'::uuid,'create retry is idempotent');
SELECT is(public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000002'::uuid],NULL,'f3000000-0000-0000-0000-000000000002'),:'direct_id'::uuid,'direct pair deduplicates across requests');
SELECT throws_ok($$SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000006'::uuid],NULL,'f3000000-0000-0000-0000-000000000002')$$,'22023','Request id reused with different payload','deduplicated direct requests retain payload identity');
SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','group',ARRAY['f1000000-0000-0000-0000-000000000002'::uuid,'f1000000-0000-0000-0000-000000000003'::uuid],'Crew','f3000000-0000-0000-0000-000000000003') AS id \gset group_
SELECT throws_ok($$SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000004'::uuid],NULL,gen_random_uuid())$$,'42501','Participant is not an active business member','cross-business participant rejected');
SELECT throws_ok($$SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000005'::uuid],NULL,gen_random_uuid())$$,'42501','Participant is not an active business member','pending participant rejected');
SELECT throws_ok($$SELECT public.staff_create_conversation(NULL,'direct',ARRAY['f1000000-0000-0000-0000-000000000002'::uuid],NULL,gen_random_uuid())$$,'42501','Conversation access denied','business is mandatory');
SELECT throws_ok($$SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','group',ARRAY['f1000000-0000-0000-0000-000000000002'::uuid],'Changed','f3000000-0000-0000-0000-000000000003')$$,'22023','Request id reused with different payload','request payload mismatch rejected');
SELECT * FROM public.staff_send_message('f2000000-0000-0000-0000-000000000001',:'direct_id','Hello','f4000000-0000-0000-0000-000000000001') \gset message_
SELECT is(:'message_sender_id'::uuid,'f1000000-0000-0000-0000-000000000001'::uuid,'sender bound to authenticated identity');
SELECT is((public.staff_send_message('f2000000-0000-0000-0000-000000000001',:'direct_id','Hello','f4000000-0000-0000-0000-000000000001')).id,:'message_id'::uuid,'send retry is idempotent');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,%L)','f2000000-0000-0000-0000-000000000001',:'direct_id','Changed','f4000000-0000-0000-0000-000000000001'),'22023','Message id reused with different payload','message payload mismatch rejected');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid(),%L)','f2000000-0000-0000-0000-000000000001',:'group_id','Bad reply',:'message_id'),'22023','Invalid reply target','reply to another conversation rejected');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000002',:'direct_id','Wrong tenant'),'42501','Conversation access denied','wrong-business send rejected');
SELECT throws_ok(format('INSERT INTO public.staff_conversation_messages(business_id,conversation_id,sender_id,body,client_message_id) VALUES(%L,%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000001',:'direct_id','f1000000-0000-0000-0000-000000000002','Spoof'),'42501','permission denied for table staff_conversation_messages','direct insert cannot spoof sender');
SELECT throws_ok('UPDATE public.staff_conversation_participants SET revoked_at=NULL','42501','permission denied for table staff_conversation_participants','clients cannot restore revoked participants');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000002"}',true);
SELECT is(public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000001'::uuid],NULL,gen_random_uuid()),:'direct_id'::uuid,'reverse direct pair deduplicates');
SELECT is((public.staff_send_message('f2000000-0000-0000-0000-000000000001',:'direct_id','Reply',gen_random_uuid(),:'message_id')).sender_id,auth.uid(),'active worker can reply');
SELECT throws_ok(format('SELECT public.staff_revoke_participant(%L,%L,%L)','f2000000-0000-0000-0000-000000000001',:'group_id','f1000000-0000-0000-0000-000000000001'),'42501','Conversation access denied','ordinary participant cannot revoke creator');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000003"}',true);
SELECT is((SELECT count(*) FROM public.staff_conversations),1::bigint,'viewer reads only participated group');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000001',:'group_id','Viewer write'),'42501','Conversation access denied','viewer cannot send');
SELECT throws_ok($$SELECT public.staff_create_conversation('f2000000-0000-0000-0000-000000000001','direct',ARRAY['f1000000-0000-0000-0000-000000000001'::uuid],NULL,gen_random_uuid())$$,'42501','Conversation access denied','viewer cannot create');
SELECT public.staff_revoke_participant('f2000000-0000-0000-0000-000000000001',:'group_id','f1000000-0000-0000-0000-000000000003');
SELECT is((SELECT count(*) FROM public.staff_conversations),0::bigint,'viewer can leave group');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000004"}',true);
SELECT is((SELECT count(*) FROM public.staff_conversations),0::bigint,'other tenant cannot read conversations');
SELECT is((SELECT count(*) FROM public.staff_conversation_messages),0::bigint,'other tenant cannot read messages');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000006"}',true);
SELECT is((SELECT count(*) FROM public.staff_conversations),0::bigint,'same-business nonparticipant cannot read');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_revoke_participant('f2000000-0000-0000-0000-000000000001',:'group_id','f1000000-0000-0000-0000-000000000002');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000002"}',true);
SELECT is((SELECT count(*) FROM public.staff_conversations WHERE id=:'group_id'),0::bigint,'revoked participant loses read access');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000001',:'group_id','Revoked write'),'42501','Conversation access denied','revoked participant cannot send');
RESET ROLE;
UPDATE public.business_members SET status='pending' WHERE user_id='f1000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.staff_conversations),0::bigint,'inactive member loses all chat access');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000001',:'direct_id','Inactive write'),'42501','Conversation access denied','inactive sender denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f1000000-0000-0000-0000-000000000001"}',true);
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000001',:'direct_id','Inactive recipient'),'42501','Direct participant is unavailable','direct send requires both participants active');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok('SELECT * FROM public.staff_conversations','42501','permission denied for table staff_conversations','anonymous read denied');
SELECT throws_ok(format('SELECT public.staff_send_message(%L,%L,%L,gen_random_uuid())','f2000000-0000-0000-0000-000000000001',:'direct_id','Anonymous'),'42501','permission denied for function staff_send_message','anonymous RPC denied');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
