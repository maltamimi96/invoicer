\set ON_ERROR_STOP on
BEGIN;

-- Local-only regression fixture. Every write is rolled back.
DO $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM public.leads
    WHERE id='def4b576-2a69-4b0d-9185-afef6946e069'
      AND business_id='17d04ecc-994a-42c5-81d1-08e24c9740a8'
  ) THEN RAISE EXCEPTION 'known local demo Lead is missing'; END IF;
END;
$$;

INSERT INTO auth.users(id,aud,role,email,created_at,updated_at)
VALUES
  ('a1000000-0000-4000-8000-000000000001','authenticated','authenticated','followup-other-owner@test.local',NOW(),NOW()),
  ('a1000000-0000-4000-8000-000000000002','authenticated','authenticated','followup-outsider@test.local',NOW(),NOW());
INSERT INTO public.businesses(id,user_id,name,currency)
VALUES('a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','Follow-up Other Fixture','AUD');
INSERT INTO public.leads(id,business_id,user_id,name,status,source_type)
VALUES('a3000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001',
  'a1000000-0000-4000-8000-000000000001','Other business Lead','new','manual');

DO $$
BEGIN
  BEGIN
    INSERT INTO public.tasks(business_id,title,created_by,related_lead_id,assignee_user_id)
    VALUES('17d04ecc-994a-42c5-81d1-08e24c9740a8','Missing due date must fail',
      'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb','def4b576-2a69-4b0d-9185-afef6946e069',
      'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb');
    RAISE EXCEPTION 'missing due date unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO public.tasks(business_id,title,created_by,related_lead_id,due_date)
    VALUES('17d04ecc-994a-42c5-81d1-08e24c9740a8','Missing assignee must fail',
      'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb','def4b576-2a69-4b0d-9185-afef6946e069',CURRENT_DATE+1);
    RAISE EXCEPTION 'missing assignee unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO public.tasks(business_id,title,created_by,related_lead_id,due_date,assignee_user_id)
    VALUES('17d04ecc-994a-42c5-81d1-08e24c9740a8','Cross-business Lead must fail',
      'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb','a3000000-0000-4000-8000-000000000001',CURRENT_DATE+1,
      'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb');
    RAISE EXCEPTION 'cross-business Lead unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO public.tasks(business_id,title,created_by,related_lead_id,due_date,assignee_user_id)
    VALUES('17d04ecc-994a-42c5-81d1-08e24c9740a8','Outsider assignee must fail',
      'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb','def4b576-2a69-4b0d-9185-afef6946e069',CURRENT_DATE+1,
      'a1000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'outsider assignee unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL; END;
END;
$$;

INSERT INTO public.tasks(id,business_id,title,created_by,related_lead_id,due_date,assignee_user_id)
VALUES('a4000000-0000-4000-8000-000000000001','17d04ecc-994a-42c5-81d1-08e24c9740a8',
  'Valid owner-assigned Lead follow-up','f8c53c65-91e9-4e12-ad0c-b36c17ee26eb',
  'def4b576-2a69-4b0d-9185-afef6946e069',CURRENT_DATE+1,'f8c53c65-91e9-4e12-ad0c-b36c17ee26eb');

DO $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM public.tasks
    WHERE id='a4000000-0000-4000-8000-000000000001'
      AND related_lead_id='def4b576-2a69-4b0d-9185-afef6946e069'
  ) THEN RAISE EXCEPTION 'valid owner follow-up was not stored'; END IF;
END;
$$;

ROLLBACK;
\echo 'PASS: lead follow-up DB invariants (all fixture writes rolled back)'
