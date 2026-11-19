\set ON_ERROR_STOP on

-- Local synthetic/demo regression only. Every write rolls back.
BEGIN;

DO $$
DECLARE
  v_locked public.prospects%ROWTYPE;
  v_open public.prospects%ROWTYPE;
  v_actor UUID;
  v_first UUID;
  v_second UUID;
  v_blocked BOOLEAN;
  v_other_business UUID;
BEGIN
  SELECT * INTO v_locked
  FROM public.prospects
  WHERE business_id = '17d04ecc-994a-42c5-81d1-08e24c9740a8'
    AND status = 'converted' AND lead_id IS NOT NULL
  ORDER BY id
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fixture required: a converted, Lead-linked prospect';
  END IF;

  UPDATE public.prospects
  SET title = 'rollback-only contact edit'
  WHERE id = v_locked.id;
  IF NOT EXISTS (
    SELECT 1 FROM public.prospects
    WHERE id = v_locked.id AND title = 'rollback-only contact edit'
  ) THEN
    RAISE EXCEPTION 'contact edit was not persisted inside transaction';
  END IF;

  v_blocked := FALSE;
  BEGIN
    UPDATE public.prospects SET status = 'new' WHERE id = v_locked.id;
  EXCEPTION WHEN check_violation THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'converted status regression was not blocked';
  END IF;

  v_blocked := FALSE;
  BEGIN
    UPDATE public.prospects SET lead_id = NULL WHERE id = v_locked.id;
  EXCEPTION WHEN check_violation THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'converted Lead unlink was not blocked';
  END IF;

  v_blocked := FALSE;
  BEGIN
    DELETE FROM public.leads WHERE id = v_locked.lead_id;
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'converted prospect linked Lead deletion was not blocked';
  END IF;

  SELECT id INTO v_other_business
  FROM public.businesses
  WHERE id <> v_locked.business_id
  ORDER BY id
  LIMIT 1;
  IF FOUND THEN
    v_blocked := FALSE;
    BEGIN
      UPDATE public.leads SET business_id = v_other_business WHERE id = v_locked.lead_id;
    EXCEPTION WHEN foreign_key_violation THEN
      v_blocked := TRUE;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'moving a linked Lead across businesses was not blocked';
    END IF;
  END IF;

  SELECT * INTO v_open
  FROM public.prospects
  WHERE business_id = v_locked.business_id
    AND lead_id IS NULL
    AND status <> 'converted'
  ORDER BY id
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fixture required: an unconverted prospect in the same business';
  END IF;

  v_blocked := FALSE;
  BEGIN
    UPDATE public.prospects SET status = 'converted' WHERE id = v_open.id;
  EXCEPTION WHEN check_violation THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'manual converted status without Lead was not blocked';
  END IF;

  SELECT user_id INTO STRICT v_actor
  FROM public.businesses
  WHERE id = v_locked.business_id;
  SELECT x.lead_id INTO STRICT v_first
  FROM public.promote_prospect_to_lead(
    v_open.business_id,
    v_open.id,
    v_actor,
    'rollback-fresh-promotion:' || v_open.id,
    NULL
  ) x;
  SELECT x.lead_id INTO STRICT v_second
  FROM public.promote_prospect_to_lead(
    v_open.business_id,
    v_open.id,
    v_actor,
    'rollback-fresh-promotion:' || v_open.id,
    NULL
  ) x;
  IF v_first IS NULL OR v_second IS DISTINCT FROM v_first THEN
    RAISE EXCEPTION 'promotion was not idempotent';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.prospects
    WHERE id = v_open.id AND status = 'converted' AND lead_id = v_first
  ) THEN
    RAISE EXCEPTION 'fresh promotion did not atomically link and convert';
  END IF;
  IF (
    SELECT count(*) FROM public.lifecycle_events
    WHERE business_id = v_open.business_id
      AND event_type = 'prospect_promoted'
      AND prospect_id = v_open.id
  ) <> 1 THEN
    RAISE EXCEPTION 'fresh promotion did not retain exactly one conversion event';
  END IF;
END;
$$;

ROLLBACK;
