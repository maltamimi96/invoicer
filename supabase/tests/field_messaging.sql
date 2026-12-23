\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Disposable hosted-CI fixtures only. Never run against a hosted application.
INSERT INTO auth.users(id,aud,role,email) VALUES
 ('e1000000-0000-0000-0000-000000000001','authenticated','authenticated','field-owner@example.test'),
 ('e1000000-0000-0000-0000-000000000002','authenticated','authenticated','field-worker@example.test'),
 ('e1000000-0000-0000-0000-000000000003','authenticated','authenticated','field-viewer@example.test'),
 ('e1000000-0000-0000-0000-000000000004','authenticated','authenticated','field-outsider@example.test'),
 ('e1000000-0000-0000-0000-000000000005','authenticated','authenticated','field-editor@example.test');
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','Field fixtures','AUD'),
 ('e2000000-0000-0000-0000-000000000002','e1000000-0000-0000-0000-000000000004','Other field fixtures','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000002','field-worker@example.test','worker','active'),
 ('e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000003','field-viewer@example.test','viewer','active'),
 ('e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000005','field-editor@example.test','editor','active');
INSERT INTO public.member_profiles(id,business_id,user_id,email,name) VALUES
 ('e3000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000002','field-worker@example.test','Worker');
INSERT INTO public.work_orders(id,business_id,user_id,number,title,assigned_to_profile_id) VALUES
 ('e4000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','FIELD-1','Assigned job','e3000000-0000-0000-0000-000000000001'),
 ('e4000000-0000-0000-0000-000000000002','e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','FIELD-2','Restricted job',NULL);
INSERT INTO public.work_order_updates(id,business_id,work_order_id,content) VALUES
 ('e5000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','e4000000-0000-0000-0000-000000000001','Legacy message');
INSERT INTO public.job_materials(id,business_id,work_order_id,name) VALUES
 ('e7000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','e4000000-0000-0000-0000-000000000001','Allowed material'),
 ('e7000000-0000-0000-0000-000000000002','e2000000-0000-0000-0000-000000000001','e4000000-0000-0000-0000-000000000002','Restricted material');
INSERT INTO public.tasks(id,business_id,title,created_by,assignee_user_id,related_work_order_id) VALUES
 ('e8000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','Allowed task','e1000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000002','e4000000-0000-0000-0000-000000000001'),
 ('e8000000-0000-0000-0000-000000000002','e2000000-0000-0000-0000-000000000001','Other assignee task','e1000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','e4000000-0000-0000-0000-000000000001');
INSERT INTO public.tasks(id,business_id,title,created_by,assignee_user_id,related_work_order_id) VALUES
 ('e8000000-0000-0000-0000-000000000003','e2000000-0000-0000-0000-000000000001','Other job','e1000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000002','e4000000-0000-0000-0000-000000000002'),
 ('e8000000-0000-0000-0000-000000000004','e2000000-0000-0000-0000-000000000002','Other company','e1000000-0000-0000-0000-000000000004',NULL,NULL);
-- CI: install standalone messaging here after seeding the earlier schema.
SELECT is((SELECT public FROM storage.buckets WHERE id='field-chat'),false,'attachment bucket is private');
SELECT is((SELECT file_size_limit FROM storage.buckets WHERE id='field-chat'),8388608::bigint,'attachment bucket enforces 8 MiB');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_create_conversation('e2000000-0000-0000-0000-000000000001','group',ARRAY['e1000000-0000-0000-0000-000000000002'::uuid,'e1000000-0000-0000-0000-000000000003'::uuid],'Field crew',gen_random_uuid()) AS id \gset crew_
SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000001','Hello crew',NULL,NULL,'[{"kind":"person","id":"e1000000-0000-0000-0000-000000000002"}]') AS id \gset sent_
SELECT is(public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000001','Hello crew',NULL,NULL,'[{"kind":"person","id":"e1000000-0000-0000-0000-000000000002"}]'),:'sent_id'::uuid,'job send retries are idempotent');
SELECT is((SELECT author_user_id FROM public.work_order_updates WHERE id=:'sent_id'),'e1000000-0000-0000-0000-000000000001'::uuid,'job author is authenticated identity');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000001','Changed')$$,'22023','Request id reused with different payload','request payload change rejected');
SELECT is(public.field_alerts('e2000000-0000-0000-0000-000000000001'),'[]'::jsonb,'sender gets no self alert');
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','{}'),'[]'::jsonb,'empty detail request is valid');
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',ARRAY['e5000000-0000-0000-0000-000000000001'::uuid])->0->>'forwarded','false','legacy message receives default metadata');
SELECT throws_ok('SELECT * FROM public.field_message_metadata','42501','permission denied for table field_message_metadata','request payloads are never directly readable');
SELECT throws_ok('SELECT * FROM public.field_message_alerts','42501','permission denied for table field_message_alerts','alert table has no direct grants');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Bad refs',NULL,NULL,'[{"kind":"person","id":"e1000000-0000-0000-0000-000000000004"}]')$$,'42501','Reference access denied','cross-tenant mention rejected');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Bad refs',NULL,NULL,'[{"kind":"person","id":"e1000000-0000-0000-0000-000000000002","label":"Injected label"}]')$$,'42501','Reference access denied','refs cannot carry injected labels');
SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','staff',:'crew_id','e6000000-0000-0000-0000-000000000002','Staff message') AS id \gset staff_
SELECT is((SELECT sender_id FROM public.staff_conversation_messages WHERE id=:'staff_id'),auth.uid(),'staff sender uses existing staff RPC');
SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000002',gen_random_uuid(),'Secret source') AS id \gset secret_
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000002"}',true);
SELECT is(jsonb_array_length(public.field_alerts('e2000000-0000-0000-0000-000000000001')),2,'worker gets assigned-job and participated-staff alerts only');
SELECT ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.field_alerts('e2000000-0000-0000-0000-000000000001')) a WHERE a->>'event'='mention'),'mention event stored');
SELECT public.field_react('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',:'sent_id','👍');
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',ARRAY[:'sent_id'::uuid])->0->'reactions','[{"emoji":"👍","count":1,"mine":true}]'::jsonb,'reaction persists with mine flag');
SELECT public.field_react('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',:'sent_id','❤️');
SELECT is(jsonb_array_length(public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',ARRAY[:'sent_id'::uuid])->0->'reactions'),1,'changing reaction replaces prior emoji');
SELECT throws_ok(format('SELECT public.field_react(%L,%L,%L,%L,%L)','e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',:'sent_id','arbitrary'),'22023','Invalid reaction','reaction allowlist enforced');
SELECT public.field_react('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',:'sent_id',NULL);
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',ARRAY[:'sent_id'::uuid])->0->'reactions','[]'::jsonb,'reaction clear persists');
SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Worker reply',:'sent_id') AS id \gset reply_
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',ARRAY[:'reply_id'::uuid])->0->>'reply_id',:'sent_id','job reply metadata persists');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000002',gen_random_uuid(),'Unassigned')$$,'42501','Message access denied','worker cannot write unassigned job');
SELECT throws_ok($$SELECT public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000002','{}')$$,'42501','Message access denied','worker cannot read unassigned metadata');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Hidden ref',NULL,NULL,'[{"kind":"job","id":"e4000000-0000-0000-0000-000000000002"}]')$$,'42501','Reference access denied','worker cannot attach inaccessible job reference');
SELECT throws_ok(format('SELECT public.field_send_message(%L,%L,%L,gen_random_uuid(),%L,NULL,NULL,%L,%L)','e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','', '[]',jsonb_build_object('kind','job','thread_id','e4000000-0000-0000-0000-000000000002','message_id',:'secret_id')),'42501','Forward access denied','forward requires source access');
SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','staff',:'crew_id',gen_random_uuid(),'Forged source text',NULL,NULL,'[]',jsonb_build_object('kind','job','thread_id','e4000000-0000-0000-0000-000000000001','message_id',:'sent_id')) AS id \gset forward_
SELECT is((SELECT body FROM public.staff_conversation_messages WHERE id=:'forward_id'),'Hello crew','forward copies original body server-side');
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'forward_id'::uuid])->0->>'forwarded','true','forward marker persists without exposing source IDs');
SELECT is(public.field_message_details('e2000000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'forward_id'::uuid])->0->'refs','[]'::jsonb,'forward does not copy mention actions');
SELECT public.field_read_alerts('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',ARRAY[:'sent_id'::uuid]);
SELECT is(jsonb_array_length(public.field_alerts('e2000000-0000-0000-0000-000000000001')),1,'mark-read only removes requested inbox message');
SELECT lives_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Assigned work refs',NULL,NULL,'[{"kind":"material","id":"e7000000-0000-0000-0000-000000000001"},{"kind":"task","id":"e8000000-0000-0000-0000-000000000001"}]')$$,'worker may reference assigned task and job material');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Restricted task',NULL,NULL,'[{"kind":"task","id":"e8000000-0000-0000-0000-000000000002"}]')$$,'42501','Reference access denied','worker cannot reference task assigned to someone else');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Restricted material',NULL,NULL,'[{"kind":"material","id":"e7000000-0000-0000-0000-000000000002"}]')$$,'42501','Reference access denied','worker cannot reference material of unassigned job');
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),repeat('x',2001))$$,'22023','Invalid message','job body limit enforced');
-- Storage access is gated by target + uploader and remains private until attached.
SELECT 'e2000000-0000-0000-0000-000000000001/job/e4000000-0000-0000-0000-000000000001/e1000000-0000-0000-0000-000000000002/e6000000-0000-0000-0000-000000000003.pdf' AS path \gset file_
SELECT ok(public.field_storage_allowed(:'file_path',true),'assigned worker upload path allowed');
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('field-chat',:'file_path','{"mimetype":"application/pdf","size":12}');
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id='field-chat'),0::bigint,'unattached object cannot be read');
SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000003','',NULL,jsonb_build_object('path',:'file_path','name','Brief.pdf','mime','application/pdf','bytes',12)) AS id \gset attachment_
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id='field-chat'),1::bigint,'attached object readable by authorized thread member');
SELECT is((SELECT content FROM public.work_order_updates WHERE id=:'attachment_id'),'Brief.pdf','file-only message uses attachment name');
SELECT is((SELECT author_email FROM public.work_order_updates WHERE id=:'attachment_id'),'','company post does not persist email');
SELECT ok(NOT public.field_storage_allowed(:'file_path',true),'attached path cannot be uploaded again');
WITH changed AS (UPDATE storage.objects SET metadata='{}' WHERE name=:'file_path' RETURNING 1) SELECT is(count(*),0::bigint,'storage overwrite blocked') FROM changed;
-- The storage service blocks direct DELETE statements before RLS is evaluated.
-- Test an actual attempted removal via its API in mobile-field-pilot.db.test.ts.
SELECT ok(EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='field_chat_no_delete' AND permissive='RESTRICTIVE' AND cmd='DELETE'),'restrictive storage delete policy installed');
SELECT throws_ok($$INSERT INTO storage.objects(bucket_id,name) VALUES('field-chat','e2000000-0000-0000-0000-000000000001/job/e4000000-0000-0000-0000-000000000002/e1000000-0000-0000-0000-000000000002/e6000000-0000-0000-0000-000000000004.pdf')$$,'42501','new row violates row-level security policy for table "objects"','unassigned job file upload rejected');
SELECT throws_ok($$INSERT INTO storage.objects(bucket_id,name) VALUES('field-chat','e2000000-0000-0000-0000-000000000001/job/e4000000-0000-0000-0000-000000000001/e1000000-0000-0000-0000-000000000001/e6000000-0000-0000-0000-000000000004.pdf')$$,'42501','new row violates row-level security policy for table "objects"','spoofed uploader path rejected');
SELECT 'e2000000-0000-0000-0000-000000000001/job/e4000000-0000-0000-0000-000000000001/e1000000-0000-0000-0000-000000000002/e6000000-0000-0000-0000-000000000005.m4a' AS path \gset audio_
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('field-chat',:'audio_path','{"mimetype":"audio/mp4","size":12}');
SELECT throws_ok(format('SELECT public.field_send_message(%L,%L,%L,%L,%L,NULL,%L)','e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000005','',jsonb_build_object('path',:'audio_path','name','Voice.m4a','mime','audio/mp4','bytes',12,'duration',121)),'22023','Invalid attachment','voice duration above two minutes rejected');
SELECT throws_ok(format('SELECT public.field_send_message(%L,%L,%L,%L,%L,NULL,%L)','e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000005','',jsonb_build_object('path',:'audio_path','name','Voice.m4a','mime','audio/mp4','bytes',8388609,'duration',12)),'22023','Invalid attachment','oversized attachment rejected');
SELECT lives_ok(format('SELECT public.field_send_message(%L,%L,%L,%L,%L,NULL,%L)','e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','e6000000-0000-0000-0000-000000000005','',jsonb_build_object('path',:'audio_path','name','Voice.m4a','mime','audio/mp4','bytes',12,'duration',12.345)),'valid recorded audio persists');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000003"}',true);
SELECT throws_ok($$SELECT public.field_send_message('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',gen_random_uuid(),'Viewer write')$$,'42501','Message access denied','viewer cannot send job message');
SELECT throws_ok(format('SELECT public.field_react(%L,%L,%L,%L,%L)','e2000000-0000-0000-0000-000000000001','staff',:'crew_id',:'staff_id','👍'),'42501','Message access denied','viewer cannot react');
SELECT is(jsonb_array_length(public.field_message_details('e2000000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'staff_id'::uuid])),1,'viewer can read participated staff details');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000004"}',true);
SELECT is(public.field_alerts('e2000000-0000-0000-0000-000000000001'),'[]'::jsonb,'other tenant sees no alerts');
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id='field-chat'),0::bigint,'other tenant sees no attachments');
SELECT throws_ok($$SELECT public.field_message_details('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','{}')$$,'42501','Message access denied','other tenant cannot read details');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000001"}',true);
SELECT ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.field_alerts('e2000000-0000-0000-0000-000000000001')) a WHERE a->>'event'='reply'),'reply author gets reply event');
SELECT public.staff_revoke_participant('e2000000-0000-0000-0000-000000000001',:'crew_id','e1000000-0000-0000-0000-000000000002');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000002"}',true);
SELECT is(public.field_alerts('e2000000-0000-0000-0000-000000000001'),'[]'::jsonb,'revoked participation removes stale staff alerts');
SELECT public.field_send_message(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 gen_random_uuid(),'Assigned task before follow-ups',NULL,NULL,
 '[{"kind":"task","id":"e8000000-0000-0000-0000-000000000001"}]'
) AS id \gset legacy_task_
SELECT is(public.field_message_details(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 ARRAY[:'legacy_task_id'::uuid])->0->'refs',
 '[{"kind":"task","id":"e8000000-0000-0000-0000-000000000001"}]'::jsonb,
 'worker can send and read assigned job-only task references');
SELECT throws_ok($$SELECT public.field_send_message(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 gen_random_uuid(),'Wrong job',NULL,NULL,
 '[{"kind":"task","id":"e8000000-0000-0000-0000-000000000003"}]')$$,
 '42501','Reference access denied','worker needs access to the linked job');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000001"}',true);
SELECT throws_ok($$SELECT public.field_send_message(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 gen_random_uuid(),'Wrong business',NULL,NULL,
 '[{"kind":"task","id":"e8000000-0000-0000-0000-000000000004"}]')$$,
 '42501','Reference access denied','even an owner cannot reference another business task');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e1000000-0000-0000-0000-000000000002"}',true);
RESET ROLE;
\if :{?standalone_messaging}
SELECT hasnt_column('public','tasks','related_lead_id','standalone messaging leaves the original task schema intact');
\else
SELECT has_column('public','tasks','related_lead_id','full suite includes lead follow-ups');
-- An editor can be assigned lead work and later become a worker on the same job.
INSERT INTO public.leads(id,business_id,user_id,name,status,source_type) VALUES
 ('e9000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001',
  'e1000000-0000-0000-0000-000000000001','Lead fixture','new','manual');
UPDATE public.business_members SET role='editor'
 WHERE business_id='e2000000-0000-0000-0000-000000000001' AND user_id='e1000000-0000-0000-0000-000000000002';
UPDATE public.tasks SET related_lead_id='e9000000-0000-0000-0000-000000000001',due_date=current_date
 WHERE id='e8000000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is(jsonb_array_length(public.field_message_details(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 ARRAY[:'legacy_task_id'::uuid])->0->'refs'),1,'editor can still see the lead-linked task');
RESET ROLE;
UPDATE public.business_members SET role='worker'
 WHERE business_id='e2000000-0000-0000-0000-000000000001' AND user_id='e1000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT is(public.field_message_details(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 ARRAY[:'legacy_task_id'::uuid])->0->'refs','[]'::jsonb,
 'role downgrade hides existing lead references even on assigned jobs');
SELECT throws_ok($$SELECT public.field_send_message(
 'e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001',
 gen_random_uuid(),'Hidden follow-up',NULL,NULL,
 '[{"kind":"task","id":"e8000000-0000-0000-0000-000000000001"}]')$$,
 '42501','Reference access denied','worker cannot send a lead-linked task even when assigned');
RESET ROLE;
\endif
UPDATE public.work_orders SET assigned_to_profile_id=NULL WHERE id='e4000000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id='field-chat'),0::bigint,'assignment removal revokes file access');
SELECT throws_ok($$SELECT public.field_read_alerts('e2000000-0000-0000-0000-000000000001','job','e4000000-0000-0000-0000-000000000001','{}')$$,'42501','Message access denied','unassigned worker cannot mutate read state');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.field_alerts('e2000000-0000-0000-0000-000000000001')$$,'42501','permission denied for function field_alerts','anonymous inbox RPC denied');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
