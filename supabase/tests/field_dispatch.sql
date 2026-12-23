\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
INSERT INTO auth.users(id,aud,role,email) SELECT ('ec100000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated','dispatch'||n||'@example.test' FROM generate_series(1,6) n;
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','Dispatch fixtures','AUD'),
 ('ec200000-0000-0000-0000-000000000002','ec100000-0000-0000-0000-000000000004','Foreign fixtures','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002','dispatch2@example.test','worker','active'),
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000003','dispatch3@example.test','worker','pending'),
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000005','dispatch5@example.test','admin','active'),
 ('ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000006','dispatch6@example.test','viewer','active');
INSERT INTO public.member_profiles(id,business_id,user_id,email,name,is_active) VALUES
 ('ec300000-0000-0000-0000-000000000002','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002','dispatch2@example.test','Worker',true),
 ('ec300000-0000-0000-0000-000000000003','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000003','dispatch3@example.test','Inactive membership',true),
 ('ec300000-0000-0000-0000-000000000004','ec200000-0000-0000-0000-000000000002','ec100000-0000-0000-0000-000000000004','dispatch4@example.test','Foreign',true);
INSERT INTO public.work_orders(id,business_id,user_id,number,title) VALUES
 ('ec400000-0000-0000-0000-000000000001','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','WO-DISPATCH','Dispatch fixture'),
 ('ec400000-0000-0000-0000-000000000002','ec200000-0000-0000-0000-000000000002','ec100000-0000-0000-0000-000000000004','WO-FOREIGN','Foreign fixture');
INSERT INTO public.tasks(id,business_id,title,created_by,assignee_user_id,related_work_order_id) VALUES
 ('ec500000-0000-0000-0000-000000000001','ec200000-0000-0000-0000-000000000001','Own task','ec100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000002','ec400000-0000-0000-0000-000000000001'),
 ('ec500000-0000-0000-0000-000000000002','ec200000-0000-0000-0000-000000000001','Other task','ec100000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000005','ec400000-0000-0000-0000-000000000001');
SELECT updated_at FROM public.work_orders WHERE id='ec400000-0000-0000-0000-000000000001' \gset job_
SELECT updated_at FROM public.tasks WHERE id='ec500000-0000-0000-0000-000000000001' \gset task_
CREATE FUNCTION pg_temp.dispatch_sql(action text,payload jsonb) RETURNS text LANGUAGE sql AS $$ SELECT format('SELECT public.field_dispatch(%L,%L,%L,%L::jsonb)','ec200000-0000-0000-0000-000000000001','ec400000-0000-0000-0000-000000000001',action,payload); $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000001"}',true);
SELECT is(jsonb_array_length(public.field_dispatch('ec200000-0000-0000-0000-000000000001','ec400000-0000-0000-0000-000000000001','load','{}')->'crew'),1,'owner sees only active in-business crew');
SELECT throws_ok(pg_temp.dispatch_sql('status','{"updated_at":"2000-01-01T00:00:00Z","status":"cancelled"}'),'40001','Stale job version','stale job update rejected');
SELECT throws_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date','2026-12-25','property_address','Fixture','profile_ids',jsonb_build_array('ec300000-0000-0000-0000-000000000004'))),'22023','Invalid crew','foreign crew denied');
SELECT throws_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date','2026-12-25','property_address','Fixture','profile_ids',jsonb_build_array('ec300000-0000-0000-0000-000000000003'))),'22023','Invalid crew','inactive membership crew denied');
SELECT throws_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date','2026-99-25','property_address','Fixture','profile_ids','[]'::jsonb)),'22023','Invalid schedule','invalid schedule rejected');
SELECT throws_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date',NULL,'property_address','Fixture','profile_ids',jsonb_build_array('ec300000-0000-0000-0000-000000000002'))),'22023','Crew, address and schedule required','dispatch requires date');
SELECT lives_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date','2026-12-25','property_address','Fixture','profile_ids',jsonb_build_array('ec300000-0000-0000-0000-000000000002'))),'ready draft becomes assigned');
SELECT public.field_dispatch('ec200000-0000-0000-0000-000000000001','ec400000-0000-0000-0000-000000000001','load','{}')->>'updated_at' AS updated_at \gset job_
SELECT throws_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date','2026-12-25','property_address','Fixture','profile_ids','[]'::jsonb)),'22023','Crew, address and schedule required','save cannot silently unassign');
RESET ROLE;
SELECT ok((SELECT status='assigned' AND assigned_to_profile_id='ec300000-0000-0000-0000-000000000002' AND assigned_to='ec100000-0000-0000-0000-000000000002' AND assigned_to_email='dispatch2@example.test' FROM public.work_orders WHERE id='ec400000-0000-0000-0000-000000000001'),'assignment mirrors are consistent');
SET LOCAL ROLE authenticated;
SELECT lives_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','draft')),'explicit draft unassigns');
RESET ROLE;
SELECT ok((SELECT assigned_to IS NULL AND assigned_to_profile_id IS NULL AND assigned_to_email IS NULL FROM public.work_orders WHERE id='ec400000-0000-0000-0000-000000000001') AND NOT EXISTS(SELECT 1 FROM public.work_order_assignments WHERE work_order_id='ec400000-0000-0000-0000-000000000001'),'explicit draft clears rows and legacy mirrors');
SET LOCAL ROLE authenticated;
SELECT lives_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at','scheduled_date','2026-12-25','property_address','Fixture','profile_ids',jsonb_build_array('ec300000-0000-0000-0000-000000000002'))),'owner redispatches ready draft');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT is(public.field_dispatch('ec200000-0000-0000-0000-000000000001','ec400000-0000-0000-0000-000000000001','load','{}')->'crew','[]'::jsonb,'worker cannot enumerate crew');
SELECT throws_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','completed')),'42501','Worker transition denied','worker cannot complete job');
SELECT throws_ok(pg_temp.dispatch_sql('save',jsonb_build_object('updated_at',:'job_updated_at')),'42501','Dispatch access denied','worker cannot dispatch');
SELECT lives_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','in_progress')),'assigned worker starts job');
SELECT lives_ok(pg_temp.dispatch_sql('task',jsonb_build_object('id','ec500000-0000-0000-0000-000000000001','updated_at',:'task_updated_at','done',true)),'assigned worker completes own nonlead task');
SELECT throws_ok(pg_temp.dispatch_sql('task',jsonb_build_object('id','ec500000-0000-0000-0000-000000000002','updated_at',:'task_updated_at','done',true)),'42501','Task access denied','worker cannot alter another persons task');
SELECT throws_ok(pg_temp.dispatch_sql('task',jsonb_build_object('id','ec500000-0000-0000-0000-000000000001','updated_at','2000-01-01T00:00:00Z','done',false)),'40001','Stale task version','stale task update rejected');
SELECT lives_ok(pg_temp.dispatch_sql('task',jsonb_build_object('id','ec500000-0000-0000-0000-000000000001','updated_at',:'task_updated_at','done',false)),'worker reopens own task');
SELECT lives_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','submitted')),'in-progress worker submits');
SELECT throws_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','reviewed')),'42501','Worker transition denied','worker cannot review');
RESET ROLE;
-- Older standalone schemas omit this optional module column. Earlier task tests
-- execute before adding it; this transactional fixture also proves fail-closed
-- behavior once a task carries a lead relation.
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS related_lead_id uuid;
INSERT INTO public.leads(id,business_id,user_id,name) VALUES('ec600000-0000-0000-0000-000000000001','ec200000-0000-0000-0000-000000000001','ec100000-0000-0000-0000-000000000001','Synthetic lead');
UPDATE public.business_members SET role='admin' WHERE user_id='ec100000-0000-0000-0000-000000000002';
UPDATE public.tasks SET related_lead_id='ec600000-0000-0000-0000-000000000001',due_date='2026-12-25' WHERE id='ec500000-0000-0000-0000-000000000001';
UPDATE public.business_members SET role='worker' WHERE user_id='ec100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT throws_ok(pg_temp.dispatch_sql('task',jsonb_build_object('id','ec500000-0000-0000-0000-000000000001','updated_at',:'task_updated_at','done',true)),'42501','Task access denied','worker cannot mutate own lead-linked task after role change');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000004"}',true);
SELECT throws_ok(pg_temp.dispatch_sql('load','{}'),'42501','Dispatch access denied','foreign owner denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000006"}',true);
SELECT throws_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','cancelled')),'42501','Dispatch access denied','viewer mutation denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000005"}',true);
SELECT lives_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','reviewed')),'active admin reviews');
SELECT lives_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','completed')),'active admin completes reviewed job');
SELECT throws_ok(pg_temp.dispatch_sql('status',jsonb_build_object('updated_at',:'job_updated_at','status','in_progress')),'22023','Invalid job transition','completed is terminal');
RESET ROLE;
UPDATE public.business_members SET status='pending' WHERE user_id='ec100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ec100000-0000-0000-0000-000000000002"}',true);
SELECT throws_ok(pg_temp.dispatch_sql('load','{}'),'42501','Dispatch access denied','revoked worker cannot load');
RESET ROLE;
-- JSON row access works with either older task schemas or optional lead module.
SELECT ok(position('to_jsonb(t)' in pg_get_functiondef('public.field_dispatch(uuid,uuid,text,jsonb)'::regprocedure))>0,'optional lead relation is inspected without a hard column dependency');
SELECT * FROM finish();
ROLLBACK;
