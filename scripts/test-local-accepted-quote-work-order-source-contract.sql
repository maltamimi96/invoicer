\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE v_def TEXT; v_check RECORD;
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indexrelid=to_regclass('public.work_orders_business_number_uidx')
      AND i.indrelid='public.work_orders'::regclass
      AND i.indisunique AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indnkeyatts=2
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,TRUE)='business_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,TRUE)='number'
  ) THEN
    RAISE EXCEPTION 'business work-order number uniqueness contract absent';
  END IF;
  IF to_regprocedure('public.create_work_order_from_accepted_quote_v1(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'accepted-quote work-order RPC signature absent';
  END IF;
  SELECT pg_catalog.pg_get_functiondef(
    'public.create_work_order_from_accepted_quote_v1(uuid,uuid,uuid)'::regprocedure)
  INTO v_def;
  FOR v_check IN SELECT * FROM (VALUES
    ('security definer','SECURITY[[:space:]]+DEFINER'),
    ('fixed search path','SET[[:space:]]+search_path[[:space:]]+TO[[:space:]]+''pg_catalog''[[:space:]]*,[[:space:]]*''pg_temp'''),
    ('business authority lock','FROM[[:space:]]+public\.businesses[[:space:]]+b[[:space:]]+WHERE[[:space:]]+b\.id[[:space:]]*=[[:space:]]*p_business_id[[:space:]]+FOR[[:space:]]+UPDATE'),
    ('membership authority source','FROM[[:space:]]+public\.business_members[[:space:]]+bm'),
    ('membership authority lock','LIMIT[[:space:]]+1[[:space:]]+FOR[[:space:]]+UPDATE'),
    ('null and transport role rejection','v_role[[:space:]]+IS[[:space:]]+NULL[[:space:]]+OR[[:space:]]+v_role[[:space:]]+NOT[[:space:]]+IN'),
    ('cookie actor binding','auth\.uid\(\)[[:space:]]+IS[[:space:]]+DISTINCT[[:space:]]+FROM[[:space:]]+p_actor_id'),
    ('active membership requirement','bm\.status[[:space:]]*=[[:space:]]*''active'''),
    ('admin/editor membership requirement','bm\.role[[:space:]]+IN[[:space:]]*\([[:space:]]*''admin''[[:space:]]*,[[:space:]]*''editor''[[:space:]]*\)'),
    ('accepted quote requirement','v_quote\.status[[:space:]]*<>[[:space:]]*''accepted'''),
    ('same-customer Lead requirement','l\.customer_id[[:space:]]*=[[:space:]]*v_quote\.customer_id'),
    ('stale counter skip loop','EXIT[[:space:]]+WHEN[[:space:]]+NOT[[:space:]]+EXISTS'),
    ('business-scoped number probe','w\.business_id[[:space:]]*=[[:space:]]*p_business_id[[:space:]]+AND[[:space:]]+w\.number[[:space:]]*=[[:space:]]*v_number'),
    ('counter advance','work_order_next_number[[:space:]]*=[[:space:]]*v_sequence[[:space:]]*\+[[:space:]]*1'),
    ('blank prefix normalization','v_prefix[[:space:]]*:=[[:space:]]*COALESCE[[:space:]]*\([[:space:]]*NULLIF[[:space:]]*\([[:space:]]*pg_catalog\.btrim[[:space:]]*\([[:space:]]*v_prefix[[:space:]]*\)'),
    ('default WO prefix','v_prefix.*''WO'''),
    ('untruncated number width','GREATEST[[:space:]]*\([[:space:]]*4[[:space:]]*,[[:space:]]*pg_catalog\.length[[:space:]]*\([[:space:]]*v_sequence::TEXT[[:space:]]*\)[[:space:]]*\)'),
    ('work-order title','''Work from quote ''[[:space:]]*\|\|[[:space:]]*v_quote\.number'),
    ('line-item array expansion','pg_catalog\.jsonb_array_elements'),
    ('stable item ordinality','WITH[[:space:]]+ORDINALITY'),
    ('stable item order','ORDER[[:space:]]+BY[[:space:]]+e\.ordinality'),
    ('bounded item count','LIMIT[[:space:]]+200'),
    ('scope aggregation','pg_catalog\.string_agg'),
    ('bounded scope length','\)[[:space:]]*,[[:space:]]*8000[[:space:]]*\)'),
    ('safe positive numeric quantity','@\.quantity\.type\(\)[[:space:]]*==[[:space:]]*"number"[[:space:]]*&&[[:space:]]*@\.quantity[[:space:]]*>[[:space:]]*0'),
    ('string item name','jsonb_typeof[[:space:]]*\([[:space:]]*e\.item[[:space:]]*->[[:space:]]*''name''[[:space:]]*\)[[:space:]]*=[[:space:]]*''string'''),
    ('optional string description','jsonb_typeof[[:space:]]*\([[:space:]]*e\.item[[:space:]]*->[[:space:]]*''description''[[:space:]]*\)[[:space:]]*=[[:space:]]*''string'''),
    ('empty-scope quote fallback','''Scope available on accepted quote ''[[:space:]]*\|\|'),
    ('scope destination column','scope_of_work'),
    ('draft work order','''draft'''),
    ('unassigned work order','assigned_to[[:space:]]*,[[:space:]]*assigned_to_email[[:space:]]*,[[:space:]]*assigned_to_profile_id'),
    ('unscheduled work order','scheduled_date[[:space:]]*,[[:space:]]*start_time[[:space:]]*,[[:space:]]*end_time')
  ) AS checks(label,pattern) LOOP
    IF v_def !~ v_check.pattern THEN
      RAISE EXCEPTION 'accepted-quote work-order function contract drift: %',v_check.label;
    END IF;
  END LOOP;
  FOR v_check IN SELECT * FROM (VALUES
    ('side-effect table write','INSERT[[:space:]]+INTO[[:space:]]+public\.(invoices|payments|lifecycle_events|webhook_deliveries|lead_webhook_deliveries)'),
    ('financial/private quote field read','unit_price|tax_rate|discount_amount|discount_value|v_quote\.notes|v_quote\.terms'),
    ('Lead mutation','UPDATE[[:space:]]+public\.leads')
  ) AS checks(label,pattern) LOOP
    IF v_def ~ v_check.pattern THEN
      RAISE EXCEPTION 'accepted-quote work-order forbidden contract drift: %',v_check.label;
    END IF;
  END LOOP;
  IF has_function_privilege('anon',
      'public.create_work_order_from_accepted_quote_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('authenticated',
      'public.create_work_order_from_accepted_quote_v1(uuid,uuid,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role',
      'public.create_work_order_from_accepted_quote_v1(uuid,uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'accepted-quote work-order RPC grants drift';
  END IF;
  IF (
    SELECT pg_catalog.pg_get_function_result(
      'public.create_work_order_from_accepted_quote_v1(uuid,uuid,uuid)'::regprocedure)
  ) <> 'TABLE(quote_id uuid, work_order_id uuid, work_order_number text, lead_id uuid, customer_id uuid, already_created boolean)' THEN
    RAISE EXCEPTION 'accepted-quote work-order result projection drift';
  END IF;
END $$;

ROLLBACK;
\echo 'PASS: accepted-quote work-order source contract'
