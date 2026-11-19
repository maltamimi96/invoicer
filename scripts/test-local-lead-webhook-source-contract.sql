\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE v_def TEXT;
BEGIN
  IF to_regclass('public.lead_webhook_deliveries') IS NULL
     OR to_regclass('public.lead_webhook_retry_operations') IS NULL THEN
    RAISE EXCEPTION 'durable Lead webhook tables are absent';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid='public.lifecycle_events'::regclass
      AND tgname='lifecycle_events_enqueue_lead_webhooks_v1'
      AND tgdeferrable AND tginitdeferred) THEN
    RAISE EXCEPTION 'canonical fan-out is not initially deferred';
  END IF;
  IF to_regprocedure('public.claim_lead_webhook_deliveries_v1(text,integer,integer)') IS NULL
     OR to_regprocedure('public.complete_lead_webhook_delivery_v1(uuid,uuid,text,uuid)') IS NULL
     OR to_regprocedure('public.fail_lead_webhook_delivery_v1(uuid,uuid,text,uuid,text,integer,integer)') IS NULL
     OR to_regprocedure('public.read_lead_webhook_deliveries_v1(uuid,uuid,uuid,integer,timestamptz,uuid)') IS NULL
     OR to_regprocedure('public.retry_lead_webhook_delivery_v1(uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.delete_business_webhook_v1(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'durable Lead webhook RPC signature drift';
  END IF;
  SELECT pg_catalog.pg_get_functiondef(
    'public.claim_lead_webhook_deliveries_v1(text,integer,integer)'::regprocedure)
    INTO v_def;
  IF v_def !~ 'attempt_count\s*=\s*d.attempt_count\s*\+\s*1'
     OR v_def !~ 'd.attempt_count\s*<\s*d.max_attempts'
     OR v_def !~ 'd.attempt_count\s*>=\s*d.max_attempts'
     OR v_def !~ 'FOR UPDATE OF d\s*,\s*w SKIP LOCKED LIMIT p_limit'
     OR v_def !~ 'p_limit\s*>\s*5' THEN
    RAISE EXCEPTION 'claim attempt/concurrency/exhaustion contract drift';
  END IF;
  SELECT pg_catalog.pg_get_functiondef(
    'public.enqueue_canonical_lead_webhooks_v1()'::regprocedure) INTO v_def;
  IF v_def !~ 'inbound_lead_created'
     OR v_def !~ 'inbound_identity_incomplete_resolved'
     OR v_def !~ 'inbound_lead_continued'
     OR v_def ~ 'prospect_promoted|lead_stage_changed|customer_promoted'
     OR v_def ~ 'normalized_(name|email|phone|summary)|response_body' THEN
    RAISE EXCEPTION 'canonical mapping or payload allowlist drift';
  END IF;
  IF v_def !~ 'left\(btrim\(w.label\),\s*200\)'
     OR v_def !~ '''Webhook''' THEN
    RAISE EXCEPTION 'bounded destination label snapshot drift';
  END IF;
  SELECT pg_catalog.pg_get_functiondef(
    'public.fail_lead_webhook_delivery_v1(uuid,uuid,text,uuid,text,integer,integer)'::regprocedure)
    INTO v_def;
  IF v_def !~ 'p_error_code IS NULL'
     OR v_def !~ 'p_status_code IS NULL'
     OR v_def !~ 'p_retry_after_seconds\s*>\s*3600'
     OR v_def !~ 'http_retryable'
     OR v_def !~ 'http_terminal' THEN
    RAISE EXCEPTION 'failure NULL/HTTP validation contract drift';
  END IF;
  IF has_table_privilege('authenticated','public.lead_webhook_deliveries','SELECT')
     OR has_table_privilege('authenticated','public.lead_webhook_deliveries','INSERT,UPDATE,DELETE')
     OR has_table_privilege('service_role','public.lead_webhook_deliveries','INSERT,UPDATE,DELETE')
     OR has_table_privilege('authenticated','public.lead_webhook_retry_operations','SELECT') THEN
    RAISE EXCEPTION 'base queue privilege drift';
  END IF;
  IF NOT has_function_privilege('authenticated','public.lead_webhook_actor_is_owner_admin(uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.lead_webhook_actor_is_owner_admin(uuid,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.lead_webhook_actor_is_owner_admin(uuid,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.guard_business_webhook_destination_v1()','EXECUTE')
     OR has_function_privilege('authenticated','public.guard_business_webhook_destination_v1()','EXECUTE')
     OR has_function_privilege('service_role','public.guard_business_webhook_destination_v1()','EXECUTE')
     OR has_function_privilege('anon','public.cancel_ineligible_lead_webhook_deliveries_v1()','EXECUTE')
     OR has_function_privilege('authenticated','public.cancel_ineligible_lead_webhook_deliveries_v1()','EXECUTE')
     OR has_function_privilege('service_role','public.cancel_ineligible_lead_webhook_deliveries_v1()','EXECUTE')
     OR has_function_privilege('anon','public.enqueue_canonical_lead_webhooks_v1()','EXECUTE')
     OR has_function_privilege('authenticated','public.enqueue_canonical_lead_webhooks_v1()','EXECUTE')
     OR has_function_privilege('service_role','public.enqueue_canonical_lead_webhooks_v1()','EXECUTE')
     OR has_function_privilege('anon','public.claim_lead_webhook_deliveries_v1(text,integer,integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.claim_lead_webhook_deliveries_v1(text,integer,integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.claim_lead_webhook_deliveries_v1(text,integer,integer)','EXECUTE')
     OR has_function_privilege('anon','public.complete_lead_webhook_delivery_v1(uuid,uuid,text,uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.complete_lead_webhook_delivery_v1(uuid,uuid,text,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.complete_lead_webhook_delivery_v1(uuid,uuid,text,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.fail_lead_webhook_delivery_v1(uuid,uuid,text,uuid,text,integer,integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.fail_lead_webhook_delivery_v1(uuid,uuid,text,uuid,text,integer,integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.fail_lead_webhook_delivery_v1(uuid,uuid,text,uuid,text,integer,integer)','EXECUTE')
     OR has_function_privilege('anon','public.read_lead_webhook_deliveries_v1(uuid,uuid,uuid,integer,timestamptz,uuid)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.read_lead_webhook_deliveries_v1(uuid,uuid,uuid,integer,timestamptz,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.read_lead_webhook_deliveries_v1(uuid,uuid,uuid,integer,timestamptz,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.retry_lead_webhook_delivery_v1(uuid,uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.retry_lead_webhook_delivery_v1(uuid,uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.retry_lead_webhook_delivery_v1(uuid,uuid,uuid,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.delete_business_webhook_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.delete_business_webhook_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.delete_business_webhook_v1(uuid,uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'RPC grant drift';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.lead_webhook_deliveries'::regclass
      AND pg_catalog.pg_get_constraintdef(oid) LIKE
        'UNIQUE (business_id, lifecycle_event_id, destination_id)%') THEN
    RAISE EXCEPTION 'per-destination dedupe constraint absent';
  END IF;
END $$;

ROLLBACK;
\echo 'PASS: durable Lead webhook source contract'
