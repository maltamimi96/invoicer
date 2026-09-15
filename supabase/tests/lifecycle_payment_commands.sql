\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(49);

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('11000000-0000-0000-0000-000000000001','authenticated','authenticated','p2-owner@test.local',now(),now()),
('11000000-0000-0000-0000-000000000002','authenticated','authenticated','p2-admin@test.local',now(),now()),
('11000000-0000-0000-0000-000000000003','authenticated','authenticated','p2-other@test.local',now(),now());
INSERT INTO public.businesses(id,user_id,name,currency,deposit_percent,stripe_account_id) VALUES
('21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','P2 Business','AUD',20,'acct_p2'),
('21000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000003','P2 Other','AUD',20,'acct_p2_other');
INSERT INTO public.business_members(business_id,user_id,email,role,status,added_by) VALUES
('21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000002','p2-admin@test.local','admin','active','11000000-0000-0000-0000-000000000001');

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT * FROM public.set_customer_lifecycle_rollout(
  0,1,TRUE,TRUE,
  ARRAY['21000000-0000-0000-0000-000000000001'::UUID,'21000000-0000-0000-0000-000000000002'::UUID],
  'pgTAP lifecycle fixture');

RESET ROLE;
SELECT set_config('app.lifecycle_account_writer','on',true);
INSERT INTO public.customers(id,user_id,business_id,name,email,lifecycle_stage) VALUES
('31000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','P2 Account','p2@example.test','lead'),
('31000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000003','21000000-0000-0000-0000-000000000002','Other Account','other@example.test','lead');
SELECT set_config('app.lifecycle_account_writer','',true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.leads(id,business_id,user_id,name,email,status,customer_id,source_type) VALUES
('41000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','Lead A','p2@example.test','awaiting_payment','31000000-0000-0000-0000-000000000001','manual'),
('41000000-0000-0000-0000-000000000002','21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','Lead B','p2@example.test','new','31000000-0000-0000-0000-000000000001','manual'),
('41000000-0000-0000-0000-000000000003','21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','Legacy candidate','p2@example.test','new','31000000-0000-0000-0000-000000000001','manual');
INSERT INTO public.invoices(id,user_id,business_id,number,status,customer_id,lead_id,due_date,total,currency) VALUES
('51000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','P2-A','sent','31000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000001',current_date+7,100,'AUD'),
('51000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','P2-B','sent','31000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000002',current_date+7,100,'AUD'),
('51000000-0000-0000-0000-000000000003','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','P2-LEG','sent','31000000-0000-0000-0000-000000000001',NULL,current_date+7,100,'AUD');

-- Direct service writes are no longer a bypass.
DO $$ BEGIN
  BEGIN
    INSERT INTO public.payments(invoice_id,business_id,amount,date,effective_at,evidence_key,operation_id,customer_id,currency,source_type)
    VALUES('51000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001',1,current_date,now(),'forged',gen_random_uuid(),'31000000-0000-0000-0000-000000000001','AUD','stripe');
    RAISE EXCEPTION 'direct service insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('direct service payment insert is denied');

-- Record the later payment first and prove retry identity.
SELECT * FROM public.record_provider_payment(
 '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001',
 'stripe','pi_late','succeeded',40,'AUD','2026-09-10T10:00:00Z','61000000-0000-0000-0000-000000000001',NULL,
 'cs_late',1.25,0.25,40,0,'acct_p2') \gset late_
SELECT * FROM public.record_provider_payment(
 '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001',
 'stripe','pi_late','succeeded',40,'AUD','2026-09-10T10:00:00Z','61000000-0000-0000-0000-000000000001',NULL,
 'cs_late',1.25,0.25,40,0,'acct_p2') \gset late_retry_
SELECT ok(:'late_payment_id'=:'late_retry_payment_id' AND :'late_retry_already_recorded'='t','provider retry returns same payment');
SELECT ok((SELECT provider_session_id='cs_late' AND provider_fee=1.25 AND provider_platform_fee=0.25
  AND provider_gross_amount=40 AND surcharge_amount=0 AND provider_account_id='acct_p2'
  FROM public.payments WHERE id=:'late_payment_id'),'provider metadata and credited amount are immutable at insert');
SELECT ok((SELECT currency='AUD' AND effective_at='2026-09-10T10:00:00Z' FROM public.payments WHERE id=:'late_payment_id'),'provider time and currency are authoritative');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_provider_payment(
      '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001',
      'stripe','pi_late','succeeded',40,'AUD','2026-09-10T10:00:00Z','61000000-0000-0000-0000-000000000001',NULL,
      'cs_late',1.25,0.25,42,2,'acct_p2');
    RAISE EXCEPTION 'conflicting provider retry succeeded';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SELECT pass('provider operation retry compares every immutable credited-amount input');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_provider_payment(
      '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001',
      'stripe','pi_wrong_account','succeeded',10,'AUD','2026-09-10T11:00:00Z','61000000-0000-0000-0000-000000000006',NULL,
      NULL,NULL,NULL,12,2,'acct_other');
    RAISE EXCEPTION 'wrong connected account succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM * FROM public.record_provider_payment(
      '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001',
      'stripe','pi_wrong_gross','succeeded',10,'AUD','2026-09-10T11:00:00Z','61000000-0000-0000-0000-000000000007',NULL,
      NULL,NULL,NULL,11,2,'acct_p2');
    RAISE EXCEPTION 'gross mismatch succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT pass('provider evidence rejects wrong tenant account and gross/surcharge mismatch');

-- Claim lease, simulate expiry, reclaim and project exactly once.
SELECT * FROM public.claim_customer_lifecycle_projection('worker-a',5) \gset claim_a_
RESET ROLE;
UPDATE public.customer_lifecycle_projection_outbox SET lease_expires_at=NOW()-interval '1 second' WHERE id=:'claim_a_id';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT * FROM public.claim_customer_lifecycle_projection('worker-b',60) \gset claim_b_
SELECT ok(:'claim_a_id'=:'claim_b_id' AND :'claim_b_attempt_count'='2','expired lease is reclaimed with a new attempt');
SELECT * FROM public.project_customer_lifecycle_payment(:'claim_b_id','worker-b') \gset projected_late_
SELECT ok((SELECT lifecycle_stage='client' AND first_payment_id=:'late_payment_id' AND customer_since='2026-09-10T10:00:00Z' FROM public.customers WHERE id='31000000-0000-0000-0000-000000000001'),'first payment promotes account');
SELECT ok((SELECT status='won' FROM public.leads WHERE id='41000000-0000-0000-0000-000000000001'),'payment closes exact Lead A');
SELECT ok((SELECT status='new' FROM public.leads WHERE id='41000000-0000-0000-0000-000000000002'),'payment for A does not close B');
SELECT ok((SELECT amount_paid=40 AND status='partial' FROM public.invoices WHERE id='51000000-0000-0000-0000-000000000001'),'projector computes invoice paid state from ledger');
SELECT ok((SELECT count(*)=1 FROM public.lifecycle_events WHERE effect_key='lead-won:'||:'late_payment_id'||':41000000-0000-0000-0000-000000000001'),'Won effect is unique');
SELECT is((SELECT count(*)::INTEGER FROM public.customer_lifecycle_effect_outbox
  WHERE payment_id=:'late_payment_id'),4,'projection transaction queues receipt and three webhook effects');
SELECT ok((SELECT count(DISTINCT effect_key)=4 AND bool_or(effect_type='payment_webhook' AND payload->>'event'='payment.received')
    AND bool_and(payload->>'payment_id'=:'late_payment_id')
    AND bool_and(payload ? 'invoice') AND bool_and(payload ? 'customer')
    AND bool_and(payload->'payment'->>'method'='card')
    FROM public.customer_lifecycle_effect_outbox WHERE payment_id=:'late_payment_id'),
  'effect identities and immutable delivery payloads are complete');

CREATE TEMP TABLE claimed_effects ON COMMIT DROP AS
  SELECT * FROM public.claim_customer_lifecycle_effects('effect-worker',2,60);
SELECT ok((SELECT count(*)=2 AND count(DISTINCT claim_token)=2
    AND bool_and(status='processing') AND bool_and(effect_key IS NOT NULL) FROM claimed_effects),
  'bounded claims lease distinct effects with fenced idempotency identities');
SELECT ok(NOT public.complete_customer_lifecycle_effect(
    (SELECT id FROM claimed_effects ORDER BY id LIMIT 1),'effect-worker',gen_random_uuid()),
  'stale claim token cannot acknowledge an effect');
SELECT ok(public.complete_customer_lifecycle_effect(
    (SELECT id FROM claimed_effects ORDER BY id LIMIT 1),'effect-worker',
    (SELECT claim_token FROM claimed_effects ORDER BY id LIMIT 1)),
  'matching worker and claim token acknowledge one effect');
SELECT * FROM public.fail_customer_lifecycle_effect(
  (SELECT id FROM claimed_effects ORDER BY id OFFSET 1 LIMIT 1),'effect-worker',
  (SELECT claim_token FROM claimed_effects ORDER BY id OFFSET 1 LIMIT 1),'temporary provider failure',5
) \gset effect_fail_
SELECT ok(:'effect_fail_status'='retry' AND :'effect_fail_attempt_count'='1',
  'failed delivery is durably delayed for retry');

RESET ROLE;
SELECT set_config('app.lifecycle_effect_dispatch','on',true);
UPDATE public.customer_lifecycle_effect_outbox SET max_attempts=1,created_at=NOW()-interval '16 minutes'
WHERE id=(SELECT id FROM public.customer_lifecycle_effect_outbox WHERE status='pending' ORDER BY id LIMIT 1);
SELECT set_config('app.lifecycle_effect_dispatch','',true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT public.begin_customer_lifecycle_effect_run('cron-a') AS effect_run_token \gset
SELECT ok(:'effect_run_token' IS NOT NULL AND (SELECT worker_running AND NOT scheduler_missed_run
    FROM public.customer_lifecycle_effect_health WHERE business_id='21000000-0000-0000-0000-000000000001'),
  'worker begin records a durable healthy scheduler heartbeat');
SELECT ok(NOT public.finish_customer_lifecycle_effect_run(
    'cron-a','00000000-0000-0000-0000-000000000099',NULL),
  'stale run token cannot complete the worker heartbeat');
SELECT ok(public.finish_customer_lifecycle_effect_run('cron-a',:'effect_run_token',NULL),
  'matching run token records successful worker completion');
SELECT ok((SELECT NOT worker_running AND last_worker_completed_at IS NOT NULL AND worker_last_error IS NULL
    FROM public.customer_lifecycle_effect_health WHERE business_id='21000000-0000-0000-0000-000000000001'),
  'health exposes the completed worker run');
SELECT ok((SELECT backlog_breach AND missed_run AND health_status='backlog'
    FROM public.customer_lifecycle_effect_health WHERE business_id='21000000-0000-0000-0000-000000000001'),
  'combined projector/effect health reports backlog beyond the signed three-minute threshold');
CREATE TEMP TABLE dead_claim ON COMMIT DROP AS
  SELECT * FROM public.claim_customer_lifecycle_effects('dead-worker',1,60);
SELECT * FROM public.fail_customer_lifecycle_effect(
  (SELECT id FROM dead_claim),'dead-worker',(SELECT claim_token FROM dead_claim),'permanent failure',NULL
) \gset dead_fail_
SELECT ok(:'dead_fail_status'='dead_letter' AND :'dead_fail_attempt_count'='1',
  'maximum-attempt failure moves the effect to dead letter');
SELECT ok((SELECT dead_letter_count=1 AND health_status='dead_letter'
    FROM public.customer_lifecycle_effect_health WHERE business_id='21000000-0000-0000-0000-000000000001'),
  'health data surfaces dead-letter state');
SELECT public.retry_dead_letter_customer_lifecycle_effect((SELECT id FROM dead_claim)) AS retried \gset dead_retry_
SELECT ok(:'dead_retry_retried'='t' AND
    (SELECT status='pending' AND attempt_count=0 FROM public.customer_lifecycle_effect_outbox
      WHERE id=(SELECT id FROM dead_claim)),
  'dead-letter retry explicitly requeues and resets delivery attempts');

-- A later-arriving, earlier-effective payment deterministically rebases first payment.
SELECT * FROM public.record_provider_payment(
 '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000002',
 'revolut','ord_early','completed',25,'AUD','2026-09-01T09:00:00Z','61000000-0000-0000-0000-000000000002',NULL,
 NULL,NULL,NULL,25,0,NULL
) \gset early_
SELECT * FROM public.claim_customer_lifecycle_projection('worker-b',60) \gset claim_early_
SELECT * FROM public.project_customer_lifecycle_payment(:'claim_early_id','worker-b') \gset projected_early_
SELECT ok((SELECT first_payment_id=:'early_payment_id' AND customer_since='2026-09-01T09:00:00Z' FROM public.customers WHERE id='31000000-0000-0000-0000-000000000001'),'late arrival rebases to earliest effective evidence');
SELECT ok((SELECT count(*)=1 FROM public.lifecycle_events WHERE event_type='customer_first_payment_rebased' AND customer_id='31000000-0000-0000-0000-000000000001'),'rebase effect is exactly once');
SELECT ok((SELECT status='won' FROM public.leads WHERE id='41000000-0000-0000-0000-000000000002'),'second payment closes only Lead B');

-- Refund is append-only, repairs balance, and never demotes historical Customer.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"11000000-0000-0000-0000-000000000001"}',true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_payment_reversal(
      '21000000-0000-0000-0000-000000000001',
      (SELECT id FROM public.payments WHERE evidence_key='stripe:pi_late'),
      'correction',1,'2026-09-12T09:00:00Z','61000000-0000-0000-0000-000000000009',
      'manual provider correction','11000000-0000-0000-0000-000000000001',NULL,NULL);
    RAISE EXCEPTION 'authenticated provider correction succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('authenticated owner cannot manually correct provider-backed evidence');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);

SELECT * FROM public.record_payment_reversal(
 '21000000-0000-0000-0000-000000000001',:'late_payment_id','refund',40,'2026-09-12T10:00:00Z',
 '61000000-0000-0000-0000-000000000003','full refund',NULL,'stripe','re_late'
) \gset refund_
SELECT * FROM public.record_payment_reversal(
 '21000000-0000-0000-0000-000000000001',:'late_payment_id','refund',40,'2026-09-12T10:00:00Z',
 '61000000-0000-0000-0000-000000000003','full refund',NULL,'stripe','re_late'
) \gset refund_retry_
SELECT ok(:'refund_retry_payment_id'=:'refund_payment_id' AND :'refund_retry_already_recorded'='t',
  'reversal retry returns the same immutable evidence');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_payment_reversal(
      '21000000-0000-0000-0000-000000000001',
      (SELECT id FROM public.payments WHERE evidence_key='stripe:pi_late'),
      'refund',40,'2026-09-12T10:00:00Z',
      '61000000-0000-0000-0000-000000000003','changed reason',NULL,'stripe','re_late');
    RAISE EXCEPTION 'conflicting reversal retry succeeded';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SELECT pass('reversal retry compares the complete immutable contract');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.record_payment_reversal(
      '21000000-0000-0000-0000-000000000001',
      (SELECT id FROM public.payments WHERE evidence_key='stripe:pi_late'),
      'refund',1,'2026-09-12T11:00:00Z','61000000-0000-0000-0000-000000000008',
      'over refund',NULL,'stripe','re_over');
    RAISE EXCEPTION 'over-reversal succeeded';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT pass('cumulative reversal evidence cannot exceed the original payment');
SELECT * FROM public.claim_customer_lifecycle_projection('worker-b',60) \gset claim_refund_
SELECT * FROM public.project_customer_lifecycle_payment(:'claim_refund_id','worker-b') \gset projected_refund_
SELECT ok((SELECT amount_paid=0 AND status='sent' FROM public.invoices WHERE id='51000000-0000-0000-0000-000000000001'),'refund reduces invoice balance through evidence');
SELECT ok((SELECT lifecycle_stage='client' AND first_payment_id=:'early_payment_id' FROM public.customers WHERE id='31000000-0000-0000-0000-000000000001'),'refund preserves historical Customer');
SELECT ok((SELECT evidence_kind='refund' AND reverses_payment_id=:'late_payment_id' FROM public.payments WHERE id=:'refund_payment_id'),'refund links to immutable original');
SELECT is((SELECT count(*)::INTEGER FROM public.customer_lifecycle_effect_outbox
  WHERE payment_id=:'refund_payment_id'),2,'reversal projection queues webhook effects without a payment receipt');

-- Child collections roll up to the parent in the same projection transaction.
INSERT INTO public.invoices(id,user_id,business_id,number,status,customer_id,lead_id,due_date,total,currency) VALUES
('51000000-0000-0000-0000-000000000004','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','P2-PARENT','sent','31000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000001',current_date+7,100,'AUD');
INSERT INTO public.invoices(id,user_id,business_id,number,status,customer_id,lead_id,parent_invoice_id,due_date,total,currency) VALUES
('51000000-0000-0000-0000-000000000005','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','P2-CHILD','sent','31000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000004',current_date+7,30,'AUD');
SELECT * FROM public.record_provider_payment(
 '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000005',
 'stripe','pi_child','succeeded',30,'AUD','2026-09-13T10:00:00Z','61000000-0000-0000-0000-000000000005',NULL,
 NULL,NULL,NULL,30,0,'acct_p2'
) \gset child_
SELECT * FROM public.claim_customer_lifecycle_projection('worker-b',60) \gset claim_child_
SELECT * FROM public.project_customer_lifecycle_payment(:'claim_child_id','worker-b') \gset projected_child_
SELECT ok((SELECT amount_paid=30 AND status='partial' FROM public.invoices
  WHERE id='51000000-0000-0000-0000-000000000004'),'child projection atomically rolls net collection into parent');

-- Legacy null provenance promotes account but closes no guessed lead and queues review.
SELECT * FROM public.record_provider_payment(
 '21000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000003',
 'stripe','pi_legacy','succeeded',10,'AUD','2026-09-15T10:00:00Z','61000000-0000-0000-0000-000000000004',NULL,
 NULL,NULL,NULL,10,0,'acct_p2'
) \gset legacy_
SELECT * FROM public.claim_customer_lifecycle_projection('worker-b',60) \gset claim_legacy_
SELECT * FROM public.project_customer_lifecycle_payment(:'claim_legacy_id','worker-b') \gset projected_legacy_
SELECT ok(:'projected_legacy_review_required'='t','legacy payment reports review required');
SELECT ok((SELECT count(*)=1 FROM public.payment_attribution_reviews WHERE payment_id=:'legacy_payment_id' AND status='open'),'legacy payment queues one review');
SELECT ok((SELECT status='new' FROM public.leads WHERE id='41000000-0000-0000-0000-000000000003'),'legacy payment guesses no lead');

-- Direct projection and paid-state forgery remain denied even to service role.
DO $$ BEGIN
  BEGIN UPDATE public.customers SET customer_since=NOW() WHERE id='31000000-0000-0000-0000-000000000001'; RAISE EXCEPTION 'customer projection forged'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.leads SET status='won' WHERE id='41000000-0000-0000-0000-000000000003'; RAISE EXCEPTION 'won forged'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.invoices SET amount_paid=99,status='paid' WHERE id='51000000-0000-0000-0000-000000000003'; RAISE EXCEPTION 'paid forged'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('service direct projection fields are denied');

-- Parent-null/child-non-null and paid-provenance mutations fail closed.
DO $$ BEGIN
  BEGIN
    INSERT INTO public.invoices(user_id,business_id,number,status,customer_id,lead_id,parent_invoice_id,due_date,total,currency)
    VALUES('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','BAD-CHILD','sent','31000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000003',current_date+7,1,'AUD');
    RAISE EXCEPTION 'parent-null child lead accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.invoices SET lead_id='41000000-0000-0000-0000-000000000002' WHERE id='51000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'paid provenance changed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
SELECT pass('document provenance conflicts and post-payment changes are denied');

-- Quote-scoped one-use capability atomically accepts and creates parent+deposit.
INSERT INTO public.quotes(id,user_id,business_id,number,status,customer_id,lead_id,expiry_date,total,subtotal,currency)
VALUES('71000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','Q-CAP','sent','31000000-0000-0000-0000-000000000001','41000000-0000-0000-0000-000000000003',current_date+7,200,200,'AUD');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"11000000-0000-0000-0000-000000000001"}',true);
SELECT public.create_quote_acceptance_capability('21000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001',repeat('a',64),NOW()+interval '1 day','11000000-0000-0000-0000-000000000001') AS cap_id \gset
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT * FROM public.consume_quote_acceptance_capability(repeat('a',64),'71000000-0000-0000-0000-000000000001',TRUE,20) \gset cap_accept_
SELECT ok((SELECT status='accepted' AND accepted_capability_id=:'cap_id' FROM public.quotes WHERE id='71000000-0000-0000-0000-000000000001'),'capability atomically accepts bound quote');
SELECT ok(:'cap_accept_invoice_id' IS NOT NULL AND :'cap_accept_deposit_invoice_id' IS NOT NULL,'capability atomically creates parent and deposit');
SELECT ok((SELECT parent_invoice_id=:'cap_accept_invoice_id' AND lead_id='41000000-0000-0000-0000-000000000003' AND total=40 FROM public.invoices WHERE id=:'cap_accept_deposit_invoice_id'),'deposit inherits quote provenance and amount');
DO $$ BEGIN
  BEGIN PERFORM * FROM public.consume_quote_acceptance_capability(repeat('a',64),'71000000-0000-0000-0000-000000000001',TRUE,20); RAISE EXCEPTION 'capability reused'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('acceptance capability is one-use');

-- Outreach claim invalidated by promotion prevents dispatch start.
INSERT INTO public.prospects(id,business_id,user_id,name,email,status) VALUES
('81000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','Outreach Prospect','outreach@example.test','new');
INSERT INTO public.outreach_sequences(id,business_id,name,status) VALUES('82000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','Sequence','active');
INSERT INTO public.outreach_sequence_steps(id,business_id,sequence_id,step_order,subject,body) VALUES('83000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000001',1,'Hello','Body');
INSERT INTO public.outreach_campaigns(id,business_id,name,sequence_id,status) VALUES('84000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','Campaign','82000000-0000-0000-0000-000000000001','running');
INSERT INTO public.outreach_enrollments(id,business_id,campaign_id,prospect_id,sequence_id,next_send_at,status) VALUES('85000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','84000000-0000-0000-0000-000000000001','81000000-0000-0000-0000-000000000001','82000000-0000-0000-0000-000000000001',NOW()-interval '1 minute','active');
SELECT * FROM public.claim_next_outreach_dispatch('21000000-0000-0000-0000-000000000001','sender-a',60) \gset outreach_claim_
SELECT * FROM public.promote_prospect_to_lead('21000000-0000-0000-0000-000000000001','81000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','outreach-promotion',NULL) \gset outreach_promote_
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.begin_outreach_dispatch(
      '21000000-0000-0000-0000-000000000001',
      '85000000-0000-0000-0000-000000000001',
      (SELECT claim_token FROM public.outreach_enrollments
       WHERE id='85000000-0000-0000-0000-000000000001'),
      'outreach-op','Hello','Body');
    RAISE EXCEPTION 'dispatch began after promotion';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
SELECT pass('promotion commit invalidates claim before dispatch boundary');
SELECT ok((SELECT count(*)=0 FROM public.outreach_messages WHERE prospect_id='81000000-0000-0000-0000-000000000001'),'no provider-attempt row starts after promotion');

SELECT * FROM finish();
ROLLBACK;
