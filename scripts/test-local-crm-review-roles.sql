\set ON_ERROR_STOP on
-- Run against local supabase_db_kirei-local only. All fixtures roll back.
BEGIN;
INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
SELECT ('a7000000-0000-4000-8000-00000000000' || n)::uuid,
  'authenticated','authenticated','crm-review-' || n || '@test.invalid',now(),now()
FROM generate_series(1,5) n;
INSERT INTO public.business_members(business_id,user_id,email,role,status)
SELECT '17d04ecc-994a-42c5-81d1-08e24c9740a8',
  ('a7000000-0000-4000-8000-00000000000' || n)::uuid,
  'crm-review-' || n || '@test.invalid', r, 'active'
FROM (VALUES (1,'admin'),(2,'editor'),(3,'viewer'),(4,'worker')) v(n,r);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
DO $$
DECLARE actor uuid; n integer; blocked boolean;
BEGIN
  -- Known fictional demo owner and temporary admin are allowed.
  FOREACH actor IN ARRAY ARRAY[
    'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb'::uuid,
    'a7000000-0000-4000-8000-000000000001'::uuid
  ] LOOP
    PERFORM set_config('request.jwt.claim.sub', actor::text, true);
    PERFORM * FROM public.read_inbound_reviews_v1('17d04ecc-994a-42c5-81d1-08e24c9740a8');
  END LOOP;
  -- Editor, viewer, worker and outsider must not read the queue.
  FOR n IN 2..5 LOOP
    PERFORM set_config('request.jwt.claim.sub',
      'a7000000-0000-4000-8000-00000000000' || n, true);
    blocked := false;
    BEGIN
      PERFORM * FROM public.read_inbound_reviews_v1('17d04ecc-994a-42c5-81d1-08e24c9740a8');
    EXCEPTION WHEN insufficient_privilege THEN blocked := true;
    END;
    IF NOT blocked THEN RAISE EXCEPTION 'Review read allowed for forbidden actor %', n; END IF;
  END LOOP;
END $$;
RESET ROLE;
ROLLBACK;
\echo 'PASS: inbound review owner/admin-only DB access; all fixtures rolled back'
