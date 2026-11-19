-- Conversion is a durable relationship, not an editable pipeline label.
-- Contact fields remain editable; status/Lead provenance cannot regress.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.prospects WHERE status='converted' AND lead_id IS NULL) THEN
    RAISE EXCEPTION 'cannot enforce prospect conversion invariant: converted prospect without Lead';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.prospects p
    JOIN public.leads l ON l.id=p.lead_id
    WHERE p.lead_id IS NOT NULL AND l.business_id<>p.business_id
  ) THEN
    RAISE EXCEPTION 'cannot enforce prospect conversion invariant: cross-business Lead link';
  END IF;
END;
$$;

-- A Lead link is authoritative even if an earlier UI edit regressed the label.
UPDATE public.prospects SET status='converted'
WHERE lead_id IS NOT NULL AND status<>'converted';

-- Preserve tenant equality when either side changes, not only when a prospect
-- row is updated. The former single-column FK allowed a linked Lead itself to
-- move to another business without firing the prospect trigger.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.leads'::regclass
      AND conname='leads_id_business_id_key'
  ) THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_id_business_id_key UNIQUE (id,business_id);
  END IF;
END;
$$;

ALTER TABLE public.prospects DROP CONSTRAINT IF EXISTS prospects_lead_id_fkey;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.prospects'::regclass
      AND conname='prospects_lead_business_fkey'
  ) THEN
    ALTER TABLE public.prospects
      ADD CONSTRAINT prospects_lead_business_fkey
      FOREIGN KEY (lead_id,business_id)
      REFERENCES public.leads(id,business_id)
      ON UPDATE RESTRICT ON DELETE RESTRICT;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_prospect_conversion_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=public,pg_temp
AS $$
BEGIN
  IF NEW.status = 'converted' AND NEW.lead_id IS NULL THEN
    RAISE EXCEPTION 'converted prospect requires a Lead link' USING ERRCODE='23514';
  END IF;

  IF NEW.lead_id IS NOT NULL THEN
    IF NEW.status <> 'converted' THEN
      RAISE EXCEPTION 'Lead-linked prospect must remain converted' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id=NEW.lead_id AND l.business_id=NEW.business_id
    ) THEN
      RAISE EXCEPTION 'prospect Lead must belong to the same business' USING ERRCODE='23514';
    END IF;
  END IF;

  IF TG_OP='UPDATE' AND (OLD.status='converted' OR OLD.lead_id IS NOT NULL) THEN
    IF NEW.status <> 'converted' OR NEW.lead_id IS DISTINCT FROM OLD.lead_id THEN
      RAISE EXCEPTION 'prospect conversion cannot be changed or unlinked' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prospects_conversion_invariants ON public.prospects;
CREATE TRIGGER prospects_conversion_invariants
  BEFORE INSERT OR UPDATE OF business_id,status,lead_id ON public.prospects
  FOR EACH ROW EXECUTE FUNCTION public.guard_prospect_conversion_invariants();

COMMENT ON FUNCTION public.guard_prospect_conversion_invariants() IS
  'Requires same-business Lead provenance for converted prospects and prevents regression or unlinking after conversion.';
