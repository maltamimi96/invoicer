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
[[ "$expected_database" =~ ^kirei_quote_job_test_[a-z0-9]{12}$ ]] || exit 65
[[ "$expected_container_id" =~ ^[0-9a-f]{64}$ ]] || exit 65
[[ "$confirm_disposable" == "$expected_database" && "$confirm_restored_backup" == "$expected_database" ]] || exit 65
docker_bin='/Applications/Docker.app/Contents/Resources/bin/docker'
docker_socket='unix:///Users/altamimi/.docker/run/docker.sock'
container='supabase_db_kirei-local'
[[ -x "$docker_bin" && -S /Users/altamimi/.docker/run/docker.sock ]] || exit 69
unset DOCKER_HOST DOCKER_CONTEXT DATABASE_URL PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD
identity="$("$docker_bin" --host "$docker_socket" inspect --format '{{.Id}}|{{.Name}}|{{index .Config.Labels "com.supabase.cli.project"}}' "$container")"
[[ "$identity" == "${expected_container_id}|/${container}|kirei-local" ]] || exit 65
psql_base=("$docker_bin" --host "$docker_socket" exec -i "$container" env
 'PGOPTIONS=-c statement_timeout=30000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=30000'
 psql --quiet --no-psqlrc --no-password --set=ON_ERROR_STOP=on
 -h /var/run/postgresql -p 5432 -U postgres -d "$expected_database")
[[ "$("${psql_base[@]}" -Atc 'SELECT current_database()')" == "$expected_database" ]] || exit 65
[[ "$("${psql_base[@]}" -Atc "SELECT COALESCE(inet_server_addr()::text,'local-socket')")" == 'local-socket' ]] || exit 65
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"${psql_base[@]}" < "$script_dir/test-local-accepted-quote-work-order-concurrency-setup.sql"
tmp_root="$(mktemp -d "${TMPDIR:-/tmp}/quote-job-race.XXXXXX")"; pids=()
cleanup(){ local p; for p in "${pids[@]-}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$tmp_root"; }
trap cleanup EXIT INT TERM

"${psql_base[@]}" >"$tmp_root/first" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-first';
BEGIN;
SET ROLE authenticated;
SET request.jwt.claims='{"role":"authenticated","sub":"a6200000-0000-4000-8000-000000000001"}';
INSERT INTO quote_job_concurrency_harness.results
SELECT 'first',x.* FROM public.create_work_order_from_accepted_quote_v1(
 'b6200000-0000-4000-8000-000000000001','06200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001') x;
DO $$ DECLARE deadline TIMESTAMPTZ:=clock_timestamp()+interval '10 seconds'; BEGIN
 WHILE NOT (SELECT released FROM quote_job_concurrency_harness.barrier WHERE name='release-first') LOOP
  IF clock_timestamp()>=deadline THEN RAISE EXCEPTION 'first-session barrier timeout'; END IF;
  PERFORM pg_sleep(0.05);
 END LOOP;
END $$;
COMMIT;
SQL

for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-first' AND wait_event='PgSleep'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'first-session barrier not reached' >&2; exit 1; }

"${psql_base[@]}" >"$tmp_root/second" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-second';
BEGIN;
SET ROLE service_role;
SET request.jwt.claims='{"role":"service_role"}';
INSERT INTO quote_job_concurrency_harness.results
SELECT 'second',x.* FROM public.create_work_order_from_accepted_quote_v1(
 'b6200000-0000-4000-8000-000000000001','06200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001') x;
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-second' AND wait_event_type='Lock'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'second session did not block on command allocation lock' >&2; exit 1; }
"${psql_base[@]}" -c "UPDATE quote_job_concurrency_harness.barrier SET released=TRUE WHERE name='release-first'" >/dev/null
wait "${pids[0]}"
wait "${pids[1]}"
pids=()

"${psql_base[@]}" >/dev/null <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM quote_job_concurrency_harness.results)<>2
    OR (SELECT count(DISTINCT work_order_id) FROM quote_job_concurrency_harness.results)<>1
    OR (SELECT count(*) FROM quote_job_concurrency_harness.results WHERE already_created)<>1
    OR (SELECT count(*) FROM quote_job_concurrency_harness.results WHERE NOT already_created)<>1
    OR (SELECT min(work_order_number) FROM quote_job_concurrency_harness.results)<>'WO-10000'
    OR (SELECT count(*) FROM public.work_orders WHERE business_id='b6200000-0000-4000-8000-000000000001')<>1
    OR (SELECT work_order_next_number FROM public.businesses WHERE id='b6200000-0000-4000-8000-000000000001')<>10001
    OR (SELECT work_order_id FROM public.quotes WHERE id='06200000-0000-4000-8000-000000000001') IS DISTINCT FROM
       (SELECT min(work_order_id::text)::uuid FROM quote_job_concurrency_harness.results)
    OR (SELECT status FROM public.leads WHERE id='d6200000-0000-4000-8000-000000000001')<>'awaiting_payment'
    OR EXISTS(SELECT 1 FROM public.invoices WHERE business_id='b6200000-0000-4000-8000-000000000001')
    OR EXISTS(SELECT 1 FROM public.payments WHERE business_id='b6200000-0000-4000-8000-000000000001') THEN
  RAISE EXCEPTION 'accepted-quote work-order concurrency invariant failed';
 END IF;
END $$;
SQL
echo "PASS: accepted quote created one linked work order and consumed one number in $expected_database"

# Authorization-before-revocation: a creator that locked and validated the
# active membership first completes, then the queued revocation commits.
"${psql_base[@]}" >"$tmp_root/auth-create-first" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-auth-create-first';
BEGIN;
SET ROLE authenticated;
SET request.jwt.claims='{"role":"authenticated","sub":"a6200000-0000-4000-8000-000000000002"}';
INSERT INTO quote_job_concurrency_harness.results
SELECT 'auth-create-first',x.* FROM public.create_work_order_from_accepted_quote_v1(
 'b6200000-0000-4000-8000-000000000001','06200000-0000-4000-8000-000000000002','a6200000-0000-4000-8000-000000000002') x;
DO $$ DECLARE deadline TIMESTAMPTZ:=clock_timestamp()+interval '10 seconds'; BEGIN
 WHILE NOT (SELECT released FROM quote_job_concurrency_harness.barrier WHERE name='release-authorized-create') LOOP
  IF clock_timestamp()>=deadline THEN RAISE EXCEPTION 'authorized-create barrier timeout'; END IF;
  PERFORM pg_sleep(0.05);
 END LOOP;
END $$;
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-auth-create-first' AND wait_event='PgSleep'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'authorized creator did not reach barrier' >&2; exit 1; }
"${psql_base[@]}" >"$tmp_root/auth-revoke-after" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-auth-revoke-after';
BEGIN;
UPDATE public.business_members SET status='pending'
WHERE id='16200000-0000-4000-8000-000000000002';
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-auth-revoke-after' AND wait_event_type='Lock'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'membership revocation did not serialize after authorized create' >&2; exit 1; }
"${psql_base[@]}" -c "UPDATE quote_job_concurrency_harness.barrier SET released=TRUE WHERE name='release-authorized-create'" >/dev/null
wait "${pids[0]}"
wait "${pids[1]}"
pids=()
"${psql_base[@]}" -Atc "SELECT CASE WHEN
 (SELECT status FROM public.business_members WHERE id='16200000-0000-4000-8000-000000000002')='pending'
 AND (SELECT work_order_id FROM public.quotes WHERE id='06200000-0000-4000-8000-000000000002') IS NOT NULL
 AND EXISTS(SELECT 1 FROM quote_job_concurrency_harness.results WHERE caller='auth-create-first' AND NOT already_created)
 THEN 'ok' ELSE 'bad' END" | grep -qx ok

# Revocation-before-authorization: the creator waits on the locked membership,
# rechecks it after commit, and must return 42501 with no quote/job write.
"${psql_base[@]}" >"$tmp_root/auth-revoke-first" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-auth-revoke-first';
BEGIN;
UPDATE public.business_members SET status='pending'
WHERE id='16200000-0000-4000-8000-000000000003';
DO $$ DECLARE deadline TIMESTAMPTZ:=clock_timestamp()+interval '10 seconds'; BEGIN
 WHILE NOT (SELECT released FROM quote_job_concurrency_harness.barrier WHERE name='release-revoke-first') LOOP
  IF clock_timestamp()>=deadline THEN RAISE EXCEPTION 'revoke-first barrier timeout'; END IF;
  PERFORM pg_sleep(0.05);
 END LOOP;
END $$;
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-auth-revoke-first' AND wait_event='PgSleep'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'revoke-first session did not reach barrier' >&2; exit 1; }
"${psql_base[@]}" >"$tmp_root/auth-create-after" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-auth-create-after';
BEGIN;
SET ROLE authenticated;
SET request.jwt.claims='{"role":"authenticated","sub":"a6200000-0000-4000-8000-000000000003"}';
DO $$ BEGIN
 BEGIN
  PERFORM * FROM public.create_work_order_from_accepted_quote_v1(
   'b6200000-0000-4000-8000-000000000001','06200000-0000-4000-8000-000000000003','a6200000-0000-4000-8000-000000000003');
  INSERT INTO quote_job_concurrency_harness.auth_results VALUES('revoke-first',TRUE,NULL);
 EXCEPTION WHEN OTHERS THEN
  INSERT INTO quote_job_concurrency_harness.auth_results VALUES('revoke-first',FALSE,SQLSTATE);
 END;
END $$;
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-auth-create-after' AND wait_event_type='Lock'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'post-revocation creator did not wait on authority row' >&2; exit 1; }
"${psql_base[@]}" -c "UPDATE quote_job_concurrency_harness.barrier SET released=TRUE WHERE name='release-revoke-first'" >/dev/null
wait "${pids[0]}"
wait "${pids[1]}"
pids=()
"${psql_base[@]}" -Atc "SELECT CASE WHEN
 (SELECT allowed IS FALSE AND sqlstate='42501' FROM quote_job_concurrency_harness.auth_results WHERE case_name='revoke-first')
 AND (SELECT work_order_id FROM public.quotes WHERE id='06200000-0000-4000-8000-000000000003') IS NULL
 AND (SELECT count(*) FROM public.work_orders WHERE business_id='b6200000-0000-4000-8000-000000000001')=2
 AND (SELECT work_order_next_number FROM public.businesses WHERE id='b6200000-0000-4000-8000-000000000001')=10002
 THEN 'ok' ELSE 'bad' END" | grep -qx ok

# Cross-path allocator race. The legacy path caches 500, then performs its
# absolute counter update and insert after the RPC has reserved LX-0500. The
# database uniqueness invariant rejects the stale legacy insert with 23505.
legacy_number="$("${psql_base[@]}" -Atc "SELECT work_order_next_number FROM public.businesses WHERE id='b6200000-0000-4000-8000-000000000002'")"
[[ "$legacy_number" == 500 ]] || { echo 'legacy allocator fixture counter drift' >&2; exit 1; }
"${psql_base[@]}" >"$tmp_root/cross-rpc" 2>&1 <<'SQL' & pids+=("$!")
SET application_name='quote-job-cross-rpc';
BEGIN;
SET ROLE service_role;
SET request.jwt.claims='{"role":"service_role"}';
INSERT INTO quote_job_concurrency_harness.results
SELECT 'cross-rpc',x.* FROM public.create_work_order_from_accepted_quote_v1(
 'b6200000-0000-4000-8000-000000000002','06200000-0000-4000-8000-000000000004','a6200000-0000-4000-8000-000000000004') x;
DO $$ DECLARE deadline TIMESTAMPTZ:=clock_timestamp()+interval '10 seconds'; BEGIN
 WHILE NOT (SELECT released FROM quote_job_concurrency_harness.barrier WHERE name='release-cross-rpc') LOOP
  IF clock_timestamp()>=deadline THEN RAISE EXCEPTION 'cross-rpc barrier timeout'; END IF;
  PERFORM pg_sleep(0.05);
 END LOOP;
END $$;
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-cross-rpc' AND wait_event='PgSleep'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'RPC allocator did not reach barrier' >&2; exit 1; }
"${psql_base[@]}" >"$tmp_root/cross-legacy.out" 2>"$tmp_root/cross-legacy.err" <<'SQL' & pids+=("$!")
\set VERBOSITY verbose
SET application_name='quote-job-cross-legacy';
BEGIN;
UPDATE public.businesses SET work_order_next_number=501
WHERE id='b6200000-0000-4000-8000-000000000002';
INSERT INTO public.work_orders(business_id,user_id,number,title,customer_id,status,photos)
VALUES('b6200000-0000-4000-8000-000000000002','a6200000-0000-4000-8000-000000000004',
 'LX-0500','Legacy allocator collision','c6200000-0000-4000-8000-000000000002','draft','[]');
COMMIT;
SQL
for _ in {1..100}; do
 state="$("${psql_base[@]}" -Atc "SELECT count(*) FROM pg_catalog.pg_stat_activity WHERE application_name='quote-job-cross-legacy' AND wait_event_type='Lock'")"
 [[ "$state" == 1 ]] && break
 /bin/sleep 0.05
done
[[ "${state:-0}" == 1 ]] || { echo 'legacy allocator did not wait on business allocation lock' >&2; exit 1; }
"${psql_base[@]}" -c "UPDATE quote_job_concurrency_harness.barrier SET released=TRUE WHERE name='release-cross-rpc'" >/dev/null
wait "${pids[0]}"
set +e
wait "${pids[1]}"; legacy_status=$?
set -e
pids=()
[[ "$legacy_status" -ne 0 ]] || { echo 'stale legacy allocator unexpectedly committed' >&2; exit 1; }
grep -q '23505' "$tmp_root/cross-legacy.err" || { echo 'legacy allocator failed without expected unique violation' >&2; exit 1; }
"${psql_base[@]}" -Atc "SELECT CASE WHEN
 (SELECT count(*) FROM public.work_orders WHERE business_id='b6200000-0000-4000-8000-000000000002' AND number='LX-0500')=1
 AND (SELECT work_order_next_number FROM public.businesses WHERE id='b6200000-0000-4000-8000-000000000002')=501
 AND (SELECT work_order_id FROM public.quotes WHERE id='06200000-0000-4000-8000-000000000004')=
     (SELECT work_order_id FROM quote_job_concurrency_harness.results WHERE caller='cross-rpc')
 THEN 'ok' ELSE 'bad' END" | grep -qx ok
echo "PASS: authorization revocation serialized and shared allocator uniqueness rejected one stale legacy insert in $expected_database"
