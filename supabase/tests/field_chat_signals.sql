\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Synthetic fixtures for disposable hosted CI only.
SELECT is((SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='field_chat_signals'),5::bigint,'signal has only scope, event and nonce');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.field_chat_signals'::regclass),'RLS enabled');
SELECT ok(EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='field_chat_signals'),'signal table published');
SELECT ok((SELECT pubinsert AND pubupdate FROM pg_publication WHERE pubname='supabase_realtime'),'INSERT and UPDATE published');
SELECT is((SELECT count(*) FROM pg_constraint WHERE conrelid='public.field_chat_signals'::regclass AND contype='f'),0::bigint,'no cascade can delete signal identities');
SELECT ok(NOT has_table_privilege('authenticated','public.field_chat_signals','INSERT'),'authenticated cannot insert');
SELECT ok(NOT has_table_privilege('authenticated','public.field_chat_signals','UPDATE'),'authenticated cannot update');
SELECT ok(NOT has_table_privilege('authenticated','public.field_chat_signals','DELETE'),'authenticated cannot delete');
SELECT ok(NOT has_table_privilege('service_role','public.field_chat_signals','DELETE'),'service cannot delete');
SELECT ok(NOT has_function_privilege('authenticated','public.field_access(uuid,text,uuid,uuid,boolean)','EXECUTE'),'arbitrary-user access helper remains private');
SELECT ok(NOT has_function_privilege('authenticated','public.field_chat_signal_emit(uuid,text,uuid,text)','EXECUTE'),'emission helper private');
INSERT INTO auth.users(id,aud,role,email) SELECT ('ea100000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated','signal-'||n||'@example.test' FROM generate_series(1,4) n;
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('ea200000-0000-0000-0000-000000000001','ea100000-0000-0000-0000-000000000001','Signals','AUD'),
 ('ea200000-0000-0000-0000-000000000002','ea100000-0000-0000-0000-000000000004','Other signals','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('ea200000-0000-0000-0000-000000000001','ea100000-0000-0000-0000-000000000002','signal-2@example.test','worker','active'),
 ('ea200000-0000-0000-0000-000000000001','ea100000-0000-0000-0000-000000000003','signal-3@example.test','viewer','active');
INSERT INTO public.member_profiles(id,business_id,user_id,email,name) VALUES('ea300000-0000-0000-0000-000000000001','ea200000-0000-0000-0000-000000000001','ea100000-0000-0000-0000-000000000002','signal-2@example.test','Worker');
INSERT INTO public.work_orders(id,business_id,user_id,number,title,assigned_to_profile_id) VALUES
 ('ea400000-0000-0000-0000-000000000001','ea200000-0000-0000-0000-000000000001','ea100000-0000-0000-0000-000000000001','SIGNAL-1','Job','ea300000-0000-0000-0000-000000000001'),
 ('ea400000-0000-0000-0000-000000000002','ea200000-0000-0000-0000-000000000001','ea100000-0000-0000-0000-000000000001','SIGNAL-2','Other job',NULL);
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE business_id='ea200000-0000-0000-0000-000000000001'),0::bigint,'no backfill when scopes are created');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_create_conversation('ea200000-0000-0000-0000-000000000001','group',ARRAY['ea100000-0000-0000-0000-000000000002'::uuid,'ea100000-0000-0000-0000-000000000003'::uuid],'Signal crew',gen_random_uuid()) AS id \gset crew_
SELECT public.staff_create_conversation('ea200000-0000-0000-0000-000000000001','direct',ARRAY['ea100000-0000-0000-0000-000000000002'::uuid],NULL,gen_random_uuid()) AS id \gset direct_
SELECT public.field_send_message('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','ea500000-0000-0000-0000-000000000001','Signal message') AS id \gset message_
SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='message' \gset first_
SELECT ok(:'first_nonce'::uuid IS NOT NULL,'staff insertion emits signal');
SELECT public.field_send_message('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','ea500000-0000-0000-0000-000000000001','Signal message');
SELECT is((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='message'),:'first_nonce'::uuid,'send retry does not emit');
SELECT public.staff_send_message('ea200000-0000-0000-0000-000000000001',:'crew_id','Legacy staff path',gen_random_uuid());
SELECT isnt((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='message'),:'first_nonce'::uuid,'existing staff sender also emits');
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='message'),1::bigint,'signal upsert keeps one row');
SELECT public.staff_send_message('ea200000-0000-0000-0000-000000000001',:'direct_id','Private thread',gen_random_uuid());
SELECT public.field_send_message('ea200000-0000-0000-0000-000000000001','job','ea400000-0000-0000-0000-000000000001',gen_random_uuid(),'Job signal');
SELECT public.field_send_message('ea200000-0000-0000-0000-000000000001','job','ea400000-0000-0000-0000-000000000002',gen_random_uuid(),'Other job signal');
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE kind='job'),2::bigint,'job insert emits per job');
SELECT throws_ok($$INSERT INTO public.field_chat_signals(business_id,kind,thread_id,event) VALUES('ea200000-0000-0000-0000-000000000001','job','ea400000-0000-0000-0000-000000000001','message')$$,'42501','permission denied for table field_chat_signals','no direct insert');
SELECT throws_ok('UPDATE public.field_chat_signals SET nonce=gen_random_uuid()','42501','permission denied for table field_chat_signals','no direct update');
SELECT throws_ok('DELETE FROM public.field_chat_signals','42501','permission denied for table field_chat_signals','no direct delete');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000002"}',true);
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE kind='job'),1::bigint,'worker sees assigned job signal only');
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',true);
SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='typing' \gset typing_
SELECT ok(:'typing_nonce'::uuid IS NOT NULL,'typing start emits');
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',NULL);
SELECT is((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='typing'),:'typing_nonce'::uuid,'idle status fetch causes no typing feedback');
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',true);
SELECT isnt((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='typing'),:'typing_nonce'::uuid,'typing renewal emits');
SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='typing' \gset renewal_
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}','{}',false);
SELECT isnt((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='typing'),:'renewal_nonce'::uuid,'typing stop updates nonce instead of deleting signal');
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}',ARRAY[:'message_id'::uuid],'{}',NULL);
SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt' \gset delivered_
SELECT ok(:'delivered_nonce'::uuid IS NOT NULL,'delivery receipt emits');
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}',ARRAY[:'message_id'::uuid],'{}',NULL);
SELECT is((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt'),:'delivered_nonce'::uuid,'repeated delivery causes no feedback');
SELECT public.field_read_alerts('ea200000-0000-0000-0000-000000000001','staff',:'crew_id',ARRAY[:'message_id'::uuid]);
SELECT is((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt'),:'delivered_nonce'::uuid,'manual alert read is not receipt event');
SELECT public.field_chat_status('ea200000-0000-0000-0000-000000000001','staff',:'crew_id','{}','{}',ARRAY[:'message_id'::uuid],NULL);
SELECT isnt((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt'),:'delivered_nonce'::uuid,'seen transition emits');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000003"}',true);
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE thread_id=:'direct_id'),0::bigint,'same-business nonparticipant cannot read private scope');
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE thread_id=:'crew_id'),3::bigint,'viewer participant can receive all three signal categories');
SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt' \gset before_bulk_
SELECT ARRAY(SELECT (a->>'id')::uuid FROM jsonb_array_elements(public.field_alerts('ea200000-0000-0000-0000-000000000001')) a WHERE a->>'message_id'=:'message_id') AS ids \gset bulk_
SELECT public.field_chat_delivered('ea200000-0000-0000-0000-000000000001',:'bulk_ids'::uuid[]);
SELECT isnt((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt'),:'before_bulk_nonce'::uuid,'bulk inbox delivery emits receipt signal');
SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt' \gset after_bulk_
SELECT public.field_chat_delivered('ea200000-0000-0000-0000-000000000001',:'bulk_ids'::uuid[]);
SELECT is((SELECT nonce FROM public.field_chat_signals WHERE thread_id=:'crew_id' AND event='receipt'),:'after_bulk_nonce'::uuid,'bulk retry emits no signal');

SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000004"}',true);
SELECT is((SELECT count(*) FROM public.field_chat_signals),0::bigint,'cross-business signals invisible');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000001"}',true);
SELECT public.staff_revoke_participant('ea200000-0000-0000-0000-000000000001',:'crew_id','ea100000-0000-0000-0000-000000000002');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000002"}',true);
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE thread_id=:'crew_id'),0::bigint,'revocation immediately hides prior signals');
RESET ROLE;
UPDATE public.work_orders SET assigned_to_profile_id=NULL WHERE id='ea400000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.field_chat_signals WHERE kind='job'),0::bigint,'reassignment removes signal access');
RESET ROLE;
UPDATE public.business_members SET status='pending' WHERE user_id='ea100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.field_chat_signals),0::bigint,'inactive business member sees no signals');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok('SELECT * FROM public.field_chat_signals','42501','permission denied for table field_chat_signals','anonymous read denied');
RESET ROLE;
SELECT throws_ok('DELETE FROM public.field_chat_signals','42501','Field chat signals cannot be deleted or truncated','privileged deletion blocked');
SELECT throws_ok('TRUNCATE public.field_chat_signals','42501','Field chat signals cannot be deleted or truncated','privileged truncation blocked');
-- Two source rows in one statement emit one coalesced message signal.
CREATE TEMP TABLE signal_fixture_writes(n integer);
CREATE FUNCTION public.field_signal_fixture_count() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN INSERT INTO pg_temp.signal_fixture_writes VALUES(1); RETURN NEW; END$$;
CREATE TRIGGER field_signal_fixture_count AFTER INSERT OR UPDATE ON public.field_chat_signals FOR EACH ROW EXECUTE FUNCTION public.field_signal_fixture_count();
INSERT INTO public.work_order_updates(business_id,work_order_id,content) VALUES
 ('ea200000-0000-0000-0000-000000000001','ea400000-0000-0000-0000-000000000001','Bulk one'),
 ('ea200000-0000-0000-0000-000000000001','ea400000-0000-0000-0000-000000000001','Bulk two');
SELECT is((SELECT count(*) FROM signal_fixture_writes),1::bigint,'batch coalesced to one hint per scope');
DROP TRIGGER field_signal_fixture_count ON public.field_chat_signals;
-- A broken hint path cannot roll back a valid company message.
CREATE FUNCTION public.field_signal_fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Synthetic signal failure'; END$$;
CREATE TRIGGER field_signal_fixture_failure BEFORE INSERT OR UPDATE ON public.field_chat_signals FOR EACH ROW EXECUTE FUNCTION public.field_signal_fixture_failure();
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ea100000-0000-0000-0000-000000000001"}',true);
SELECT lives_ok($$SELECT public.field_send_message('ea200000-0000-0000-0000-000000000001','job','ea400000-0000-0000-0000-000000000001',gen_random_uuid(),'Survives signal failure')$$,'message commit unaffected by failed hint');
SELECT is((SELECT count(*) FROM public.work_order_updates WHERE work_order_id='ea400000-0000-0000-0000-000000000001' AND content='Survives signal failure'),1::bigint,'company record persists');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
