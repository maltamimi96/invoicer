#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "usage: $0 --database-url URL --expected-database NAME --confirm-disposable NAME --confirm-restored-backup NAME" >&2
  exit 64
}

database_url=''
expected_database=''
confirm_disposable=''
confirm_restored_backup=''
while (($#)); do
  case "$1" in
    --database-url) database_url="${2-}"; shift 2 ;;
    --expected-database) expected_database="${2-}"; shift 2 ;;
    --confirm-disposable) confirm_disposable="${2-}"; shift 2 ;;
    --confirm-restored-backup) confirm_restored_backup="${2-}"; shift 2 ;;
    *) usage ;;
  esac
done

[[ -n "$database_url" && -n "$expected_database" ]] || usage
[[ "$expected_database" =~ ^kirei_inbound_resolution_test_[a-z0-9_]+$ ]] || {
  echo "refusing database name outside disposable prefix" >&2; exit 65;
}
[[ "$confirm_disposable" == "$expected_database" ]] || {
  echo "explicit disposable confirmation does not match" >&2; exit 65;
}
[[ "$confirm_restored_backup" == "$expected_database" ]] || {
  echo "explicit restored-backup confirmation does not match" >&2; exit 65;
}

psql_base=(psql --no-psqlrc --set=ON_ERROR_STOP=on --dbname="$database_url")
actual_database="$("${psql_base[@]}" --tuples-only --no-align --command='SELECT current_database()')"
server_address="$("${psql_base[@]}" --tuples-only --no-align --command="SELECT COALESCE(inet_server_addr()::text,'local-socket')")"
[[ "$actual_database" == "$expected_database" ]] || {
  echo "resolved database identity does not match expected disposable target" >&2; exit 65;
}
case "$actual_database" in
  postgres|template0|template1|kirei-local|invoicer|supabase) echo "refusing protected/default database" >&2; exit 65 ;;
esac
case "$server_address" in
  127.0.0.1|::1|local-socket) ;;
  *) echo "refusing non-loopback database server" >&2; exit 65 ;;
esac

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"${psql_base[@]}" --file="$script_dir/test-local-inbound-review-resolution-concurrency-setup.sql"

wait_for_release() {
  local case_name="$1"
  "${psql_base[@]}" >/dev/null <<SQL
DO \$\$
BEGIN
  WHILE NOT (SELECT released FROM inbound_resolution_concurrency_harness.barriers WHERE case_name='$case_name') LOOP
    PERFORM pg_sleep(0.02);
  END LOOP;
END \$\$;
SQL
}

register_worker() {
  "${psql_base[@]}" --quiet --command="INSERT INTO inbound_resolution_concurrency_harness.runs(case_name,worker_name) VALUES ('$1','$2')"
}

release_when_ready() {
  local case_name="$1"
  local attempt count
  for attempt in {1..200}; do
    count="$("${psql_base[@]}" --tuples-only --no-align --command="SELECT count(*) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='$case_name'")"
    if [[ "$count" == 2 ]]; then
      "${psql_base[@]}" --quiet --command="UPDATE inbound_resolution_concurrency_harness.barriers SET released=true WHERE case_name='$case_name'"
      return
    fi
    sleep 0.05
  done
  echo "workers did not reach barrier" >&2
  return 1
}

resolution_worker() {
  local case_name="$1" worker_name="$2" review_id="$3" operation_id="$4" email="$5" phone="$6"
  register_worker "$case_name" "$worker_name"
  wait_for_release "$case_name"
  "${psql_base[@]}" >/dev/null <<SQL
UPDATE inbound_resolution_concurrency_harness.runs SET started_at=clock_timestamp()
WHERE case_name='$case_name' AND worker_name='$worker_name';
SET ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
WITH receipt AS (
  SELECT * FROM public.resolve_api_key_inbound_identity_incomplete_v1(
    'ab200000-0000-4000-8000-000000000001',
    'b2000000-0000-4000-8000-000000000001',
    '$review_id','$operation_id','Concurrency identity','$email','$phone'
  )
)
UPDATE inbound_resolution_concurrency_harness.runs r
SET result=(SELECT to_jsonb(receipt) FROM receipt)
WHERE r.case_name='$case_name' AND r.worker_name='$worker_name';
RESET ROLE;
UPDATE inbound_resolution_concurrency_harness.runs SET finished_at=clock_timestamp()
WHERE case_name='$case_name' AND worker_name='$worker_name';
SQL
}

intake_worker() {
  local case_name='resolution_intake' worker_name='canonical_intake'
  register_worker "$case_name" "$worker_name"
  wait_for_release "$case_name"
  "${psql_base[@]}" >/dev/null <<'SQL'
UPDATE inbound_resolution_concurrency_harness.runs SET started_at=clock_timestamp()
WHERE case_name='resolution_intake' AND worker_name='canonical_intake';
SET ROLE service_role;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
WITH receipt AS (
  SELECT * FROM public.record_inbound_enquiry_v1(
    'c2000000-0000-4000-8000-000000000001',
    'b2000000-0000-4000-8000-000000000001',
    'a2000000-0000-4000-8000-000000000001',
    'concurrency-canonical-intake','sales',NULL,
    'Canonical concurrent intake','race-two@test.invalid','+61420000002',
    NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL
  )
)
UPDATE inbound_resolution_concurrency_harness.runs r
SET result=(SELECT to_jsonb(receipt) FROM receipt)
WHERE r.case_name='resolution_intake' AND r.worker_name='canonical_intake';
RESET ROLE;
UPDATE inbound_resolution_concurrency_harness.runs SET finished_at=clock_timestamp()
WHERE case_name='resolution_intake' AND worker_name='canonical_intake';
SQL
}

resolution_worker resolution_resolution resolver_a d2000000-0000-4000-8000-000000000001 12000000-0000-4000-8000-000000000001 race-one@test.invalid +61420000001 &
pid_one=$!
resolution_worker resolution_resolution resolver_b d2000000-0000-4000-8000-000000000001 12000000-0000-4000-8000-000000000002 race-one@test.invalid +61420000001 &
pid_two=$!
release_when_ready resolution_resolution
wait "$pid_one" "$pid_two"

"${psql_base[@]}" >/dev/null <<'SQL'
DO $$
DECLARE lead UUID; account UUID;
BEGIN
  IF (SELECT count(*) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='resolution_resolution' AND result IS NOT NULL) <> 2
     OR (SELECT max(started_at) < min(finished_at) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='resolution_resolution') IS DISTINCT FROM TRUE
     OR (SELECT count(*) FROM public.lifecycle_inbound_review_corrections WHERE business_id='b2000000-0000-4000-8000-000000000001' AND review_id='d2000000-0000-4000-8000-000000000001') <> 1
     OR (SELECT count(*) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='resolution_resolution' AND result->>'replayed'='false') <> 1
     OR (SELECT count(*) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='resolution_resolution' AND result->>'replayed'='true') <> 1 THEN
    RAISE EXCEPTION 'resolution/resolution convergence failed';
  END IF;
  SELECT c.lead_id,c.customer_id INTO lead,account FROM public.lifecycle_inbound_review_corrections c
  WHERE c.business_id='b2000000-0000-4000-8000-000000000001' AND c.review_id='d2000000-0000-4000-8000-000000000001';
  IF (SELECT count(*) FROM public.leads WHERE id=lead AND customer_id=account) <> 1
     OR (SELECT count(*) FROM public.customers WHERE id=account AND lower(email)='race-one@test.invalid') <> 1 THEN
    RAISE EXCEPTION 'resolution/resolution created divergent Lead/account state';
  END IF;
END $$;
SQL

resolution_worker resolution_intake resolver d2000000-0000-4000-8000-000000000002 12000000-0000-4000-8000-000000000003 race-two@test.invalid +61420000002 &
pid_one=$!
intake_worker &
pid_two=$!
release_when_ready resolution_intake
wait "$pid_one" "$pid_two"

"${psql_base[@]}" >/dev/null <<'SQL'
DO $$
DECLARE account_ids UUID[];
BEGIN
  IF (SELECT count(*) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='resolution_intake' AND result IS NOT NULL) <> 2
     OR (SELECT max(started_at) < min(finished_at) FROM inbound_resolution_concurrency_harness.runs WHERE case_name='resolution_intake') IS DISTINCT FROM TRUE
     OR (SELECT count(*) FROM public.lifecycle_inbound_review_corrections WHERE business_id='b2000000-0000-4000-8000-000000000001' AND review_id='d2000000-0000-4000-8000-000000000002') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.lifecycle_inbound_events
       WHERE business_id='b2000000-0000-4000-8000-000000000001'
         AND source_connection_id='c2000000-0000-4000-8000-000000000001'
         AND external_event_id='concurrency-canonical-intake'
         AND outcome='created' AND lead_id IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'resolution/intake commands did not both complete concurrently';
  END IF;
  SELECT array_agg(DISTINCT l.customer_id)
  INTO account_ids
  FROM public.leads l
  WHERE l.business_id='b2000000-0000-4000-8000-000000000001'
    AND lower(l.email)='race-two@test.invalid';
  IF cardinality(account_ids) <> 1
     OR (SELECT count(DISTINCT l.id) FROM public.leads l WHERE l.business_id='b2000000-0000-4000-8000-000000000001' AND lower(l.email)='race-two@test.invalid') <> 2
     OR (SELECT count(*) FROM public.customers c WHERE c.business_id='b2000000-0000-4000-8000-000000000001' AND lower(c.email)='race-two@test.invalid') <> 1 THEN
    RAISE EXCEPTION 'resolution/intake did not converge on one account and two opportunities';
  END IF;
END $$;
SQL

echo "PASS: concurrent resolution operations converged in disposable database $expected_database"
echo "Destroy the disposable database after retaining evidence; this harness intentionally leaves committed synthetic fixtures."
