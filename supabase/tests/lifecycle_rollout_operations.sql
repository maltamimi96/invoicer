\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(33);

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('91000000-0000-0000-0000-000000000001','authenticated','authenticated','rollout@test.local',NOW(),NOW());
INSERT INTO public.businesses(id,user_id,name,currency) VALUES
('92000000-0000-0000-0000-000000000001','91000000-0000-0000-0000-000000000001','Rollout One','AUD'),
('92000000-0000-0000-0000-000000000002','91000000-0000-0000-0000-000000000001','Rollout Two','AUD');
INSERT INTO public.business_webhooks(id,business_id,url,label,events) VALUES
('95000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001',
 'https://example.test/hook','Safe hook',ARRAY['payment.received']);
INSERT INTO public.webhook_deliveries(webhook_id,event,success,error)
VALUES('95000000-0000-0000-0000-000000000001','payment.received',FALSE,'secret upstream diagnostic');
SELECT is((SELECT error FROM public.webhook_deliveries
  WHERE webhook_id='95000000-0000-0000-0000-000000000001'),'Webhook delivery failed',
  'unknown webhook errors are reduced to a bounded generic diagnostic');
DO $$ BEGIN
  BEGIN
    INSERT INTO public.webhook_deliveries(webhook_id,event,success,response_body)
    VALUES('95000000-0000-0000-0000-000000000001','payment.received',FALSE,'secret response');
    RAISE EXCEPTION 'response body persisted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT pass('future webhook response bodies are rejected');
SELECT ok((SELECT bool_and(response_body IS NULL) FROM public.webhook_deliveries),
  'webhook delivery history contains no response bodies');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"91000000-0000-0000-0000-000000000001"}',true);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.set_customer_lifecycle_rollout(0,1,TRUE,TRUE,
      ARRAY['92000000-0000-0000-0000-000000000001'::UUID],'forged');
    RAISE EXCEPTION 'authenticated rollout write succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT pass('rollout controls are service-only');

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT ok((SELECT NOT writer_enabled AND NOT read_enabled AND NOT in_cohort
  FROM public.get_customer_lifecycle_rollout_business('92000000-0000-0000-0000-000000000001')),
  'rollout defaults closed');

SELECT * FROM public.set_customer_lifecycle_rollout(0,1,TRUE,TRUE,
  ARRAY['92000000-0000-0000-0000-000000000001'::UUID,
        '92000000-0000-0000-0000-000000000002'::UUID],
  'approved canary fixture') \gset rollout_
SELECT ok(:'rollout_version'='1' AND :'rollout_cohort_target'='1',
  'rollout configuration advances with compare-and-set version');
SELECT ok((SELECT cohort_rank=1 AND in_cohort AND writer_enabled AND read_enabled
  FROM public.get_customer_lifecycle_rollout_business('92000000-0000-0000-0000-000000000001')),
  'first ordered business receives effective writer and read cutover');
SELECT ok((SELECT cohort_rank=2 AND NOT in_cohort AND NOT writer_enabled AND NOT read_enabled
  FROM public.get_customer_lifecycle_rollout_business('92000000-0000-0000-0000-000000000002')),
  'business beyond integer target remains closed');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.set_customer_lifecycle_rollout(1,1,TRUE,TRUE,
      ARRAY['92000000-0000-0000-0000-000000000001'::UUID,
            '92000000-0000-0000-0000-000000000001'::UUID],'duplicate manifest');
    RAISE EXCEPTION 'duplicate manifest accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT pass('cohort manifest rejects duplicate businesses');

SELECT NOW() AS observed_at \gset
SELECT ok(NOT public.record_customer_lifecycle_rollout_observation(
  '93000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001',
  100,200,TRUE,NULL,TRUE,:'observed_at'),
  'first metric operation is durably recorded');
SELECT ok(public.record_customer_lifecycle_rollout_observation(
  '93000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001',
  100,200,TRUE,NULL,TRUE,:'observed_at'),
  'identical metric retry is idempotently reused');
DO $$ BEGIN
  BEGIN
    PERFORM public.record_customer_lifecycle_rollout_observation(
      '93000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001',
      101,200,TRUE,NULL,TRUE,(SELECT occurred_at FROM public.customer_lifecycle_rollout_observations
        WHERE operation_key='93000000-0000-0000-0000-000000000001'));
    RAISE EXCEPTION 'conflicting observation accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SELECT pass('metric operation key rejects conflicting reuse');

SELECT public.begin_customer_lifecycle_effect_run('rollout-cron') AS run_token \gset
SELECT ok((SELECT worker_running AND NOT scheduler_missed_run
  FROM public.customer_lifecycle_effect_health WHERE business_id='92000000-0000-0000-0000-000000000001'),
  'active fenced run under three minutes suppresses first-run false alarm');
SELECT ok(public.finish_customer_lifecycle_effect_run('rollout-cron',:'run_token',NULL),
  'worker completion records scheduler success');

SELECT ok(NOT public.record_customer_lifecycle_rollout_observation(
  '93000000-0000-0000-0000-000000000002','92000000-0000-0000-0000-000000000001',
  6000,12000,FALSE,'read_mismatch',TRUE,:'observed_at'),
  'failed mismatching observation is durably recorded');
SELECT ok((SELECT sample_count=2 AND error_pct=50.00 AND mismatch_count=1
    AND rolling_acceptance_p95_ms IS NOT NULL AND rolling_acceptance_p99_ms IS NOT NULL
    AND rolling_projection_p95_ms IS NOT NULL AND rolling_projection_p99_ms IS NOT NULL
  FROM public.customer_lifecycle_rollout_health),
  'rolling health exposes error rate and acceptance/projection p95 and p99');

SELECT * FROM public.evaluate_customer_lifecycle_rollout_health() \gset evaluated_
SELECT ok(:'evaluated_auto_paused'='t' AND :'evaluated_writer_cutover_enabled'='f'
    AND :'evaluated_read_cutover_enabled'='f' AND :'evaluated_version'='2',
  'SLO evaluation atomically auto-pauses writer and read cutover');
SELECT is((SELECT count(*)::INTEGER FROM public.customer_lifecycle_ops_alerts
  WHERE alert_type='lifecycle_rollout_auto_paused'),1,
  'auto-pause creates one durable critical alert handoff');
SELECT * FROM public.evaluate_customer_lifecycle_rollout_health() \gset evaluated_again_
SELECT is((SELECT count(*)::INTEGER FROM public.customer_lifecycle_ops_alerts),1,
  'repeated evaluation while paused does not duplicate the alert');

CREATE TEMP TABLE claimed_alert ON COMMIT DROP AS
  SELECT * FROM public.claim_customer_lifecycle_ops_alerts('alert-worker',1,60);
SELECT ok((SELECT count(*)=1 AND bool_and(status='processing') AND bool_and(claim_token IS NOT NULL)
  FROM claimed_alert),'alert claim is bounded, leased and fenced');
SELECT ok(NOT public.complete_customer_lifecycle_ops_alert(
  (SELECT id FROM claimed_alert),'alert-worker','94000000-0000-0000-0000-000000000099'),
  'stale alert claim token cannot acknowledge delivery');
SELECT ok(public.complete_customer_lifecycle_ops_alert(
  (SELECT id FROM claimed_alert),'alert-worker',(SELECT claim_token FROM claimed_alert)),
  'matching alert claim token acknowledges durable handoff');

SELECT * FROM public.resume_customer_lifecycle_rollout(2,'owner-approved recovery fixture') \gset resumed_
SELECT ok(:'resumed_version'='3' AND :'resumed_auto_paused'='f',
  'explicit version-fenced recovery clears auto-pause');
SELECT ok(:'resumed_writer_cutover_enabled'='f' AND :'resumed_read_cutover_enabled'='f',
  'recovery never silently re-enables writer or read cutover');

DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.set_customer_lifecycle_rollout(3,5,TRUE,TRUE,
      ARRAY['92000000-0000-0000-0000-000000000001'::UUID,
            '92000000-0000-0000-0000-000000000002'::UUID],'skip forbidden');
    RAISE EXCEPTION 'rollout skip succeeded';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT pass('rollout cannot skip the signed 1 to 2 checkpoint');
SELECT * FROM public.set_customer_lifecycle_rollout(3,2,TRUE,TRUE,
  ARRAY['92000000-0000-0000-0000-000000000001'::UUID,
        '92000000-0000-0000-0000-000000000002'::UUID],
  'approved two-business checkpoint') \gset checkpoint_
SELECT ok(:'checkpoint_version'='4' AND :'checkpoint_cohort_target'='2',
  'rollout advances through the exact next checkpoint');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.set_customer_lifecycle_rollout(4,2,TRUE,TRUE,
      ARRAY['92000000-0000-0000-0000-000000000002'::UUID,
            '92000000-0000-0000-0000-000000000001'::UUID],'reordered manifest');
    RAISE EXCEPTION 'frozen manifest changed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
SELECT pass('rollout manifest identities and order remain frozen');
SELECT * FROM public.emergency_pause_customer_lifecycle_rollout(4,'operator rollback exercise',1) \gset emergency_
SELECT ok(:'emergency_auto_paused'='t' AND :'emergency_cohort_target'='1',
  'explicit emergency command may roll back to an earlier checkpoint');
SELECT ok(:'emergency_recovery_cutoff_at' IS NOT NULL,
  'emergency pause freezes the already-accepted recovery population');
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.set_customer_lifecycle_rollout(5,2,TRUE,TRUE,
      ARRAY['92000000-0000-0000-0000-000000000001'::UUID,
            '92000000-0000-0000-0000-000000000002'::UUID],'implicit resume');
    RAISE EXCEPTION 'paused rollout changed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
SELECT pass('ordinary rollout command cannot bypass explicit paused recovery');
SELECT * FROM public.resume_customer_lifecycle_rollout(5,'operator resumes recovery') \gset final_resume_
SELECT ok(:'final_resume_version'='6' AND :'final_resume_auto_paused'='f',
  'version-fenced resume is the only normal path out of pause');

RESET ROLE;
SELECT set_config('app.lifecycle_account_writer','on',TRUE);
INSERT INTO public.customers(id,business_id,user_id,name,lifecycle_stage)
VALUES('96000000-0000-0000-0000-000000000001','92000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001','Unpaid account shell','lead');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"91000000-0000-0000-0000-000000000001"}',true);
SELECT is((SELECT count(*)::INTEGER FROM public.list_lifecycle_accounts(
  '92000000-0000-0000-0000-000000000001','customer',FALSE)),0,
  'legacy-compatible customer reads never expose unpaid shells while read cutover is disabled');
SELECT is((SELECT count(*)::INTEGER FROM public.list_lifecycle_accounts(
  '92000000-0000-0000-0000-000000000001','operational',FALSE)),1,
  'operational account reads retain unpaid lead shells with explicit account semantics');

SELECT * FROM finish();
ROLLBACK;
