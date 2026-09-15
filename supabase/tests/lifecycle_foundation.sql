\set ON_ERROR_STOP on
BEGIN;

-- Transactional integration contract for 20260915120000_lifecycle_foundation.
-- The supported runner is `supabase test db --local`; `--local` is the
-- connection safety boundary. The file opens a transaction and always rolls
-- it back, but must never be invoked through `--linked`.
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(22);

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('10000000-0000-0000-0000-000000000001','authenticated','authenticated','life-owner@test.local',now(),now()),
  ('10000000-0000-0000-0000-000000000002','authenticated','authenticated','life-admin@test.local',now(),now()),
  ('10000000-0000-0000-0000-000000000003','authenticated','authenticated','life-editor@test.local',now(),now()),
  ('10000000-0000-0000-0000-000000000004','authenticated','authenticated','life-viewer@test.local',now(),now()),
  ('10000000-0000-0000-0000-000000000005','authenticated','authenticated','life-worker@test.local',now(),now()),
  ('10000000-0000-0000-0000-000000000006','authenticated','authenticated','life-other@test.local',now(),now());

INSERT INTO public.businesses (id,user_id,name,currency,stripe_account_id)
VALUES
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Lifecycle Test','AUD','acct_lifecycle'),
  ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000006','Other Tenant','AUD','acct_other_lifecycle');

INSERT INTO public.business_members (business_id,user_id,email,role,status,added_by)
VALUES
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','life-admin@test.local','admin','active','10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','life-editor@test.local','editor','active','10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000004','life-viewer@test.local','viewer','active','10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000005','life-worker@test.local','worker','active','10000000-0000-0000-0000-000000000001');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Same identity, different opportunity/source events: two leads, one account.
INSERT INTO public.prospects (id,business_id,user_id,name,email,status)
VALUES
 ('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Same Person','same@example.test','new'),
 ('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Same Person','same@example.test','new');

SELECT * FROM public.promote_prospect_to_lead(
  '20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001','op-one',NULL
) \gset first_
SELECT * FROM public.promote_prospect_to_lead(
  '20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002',
  '10000000-0000-0000-0000-000000000001','op-two',NULL
) \gset second_

SELECT ok(:'first_lead_id' <> :'second_lead_id', 'distinct enquiries remain distinct leads');
SELECT ok(:'first_customer_id' = :'second_customer_id', 'same identity reuses one account');
SELECT ok((SELECT count(*) = 2 FROM public.leads WHERE business_id='20000000-0000-0000-0000-000000000001'), 'two opportunities exist');
SELECT ok((SELECT count(*) = 2 FROM public.lifecycle_events WHERE business_id='20000000-0000-0000-0000-000000000001' AND prospect_id IN ('30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002') AND effect_key IN ('prospect-promoted:30000000-0000-0000-0000-000000000001','prospect-promoted:30000000-0000-0000-0000-000000000002')), 'one event exists per fixture promotion');

-- Retry returns the same opportunity and event.
SELECT * FROM public.promote_prospect_to_lead(
  '20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001','op-one',NULL
) \gset retry_
SELECT ok(:'retry_lead_id' = :'first_lead_id', 'promotion retry returns the same lead');
SELECT ok(:'retry_conversion_event_id' = :'first_conversion_event_id', 'promotion retry returns the same event');

-- Every form starts closed; secure fields cannot silently grant onboarding classification.
INSERT INTO public.public_forms (business_id,name,slug,status,schema)
VALUES ('20000000-0000-0000-0000-000000000001','Qualification','life-qualification','draft','[]');
INSERT INTO public.onboarding_forms (business_id,name,status,schema)
VALUES ('20000000-0000-0000-0000-000000000001','Credentials','draft','[{"id":"pw","type":"secure"}]');
SELECT ok((SELECT purpose='unclassified' FROM public.public_forms WHERE slug='life-qualification'), 'form default is fail-closed');
SELECT ok((SELECT purpose='unclassified' FROM public.onboarding_forms WHERE name='Credentials'), 'secure form remains fail-closed until owner classification');
SELECT public.classify_form_purpose(
  '20000000-0000-0000-0000-000000000001','onboarding',
  (SELECT id FROM public.onboarding_forms WHERE name='Credentials'),
  'customer_onboarding','10000000-0000-0000-0000-000000000001');
SELECT public.classify_form_purpose(
  '20000000-0000-0000-0000-000000000001','public',
  (SELECT id FROM public.public_forms WHERE slug='life-qualification'),
  'qualification','10000000-0000-0000-0000-000000000001');
UPDATE public.public_forms SET status='published' WHERE slug='life-qualification';

-- Document provenance is same-tenant, same-account and inherited by children.
INSERT INTO public.quotes (id,user_id,business_id,number,status,customer_id,lead_id,expiry_date)
VALUES ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001','Q-LIFE','sent',:'first_customer_id',:'first_lead_id',current_date+7);
INSERT INTO public.invoices (id,user_id,business_id,number,customer_id,lead_id,due_date)
VALUES ('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001','I-LIFE',:'first_customer_id',:'first_lead_id',current_date+7);
INSERT INTO public.invoices (id,user_id,business_id,number,customer_id,parent_invoice_id,due_date)
VALUES ('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001','I-DEP',:'first_customer_id','50000000-0000-0000-0000-000000000001',current_date+7);
SELECT ok((SELECT lead_id=:'first_lead_id' FROM public.invoices WHERE id='50000000-0000-0000-0000-000000000002'), 'child inherits lead provenance');

-- Quote acceptance is idempotent and moves only its attributed lead.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000001"}', true);
SELECT * FROM public.accept_quote_for_lead(
  '20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001',:'first_customer_id'
) \gset accepted_
SELECT * FROM public.accept_quote_for_lead(
  '20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001',:'first_customer_id'
) \gset accepted_retry_
SELECT ok(:'accepted_already_accepted'='f' AND :'accepted_retry_already_accepted'='t', 'quote acceptance retry is idempotent');
SELECT ok((SELECT status='awaiting_payment' FROM public.leads WHERE id=:'first_lead_id'), 'attributed lead awaits payment');
SELECT ok((SELECT status='new' FROM public.leads WHERE id=:'second_lead_id'), 'unrelated lead does not advance');

-- Provider command snapshots provenance and queues exactly one projection.
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT * FROM public.record_provider_payment(
  '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',
  'stripe','pi_lifecycle','succeeded',10,'AUD',now(),
  '60000000-0000-0000-0000-000000000001',NULL,NULL,NULL,NULL,10,0,'acct_lifecycle'
) \gset provider_
SELECT ok((SELECT customer_id=:'first_customer_id' AND lead_id=:'first_lead_id' AND currency='AUD' AND evidence_key='stripe:pi_lifecycle' FROM public.payments WHERE id=:'provider_payment_id'), 'payment snapshots provenance');
SELECT ok((SELECT count(*)=1 FROM public.customer_lifecycle_projection_outbox WHERE payment_id=:'provider_payment_id'), 'payment queues one projection atomically');

DO $$ BEGIN
  BEGIN
    UPDATE public.payments SET amount=11 WHERE evidence_key='stripe:pi_lifecycle';
    RAISE EXCEPTION 'payment update unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  BEGIN
    DELETE FROM public.payments WHERE evidence_key='stripe:pi_lifecycle';
    RAISE EXCEPTION 'payment delete unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
END $$;
SELECT pass('payment update and delete are rejected');

-- Client-role money policy: owner/admin append offline evidence; all others fail.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000003"}', true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_offline_payment(
      '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',5,now(),
      'cash','editor denied',NULL,gen_random_uuid(),'10000000-0000-0000-0000-000000000003');
    RAISE EXCEPTION 'editor payment insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('editor cannot append payment evidence');

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000004"}', true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_offline_payment(
      '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',5,now(),
      'cash','viewer denied',NULL,gen_random_uuid(),'10000000-0000-0000-0000-000000000004');
    RAISE EXCEPTION 'viewer payment insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('viewer cannot append payment evidence');

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000005"}', true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_offline_payment(
      '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',5,now(),
      'cash','worker denied',NULL,gen_random_uuid(),'10000000-0000-0000-0000-000000000005');
    RAISE EXCEPTION 'worker payment insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN NULL; END;
END $$;
SELECT pass('worker cannot append payment evidence');

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000001"}', true);
SELECT * FROM public.record_offline_payment(
  '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',5,now(),
  'cash','owner accepted',NULL,'70000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001');
SELECT ok((SELECT count(*)=2 FROM public.payments), 'owner may append complete offline payment evidence');

DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_offline_payment(
      '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',5,now(),
      'cash','missing operation',NULL,NULL,'10000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'offline payment without operation id unexpectedly succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT pass('offline payment requires caller idempotency key');

DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_provider_payment(
      '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',
      'stripe','pi_spoofed','succeeded',5,'AUD',now(),gen_random_uuid(),'10000000-0000-0000-0000-000000000001',
      NULL,NULL,NULL,5,0,'acct_lifecycle');
    RAISE EXCEPTION 'owner provider spoof unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('provider evidence requires trusted service ingestion');

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000002"}', true);
SELECT * FROM public.record_offline_payment(
  '20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000002',5,now(),
  'bank','admin accepted',NULL,'70000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002');

SELECT ok((SELECT count(*)=3 FROM public.payments), 'admin may append complete offline payment evidence');

SELECT * FROM finish();
ROLLBACK;
