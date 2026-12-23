-- Additive RPC only; no existing rows, grants or triggers changed.
CREATE FUNCTION public.field_dispatch(p_business_id uuid,p_job_id uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid(); v_owner uuid; v_role text; w public.work_orders; t public.tasks;
 v_version timestamptz; v_ids uuid[]; v_primary public.member_profiles; v_address text; v_date date;
 v_status text; v_task uuid; v_done boolean; v_crew jsonb:='[]';
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR v_actor IS NULL THEN RAISE EXCEPTION 'Dispatch access denied' USING ERRCODE='42501'; END IF;
 SELECT user_id INTO v_owner FROM public.businesses WHERE id=p_business_id FOR SHARE;
 IF v_owner=v_actor THEN v_role:='owner'; ELSE
 SELECT role INTO v_role FROM public.business_members WHERE business_id=p_business_id AND user_id=v_actor AND status='active' ORDER BY id LIMIT 1 FOR SHARE;
 END IF;
 IF v_role IS NULL OR NOT coalesce(public.field_access(p_business_id,'job',p_job_id,v_actor),false) THEN RAISE EXCEPTION 'Dispatch access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO w FROM public.work_orders WHERE business_id=p_business_id AND id=p_job_id FOR UPDATE;
 IF NOT FOUND OR NOT coalesce(public.field_access(p_business_id,'job',p_job_id,v_actor),false) THEN RAISE EXCEPTION 'Dispatch access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_action IS NULL OR p_action NOT IN ('load','save','status','task') THEN RAISE EXCEPTION 'Invalid dispatch request' USING ERRCODE='22023'; END IF;
 IF p_action='load' THEN
 IF p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid dispatch request' USING ERRCODE='22023'; END IF;
 IF v_role IN ('owner','admin') THEN
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',mp.id,'name',mp.name,'assigned',coalesce(mp.id=w.assigned_to_profile_id,false) OR EXISTS(SELECT 1 FROM public.work_order_assignments a WHERE a.business_id=p_business_id AND a.work_order_id=p_job_id AND a.member_profile_id=mp.id)) ORDER BY mp.name,mp.id),'[]') INTO v_crew
 FROM public.member_profiles mp WHERE mp.business_id=p_business_id AND mp.is_active AND public.staff_chat_member(p_business_id,mp.user_id,true);
 END IF;
 RETURN jsonb_build_object('updated_at',w.updated_at,'crew',v_crew,'status',w.status,'scheduled_date',w.scheduled_date,'property_address',w.property_address);
 END IF;
 IF NOT coalesce(public.field_access(p_business_id,'job',p_job_id,v_actor,true),false) OR v_role NOT IN ('owner','admin','worker') THEN RAISE EXCEPTION 'Dispatch access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_payload->'updated_at') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid version' USING ERRCODE='22023'; END IF;
 BEGIN v_version:=(p_payload->>'updated_at')::timestamptz; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'Invalid version' USING ERRCODE='22023'; END;
 IF NOT isfinite(v_version) THEN RAISE EXCEPTION 'Invalid version' USING ERRCODE='22023'; END IF;
 -- A version mismatch requires a fresh read. Retrying the same transaction cannot resolve it.
 IF p_action='task' THEN
 IF (p_payload-'id'-'updated_at'-'done')<>'{}'::jsonb OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(p_payload->'done') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid task request' USING ERRCODE='22023'; END IF;
 BEGIN v_task:=(p_payload->>'id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid task request' USING ERRCODE='22023'; END;
 v_done:=(p_payload->>'done')::boolean;
 SELECT * INTO t FROM public.tasks WHERE id=v_task AND business_id=p_business_id AND related_work_order_id=p_job_id FOR UPDATE;
 IF NOT FOUND OR (v_role='worker' AND (t.assignee_user_id IS DISTINCT FROM v_actor OR to_jsonb(t)->>'related_lead_id' IS NOT NULL)) THEN RAISE EXCEPTION 'Task access denied' USING ERRCODE='42501'; END IF;
 IF t.updated_at IS DISTINCT FROM v_version THEN RAISE EXCEPTION 'Stale task version' USING ERRCODE='PT409'; END IF;
 UPDATE public.tasks SET status=CASE WHEN v_done THEN 'done' ELSE 'todo' END,completed_at=CASE WHEN v_done THEN now() ELSE NULL END WHERE id=v_task AND business_id=p_business_id;
 RETURN 'true'::jsonb;
 END IF;
 IF w.updated_at IS DISTINCT FROM v_version THEN RAISE EXCEPTION 'Stale job version' USING ERRCODE='PT409'; END IF;
 IF p_action='save' THEN
 IF v_role NOT IN ('owner','admin') THEN RAISE EXCEPTION 'Dispatch access denied' USING ERRCODE='42501'; END IF;
 IF (p_payload-'updated_at'-'scheduled_date'-'property_address'-'profile_ids')<>'{}'::jsonb OR NOT(p_payload ?& ARRAY['scheduled_date','property_address','profile_ids']) OR jsonb_typeof(p_payload->'profile_ids') IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_payload->'scheduled_date') NOT IN ('string','null') OR jsonb_typeof(p_payload->'property_address') NOT IN ('string','null') THEN RAISE EXCEPTION 'Invalid dispatch request' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_payload->'profile_ids')>50 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'profile_ids') x WHERE jsonb_typeof(x)<>'string') THEN RAISE EXCEPTION 'Invalid crew' USING ERRCODE='22023'; END IF;
 BEGIN SELECT coalesce(array_agg(value::uuid ORDER BY value),'{}') INTO v_ids FROM jsonb_array_elements_text(p_payload->'profile_ids'); EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid crew' USING ERRCODE='22023'; END;
 IF cardinality(v_ids)<>(SELECT count(DISTINCT x) FROM unnest(v_ids) x) THEN RAISE EXCEPTION 'Invalid crew' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.member_profiles mp WHERE mp.business_id=p_business_id AND mp.id=ANY(v_ids) ORDER BY mp.id FOR SHARE;
 IF cardinality(v_ids)<>(SELECT count(*) FROM public.member_profiles mp WHERE mp.business_id=p_business_id AND mp.id=ANY(v_ids) AND mp.is_active AND public.staff_chat_member(p_business_id,mp.user_id,true)) THEN RAISE EXCEPTION 'Invalid crew' USING ERRCODE='22023'; END IF;
 v_address:=nullif(btrim(p_payload->>'property_address'),'');
 IF char_length(v_address)>500 THEN RAISE EXCEPTION 'Invalid address' USING ERRCODE='22023'; END IF;
 IF p_payload->>'scheduled_date' IS NOT NULL AND (p_payload->>'scheduled_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Invalid schedule' USING ERRCODE='22023'; END IF;
 BEGIN v_date:=(p_payload->>'scheduled_date')::date; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'Invalid schedule' USING ERRCODE='22023'; END;
 IF w.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'Job is closed' USING ERRCODE='22023'; END IF;
 IF (cardinality(v_ids)>0 OR w.status<>'draft') AND (cardinality(v_ids)=0 OR v_address IS NULL OR v_date IS NULL) THEN RAISE EXCEPTION 'Crew, address and schedule required' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_primary FROM public.member_profiles WHERE id=v_ids[1] AND business_id=p_business_id;
 DELETE FROM public.work_order_assignments WHERE business_id=p_business_id AND work_order_id=p_job_id;
 INSERT INTO public.work_order_assignments(business_id,work_order_id,member_profile_id,assigned_by) SELECT p_business_id,p_job_id,unnest(v_ids),v_actor;
 UPDATE public.work_orders SET property_address=v_address,site_id=CASE WHEN property_address IS NOT DISTINCT FROM v_address THEN site_id ELSE NULL END,scheduled_date=v_date,
 assigned_to_profile_id=v_primary.id,assigned_to=v_primary.user_id,assigned_to_email=v_primary.email,
 status=CASE WHEN status='draft' AND cardinality(v_ids)>0 THEN 'assigned' ELSE status END WHERE id=p_job_id AND business_id=p_business_id;
 RETURN 'true'::jsonb;
 END IF;
 IF (p_payload-'updated_at'-'status')<>'{}'::jsonb OR jsonb_typeof(p_payload->'status') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid status request' USING ERRCODE='22023'; END IF;
 v_status:=p_payload->>'status';
 IF v_role='worker' THEN
 IF NOT ((w.status='assigned' AND v_status='in_progress') OR (w.status='in_progress' AND v_status='submitted')) THEN RAISE EXCEPTION 'Worker transition denied' USING ERRCODE='42501'; END IF;
 ELSE
 IF NOT ((w.status='draft' AND v_status IN ('assigned','cancelled')) OR (w.status='assigned' AND v_status IN ('draft','in_progress','cancelled')) OR (w.status='in_progress' AND v_status IN ('submitted','cancelled')) OR (w.status='submitted' AND v_status IN ('in_progress','reviewed','cancelled')) OR (w.status='reviewed' AND v_status IN ('in_progress','completed','cancelled'))) THEN RAISE EXCEPTION 'Invalid job transition' USING ERRCODE='22023'; END IF;
 END IF;
 IF v_status IN ('assigned','in_progress') AND (nullif(btrim(w.property_address),'') IS NULL OR w.scheduled_date IS NULL OR NOT EXISTS (
 SELECT 1 FROM public.member_profiles mp WHERE mp.business_id=p_business_id AND mp.is_active AND public.staff_chat_member(p_business_id,mp.user_id,true) AND (mp.id=w.assigned_to_profile_id OR EXISTS(SELECT 1 FROM public.work_order_assignments a WHERE a.business_id=p_business_id AND a.work_order_id=p_job_id AND a.member_profile_id=mp.id)))) THEN RAISE EXCEPTION 'Crew, address and schedule required' USING ERRCODE='22023'; END IF;
 IF v_status='draft' THEN DELETE FROM public.work_order_assignments WHERE business_id=p_business_id AND work_order_id=p_job_id; END IF;
 UPDATE public.work_orders SET status=v_status,
 assigned_to_profile_id=CASE WHEN v_status='draft' THEN NULL ELSE assigned_to_profile_id END,
 assigned_to=CASE WHEN v_status='draft' THEN NULL ELSE assigned_to END,
 assigned_to_email=CASE WHEN v_status='draft' THEN NULL ELSE assigned_to_email END
 WHERE id=p_job_id AND business_id=p_business_id;
 RETURN 'true'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.field_dispatch(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.field_dispatch(uuid,uuid,text,jsonb) TO authenticated;
