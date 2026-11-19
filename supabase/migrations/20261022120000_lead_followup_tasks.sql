-- Lead follow-ups are ordinary Tasks with explicit Lead provenance. The
-- database owns the cross-tenant and assignment invariants so cookie actions,
-- MCP/service-role callers, and future adapters cannot bypass them.

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS related_lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS tasks_related_lead_idx
  ON public.tasks(business_id,related_lead_id)
  WHERE related_lead_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validate_lead_followup_task()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
BEGIN
  IF NEW.related_lead_id IS NULL THEN RETURN NEW; END IF;

  IF NEW.due_date IS NULL OR NEW.assignee_user_id IS NULL THEN
    RAISE EXCEPTION 'lead follow-ups require a due date and assignee'
      USING ERRCODE='23514';
  END IF;

  IF NOT EXISTS(
    SELECT 1 FROM public.leads l
    WHERE l.id=NEW.related_lead_id AND l.business_id=NEW.business_id
  ) THEN
    RAISE EXCEPTION 'lead follow-up must reference a lead in the same business'
      USING ERRCODE='23514';
  END IF;

  IF NOT EXISTS(
    SELECT 1 FROM public.businesses b
    WHERE b.id=NEW.business_id AND b.user_id=NEW.assignee_user_id
    UNION ALL
    SELECT 1 FROM public.business_members bm
    WHERE bm.business_id=NEW.business_id
      AND bm.user_id=NEW.assignee_user_id
      AND bm.status='active'
  ) THEN
    RAISE EXCEPTION 'lead follow-up assignee must be the owner or an active business member'
      USING ERRCODE='23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_validate_lead_followup ON public.tasks;
CREATE TRIGGER tasks_validate_lead_followup
  BEFORE INSERT OR UPDATE OF business_id,related_lead_id,due_date,assignee_user_id
  ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.validate_lead_followup_task();

COMMENT ON COLUMN public.tasks.related_lead_id IS
  'Optional Lead provenance. When present, due_date and an active same-business owner/member assignee are mandatory.';
