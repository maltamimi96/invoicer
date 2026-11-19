#!/usr/bin/env bash
set -euo pipefail
usage(){ echo "usage: $0 --expected-database NAME --expected-container-id ID --confirm-disposable NAME --confirm-restored-backup NAME" >&2; exit 64; }
expected_database=''; expected_container_id=''; confirm_disposable=''; confirm_restored_backup=''
while (($#)); do case "$1" in
  --expected-database) expected_database="${2-}"; shift 2;;
  --expected-container-id) expected_container_id="${2-}"; shift 2;;
  --confirm-disposable) confirm_disposable="${2-}"; shift 2;;
  --confirm-restored-backup) confirm_restored_backup="${2-}"; shift 2;;
  *) usage;; esac; done
[[ "$expected_database" =~ ^kirei_inbound_resolution_test_[a-z0-9]{12}$ ]] || exit 65
[[ "$expected_container_id" =~ ^[0-9a-f]{64}$ ]] || exit 65
[[ "$confirm_disposable" == "$expected_database" && "$confirm_restored_backup" == "$expected_database" ]] || exit 65
psql_shim='/Users/altamimi/Desktop/connected-studio-agency/clients/kirei/web/support/kirei-lead-webhook-docker-psql.sh'
[[ -f "$psql_shim" && ! -L "$psql_shim" && -x "$psql_shim" ]] || exit 69
export KIREI_EXPECTED_CONTAINER_ID="$expected_container_id"
unset DOCKER_HOST DOCKER_CONTEXT DATABASE_URL PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD
psql_base=("$psql_shim" --quiet --no-psqlrc --set=ON_ERROR_STOP=on \
  --dbname="kirei-docker://supabase_db_kirei-local/$expected_database")
[[ "$("${psql_base[@]}" -Atc 'SELECT current_database()')" == "$expected_database" ]] || exit 65
[[ "$("${psql_base[@]}" -Atc "SELECT COALESCE(inet_server_addr()::text,'local-socket')")" == 'local-socket' ]] || exit 65
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"${psql_base[@]}" < "$script_dir/test-local-lead-webhook-concurrency-setup.sql"
tmp_root="$(mktemp -d "${TMPDIR:-/tmp}/lead-hook-race.XXXXXX")"
pids=()
cleanup(){ local p; for p in "${pids[@]-}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$tmp_root"; }
trap cleanup EXIT INT TERM
claim(){ local worker="$1" out="$2"; "${psql_base[@]}" -At >"$out" <<SQL
SET ROLE service_role;
SET request.jwt.claims = '{"role":"service_role"}';
SELECT delivery_id||'|'||claim_token||'|'||attempt_count
FROM public.claim_lead_webhook_deliveries_v1('$worker',5,60);
RESET ROLE;
SQL
}
claim race-a "$tmp_root/a" & pids+=("$!")
claim race-b "$tmp_root/b" & pids+=("$!")
wait "${pids[0]}" "${pids[1]}"; pids=()
[[ "$(cat "$tmp_root/a" "$tmp_root/b" | wc -l | tr -d ' ')" == 10 ]] || { echo 'claim count mismatch' >&2; exit 1; }
[[ "$(cat "$tmp_root/a" "$tmp_root/b" | cut -d'|' -f1 | sort -u | wc -l | tr -d ' ')" == 10 ]] || { echo 'workers overlapped' >&2; exit 1; }
[[ "$(cat "$tmp_root/a" "$tmp_root/b" | cut -d'|' -f3 | sort -u)" == 1 ]] || { echo 'attempt was not incremented at claim' >&2; exit 1; }
first="$(head -n1 "$tmp_root/a")"; delivery="${first%%|*}"; rest="${first#*|}"; token="${rest%%|*}"
"${psql_base[@]}" >/dev/null <<SQL
SET ROLE service_role;
SET request.jwt.claims = '{"role":"service_role"}';
DO \$\$ BEGIN
  IF public.complete_lead_webhook_delivery_v1('b5000000-0000-4000-8000-000000000001','$delivery','race-a','55000000-0000-4000-8000-000000000099') THEN
    RAISE EXCEPTION 'stale token completed delivery';
  END IF;
  IF NOT public.complete_lead_webhook_delivery_v1('b5000000-0000-4000-8000-000000000001','$delivery','race-a','$token') THEN
    RAISE EXCEPTION 'valid token did not complete delivery';
  END IF;
END \$\$;
RESET ROLE;
DO \$\$ BEGIN
  IF (SELECT status FROM public.lead_webhook_deliveries WHERE id='d5000000-0000-4000-8000-000000000011')<>'dead_letter'
     OR (SELECT attempt_count FROM public.lead_webhook_deliveries WHERE id='d5000000-0000-4000-8000-000000000011')<>8 THEN
    RAISE EXCEPTION 'expired exhausted claim was resent or not terminalized';
  END IF;
END \$\$;
SQL
manual_retry(){ local worker="$1" operation="$2"; "${psql_base[@]}" >/dev/null <<SQL
SET ROLE authenticated;
SET request.jwt.claims = '{"role":"authenticated","sub":"a5000000-0000-4000-8000-000000000001"}';
DO \$\$ BEGIN
  PERFORM * FROM public.retry_lead_webhook_delivery_v1(
    'b5000000-0000-4000-8000-000000000001',
    'd5000000-0000-4000-8000-000000000012',
    'a5000000-0000-4000-8000-000000000001','$operation');
  INSERT INTO lead_webhook_concurrency_harness.manual_results VALUES('$worker',TRUE,NULL);
EXCEPTION WHEN SQLSTATE '55000' THEN
  INSERT INTO lead_webhook_concurrency_harness.manual_results VALUES('$worker',FALSE,SQLSTATE);
END \$\$;
RESET ROLE;
SQL
}
manual_retry retry-a '56000000-0000-4000-8000-000000000001' & pids+=("$!")
manual_retry retry-b '56000000-0000-4000-8000-000000000002' & pids+=("$!")
wait "${pids[0]}" "${pids[1]}"; pids=()
"${psql_base[@]}" >/dev/null <<'SQL'
DO $$ BEGIN
  IF (SELECT count(*) FROM lead_webhook_concurrency_harness.manual_results
      WHERE succeeded)<>1
     OR (SELECT count(*) FROM lead_webhook_concurrency_harness.manual_results
      WHERE NOT succeeded AND sqlstate='55000')<>1
     OR NOT EXISTS(SELECT 1 FROM public.lead_webhook_deliveries
      WHERE id='d5000000-0000-4000-8000-000000000012'
        AND status='pending' AND manual_retry_count=1)
     OR (SELECT count(*) FROM public.lead_webhook_retry_operations
      WHERE delivery_id='d5000000-0000-4000-8000-000000000012')<>1 THEN
    RAISE EXCEPTION 'different-operation manual retry race did not serialize';
  END IF;
END $$;
SQL
"${psql_base[@]}" >/dev/null <<'SQL'
UPDATE public.lead_webhook_deliveries
SET available_at=now()+interval '1 hour'
WHERE status IN('pending','retry')
  AND id<>'d5000000-0000-4000-8000-000000000020';
SQL
wait_for_state(){ local app="$1" state_sql="$2" i value; for i in {1..100}; do
  value="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='$app' AND $state_sql")"
  [[ "$value" == 1 ]] && return 0
  /bin/sleep 0.05
done; echo "session barrier failed: $app" >&2; return 1; }

# Management commits its destination change and release marker in session B;
# only then does independently bounded session A attempt its claim.
"${psql_base[@]}" >/dev/null <<'SQL'
SET application_name='lead-hook-manage-first';
BEGIN;
UPDATE public.business_webhooks SET events='{}'::TEXT[]
WHERE id='45000000-0000-4000-8000-000000000003';
UPDATE lead_webhook_concurrency_harness.ordering_barriers SET released=TRUE
WHERE case_name='management_before_claim';
COMMIT;
SQL
[[ "$("${psql_base[@]}" -Atc "SELECT released::text FROM lead_webhook_concurrency_harness.ordering_barriers WHERE case_name='management_before_claim'")" == true ]] || exit 1
"${psql_base[@]}" -At >"$tmp_root/manage-first-claim" <<'SQL'
SET application_name='lead-hook-manage-first-claim';
SET ROLE service_role;
SET request.jwt.claims='{"role":"service_role"}';
SELECT delivery_id FROM public.claim_lead_webhook_deliveries_v1('manage-first-worker',1,60);
SQL
[[ ! -s "$tmp_root/manage-first-claim" ]] || { echo 'management-before-claim authorized a send' >&2; exit 1; }
[[ "$("${psql_base[@]}" -Atc "SELECT status||'|'||last_error_code FROM public.lead_webhook_deliveries WHERE id='d5000000-0000-4000-8000-000000000020'")" == 'canceled|unsubscribed' ]] || exit 1
"${psql_base[@]}" -c "UPDATE public.lead_webhook_deliveries SET available_at=now() WHERE id='d5000000-0000-4000-8000-000000000021'" >/dev/null

# Claim holds destination+delivery locks before management starts; management blocks,
# then the old immutable snapshot remains acknowledgeable and no later claim survives.
"${psql_base[@]}" -At >"$tmp_root/claim-first" <<'SQL' & pids+=("$!")
SET application_name='lead-hook-claim-first';
BEGIN;
SET ROLE service_role;
SET request.jwt.claims='{"role":"service_role"}';
SELECT delivery_id||'|'||claim_token||'|'||configuration_version||'|'||destination_url
FROM public.claim_lead_webhook_deliveries_v1('claim-first-worker',1,60);
RESET ROLE;
DO $$ DECLARE deadline TIMESTAMPTZ:=clock_timestamp()+interval '10 seconds'; BEGIN
 WHILE NOT (SELECT released FROM lead_webhook_concurrency_harness.ordering_barriers WHERE case_name='claim_before_management') LOOP
   IF clock_timestamp()>=deadline THEN RAISE EXCEPTION 'claim-first barrier timeout'; END IF;
   PERFORM pg_sleep(0.05);
 END LOOP;
END $$;
COMMIT;
SQL
wait_for_state lead-hook-claim-first "wait_event='PgSleep'"
"${psql_base[@]}" >/dev/null <<'SQL' & pids+=("$!")
SET application_name='lead-hook-claim-first-management';
UPDATE public.business_webhooks SET url='https://claim-first-changed.example.invalid/hook'
WHERE id='45000000-0000-4000-8000-000000000004';
SQL
wait_for_state lead-hook-claim-first-management "wait_event_type='Lock'"
"${psql_base[@]}" -c "UPDATE lead_webhook_concurrency_harness.ordering_barriers SET released=TRUE WHERE case_name='claim_before_management'" >/dev/null
wait "${pids[0]}" "${pids[1]}"; pids=()
claim_first="$(head -n1 "$tmp_root/claim-first")"
IFS='|' read -r claim_delivery claim_token claim_version claim_url <<<"$claim_first"
[[ "$claim_delivery" == 'd5000000-0000-4000-8000-000000000021' && "$claim_url" == 'https://claim-first.example.invalid/hook' ]] || exit 1
claim_state="$("${psql_base[@]}" -Atc "SELECT d.status||'|'||d.destination_configuration_version||'|'||w.configuration_version FROM public.lead_webhook_deliveries d JOIN public.business_webhooks w ON w.id=d.destination_id WHERE d.id='d5000000-0000-4000-8000-000000000021'")"
IFS='|' read -r claim_status stored_version current_version <<<"$claim_state"
[[ "$claim_status" == processing && "$stored_version" == "$claim_version" && "$current_version" != "$claim_version" ]] || exit 1
"${psql_base[@]}" >/dev/null <<SQL
SET ROLE service_role;
SET request.jwt.claims='{"role":"service_role"}';
DO \$\$ BEGIN
 IF NOT public.complete_lead_webhook_delivery_v1('b5000000-0000-4000-8000-000000000001','$claim_delivery','claim-first-worker','$claim_token') THEN
   RAISE EXCEPTION 'claim-before-management fenced acknowledgement failed';
 END IF;
 IF EXISTS(SELECT 1 FROM public.claim_lead_webhook_deliveries_v1('claim-first-later',1,60)) THEN
   RAISE EXCEPTION 'changed destination admitted a later claim';
 END IF;
END \$\$;
SQL
echo "PASS: durable Lead webhook claims are disjoint and attempt-bounded in $expected_database"
