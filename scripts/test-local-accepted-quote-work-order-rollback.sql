\set ON_ERROR_STOP on
BEGIN;

-- Entire fixture and every command result are rollback-only.
INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('a6100000-0000-4000-8000-000000000001','authenticated','authenticated','quote-job-owner@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000002','authenticated','authenticated','quote-job-admin@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000003','authenticated','authenticated','quote-job-editor@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000004','authenticated','authenticated','quote-job-viewer@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000005','authenticated','authenticated','quote-job-worker@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000006','authenticated','authenticated','quote-job-inactive@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000007','authenticated','authenticated','quote-job-missing@test.invalid',now(),now()),
('a6100000-0000-4000-8000-000000000008','authenticated','authenticated','quote-job-other-owner@test.invalid',now(),now());

INSERT INTO public.businesses(id,user_id,name,currency,work_order_prefix,work_order_next_number) VALUES
('b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000001','Quote job A','AUD','WO',100),
('b6100000-0000-4000-8000-000000000002','a6100000-0000-4000-8000-000000000008','Quote job B','AUD','JB',50);
INSERT INTO public.business_members(id,business_id,user_id,email,role,status,added_by) VALUES
('16100000-0000-4000-8000-000000000002','b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000002','quote-job-admin@test.invalid','admin','active','a6100000-0000-4000-8000-000000000001'),
('16100000-0000-4000-8000-000000000003','b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000003','quote-job-editor@test.invalid','editor','active','a6100000-0000-4000-8000-000000000001'),
('16100000-0000-4000-8000-000000000004','b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000004','quote-job-viewer@test.invalid','viewer','active','a6100000-0000-4000-8000-000000000001'),
('16100000-0000-4000-8000-000000000005','b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000005','quote-job-worker@test.invalid','worker','active','a6100000-0000-4000-8000-000000000001'),
('16100000-0000-4000-8000-000000000006','b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000006','quote-job-inactive@test.invalid','editor','pending','a6100000-0000-4000-8000-000000000001');
SELECT pg_catalog.set_config('app.lifecycle_account_writer','on',true);
INSERT INTO public.customers(id,user_id,business_id,name,address,city,postcode) VALUES
('c6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Quote customer A','1 Test St','Sydney','2000'),
('c6100000-0000-4000-8000-000000000002','a6100000-0000-4000-8000-000000000008','b6100000-0000-4000-8000-000000000002','Quote customer B','2 Test St','Sydney','2001');
SELECT pg_catalog.set_config('app.lifecycle_account_writer','',true);
INSERT INTO public.leads(id,business_id,user_id,name,status,source,source_type,customer_id) VALUES
('d6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000001','Quote Lead A','awaiting_payment','manual','manual','c6100000-0000-4000-8000-000000000001'),
('d6100000-0000-4000-8000-000000000002','b6100000-0000-4000-8000-000000000002','a6100000-0000-4000-8000-000000000008','Quote Lead B','awaiting_payment','manual','manual','c6100000-0000-4000-8000-000000000002');

INSERT INTO public.quotes(id,user_id,business_id,number,status,customer_id,lead_id,issue_date,expiry_date,property_address) VALUES
('06100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-001','sent','c6100000-0000-4000-8000-000000000001','d6100000-0000-4000-8000-000000000001',current_date,current_date+7,'10 Quote St'),
('06100000-0000-4000-8000-000000000002','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-002','sent','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'11 Quote St'),
('06100000-0000-4000-8000-000000000003','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-003','sent','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'12 Quote St'),
('06100000-0000-4000-8000-000000000004','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-004','draft','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'13 Quote St'),
('06100000-0000-4000-8000-000000000005','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-005','sent',NULL,NULL,current_date,current_date+7,'14 Quote St'),
('06100000-0000-4000-8000-000000000006','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-006','sent','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'15 Quote St'),
('06100000-0000-4000-8000-000000000007','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-007','sent','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'16 Quote St'),
('06100000-0000-4000-8000-000000000008','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-008','sent','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'17 Quote St'),
('06100000-0000-4000-8000-000000000009','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-009','sent','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'18 Quote St'),
('06100000-0000-4000-8000-000000000010','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-010','rejected','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'19 Quote St'),
('06100000-0000-4000-8000-000000000011','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-011','expired','c6100000-0000-4000-8000-000000000001',NULL,current_date,current_date+7,'20 Quote St'),
('06100000-0000-4000-8000-000000000012','a6100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','Q-012','sent','c6100000-0000-4000-8000-000000000002',NULL,current_date,current_date+7,'21 Quote St');

SELECT pg_catalog.set_config('app.quote_acceptance','on',true);
UPDATE public.quotes SET status='accepted' WHERE id IN(
 '06100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000002',
 '06100000-0000-4000-8000-000000000003','06100000-0000-4000-8000-000000000005',
 '06100000-0000-4000-8000-000000000006','06100000-0000-4000-8000-000000000007',
 '06100000-0000-4000-8000-000000000008','06100000-0000-4000-8000-000000000012'
);
SELECT pg_catalog.set_config('app.quote_acceptance','',true);

UPDATE public.quotes SET
 line_items=pg_catalog.jsonb_build_array(
  pg_catalog.jsonb_build_object('quantity',1,'name','Roof inspection','description','Inspect roof planes','unit_price',987654.32,'tax_rate',77),
  pg_catalog.jsonb_build_object('quantity','bad','name','Malformed PRICE-CANARY','description','ignore me','unit_price','PRICE-CANARY'),
  pg_catalog.jsonb_build_object('quantity',2.5,'name','Tile replacement','description','Replace damaged tiles','unit_price',12345.67,'tax_rate',10)
 ),notes='PRIVATE-NOTE-CANARY'
WHERE id='06100000-0000-4000-8000-000000000001';
UPDATE public.quotes SET line_items=(
 SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
   'quantity',g,'name','Huge legacy task '||g,
   'description',pg_catalog.repeat('D',20000),
   'unit_price',424242.42,'tax_rate',88) ORDER BY g)
 FROM pg_catalog.generate_series(1,30) g
)||pg_catalog.jsonb_build_array(
 'malformed',pg_catalog.jsonb_build_object('name','No quantity'),NULL)
WHERE id='06100000-0000-4000-8000-000000000002';

-- A legacy row may exist at the stale counter value. The RPC must advance to
-- the first free business-scoped number rather than relying on the counter.
INSERT INTO public.work_orders(
 id,business_id,user_id,number,title,customer_id,status,photos
) VALUES(
 'e6100000-0000-4000-8000-000000000100',
 'b6100000-0000-4000-8000-000000000001',
 'a6100000-0000-4000-8000-000000000001',
 'WO-0100','Legacy occupied number',
 'c6100000-0000-4000-8000-000000000001','draft','[]'
);

CREATE TEMP TABLE quote_job_results(
 quote_id UUID,work_order_id UUID,work_order_number TEXT,lead_id UUID,
 customer_id UUID,already_created BOOLEAN
);
GRANT INSERT ON quote_job_results TO authenticated,service_role;

-- Cookie owner creation and replay.
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"a6100000-0000-4000-8000-000000000001"}',true);
INSERT INTO quote_job_results SELECT * FROM public.create_work_order_from_accepted_quote_v1(
 'b6100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000001');
INSERT INTO quote_job_results SELECT * FROM public.create_work_order_from_accepted_quote_v1(
 'b6100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000001');
RESET ROLE;

-- Cookie admin may create a repeat-customer job without a Lead.
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"a6100000-0000-4000-8000-000000000002"}',true);
INSERT INTO quote_job_results SELECT * FROM public.create_work_order_from_accepted_quote_v1(
 'b6100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000002','a6100000-0000-4000-8000-000000000002');
RESET ROLE;

-- service_role/MCP transport still revalidates the current editor actor.
SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO quote_job_results SELECT * FROM public.create_work_order_from_accepted_quote_v1(
 'b6100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000006','a6100000-0000-4000-8000-000000000003');
RESET ROLE;

DO $$
DECLARE v_before_jobs INTEGER; v_before_next INTEGER; v_denied BOOLEAN;
BEGIN
  IF (SELECT count(*) FROM quote_job_results WHERE quote_id='06100000-0000-4000-8000-000000000001')<>2
     OR (SELECT count(DISTINCT work_order_id) FROM quote_job_results WHERE quote_id='06100000-0000-4000-8000-000000000001')<>1
     OR NOT EXISTS(SELECT 1 FROM quote_job_results WHERE quote_id='06100000-0000-4000-8000-000000000001' AND NOT already_created)
     OR NOT EXISTS(SELECT 1 FROM quote_job_results WHERE quote_id='06100000-0000-4000-8000-000000000001' AND already_created) THEN
    RAISE EXCEPTION 'owner creation/replay contract failed';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.work_orders w JOIN public.quotes q ON q.work_order_id=w.id
    WHERE q.id='06100000-0000-4000-8000-000000000001' AND w.business_id=q.business_id
      AND w.customer_id=q.customer_id AND w.lead_id=q.lead_id AND w.number='WO-0101'
      AND w.title='Work from quote Q-001' AND w.property_address='10 Quote St'
      AND w.scope_of_work=E'1 x Roof inspection\n  Inspect roof planes\n2.5 x Tile replacement\n  Replace damaged tiles'
      AND pg_catalog.strpos(w.scope_of_work,'987654.32')=0
      AND pg_catalog.strpos(w.scope_of_work,'12345.67')=0
      AND pg_catalog.strpos(w.scope_of_work,'PRICE-CANARY')=0
      AND pg_catalog.strpos(w.scope_of_work,'PRIVATE-NOTE-CANARY')=0
      AND w.status='draft' AND w.assigned_to IS NULL AND w.assigned_to_email IS NULL
      AND w.assigned_to_profile_id IS NULL AND w.scheduled_date IS NULL
      AND w.start_time IS NULL AND w.end_time IS NULL)
     OR NOT EXISTS(SELECT 1 FROM public.work_orders w JOIN public.quotes q ON q.work_order_id=w.id
       WHERE q.id='06100000-0000-4000-8000-000000000002' AND w.lead_id IS NULL AND w.number='WO-0102'
         AND pg_catalog.length(w.scope_of_work)=8000
         AND w.scope_of_work LIKE E'1 x Huge legacy task 1\n  D%'
         AND pg_catalog.strpos(w.scope_of_work,'424242.42')=0)
     OR NOT EXISTS(SELECT 1 FROM public.work_orders w JOIN public.quotes q ON q.work_order_id=w.id
       WHERE q.id='06100000-0000-4000-8000-000000000006' AND w.user_id='a6100000-0000-4000-8000-000000000003' AND w.number='WO-0103'
         AND w.scope_of_work='Scope available on accepted quote Q-006') THEN
    RAISE EXCEPTION 'created work-order projection failed';
  END IF;
  IF (SELECT status FROM public.leads WHERE id='d6100000-0000-4000-8000-000000000001')<>'awaiting_payment'
     OR EXISTS(SELECT 1 FROM public.invoices WHERE business_id='b6100000-0000-4000-8000-000000000001')
     OR EXISTS(SELECT 1 FROM public.payments WHERE business_id='b6100000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION 'financial or Lead state changed';
  END IF;
END $$;

-- Every denied case uses the untouched Q-003 and must leave both job count and
-- counter unchanged. Cookie actor mismatch is included explicitly.
CREATE TEMP TABLE denied_actors(actor_id UUID, role_name TEXT, member_role TEXT);
INSERT INTO denied_actors VALUES
('a6100000-0000-4000-8000-000000000004','viewer','viewer'),
('a6100000-0000-4000-8000-000000000005','worker','worker'),
('a6100000-0000-4000-8000-000000000006','inactive','editor'),
('a6100000-0000-4000-8000-000000000007','missing','none');

DO $$ DECLARE r RECORD; before_jobs INTEGER; before_next INTEGER; denied BOOLEAN;
BEGIN
 FOR r IN SELECT * FROM denied_actors LOOP
  PERFORM pg_catalog.set_config('request.jwt.claims',pg_catalog.json_build_object(
    'role','authenticated','sub',r.actor_id)::TEXT,true);
  SELECT count(*) INTO before_jobs FROM public.work_orders WHERE business_id='b6100000-0000-4000-8000-000000000001';
  SELECT work_order_next_number INTO before_next FROM public.businesses WHERE id='b6100000-0000-4000-8000-000000000001';
  denied:=FALSE;
  BEGIN
   PERFORM * FROM public.create_work_order_from_accepted_quote_v1(
    'b6100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000003',r.actor_id);
  EXCEPTION WHEN insufficient_privilege THEN denied:=TRUE; END;
  IF NOT denied OR before_jobs<>(SELECT count(*) FROM public.work_orders WHERE business_id='b6100000-0000-4000-8000-000000000001')
     OR before_next<>(SELECT work_order_next_number FROM public.businesses WHERE id='b6100000-0000-4000-8000-000000000001')
     OR (SELECT work_order_id FROM public.quotes WHERE id='06100000-0000-4000-8000-000000000003') IS NOT NULL THEN
   RAISE EXCEPTION 'denied actor wrote state: %',r.role_name;
  END IF;
 END LOOP;
END $$;

-- A cookie-authenticated owner cannot substitute another otherwise-authorized actor.
SELECT pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"a6100000-0000-4000-8000-000000000001"}',true);
DO $$ DECLARE blocked BOOLEAN:=FALSE; BEGIN
 BEGIN
  PERFORM * FROM public.create_work_order_from_accepted_quote_v1(
   'b6100000-0000-4000-8000-000000000001','06100000-0000-4000-8000-000000000003','a6100000-0000-4000-8000-000000000002');
 EXCEPTION WHEN insufficient_privilege THEN blocked:=TRUE; END;
 IF NOT blocked THEN RAISE EXCEPTION 'cookie actor substitution was accepted'; END IF;
END $$;

SELECT pg_catalog.set_config('request.jwt.claims','{"role":"service_role"}',true);

-- State, missing-customer and cross-business requests fail before allocation.
DO $$ DECLARE q UUID; blocked BOOLEAN; before_next INTEGER;
BEGIN
 SELECT work_order_next_number INTO before_next FROM public.businesses WHERE id='b6100000-0000-4000-8000-000000000001';
 FOREACH q IN ARRAY ARRAY[
  '06100000-0000-4000-8000-000000000004'::UUID,
  '06100000-0000-4000-8000-000000000005'::UUID,
  '06100000-0000-4000-8000-000000000009'::UUID,
  '06100000-0000-4000-8000-000000000010'::UUID,
  '06100000-0000-4000-8000-000000000011'::UUID,
  '06100000-0000-4000-8000-000000000012'::UUID
 ] LOOP
  blocked:=FALSE;
  BEGIN PERFORM * FROM public.create_work_order_from_accepted_quote_v1('b6100000-0000-4000-8000-000000000001',q,'a6100000-0000-4000-8000-000000000001');
  EXCEPTION WHEN OTHERS THEN blocked:=TRUE; END;
  IF NOT blocked THEN RAISE EXCEPTION 'invalid quote state was accepted: %',q; END IF;
 END LOOP;
 blocked:=FALSE;
 BEGIN PERFORM * FROM public.create_work_order_from_accepted_quote_v1('b6100000-0000-4000-8000-000000000002','06100000-0000-4000-8000-000000000003','a6100000-0000-4000-8000-000000000001');
 EXCEPTION WHEN OTHERS THEN blocked:=TRUE; END;
 IF NOT blocked OR before_next<>(SELECT work_order_next_number FROM public.businesses WHERE id='b6100000-0000-4000-8000-000000000001') THEN
  RAISE EXCEPTION 'invalid/cross-business request changed counter';
 END IF;
END $$;

-- A legally inserted foreign work order can be linked by the legacy scalar FK;
-- the RPC must still reject that corrupt relationship without disabling guards.
INSERT INTO public.work_orders(id,business_id,user_id,number,title,customer_id,status,photos)
VALUES('e6100000-0000-4000-8000-000000000008','b6100000-0000-4000-8000-000000000002','a6100000-0000-4000-8000-000000000008','JB-0050','Foreign job','c6100000-0000-4000-8000-000000000002','draft','[]');
UPDATE public.quotes SET work_order_id='e6100000-0000-4000-8000-000000000008'
WHERE id='06100000-0000-4000-8000-000000000008';
DO $$ DECLARE q UUID; blocked BOOLEAN;
BEGIN
 FOREACH q IN ARRAY ARRAY['06100000-0000-4000-8000-000000000008'::UUID] LOOP
  blocked:=FALSE;
  BEGIN PERFORM * FROM public.create_work_order_from_accepted_quote_v1('b6100000-0000-4000-8000-000000000001',q,'a6100000-0000-4000-8000-000000000001');
  EXCEPTION WHEN OTHERS THEN blocked:=TRUE; END;
  IF NOT blocked THEN RAISE EXCEPTION 'corrupt relationship was accepted: %',q; END IF;
 END LOOP;
END $$;

ROLLBACK;
\echo 'PASS: accepted-quote work-order role/tenant/state rollback contract'
