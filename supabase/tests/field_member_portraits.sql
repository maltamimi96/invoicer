\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Generated PNG fixtures and synthetic accounts, hosted disposable CI only.
SELECT 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==' AS png \gset portrait_
SELECT 'iVBORw0KGgoAAAANSUhEUgAAAgEAAAABCAYAAABHeX1IAAAAGklEQVR4nGNgYGD4P4pH8SgexaN4FI/ikYcBeub/D3VwrfAAAAAASUVORK5CYII=' AS png \gset wide_
SELECT 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAIBCAYAAACIitWgAAAAHUlEQVR4nO3EMQEAAAzDoPg3vQkpHFRdkiRJmuoBmdf/D7QiD4wAAAAASUVORK5CYII=' AS png \gset tall_
SELECT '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' AS png \gset limit_

SELECT ok(public.field_portrait_png_valid(:'portrait_png'),'valid generated PNG accepted');
SELECT ok(public.field_portrait_png_valid(:'limit_png'),'512 by 512 PNG accepted');
SELECT ok(NOT public.field_portrait_png_valid(:'wide_png'),'width above 512 rejected');
SELECT ok(NOT public.field_portrait_png_valid(:'tall_png'),'height above 512 rejected');
SELECT ok(NOT public.field_portrait_png_valid('data:image/png;base64,'||:'portrait_png'),'data URL prefix rejected');
SELECT ok(NOT public.field_portrait_png_valid(:'portrait_png'||E'\n'),'base64 whitespace rejected');
SELECT ok(NOT public.field_portrait_png_valid('not base64!'),'malformed base64 rejected');
SELECT ok(NOT public.field_portrait_png_valid(NULL),'NULL image rejected');
SELECT ok(NOT public.field_portrait_png_valid('AAAAA'),'invalid base64 length rejected');
SELECT ok(NOT public.field_portrait_png_valid(replace(encode(set_byte(decode(:'portrait_png','base64'),29,0),'base64'),E'\n','')),'corrupted chunk CRC rejected');
SELECT ok(NOT public.field_portrait_png_valid(replace(encode(decode('ffd8ffe0','hex'),'base64'),E'\n','')),'JPEG bytes rejected');
SELECT ok(NOT public.field_portrait_png_valid(replace(encode(substring(decode(:'portrait_png','base64') FROM 1 FOR 33),'base64'),E'\n','')),'truncated header-only PNG rejected');
SELECT ok(NOT public.field_portrait_png_valid(replace(encode(set_byte(decode(:'portrait_png','base64'),19,0),'base64'),E'\n','')),'zero width rejected');
SELECT ok(NOT public.field_portrait_png_valid(replace(encode(decode(:'portrait_png','base64')||decode('00','hex'),'base64'),E'\n','')),'trailing bytes rejected');
SELECT ok(NOT public.field_portrait_png_valid(replace(encode(decode(repeat('00',262145),'hex'),'base64'),E'\n','')),'decoded byte cap enforced');
SELECT ok(NOT has_function_privilege('authenticated','public.field_portrait_png_valid(text)','EXECUTE'),'validator is not exposed');
SELECT ok(NOT has_function_privilege('authenticated','public.field_portrait_guard()','EXECUTE'),'guard cannot be called directly');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.field_member_portraits'::regclass),'portrait RLS enabled');
SELECT ok(NOT has_table_privilege('anon','public.field_member_portraits','SELECT'),'anonymous table grant absent');
SELECT ok(NOT has_table_privilege('service_role','public.field_member_portraits','SELECT'),'no implicit service role table grant');
INSERT INTO auth.users(id,aud,role,email) VALUES
 ('ef100000-0000-0000-0000-000000000001','authenticated','authenticated','portrait-owner@example.test'),
 ('ef100000-0000-0000-0000-000000000002','authenticated','authenticated','portrait-viewer@example.test'),
 ('ef100000-0000-0000-0000-000000000003','authenticated','authenticated','portrait-outsider@example.test'),
 ('ef100000-0000-0000-0000-000000000004','authenticated','authenticated','portrait-worker@example.test'),
 ('ef100000-0000-0000-0000-000000000005','authenticated','authenticated','portrait-pending@example.test');
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000001','Portrait fixture','AUD'),
 ('ef200000-0000-0000-0000-000000000002','ef100000-0000-0000-0000-000000000003','Other portrait fixture','AUD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) VALUES
 ('ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000002','portrait-viewer@example.test','viewer','active'),
 ('ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000004','portrait-worker@example.test','worker','active'),
 ('ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000005','portrait-pending@example.test','editor','pending'),
 ('ef200000-0000-0000-0000-000000000002','ef100000-0000-0000-0000-000000000001','portrait-owner@example.test','viewer','active');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000001"}',true);
INSERT INTO public.field_member_portraits(business_id,user_id,png_base64,updated_at) VALUES('ef200000-0000-0000-0000-000000000001',auth.uid(),:'portrait_png','2000-01-01');
SELECT is((SELECT count(*) FROM public.field_member_portraits),1::bigint,'owner without membership row can save and read own portrait');
SELECT ok((SELECT updated_at>'2020-01-01'::timestamptz FROM public.field_member_portraits),'insert timestamp is server maintained');
SELECT updated_at FROM public.field_member_portraits \gset before_
INSERT INTO public.field_member_portraits(business_id,user_id,png_base64,updated_at) VALUES('ef200000-0000-0000-0000-000000000001',auth.uid(),:'portrait_png','2000-01-01') ON CONFLICT(business_id,user_id) DO UPDATE SET png_base64=excluded.png_base64,updated_at=excluded.updated_at;
SELECT ok((SELECT updated_at>:'before_updated_at'::timestamptz FROM public.field_member_portraits),'upsert refreshes server timestamp');
SELECT throws_ok($$UPDATE public.field_member_portraits SET business_id='ef200000-0000-0000-0000-000000000002'$$,'42501','Portrait keys are immutable','cannot move own portrait between authorized businesses');
SELECT throws_ok($$UPDATE public.field_member_portraits SET user_id='ef100000-0000-0000-0000-000000000002'$$,'42501','Portrait keys are immutable','cannot transfer portrait to another user');
SELECT throws_ok($$UPDATE public.field_member_portraits SET png_base64='AAAA'$$,'22023','Invalid portrait PNG','invalid PNG fails actual authenticated update');
SELECT throws_ok(format('UPDATE public.field_member_portraits SET png_base64=%L',:'wide_png'),'22023','Invalid portrait PNG','dimension check enforced on writes');
SELECT throws_ok(format('UPDATE public.field_member_portraits SET png_base64=%L',replace(encode(decode(repeat('00',262145),'hex'),'base64'),E'\n','')),'22023','Invalid portrait PNG','byte limit enforced on writes');
SELECT is((SELECT png_base64 FROM public.field_member_portraits),:'portrait_png','failed updates preserve portrait');
SELECT throws_ok(format('INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES(%L,%L,%L)','ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000002',:'portrait_png'),'42501','Portrait access denied','owner cannot insert someone else portrait');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000002"}',true);
SELECT is((SELECT count(*) FROM public.field_member_portraits),1::bigint,'active viewer reads same-business owner');
INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES('ef200000-0000-0000-0000-000000000001',auth.uid(),:'portrait_png');
WITH changed AS (UPDATE public.field_member_portraits SET png_base64=:'portrait_png' WHERE user_id='ef100000-0000-0000-0000-000000000001' RETURNING *) SELECT is(count(*),0::bigint,'viewer cannot update owner portrait') FROM changed;
WITH deleted AS (DELETE FROM public.field_member_portraits WHERE user_id='ef100000-0000-0000-0000-000000000001' RETURNING *) SELECT is(count(*),0::bigint,'viewer cannot delete owner portrait') FROM deleted;
SELECT is((SELECT count(*) FROM public.field_member_portraits),2::bigint,'viewer may insert own portrait');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000004"}',true);
INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES('ef200000-0000-0000-0000-000000000001',auth.uid(),:'portrait_png') ON CONFLICT(business_id,user_id) DO UPDATE SET png_base64=excluded.png_base64;
SELECT is((SELECT count(*) FROM public.field_member_portraits),3::bigint,'active worker may save own and read business portraits');
WITH deleted AS (DELETE FROM public.field_member_portraits WHERE user_id=auth.uid() RETURNING *) SELECT is(count(*),1::bigint,'worker may delete own portrait') FROM deleted;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000003"}',true);
SELECT is((SELECT count(*) FROM public.field_member_portraits),0::bigint,'other business owner cannot read portraits');
SELECT throws_ok(format('INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES(%L,auth.uid(),%L)','ef200000-0000-0000-0000-000000000001',:'portrait_png'),'42501','Portrait access denied','other business owner cannot insert');
WITH changed AS (UPDATE public.field_member_portraits SET png_base64=:'portrait_png' RETURNING *) SELECT is(count(*),0::bigint,'cross-business update changes nothing') FROM changed;
WITH deleted AS (DELETE FROM public.field_member_portraits RETURNING *) SELECT is(count(*),0::bigint,'cross-business delete changes nothing') FROM deleted;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000005"}',true);
SELECT is((SELECT count(*) FROM public.field_member_portraits),0::bigint,'pending member cannot read');
SELECT throws_ok(format('INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES(%L,auth.uid(),%L)','ef200000-0000-0000-0000-000000000001',:'portrait_png'),'42501','Portrait access denied','pending member cannot insert');
RESET ROLE;
UPDATE public.business_members SET status='pending' WHERE business_id='ef200000-0000-0000-0000-000000000001' AND user_id='ef100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000001"}',true);
SELECT is((SELECT count(*) FROM public.field_member_portraits),1::bigint,'revoked subject portrait immediately hidden from owner');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"ef100000-0000-0000-0000-000000000002"}',true);
SELECT is((SELECT count(*) FROM public.field_member_portraits),0::bigint,'revoked member loses all reads including own portrait');
SELECT throws_ok(format('INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES(%L,auth.uid(),%L) ON CONFLICT(business_id,user_id) DO UPDATE SET png_base64=excluded.png_base64','ef200000-0000-0000-0000-000000000001',:'portrait_png'),'42501','Portrait access denied','revoked member cannot upsert existing portrait');
WITH changed AS (UPDATE public.field_member_portraits SET png_base64=:'portrait_png' RETURNING *) SELECT is(count(*),0::bigint,'revoked update changes nothing') FROM changed;
WITH deleted AS (DELETE FROM public.field_member_portraits RETURNING *) SELECT is(count(*),0::bigint,'revoked delete changes nothing') FROM deleted;
SELECT set_config('request.jwt.claims','{"role":"authenticated"}',true);
SELECT is((SELECT count(*) FROM public.field_member_portraits),0::bigint,'missing auth uid cannot read');
SELECT throws_ok(format('INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES(%L,%L,%L)','ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000001',:'portrait_png'),'42501','Portrait access denied','missing uid cannot write');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok('SELECT * FROM public.field_member_portraits','42501','permission denied for table field_member_portraits','anonymous read denied');
SELECT throws_ok(format('INSERT INTO public.field_member_portraits(business_id,user_id,png_base64) VALUES(%L,%L,%L)','ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000001',:'portrait_png'),'42501','permission denied for table field_member_portraits','anonymous write denied');
SELECT throws_ok($$SELECT public.field_portrait_access('ef200000-0000-0000-0000-000000000001','ef100000-0000-0000-0000-000000000001')$$,'42501','permission denied for function field_portrait_access','anonymous helper denied');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.field_member_portraits WHERE business_id='ef200000-0000-0000-0000-000000000001'),2::bigint,'revocation and denied operations preserve existing records');
SELECT * FROM finish();
ROLLBACK;
