\set ON_ERROR_STOP on
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT no_plan();
-- Replace the two platform services with private fixtures. No network, no secrets.
CREATE TEMP TABLE mock_keyring (name text, decrypted_secret text);
CREATE TEMP TABLE mock_queue (state text, available_at timestamptz, lease_until timestamptz);
CREATE FUNCTION pg_temp.capture(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
RETURNS jsonb LANGUAGE SQL AS $$
 SELECT jsonb_build_object('url',url,'headers',headers,'body',body,'timeout',timeout_milliseconds)
$$;
CREATE TEMP VIEW simulated_wake(request) AS
-- CI: inject field notification scheduler here
SELECT is((SELECT count(*) FROM simulated_wake),0::bigint,'empty queue does not wake sender');
INSERT INTO mock_queue VALUES ('pending',now(),NULL),('receipt',now(),NULL);
SELECT is((SELECT count(*) FROM simulated_wake),0::bigint,'missing credential fails closed');
INSERT INTO mock_keyring VALUES ('field_push_cron_v1',repeat('a',64));
SELECT is((SELECT count(*) FROM simulated_wake),1::bigint,'multiple due items issue only one wake');
SELECT is((SELECT request->>'url' FROM simulated_wake),'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/functions/v1/field-push','fixed project endpoint');
SELECT is((SELECT request->'body' FROM simulated_wake),'{}'::jsonb,'no private data in request body');
SELECT ok((SELECT position(repeat('a',64) IN request::text)=0 FROM simulated_wake),'credential not sent in wake request');
SELECT is((SELECT request->'headers'->>'x-kirei-signature' FROM simulated_wake),
 encode(extensions.hmac('field-push:v1:aaaaaaaaaaaaaaaaaaaa:'||floor(extract(epoch FROM statement_timestamp()))::bigint::text,repeat('a',64),'sha256'),'hex'),
 'timestamp signed for this project');
UPDATE mock_queue SET available_at=now()+interval '1 minute';
INSERT INTO mock_queue VALUES ('unknown',now(),now()-interval '1 hour'),('leased',now(),now()+interval '1 minute');
SELECT is((SELECT count(*) FROM simulated_wake),0::bigint,'deferred receipts and active leases do not wake worker');
UPDATE mock_queue SET lease_until=now()-interval '1 second' WHERE state='leased';
SELECT is((SELECT count(*) FROM simulated_wake),1::bigint,'expired claim wakes worker');
UPDATE mock_queue SET state='sending' WHERE state='leased';
SELECT is((SELECT count(*) FROM simulated_wake),1::bigint,'expired ambiguous sends need recovery');
SELECT * FROM finish();
ROLLBACK;
