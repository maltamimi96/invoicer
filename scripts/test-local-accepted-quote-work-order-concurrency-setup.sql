\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database() !~ '^kirei_quote_job_test_[a-z0-9]{12}$' THEN
  RAISE EXCEPTION 'refusing non-disposable quote-job clone';
 END IF;
 IF to_regnamespace('quote_job_concurrency_harness') IS NOT NULL THEN
  RAISE EXCEPTION 'quote-job concurrency harness already exists';
 END IF;
END $$;

CREATE SCHEMA quote_job_concurrency_harness;
CREATE TABLE quote_job_concurrency_harness.barrier(
 name TEXT PRIMARY KEY,released BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE quote_job_concurrency_harness.results(
 caller TEXT PRIMARY KEY,quote_id UUID,work_order_id UUID,work_order_number TEXT,
 lead_id UUID,customer_id UUID,already_created BOOLEAN
);
CREATE TABLE quote_job_concurrency_harness.auth_results(
 case_name TEXT PRIMARY KEY,allowed BOOLEAN NOT NULL,sqlstate TEXT
);
INSERT INTO quote_job_concurrency_harness.barrier(name) VALUES
('release-first'),('release-authorized-create'),('release-revoke-first'),('release-cross-rpc');
GRANT USAGE ON SCHEMA quote_job_concurrency_harness TO authenticated,service_role;
GRANT SELECT ON quote_job_concurrency_harness.barrier TO authenticated,service_role;
GRANT INSERT ON quote_job_concurrency_harness.results TO authenticated,service_role;
GRANT INSERT ON quote_job_concurrency_harness.auth_results TO authenticated;

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at) VALUES
('a6200000-0000-4000-8000-000000000001','authenticated','authenticated','quote-job-race@test.invalid',now(),now()),
('a6200000-0000-4000-8000-000000000002','authenticated','authenticated','quote-job-editor-a@test.invalid',now(),now()),
('a6200000-0000-4000-8000-000000000003','authenticated','authenticated','quote-job-editor-b@test.invalid',now(),now()),
('a6200000-0000-4000-8000-000000000004','authenticated','authenticated','quote-job-legacy@test.invalid',now(),now());
INSERT INTO public.businesses(id,user_id,name,currency,work_order_prefix,work_order_next_number)
VALUES
('b6200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','Quote job race','AUD','WO',10000),
('b6200000-0000-4000-8000-000000000002','a6200000-0000-4000-8000-000000000004','Quote job legacy race','AUD','LX',500);
INSERT INTO public.business_members(id,business_id,user_id,email,role,status,added_by) VALUES
('16200000-0000-4000-8000-000000000002','b6200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000002','quote-job-editor-a@test.invalid','editor','active','a6200000-0000-4000-8000-000000000001'),
('16200000-0000-4000-8000-000000000003','b6200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000003','quote-job-editor-b@test.invalid','editor','active','a6200000-0000-4000-8000-000000000001');
SELECT pg_catalog.set_config('app.lifecycle_account_writer','on',true);
INSERT INTO public.customers(id,user_id,business_id,name)
VALUES
('c6200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','Race customer'),
('c6200000-0000-4000-8000-000000000002','a6200000-0000-4000-8000-000000000004','b6200000-0000-4000-8000-000000000002','Legacy race customer');
SELECT pg_catalog.set_config('app.lifecycle_account_writer','',true);
INSERT INTO public.leads(id,business_id,user_id,name,status,source,source_type,customer_id)
VALUES('d6200000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','Race Lead','awaiting_payment','manual','manual','c6200000-0000-4000-8000-000000000001');
INSERT INTO public.quotes(id,user_id,business_id,number,status,customer_id,lead_id,issue_date,expiry_date,property_address)
VALUES
('06200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','Q-RACE','sent','c6200000-0000-4000-8000-000000000001','d6200000-0000-4000-8000-000000000001',current_date,current_date+7,'20 Race St'),
('06200000-0000-4000-8000-000000000002','a6200000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','Q-AUTH-A','sent','c6200000-0000-4000-8000-000000000001','d6200000-0000-4000-8000-000000000001',current_date,current_date+7,'21 Race St'),
('06200000-0000-4000-8000-000000000003','a6200000-0000-4000-8000-000000000001','b6200000-0000-4000-8000-000000000001','Q-AUTH-B','sent','c6200000-0000-4000-8000-000000000001','d6200000-0000-4000-8000-000000000001',current_date,current_date+7,'22 Race St'),
('06200000-0000-4000-8000-000000000004','a6200000-0000-4000-8000-000000000004','b6200000-0000-4000-8000-000000000002','Q-LEGACY','sent','c6200000-0000-4000-8000-000000000002',NULL,current_date,current_date+7,'23 Race St');
SELECT pg_catalog.set_config('app.quote_acceptance','on',true);
UPDATE public.quotes SET status='accepted' WHERE id IN(
 '06200000-0000-4000-8000-000000000001','06200000-0000-4000-8000-000000000002',
 '06200000-0000-4000-8000-000000000003','06200000-0000-4000-8000-000000000004'
);
SELECT pg_catalog.set_config('app.quote_acceptance','',true);
COMMIT;
