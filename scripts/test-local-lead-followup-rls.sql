\set ON_ERROR_STOP on

BEGIN;

-- Prerequisite: 20261022130000_lead_followup_task_isolation.sql is applied.
-- All fixture writes below are rolled back.
INSERT INTO auth.users(id,aud,role,email,encrypted_password,created_at,updated_at)
VALUES
  ('10000000-0000-4000-8000-000000000001','authenticated','authenticated','followup-admin@test.invalid','',now(),now()),
  ('10000000-0000-4000-8000-000000000002','authenticated','authenticated','followup-editor@test.invalid','',now(),now()),
  ('10000000-0000-4000-8000-000000000003','authenticated','authenticated','followup-viewer@test.invalid','',now(),now()),
  ('10000000-0000-4000-8000-000000000004','authenticated','authenticated','followup-worker@test.invalid','',now(),now());

INSERT INTO public.business_members(business_id,user_id,email,role,status)
VALUES
  ('17d04ecc-994a-42c5-81d1-08e24c9740a8','10000000-0000-4000-8000-000000000001','followup-admin@test.invalid','admin','active'),
  ('17d04ecc-994a-42c5-81d1-08e24c9740a8','10000000-0000-4000-8000-000000000002','followup-editor@test.invalid','editor','active'),
  ('17d04ecc-994a-42c5-81d1-08e24c9740a8','10000000-0000-4000-8000-000000000003','followup-viewer@test.invalid','viewer','active'),
  ('17d04ecc-994a-42c5-81d1-08e24c9740a8','10000000-0000-4000-8000-000000000004','followup-worker@test.invalid','worker','active');

INSERT INTO public.tasks(id,business_id,title,status,priority,assignee_user_id,due_date,position,created_by,related_lead_id)
VALUES
  ('20000000-0000-4000-8000-000000000001','17d04ecc-994a-42c5-81d1-08e24c9740a8','RLS linked fixture','todo','normal','f8c53c65-91e9-4e12-ad0c-b36c17ee26eb',current_date + 1,0,'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb','def4b576-2a69-4b0d-9185-afef6946e069'),
  ('20000000-0000-4000-8000-000000000002','17d04ecc-994a-42c5-81d1-08e24c9740a8','RLS ordinary fixture','todo','normal',null,null,0,'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb',null);

-- A worker cannot be assigned confidential Lead follow-up work.
DO $$
BEGIN
  BEGIN
    UPDATE public.tasks SET assignee_user_id='10000000-0000-4000-8000-000000000004'
    WHERE id='20000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'worker assignment unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

SET LOCAL ROLE authenticated;

-- Worker retains the legacy ordinary-task read, but cannot see linked tasks.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.tasks WHERE id='20000000-0000-4000-8000-000000000001') <> 0 THEN
    RAISE EXCEPTION 'worker can read Lead-linked task';
  END IF;
  IF (SELECT count(*) FROM public.tasks WHERE id='20000000-0000-4000-8000-000000000002') <> 1 THEN
    RAISE EXCEPTION 'ordinary task access changed for worker';
  END IF;
END $$;

-- Viewer can read a linked task, but cannot write or unlink it.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
DO $$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.tasks WHERE id='20000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'viewer cannot read Lead-linked task';
  END IF;
  UPDATE public.tasks SET related_lead_id=NULL WHERE id='20000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'viewer bypassed linked-task gate by unlinking'; END IF;
END $$;

-- Editor has the explicit linked-row write policy and may unlink it.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
DO $$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.tasks WHERE id='20000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'editor cannot read Lead-linked task';
  END IF;
  UPDATE public.tasks SET title='Editor updated linked task'
  WHERE id='20000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'editor cannot update linked task'; END IF;
END $$;

-- Admin can read and write linked tasks too.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM public.tasks WHERE id='20000000-0000-4000-8000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'admin cannot read Lead-linked task';
  END IF;
  UPDATE public.tasks SET priority='high'
  WHERE id='20000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'admin cannot update linked task'; END IF;
END $$;

RESET ROLE;
ROLLBACK;
\echo 'PASS: Lead follow-up RLS roles and unlink protection (all changes rolled back)'
