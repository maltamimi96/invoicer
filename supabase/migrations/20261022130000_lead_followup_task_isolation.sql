-- Lead follow-up tasks inherit the Lead area's confidentiality boundary.
-- Ordinary (unlinked) task policies remain unchanged.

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
      AND bm.role IN ('admin','editor')
  ) THEN
    RAISE EXCEPTION 'lead follow-up assignee must be the owner or an active admin/editor'
      USING ERRCODE='23514';
  END IF;

  RETURN NEW;
END;
$$;

-- Restrictive policies are ANDed with every permissive policy. This closes
-- direct PostgREST reads/writes without changing access to ordinary tasks.
DROP POLICY IF EXISTS tasks_lead_followup_select_gate ON public.tasks;
CREATE POLICY tasks_lead_followup_select_gate ON public.tasks
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    related_lead_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id=tasks.business_id AND b.user_id=auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active'
        AND bm.role IN ('admin','editor','viewer')
    )
  );

DROP POLICY IF EXISTS tasks_lead_followup_insert_gate ON public.tasks;
CREATE POLICY tasks_lead_followup_insert_gate ON public.tasks
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    related_lead_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id=tasks.business_id AND b.user_id=auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active'
        AND bm.role IN ('admin','editor')
    )
  );

DROP POLICY IF EXISTS tasks_lead_followup_update_gate ON public.tasks;
CREATE POLICY tasks_lead_followup_update_gate ON public.tasks
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (
    related_lead_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id=tasks.business_id AND b.user_id=auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active'
        AND bm.role IN ('admin','editor')
    )
  )
  WITH CHECK (
    related_lead_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id=tasks.business_id AND b.user_id=auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active'
        AND bm.role IN ('admin','editor')
    )
  );

DROP POLICY IF EXISTS tasks_lead_followup_delete_gate ON public.tasks;
CREATE POLICY tasks_lead_followup_delete_gate ON public.tasks
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (
    related_lead_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.businesses b
      WHERE b.id=tasks.business_id AND b.user_id=auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active'
        AND bm.role IN ('admin','editor')
    )
  );

-- The legacy task write policies predate the editor role. Add only the
-- permissions needed for rows which are already Lead follow-ups.
DROP POLICY IF EXISTS tasks_lead_followup_editor_insert ON public.tasks;
CREATE POLICY tasks_lead_followup_editor_insert ON public.tasks
  FOR INSERT TO authenticated
  WITH CHECK (
    related_lead_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active' AND bm.role='editor'
    )
  );

DROP POLICY IF EXISTS tasks_lead_followup_editor_update ON public.tasks;
CREATE POLICY tasks_lead_followup_editor_update ON public.tasks
  FOR UPDATE TO authenticated
  USING (
    related_lead_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active' AND bm.role='editor'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active' AND bm.role='editor'
    )
  );

DROP POLICY IF EXISTS tasks_lead_followup_editor_delete ON public.tasks;
CREATE POLICY tasks_lead_followup_editor_delete ON public.tasks
  FOR DELETE TO authenticated
  USING (
    related_lead_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.business_members bm
      WHERE bm.business_id=tasks.business_id
        AND bm.user_id=auth.uid()
        AND bm.status='active' AND bm.role='editor'
    )
  );

COMMENT ON COLUMN public.tasks.related_lead_id IS
  'Optional Lead provenance. Linked tasks are visible to owner/admin/editor/viewer, writable by owner/admin/editor, and assignable only to owner/admin/editor.';
