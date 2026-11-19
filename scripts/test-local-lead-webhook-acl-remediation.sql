\set ON_ERROR_STOP on

BEGIN;
SELECT pg_catalog.set_config('app.expected_database', :'expected_database', true);
SELECT pg_catalog.set_config('app.expected_marker', :'expected_marker', true);
SELECT pg_catalog.set_config('app.expected_dump_sha256', :'expected_dump_sha256', true);

DO $$
BEGIN
  IF pg_catalog.current_database() IS DISTINCT FROM
       pg_catalog.current_setting('app.expected_database', true) THEN
    RAISE EXCEPTION 'lead webhook ACL remediation database guard failed';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM kirei_test_harness.run_marker
    WHERE run_id = pg_catalog.current_setting('app.expected_marker', true)
      AND source_dump_sha256 = pg_catalog.current_setting('app.expected_dump_sha256', true)
  ) THEN
    RAISE EXCEPTION 'lead webhook ACL remediation marker guard failed';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.lead_webhook_actor_is_owner_admin(UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lead_webhook_actor_is_owner_admin(UUID,UUID) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.guard_business_webhook_destination_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.cancel_ineligible_lead_webhook_deliveries_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.enqueue_canonical_lead_webhooks_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.claim_lead_webhook_deliveries_v1(TEXT,INTEGER,INTEGER) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_lead_webhook_deliveries_v1(TEXT,INTEGER,INTEGER) TO service_role;
REVOKE ALL ON FUNCTION public.complete_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID) TO service_role;
REVOKE ALL ON FUNCTION public.fail_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID,TEXT,INTEGER,INTEGER) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fail_lead_webhook_delivery_v1(UUID,UUID,TEXT,UUID,TEXT,INTEGER,INTEGER) TO service_role;
REVOKE ALL ON FUNCTION public.read_lead_webhook_deliveries_v1(UUID,UUID,UUID,INTEGER,TIMESTAMPTZ,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_lead_webhook_deliveries_v1(UUID,UUID,UUID,INTEGER,TIMESTAMPTZ,UUID) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.retry_lead_webhook_delivery_v1(UUID,UUID,UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.retry_lead_webhook_delivery_v1(UUID,UUID,UUID,UUID) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.delete_business_webhook_v1(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.delete_business_webhook_v1(UUID,UUID,UUID) TO authenticated,service_role;

COMMIT;
