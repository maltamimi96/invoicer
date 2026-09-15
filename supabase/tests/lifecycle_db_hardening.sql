\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(47);

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('12000000-0000-0000-0000-000000000001','authenticated','authenticated','hard-owner@test.local',now(),now()),
('12000000-0000-0000-0000-000000000002','authenticated','authenticated','hard-editor@test.local',now(),now()),
('12000000-0000-0000-0000-000000000003','authenticated','authenticated','hard-viewer@test.local',now(),now()),
('12000000-0000-0000-0000-000000000004','authenticated','authenticated','hard-other@test.local',now(),now());
INSERT INTO public.businesses(id,user_id,name,currency,stripe_account_id) VALUES
('22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','Hardening','AUD','acct_hardening'),
('22000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000004','Other','AUD','acct_other_hardening');
INSERT INTO public.business_members(business_id,user_id,email,role,status,added_by) VALUES
('22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000002','hard-editor@test.local','editor','active','12000000-0000-0000-0000-000000000001'),
('22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000003','hard-viewer@test.local','viewer','active','12000000-0000-0000-0000-000000000001');

SELECT ok((SELECT column_default LIKE '%lead%' FROM information_schema.columns
  WHERE table_schema='public' AND table_name='customers' AND column_name='lifecycle_stage'),
  'new accounts default to unpaid lead shells');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT * FROM public.set_customer_lifecycle_rollout(
  0,1,TRUE,TRUE,
  ARRAY['22000000-0000-0000-0000-000000000001'::UUID,'22000000-0000-0000-0000-000000000002'::UUID],
  'pgTAP hardening fixture');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.customers(user_id,business_id,name) VALUES
      ('12000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','Forged');
    RAISE EXCEPTION 'direct account insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('direct service-role account insert is command-denied');

SELECT * FROM public.create_lead_account(
 '22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001',
 '72000000-0000-0000-0000-000000000001','Hard Person',' Person@Example.Test ','+61 400 000 001',
 '1 Test St','Sydney',NULL,'AU',NULL,NULL,'initial') \gset first_
SELECT ok(:'first_already_created'='f' AND (SELECT lifecycle_stage='lead' FROM public.customers WHERE id=:'first_customer_id'),
  'create_lead_account creates an open lead and unpaid shell');
SELECT * FROM public.create_lead_account(
 '22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001',
 '72000000-0000-0000-0000-000000000001',' hard person ',NULL,NULL) \gset retry_
SELECT ok(:'retry_already_created'='t' AND :'retry_lead_id'=:'first_lead_id' AND :'retry_customer_id'=:'first_customer_id',
  'normalized retry with omitted optional identity returns the same records');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.create_lead_account(
      '22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001',
      '72000000-0000-0000-0000-000000000001','Different Person');
    RAISE EXCEPTION 'conflicting retry succeeded';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SELECT pass('operation id cannot be replayed for a different identity');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.create_lead_account(
      '22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000003',
      '72000000-0000-0000-0000-000000000002','Viewer Attempt');
    RAISE EXCEPTION 'viewer create succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('service-role actor must be an explicit tenant writer');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.create_lead_account(
      '22000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000001',
      '72000000-0000-0000-0000-000000000003','Cross Tenant');
    RAISE EXCEPTION 'cross-tenant actor create succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('service-role actor is tenant-bound');

SELECT * FROM public.create_lead_account(
 '22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001',
 '72000000-0000-0000-0000-000000000004','Hard Person','person@example.test','+61400000001') \gset second_
SELECT ok(:'second_lead_id'<>:'first_lead_id' AND :'second_customer_id'=:'first_customer_id',
  'distinct operation creates a distinct opportunity on the same account');

DO $$ BEGIN
  BEGIN
    INSERT INTO public.leads(business_id,user_id,name,status,source_type)
    VALUES('22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','Forged Won','won','manual');
    RAISE EXCEPTION 'won insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('direct Won insert is denied');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.invoices(business_id,user_id,number,status,customer_id,lead_id,due_date,total,amount_paid,currency)
    VALUES('22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','FORGED-PAID','paid',
      (SELECT customer_id FROM public.leads WHERE opportunity_operation_key='72000000-0000-0000-0000-000000000001'),
      (SELECT id FROM public.leads WHERE opportunity_operation_key='72000000-0000-0000-0000-000000000001'),
      current_date+7,10,10,'AUD');
    RAISE EXCEPTION 'paid invoice insert succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('direct paid invoice insert is denied');

INSERT INTO public.invoices(id,business_id,user_id,number,status,customer_id,lead_id,due_date,total,currency) VALUES
('52000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','HARD-A','sent',:'first_customer_id',:'first_lead_id',current_date+7,100,'AUD'),
('52000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','HARD-B','sent',:'first_customer_id',:'second_lead_id',current_date+7,100,'AUD');
SELECT * FROM public.record_provider_payment(
 '22000000-0000-0000-0000-000000000001','52000000-0000-0000-0000-000000000001','stripe','z-payment','succeeded',40,'AUD',
 '2026-09-01T10:00:00Z','62000000-0000-0000-0000-000000000001',NULL,NULL,NULL,NULL,40,0,'acct_hardening') \gset pay_z_
SELECT ok((SELECT NOT provider_evidence_review_required AND NOT provider_evidence_legacy
    AND provider_gross_amount=40
    AND surcharge_amount=0 AND provider_account_id='acct_hardening'
    FROM public.payments WHERE id=:'pay_z_payment_id'),
  'new provider evidence stores a complete non-quarantined provider tuple');
SELECT ok((SELECT convalidated FROM pg_constraint
    WHERE conrelid='public.payments'::regclass AND conname='payments_provider_amount_shape_check'),
  'provider evidence shape constraint is validated after historical reconciliation');

-- A pre-command provider row has synthesized operation/effective metadata. Its
-- provider identity remains safely replayable without rewriting the evidence.
INSERT INTO public.invoices(id,business_id,user_id,number,status,customer_id,lead_id,due_date,total,currency)
VALUES('52000000-0000-0000-0000-000000000003','22000000-0000-0000-0000-000000000001',
  '12000000-0000-0000-0000-000000000001','HARD-LEGACY','sent',:'first_customer_id',:'first_lead_id',
  current_date+7,5,'AUD');
RESET ROLE;
SELECT set_config('app.payment_ingest','on',true);
INSERT INTO public.payments(id,invoice_id,user_id,business_id,amount,date,method,provider,
  provider_payment_id,effective_at,evidence_key,source_type,operation_id,currency,evidence_kind,
  evidence_status,provider_gross_amount,surcharge_amount,provider_evidence_legacy)
VALUES('62000000-0000-0000-0000-000000000099','52000000-0000-0000-0000-000000000003',
  NULL,'22000000-0000-0000-0000-000000000001',5,'2026-09-20','card','revolut','legacy-order',
  '2026-09-20T00:00:00Z','revolut:legacy-order','revolut','62000000-0000-0000-0000-000000000099',
  'AUD','payment','committed',5,0,TRUE);
SELECT set_config('app.payment_ingest','',true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT * FROM public.record_provider_payment(
  '22000000-0000-0000-0000-000000000001','52000000-0000-0000-0000-000000000003',
  'revolut','legacy-order','completed',5,'AUD','2026-09-20T10:00:00Z',
  '62000000-0000-0000-0000-000000000098',NULL,NULL,NULL,NULL,5,0,NULL) \gset legacy_retry_
SELECT ok(:'legacy_retry_payment_id'='62000000-0000-0000-0000-000000000099'
    AND :'legacy_retry_already_recorded'='t',
  'legacy provider identity retries without guessing synthesized historical fields');
SELECT ok((SELECT amount_paid=40 AND status='partial' FROM public.invoices WHERE id='52000000-0000-0000-0000-000000000001'),
  'Stage A projects invoice financial truth before record command returns');
SELECT ok((SELECT count(*)=1 FROM public.customer_lifecycle_projection_outbox WHERE payment_id=:'pay_z_payment_id'),
  'Stage A transaction also contains one lifecycle outbox row');
SELECT * FROM public.record_provider_payment(
 '22000000-0000-0000-0000-000000000001','52000000-0000-0000-0000-000000000002','stripe','a-payment','succeeded',20,'AUD',
 '2026-09-01T10:00:00Z','62000000-0000-0000-0000-000000000002',NULL,NULL,NULL,NULL,20,0,'acct_hardening') \gset pay_a_
SELECT * FROM public.project_customer_lifecycle_payment_now(:'pay_z_outbox_id','hard-sync') \gset projected_z_
SELECT ok((SELECT first_payment_id=:'pay_a_payment_id' FROM public.customers WHERE id=:'first_customer_id'),
  'equal effective timestamps deterministically choose lexical evidence key from backlog');
SELECT ok((SELECT payment_id=:'pay_a_payment_id' AND lead_id=:'second_lead_id'
  FROM public.lifecycle_events WHERE effect_key='customer-promoted:'||:'first_customer_id'),
  'promotion audit fields all derive from the winning evidence row');
SELECT * FROM public.project_customer_lifecycle_payment_now(:'pay_z_outbox_id','hard-sync') \gset projected_retry_
SELECT ok(:'projected_retry_payment_id'=:'pay_z_payment_id','exact synchronous projector is idempotent after projection');
DO $$ BEGIN
  BEGIN
    UPDATE public.invoices SET status='sent' WHERE id='52000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'settled invoice demotion succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('settled invoice cannot be directly demoted');

-- Backfill is idempotent for committed evidence that predates/misses its outbox.
RESET ROLE;
DELETE FROM public.customer_lifecycle_projection_outbox WHERE payment_id=:'pay_a_payment_id';
INSERT INTO public.customer_lifecycle_projection_outbox(business_id,payment_id)
SELECT p.business_id,p.id FROM public.payments p WHERE p.evidence_status='committed'
ON CONFLICT(payment_id) DO NOTHING;
INSERT INTO public.customer_lifecycle_projection_outbox(business_id,payment_id)
SELECT p.business_id,p.id FROM public.payments p WHERE p.evidence_status='committed'
ON CONFLICT(payment_id) DO NOTHING;
SELECT is((SELECT count(*)::INTEGER FROM public.customer_lifecycle_projection_outbox WHERE payment_id=:'pay_a_payment_id'),1,
  'historical committed payment outbox backfill is idempotent');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.quotes(id,business_id,user_id,number,status,customer_id,lead_id,expiry_date,total,subtotal,currency) VALUES
('72000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','DRAFT','draft',:'first_customer_id',:'first_lead_id',current_date+7,100,100,'AUD'),
('72000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','EXPIRED','sent',:'first_customer_id',:'first_lead_id',current_date-1,100,100,'AUD'),
('72000000-0000-0000-0000-000000000003','22000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','VALID','sent',:'first_customer_id',:'first_lead_id',current_date+7,100,100,'AUD');
DO $$ BEGIN
  BEGIN PERFORM public.create_quote_acceptance_capability('22000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001',repeat('1',64),now()+interval '1 day','12000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'draft capability succeeded'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT pass('draft quote cannot receive an acceptance capability');
DO $$ BEGIN
  BEGIN PERFORM public.create_quote_acceptance_capability('22000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000002',repeat('2',64),now()+interval '1 day','12000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'expired-date capability succeeded'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT pass('date-expired quote cannot receive an acceptance capability');
DO $$ BEGIN
  BEGIN UPDATE public.quotes SET status='accepted' WHERE id='72000000-0000-0000-0000-000000000003';
    RAISE EXCEPTION 'direct accept succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('direct quote acceptance is denied');
SELECT public.create_quote_acceptance_capability('22000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000003',repeat('3',64),now()+interval '1 day','12000000-0000-0000-0000-000000000001') AS cap_id \gset
SELECT * FROM public.consume_quote_acceptance_capability(repeat('3',64),'72000000-0000-0000-0000-000000000003',FALSE,NULL) \gset accepted_
SELECT ok((SELECT status='accepted' FROM public.quotes WHERE id='72000000-0000-0000-0000-000000000003'),
  'valid one-use capability accepts a sent unexpired quote');
SELECT * FROM public.convert_accepted_quote_to_invoice('22000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000003','12000000-0000-0000-0000-000000000001',14) \gset converted_
SELECT ok(:'converted_already_converted'='f' AND (SELECT lead_id=:'first_lead_id' FROM public.invoices WHERE id=:'converted_invoice_id'),
  'accepted quote converts atomically with exact provenance');
SELECT * FROM public.convert_accepted_quote_to_invoice('22000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000003','12000000-0000-0000-0000-000000000001',14) \gset converted_retry_
SELECT ok(:'converted_retry_already_converted'='t' AND :'converted_retry_invoice_id'=:'converted_invoice_id',
  'quote conversion retry returns the existing invoice');

INSERT INTO public.public_forms(id,business_id,name,slug,status,schema) VALUES
('82000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001','Qualify','hard-qualify','draft','[]'),
('82000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000001','Other form','hard-other','draft','[]');
DO $$ BEGIN
  BEGIN PERFORM public.classify_form_purpose('22000000-0000-0000-0000-000000000001','public','82000000-0000-0000-0000-000000000001','qualification','12000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'editor classified'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('editor cannot classify form purpose');
SELECT ok(public.classify_form_purpose('22000000-0000-0000-0000-000000000001','public','82000000-0000-0000-0000-000000000001','qualification','12000000-0000-0000-0000-000000000001'),
  'owner can classify form purpose');
UPDATE public.public_forms SET status='published' WHERE id='82000000-0000-0000-0000-000000000001';
SELECT ok((SELECT status='published' AND purpose='qualification' FROM public.public_forms WHERE id='82000000-0000-0000-0000-000000000001'),
  'only classified qualification form publishes');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.public_form_submissions(business_id,form_id,answers)
    VALUES('22000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000002','{}');
    RAISE EXCEPTION 'unclassified public submission succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('public submissions require a currently published qualification form');
SELECT public.issue_public_form_invite('22000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000001',:'first_lead_id',NULL,repeat('a',64),now()+interval '1 day','12000000-0000-0000-0000-000000000001') AS invite_id \gset
SELECT ok((SELECT token IS NULL AND token_hash=repeat('a',64) FROM public.public_form_invites WHERE id=:'invite_id'),
  'invitation stores only its hash');
DO $$ BEGIN
  BEGIN UPDATE public.public_form_invites SET submitted_at=now() WHERE token_hash=repeat('a',64);
    RAISE EXCEPTION 'direct invite mutation succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('direct invite mutation is command-denied');
DO $$ BEGIN
  BEGIN PERFORM * FROM public.consume_public_form_invite(repeat('a',64),'82000000-0000-0000-0000-000000000002','{}','{}');
    RAISE EXCEPTION 'wrong-form token succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('supplied invite bound to another form fails closed');
SELECT * FROM public.consume_public_form_invite(repeat('a',64),'82000000-0000-0000-0000-000000000001','{"answer":"yes"}','{}') \gset invite_submit_
SELECT ok((SELECT invite_id=:'invite_id' AND lead_id=:'first_lead_id' FROM public.public_form_submissions WHERE id=:'invite_submit_submission_id'),
  'invite consumption atomically attaches one submission to its lead');
DO $$ BEGIN
  BEGIN PERFORM * FROM public.consume_public_form_invite(repeat('a',64),'82000000-0000-0000-0000-000000000001','{}','{}');
    RAISE EXCEPTION 'invite replay succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('used invite cannot be replayed');
SELECT public.issue_public_form_invite('22000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000001',:'second_lead_id',NULL,repeat('b',64),now()+interval '1 day','12000000-0000-0000-0000-000000000001') AS revoke_id \gset
SELECT ok(public.revoke_public_form_invite('22000000-0000-0000-0000-000000000001',:'revoke_id','12000000-0000-0000-0000-000000000001'),
  'active invitation can be revoked');
DO $$ BEGIN
  BEGIN PERFORM * FROM public.consume_public_form_invite(repeat('b',64),'82000000-0000-0000-0000-000000000001','{}','{}');
    RAISE EXCEPTION 'revoked invite succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('revoked invitation fails closed');
DO $$ BEGIN
  BEGIN PERFORM public.issue_public_form_invite('22000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000001',
    (SELECT id FROM public.leads WHERE opportunity_operation_key='72000000-0000-0000-0000-000000000004'),NULL,
    repeat('c',64),now()-interval '1 second','12000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'expired invite issued'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT pass('expired invitation cannot be issued');

SELECT ok(NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public'
    AND tablename='payment_attribution_reviews' AND policyname='payment_attribution_owner_admin_update'),
  'attribution review has no direct owner/admin mutation policy');

UPDATE public.leads SET status='disqualified' WHERE id=:'second_lead_id';
INSERT INTO public.payment_attribution_reviews(
  id,business_id,payment_id,invoice_id,customer_id,candidate_lead_ids)
VALUES('92000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001',
  :'pay_a_payment_id','52000000-0000-0000-0000-000000000002',:'first_customer_id',ARRAY[:'second_lead_id'::UUID]);
DO $$ BEGIN
  BEGIN
    UPDATE public.payment_attribution_reviews SET status='dismissed',dismissal_reason='bypass'
    WHERE id='92000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'direct attribution mutation succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('service-role attribution effects require the resolver command');
DO $$ BEGIN
  BEGIN PERFORM public.resolve_payment_attribution_review(
    '22000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001',
    (SELECT id FROM public.leads WHERE opportunity_operation_key='72000000-0000-0000-0000-000000000004'),
    NULL,'12000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'terminal lead resolution succeeded'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT pass('lost or disqualified opportunity cannot resolve payment attribution');

DO $$ BEGIN
  BEGIN
    INSERT INTO public.onboarding_forms(id,business_id,name,status,purpose,schema)
    VALUES('83000000-0000-0000-0000-000000000002','22000000-0000-0000-0000-000000000001',
      'Implicit classification','draft','customer_onboarding','[{"id":"secret","type":"secure"}]');
    RAISE EXCEPTION 'secure field implicitly classified form';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('secure fields cannot bypass owner/admin form classification');

INSERT INTO public.onboarding_forms(id,business_id,name,status,schema)
VALUES('83000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001',
  'Paid onboarding','draft','[{"id":"secret","type":"secure"}]');
SELECT ok(public.classify_form_purpose('22000000-0000-0000-0000-000000000001','onboarding',
  '83000000-0000-0000-0000-000000000001','customer_onboarding','12000000-0000-0000-0000-000000000001'),
  'owner classifies paid onboarding form through the approved command');
UPDATE public.onboarding_forms SET status='active' WHERE id='83000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN INSERT INTO public.onboarding_requests(business_id,form_id,lead_id,status)
    VALUES('22000000-0000-0000-0000-000000000001','83000000-0000-0000-0000-000000000001',
      (SELECT id FROM public.leads WHERE opportunity_operation_key='72000000-0000-0000-0000-000000000001'),'pending');
    RAISE EXCEPTION 'lead onboarding succeeded'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('customer onboarding rejects an unpaid Lead subject');

INSERT INTO public.onboarding_requests(id,business_id,form_id,customer_id,status)
VALUES('93000000-0000-0000-0000-000000000001','22000000-0000-0000-0000-000000000001',
  '83000000-0000-0000-0000-000000000001',:'first_customer_id','pending');
UPDATE public.onboarding_forms SET status='archived' WHERE id='83000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN
    INSERT INTO public.onboarding_responses(business_id,request_id,form_id,customer_id,answers)
    VALUES('22000000-0000-0000-0000-000000000001','93000000-0000-0000-0000-000000000001',
      '83000000-0000-0000-0000-000000000001',
      (SELECT customer_id FROM public.onboarding_requests WHERE id='93000000-0000-0000-0000-000000000001'),'{}');
    RAISE EXCEPTION 'response to ineligible request succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('onboarding response revalidates paid-Customer and active-form eligibility at write time');

RESET ROLE;
SELECT set_config('app.form_invite_command','on',true);
DO $$ BEGIN
  BEGIN INSERT INTO public.public_form_invites(business_id,form_id,lead_id,token_hash,expires_at)
    VALUES('22000000-0000-0000-0000-000000000002','82000000-0000-0000-0000-000000000001',
      (SELECT id FROM public.leads WHERE opportunity_operation_key='72000000-0000-0000-0000-000000000001'),repeat('d',64),now()+interval '1 day');
    RAISE EXCEPTION 'cross tenant invite succeeded'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
SELECT set_config('app.form_invite_command','',true);
SELECT pass('composite form/subject foreign keys reject cross-tenant invitations');

-- Viewer policy is SELECT-only and cannot alter ordinary lead state.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"12000000-0000-0000-0000-000000000003"}',true);
UPDATE public.leads SET status='contacted' WHERE id=:'second_lead_id';
SELECT ok((SELECT status<>'contacted' FROM public.leads WHERE id=:'second_lead_id'),
  'viewer cannot update lead rows');

SELECT * FROM finish();
ROLLBACK;
