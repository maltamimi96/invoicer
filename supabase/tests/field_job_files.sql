\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
INSERT INTO auth.users(id,aud,role,email) SELECT ('eb100000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated','files'||n||'@example.test' FROM generate_series(1,3) n;
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','File fixtures','AUD'),
 ('eb200000-0000-0000-0000-000000000002','eb100000-0000-0000-0000-000000000003','Foreign fixtures','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES('eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000002','files2@example.test','worker','active');
INSERT INTO public.member_profiles(id,business_id,user_id,email,name) VALUES('eb300000-0000-0000-0000-000000000001','eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000002','files2@example.test','Worker');
INSERT INTO public.work_orders(id,business_id,user_id,number,title,assigned_to_profile_id) VALUES
 ('eb400000-0000-0000-0000-000000000001','eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','FILE-1','Assigned job','eb300000-0000-0000-0000-000000000001'),
 ('eb400000-0000-0000-0000-000000000002','eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','FILE-2','Unassigned job',NULL),
 ('eb400000-0000-0000-0000-000000000003','eb200000-0000-0000-0000-000000000002','eb100000-0000-0000-0000-000000000003','FILE-3','Foreign job',NULL);
INSERT INTO public.work_order_updates(id,business_id,work_order_id,content,created_at) VALUES
 ('eb500000-0000-0000-0000-000000000001','eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','Site caption','2026-12-24T01:00:00Z'),
 ('eb500000-0000-0000-0000-000000000002','eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000002','Other caption','2026-12-24T01:00:00Z');
INSERT INTO public.field_message_metadata(business_id,kind,thread_id,message_id,actor_id,request_id,request_payload,file)
SELECT business_id,'job',work_order_id,id,'eb100000-0000-0000-0000-000000000001',id,'{}',jsonb_build_object('path','synthetic/'||id::text||'.pdf','name','Brief.pdf','mime','application/pdf','bytes',12) FROM public.work_order_updates WHERE id IN ('eb500000-0000-0000-0000-000000000001','eb500000-0000-0000-0000-000000000002');
CREATE FUNCTION pg_temp.files_sql(action text,payload jsonb,job uuid DEFAULT 'eb400000-0000-0000-0000-000000000001') RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.field_job_files(%L,%L,%L,%L::jsonb)','eb200000-0000-0000-0000-000000000001',job,action,payload); $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000001"}',true);
SELECT public.field_job_files('eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','create','{"name":" Site Photos "}')->>'id' AS id \gset folder_
SELECT is(public.field_job_files('eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','create','{"name":"site photos"}')->>'id',:'folder_id','trim/case-equivalent folder create is idempotent');
SELECT throws_ok(pg_temp.files_sql('create','{"name":"   "}'),'22023','Invalid folder name','blank folder denied');
SELECT throws_ok(pg_temp.files_sql('create',jsonb_build_object('name',repeat('x',81))),'22023','Invalid folder name','overlong folder denied');
SELECT throws_ok(pg_temp.files_sql('create',jsonb_build_object('name',E'Bad\nName')),'22023','Invalid folder name','control characters denied');
SELECT public.field_job_files('eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000002','create','{"name":"Other job"}')->>'id' AS id \gset other_
SELECT throws_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000001','folder_id',:'other_id')),'42501','Folder unavailable','cross-job destination denied');
SELECT throws_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000002','folder_id',:'folder_id')),'42501','File unavailable','cross-job source denied');
SELECT lives_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000001','folder_id',:'folder_id')),'owner moves attachment');
SELECT public.field_job_files('eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','load','{}') AS value \gset loaded_
SELECT is(:'loaded_value'::jsonb->'files'->0->>'folder_id',:'folder_id','move persists');
SELECT is(:'loaded_value'::jsonb->'files'->0->>'caption','Site caption','caption is source attachment message text');
SELECT is(:'loaded_value'::jsonb->'files'->0->'file',public.field_message_details('eb200000-0000-0000-0000-000000000001','job','eb400000-0000-0000-0000-000000000001',ARRAY['eb500000-0000-0000-0000-000000000001'::uuid])->0->'file','attachment object matches message details');
SELECT is((:'loaded_value'::jsonb->'files'->0)-ARRAY['id','file','created_at','folder_id','caption'],'{}'::jsonb,'file exposes no author/reaction/reference/cost fields');
SELECT is(:'loaded_value'::jsonb->>'truncated','false','small result is not truncated');
SELECT lives_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000001','folder_id',NULL)),'null folder unfiles attachment');
SELECT throws_ok('SELECT * FROM public.field_job_folders','42501','permission denied for table field_job_folders','direct folder reads denied');
SELECT throws_ok('DELETE FROM public.field_job_file_locations','42501','permission denied for table field_job_file_locations','direct mutation denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000002"}',true);
SELECT lives_ok(pg_temp.files_sql('load','{}'),'assigned worker can read files');
SELECT throws_ok(pg_temp.files_sql('create','{"name":"Worker folder"}'),'42501','Job files access denied','worker cannot create');
SELECT throws_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000001','folder_id',:'folder_id')),'42501','Job files access denied','worker cannot move');
SELECT throws_ok(pg_temp.files_sql('load','{}','eb400000-0000-0000-0000-000000000002'),'42501','Job files access denied','worker cannot read unassigned job files');
RESET ROLE;
UPDATE public.work_orders SET assigned_to_profile_id=NULL WHERE id='eb400000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT throws_ok(pg_temp.files_sql('load','{}'),'42501','Job files access denied','assignment revocation removes access');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000003"}',true);
SELECT throws_ok(pg_temp.files_sql('load','{}'),'42501','Job files access denied','foreign owner cannot read');
SELECT public.field_job_files('eb200000-0000-0000-0000-000000000002','eb400000-0000-0000-0000-000000000003','create','{"name":"Foreign folder"}')->>'id' AS id \gset foreign_
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000001"}',true);
SELECT throws_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000001','folder_id',:'foreign_id')),'42501','Folder unavailable','foreign destination denied');
RESET ROLE;
DELETE FROM public.work_order_updates WHERE id='eb500000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is(jsonb_array_length(public.field_job_files('eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','load','{}')->'files'),0,'deleted source message hides orphan metadata');
SELECT throws_ok(pg_temp.files_sql('move',jsonb_build_object('id','eb500000-0000-0000-0000-000000000001','folder_id',:'folder_id')),'42501','File unavailable','deleted message cannot be moved');
RESET ROLE;
INSERT INTO public.work_order_updates(id,business_id,work_order_id,content,created_at)
SELECT ('eb700000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','Brief.pdf','2026-12-24T00:00:00Z'::timestamptz+n*interval '1 second' FROM generate_series(1,201) n;
INSERT INTO public.field_message_metadata(business_id,kind,thread_id,message_id,actor_id,request_id,request_payload,file)
SELECT business_id,'job',work_order_id,id,'eb100000-0000-0000-0000-000000000001',id,'{}',jsonb_build_object('path','synthetic/'||id::text||'.pdf','name','Brief.pdf','mime','application/pdf','bytes',12) FROM public.work_order_updates WHERE id::text LIKE 'eb700000-%';
SET LOCAL ROLE authenticated;
SELECT public.field_job_files('eb200000-0000-0000-0000-000000000001','eb400000-0000-0000-0000-000000000001','load','{}') AS value \gset many_
SELECT is(jsonb_array_length(:'many_value'::jsonb->'files'),200,'file results bounded at 200');
SELECT is(:'many_value'::jsonb->>'truncated','true','truncation reported');
SELECT is(:'many_value'::jsonb->'files'->0->>'id','eb700000-0000-0000-0000-000000000201','newest attachment first');
SELECT is(:'many_value'::jsonb->'files'->0->>'caption','','file-only name is not repeated as caption');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
