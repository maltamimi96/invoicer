-- Schedule this SELECT only after provider and worker activation. Bind the
-- project reference at release time. No reusable secret enters the HTTP queue.
WITH wake AS (
  SELECT floor(extract(epoch FROM statement_timestamp()))::bigint::text AS stamp
  WHERE EXISTS (
    SELECT 1 FROM public.field_push_outbox
    WHERE (state IN ('pending','receipt') AND available_at <= now())
       OR (state IN ('leased','sending') AND lease_until < now())
  )
)
SELECT net.http_post(
  url := 'https://__PROJECT_REF__.supabase.co/functions/v1/field-push',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-kirei-time', wake.stamp,
    'x-kirei-signature', encode(extensions.hmac('field-push:v1:__PROJECT_REF__:' || wake.stamp,
      keyring.decrypted_secret, 'sha256'), 'hex')
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 90000
)
FROM wake CROSS JOIN vault.decrypted_secrets AS keyring
WHERE keyring.name = 'field_push_cron_v1' AND keyring.decrypted_secret ~ '^[0-9a-f]{64}$';
