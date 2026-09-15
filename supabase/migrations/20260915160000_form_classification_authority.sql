-- Form purpose is a privileged lifecycle classification. Schema shape may
-- inform the owner's decision, but must never silently grant that state.
DROP TRIGGER IF EXISTS public_forms_secure_purpose ON public.public_forms;
DROP TRIGGER IF EXISTS onboarding_forms_secure_purpose ON public.onboarding_forms;

CREATE OR REPLACE FUNCTION public.guard_form_purpose_and_publication()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF ((TG_OP='INSERT' AND NEW.purpose<>'unclassified')
      OR (TG_OP='UPDATE' AND NEW.purpose IS DISTINCT FROM OLD.purpose))
     AND NOT (current_user='postgres' AND current_setting('app.form_classification',TRUE)='on') THEN
    RAISE EXCEPTION 'form purpose must use the owner/admin classification command' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='public_forms' AND NEW.status='published' AND NEW.purpose<>'qualification' THEN
    RAISE EXCEPTION 'only qualification forms may be published anonymously' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='onboarding_forms' AND NEW.status='active' AND NEW.purpose<>'customer_onboarding' THEN
    RAISE EXCEPTION 'active onboarding forms require customer_onboarding purpose' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
