\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Synthetic disposable hosted CI only.
INSERT INTO auth.users(id,aud,role,email) SELECT ('eb100000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated','purchasing-'||n||'@example.test' FROM generate_series(1,6) n;
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
 ('eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','Purchasing','AUD'),
 ('eb200000-0000-0000-0000-000000000002','eb100000-0000-0000-0000-000000000006','Other','USD');
INSERT INTO public.business_members(business_id,user_id,email,role,status) SELECT 'eb200000-0000-0000-0000-000000000001',('eb100000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'purchasing-'||n||'@example.test',r,'active' FROM (VALUES(2,'admin'),(3,'editor'),(4,'viewer'),(5,'worker')) roles(n,r);
INSERT INTO public.work_orders(id,business_id,user_id,number,title) VALUES
 ('eb300000-0000-0000-0000-000000000001','eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','BUY-1','Job'),
 ('eb300000-0000-0000-0000-000000000002','eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','BUY-2','Other job');
INSERT INTO public.products(id,business_id,user_id,name,unit,track_stock,stock_qty,unit_cost,unit_price) VALUES
 ('eb400000-0000-0000-0000-000000000001','eb200000-0000-0000-0000-000000000001','eb100000-0000-0000-0000-000000000001','Roof sheet','each',true,0,NULL,20),
 ('eb400000-0000-0000-0000-000000000002','eb200000-0000-0000-0000-000000000002','eb100000-0000-0000-0000-000000000006','Foreign','each',true,0,5,10);
-- Invoker helper fixes scope only, never bypasses real role checks.
CREATE FUNCTION public.field_purchasing_test_call(a text,p jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT public.field_purchasing('eb200000-0000-0000-0000-000000000001','eb300000-0000-0000-0000-000000000001',a,p)$$;
SELECT ok(NOT has_table_privilege('authenticated','public.field_purchase_orders','SELECT'),'orders private');
SELECT ok(NOT has_table_privilege('service_role','public.field_purchase_requests','INSERT'),'ledger private');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000001"}',true);
SELECT is(jsonb_array_length(public.field_purchasing_test_call('load','{}')->'products'),1,'foreign stock absent');
SELECT '{"key":"eb500000-0000-0000-0000-000000000001","product_id":"eb400000-0000-0000-0000-000000000001","supplier":"Supplier","unit_cost":9.5,"lead_days":3}'::jsonb AS payload \gset offer_
SELECT public.field_purchasing_test_call('offer',:'offer_payload')->'offers'->0->>'id' AS id \gset offer_
SELECT is(jsonb_array_length(public.field_purchasing_test_call('offer',:'offer_payload')->'offers'),1,'offer idempotent');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','offer',jsonb_set(:'offer_payload','{unit_cost}','10')),'22023','Request key reused with different payload','same key different payload rejected');
SELECT jsonb_build_object('key',gen_random_uuid(),'offer_id',:'offer_id','quantity',20,'due_date','2027-01-05') AS payload \gset draft_
SELECT public.field_purchasing_test_call('draft',:'draft_payload')->'orders'->0->>'id' AS id \gset order_
SELECT is(jsonb_array_length(public.field_purchasing_test_call('draft',:'draft_payload')->'orders'),1,'draft idempotent');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','receive',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id','quantity',8)),'22023','Invalid receipt','draft cannot receive');
SELECT public.field_purchasing_test_call('approve',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id'));
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','approve',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id')),'22023','Invalid order transition','fresh key cannot approve again');
SELECT public.field_purchasing_test_call('ordered',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id','due_date','2027-01-06'));
SELECT throws_ok(format('SELECT public.field_purchasing(%L,%L,%L,%L)','eb200000-0000-0000-0000-000000000001','eb300000-0000-0000-0000-000000000002','receive',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id','quantity',8)),'22023','Invalid order','order cannot cross jobs');
SELECT jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id','quantity',8) AS payload \gset receipt_
SELECT public.field_purchasing_test_call('receive',:'receipt_payload') AS body \gset partial_
SELECT is(:'partial_body'::jsonb->'orders'->0->>'status','partial','eight creates partial receipt');
SELECT is((:'partial_body'::jsonb->'products'->0->>'stock')::numeric,8::numeric,'stock eight');
SELECT public.field_purchasing_test_call('receive',:'receipt_payload');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','receive',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id','quantity',13)),'22023','Invalid receipt','cannot overreceive');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','cancel',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id')),'22023','Invalid order transition','partial order cannot cancel');
SELECT public.field_purchasing_test_call('receive',jsonb_build_object('key',gen_random_uuid(),'order_id',:'order_id','quantity',12)) AS body \gset full_
SELECT is(:'full_body'::jsonb->'orders'->0->>'status','received','eight plus twelve completes twenty');
SELECT is((:'full_body'::jsonb->'products'->0->>'stock')::numeric,20::numeric,'stock twenty');
SELECT is((:'full_body'::jsonb->'orders'->0->>'unit_cost')::numeric,9.5::numeric,'price frozen');
SELECT '{"key":"eb500000-0000-0000-0000-000000000002","product_id":"eb400000-0000-0000-0000-000000000001","quantity":5}'::jsonb AS payload \gset use_
SELECT public.field_purchasing_test_call('use',:'use_payload') AS body \gset used_
SELECT public.field_purchasing_test_call('use',:'use_payload');
SELECT is((:'used_body'::jsonb->'products'->0->>'stock')::numeric,15::numeric,'use five leaves fifteen');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',16)),'22023','Insufficient stock','negative stock prevented');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000002','quantity',1)),'22023','Invalid product','foreign product prevented');
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',-1)),'22023','Invalid quantity','negative quantity prevented');
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{"supplier_send":true}')$$,'22023','Invalid purchasing request','unknown payload rejected');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.stock_movements WHERE business_id='eb200000-0000-0000-0000-000000000001'),3::bigint,'exactly two receipts one usage');
SELECT is((SELECT count(*) FROM public.job_materials WHERE business_id='eb200000-0000-0000-0000-000000000001'),1::bigint,'idempotent material line');
SELECT is((SELECT unit_cost FROM public.job_materials WHERE business_id='eb200000-0000-0000-0000-000000000001'),9.5::numeric,'actual cost on material');
SELECT is((SELECT qty FROM public.job_materials WHERE business_id='eb200000-0000-0000-0000-000000000001'),5::numeric,'actual quantity on material');
SELECT is((SELECT stock_qty FROM public.products WHERE id='eb400000-0000-0000-0000-000000000001'),15::numeric,'failed operations rollback stock');
-- Price and currency changes cannot silently rewrite an existing order.
UPDATE public.field_supplier_offers SET unit_cost=12 WHERE id=:'offer_id';
SELECT is((SELECT unit_cost FROM public.field_purchase_orders WHERE id=:'order_id'),9.5::numeric,'offer price change does not rewrite order');
SET LOCAL ROLE authenticated;
SELECT public.field_purchasing_test_call('draft',jsonb_build_object('key',gen_random_uuid(),'offer_id',:'offer_id','quantity',1))->'orders'->0->>'id' AS id \gset cancel_
SELECT public.field_purchasing_test_call('cancel',jsonb_build_object('key',gen_random_uuid(),'order_id',:'cancel_id'));
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','approve',jsonb_build_object('key',gen_random_uuid(),'order_id',:'cancel_id')),'22023','Invalid order transition','cancelled order cannot approve');
RESET ROLE;
UPDATE public.businesses SET currency='USD' WHERE id='eb200000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT throws_ok(format('SELECT public.field_purchasing_test_call(%L,%L)','draft',jsonb_build_object('key',gen_random_uuid(),'offer_id',:'offer_id','quantity',1)),'22023','Invalid offer','currency drift rejected');
RESET ROLE;
UPDATE public.businesses SET currency='AUD' WHERE id='eb200000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000002"}',true);
SELECT lives_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'active admin may load');
SELECT lives_ok($$SELECT public.field_purchasing_test_call('use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',1))$$,'active admin may use');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000003"}',true);
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'42501','Purchasing access denied','role 3 cannot load');
SELECT throws_ok($$SELECT public.field_purchasing_test_call('use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',1))$$,'42501','Purchasing access denied','role 3 cannot use');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000004"}',true);
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'42501','Purchasing access denied','role 4 cannot load');
SELECT throws_ok($$SELECT public.field_purchasing_test_call('use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',1))$$,'42501','Purchasing access denied','role 4 cannot use');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000005"}',true);
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'42501','Purchasing access denied','role 5 cannot load');
SELECT throws_ok($$SELECT public.field_purchasing_test_call('use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',1))$$,'42501','Purchasing access denied','role 5 cannot use');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000006"}',true);
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'42501','Purchasing access denied','role 6 cannot load');
SELECT throws_ok($$SELECT public.field_purchasing_test_call('use',jsonb_build_object('key',gen_random_uuid(),'product_id','eb400000-0000-0000-0000-000000000001','quantity',1))$$,'42501','Purchasing access denied','role 6 cannot use');
RESET ROLE;
UPDATE public.business_members SET status='pending' WHERE user_id='eb100000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"eb100000-0000-0000-0000-000000000002"}',true);
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'42501','Purchasing access denied','revoked admin denied');
SELECT set_config('request.jwt.claims','{"role":"authenticated"}',true);
SELECT throws_ok($$SELECT public.field_purchasing_test_call('load','{}')$$,'42501','Purchasing access denied','missing identity denied');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.field_purchasing('eb200000-0000-0000-0000-000000000001','eb300000-0000-0000-0000-000000000001','load','{}')$$,'42501','permission denied for function field_purchasing','anonymous denied');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
