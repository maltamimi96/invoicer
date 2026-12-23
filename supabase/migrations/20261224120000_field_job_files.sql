-- Virtual job folders: attachment bytes and original messages remain untouched.
CREATE TABLE public.field_job_folders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES public.businesses(id),
 job_id uuid NOT NULL REFERENCES public.work_orders(id),
 name text NOT NULL CHECK (name=btrim(name) AND char_length(name) BETWEEN 1 AND 80 AND name !~ '[[:cntrl:]]'),
 created_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(business_id,job_id,id)
);
CREATE UNIQUE INDEX field_job_folder_name ON public.field_job_folders(business_id,job_id,lower(name));
CREATE TABLE public.field_job_file_locations (
 business_id uuid NOT NULL,
 job_id uuid NOT NULL,
 message_id uuid NOT NULL,
 kind text NOT NULL DEFAULT 'job' CHECK(kind='job'),
 folder_id uuid NOT NULL,
 PRIMARY KEY(business_id,job_id,message_id),
 FOREIGN KEY(business_id,kind,job_id,message_id) REFERENCES public.field_message_metadata(business_id,kind,thread_id,message_id) ON DELETE CASCADE,
 FOREIGN KEY(business_id,job_id,folder_id) REFERENCES public.field_job_folders(business_id,job_id,id)
);
ALTER TABLE public.field_job_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_job_file_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_job_folders,public.field_job_file_locations FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.field_job_files(p_business_id uuid,p_job_id uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_owner uuid; v_role text; v_name text; v_id uuid; v_folder uuid; v_folders jsonb; v_files jsonb; v_count integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR v_actor IS NULL THEN RAISE EXCEPTION 'Job files access denied' USING ERRCODE='42501'; END IF;
 SELECT user_id INTO v_owner FROM public.businesses WHERE id=p_business_id FOR SHARE;
 IF v_owner=v_actor THEN v_role:='owner'; ELSE
 SELECT role INTO v_role FROM public.business_members WHERE business_id=p_business_id AND user_id=v_actor AND status='active' ORDER BY id LIMIT 1 FOR SHARE;
 END IF;
 IF v_role IS NULL OR NOT coalesce(public.field_access(p_business_id,'job',p_job_id,v_actor),false) THEN RAISE EXCEPTION 'Job files access denied' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.work_orders WHERE business_id=p_business_id AND id=p_job_id FOR SHARE;
 IF NOT FOUND OR NOT coalesce(public.field_access(p_business_id,'job',p_job_id,v_actor),false) THEN RAISE EXCEPTION 'Job files access denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR p_action IS NULL OR p_action NOT IN ('load','create','move') THEN RAISE EXCEPTION 'Invalid job files request' USING ERRCODE='22023'; END IF;
 IF p_action='load' THEN
  IF p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid job files request' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name) ORDER BY lower(f.name),f.id),'[]') INTO v_folders FROM public.field_job_folders f WHERE f.business_id=p_business_id AND f.job_id=p_job_id;
  -- Read the live source row; deleted messages cannot leave an exposed file.
  WITH candidates AS (
   SELECT m.message_id,m.file,u.created_at,CASE WHEN u.content=m.file->>'name' THEN '' ELSE u.content END AS caption,l.folder_id
   FROM public.field_message_metadata m JOIN public.work_order_updates u ON u.business_id=m.business_id AND u.work_order_id=m.thread_id AND u.id=m.message_id
   LEFT JOIN public.field_job_file_locations l ON l.business_id=m.business_id AND l.job_id=m.thread_id AND l.message_id=m.message_id
   WHERE m.business_id=p_business_id AND m.kind='job' AND m.thread_id=p_job_id AND m.file IS NOT NULL
   ORDER BY u.created_at DESC,m.message_id DESC LIMIT 201
  ), ranked AS (SELECT *,row_number() OVER(ORDER BY created_at DESC,message_id DESC) AS n FROM candidates)
  SELECT count(*)::integer,coalesce(jsonb_agg(jsonb_build_object('id',message_id,'file',file,'created_at',created_at,'folder_id',folder_id,'caption',coalesce(caption,'')) ORDER BY created_at DESC,message_id DESC) FILTER(WHERE n<=200),'[]') INTO v_count,v_files FROM ranked;
  RETURN jsonb_build_object('folders',v_folders,'files',v_files,'truncated',v_count>200);
 END IF;
 IF v_role NOT IN ('owner','admin') OR NOT coalesce(public.field_access(p_business_id,'job',p_job_id,v_actor,true),false) THEN RAISE EXCEPTION 'Job files access denied' USING ERRCODE='42501'; END IF;
 IF p_action='create' THEN
  IF (p_payload-'name')<>'{}'::jsonb OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid folder name' USING ERRCODE='22023'; END IF;
  v_name:=btrim(p_payload->>'name');
  IF char_length(v_name) NOT BETWEEN 1 AND 80 OR v_name ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Invalid folder name' USING ERRCODE='22023'; END IF;
  -- A per-job lock serializes equivalent-name creates without modifying a folder.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||p_job_id::text,724));
  SELECT id INTO v_id FROM public.field_job_folders WHERE business_id=p_business_id AND job_id=p_job_id AND lower(name)=lower(v_name);
  IF NOT FOUND THEN INSERT INTO public.field_job_folders(business_id,job_id,name,created_by) VALUES(p_business_id,p_job_id,v_name,v_actor) RETURNING id INTO v_id; END IF;
  RETURN jsonb_build_object('id',v_id);
 END IF;
 IF (p_payload-'id'-'folder_id')<>'{}'::jsonb OR jsonb_typeof(p_payload->'id') IS DISTINCT FROM 'string' OR NOT(p_payload ? 'folder_id') OR jsonb_typeof(p_payload->'folder_id') NOT IN ('string','null') THEN RAISE EXCEPTION 'Invalid file move' USING ERRCODE='22023'; END IF;
 BEGIN v_id:=(p_payload->>'id')::uuid; v_folder:=(p_payload->>'folder_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid file move' USING ERRCODE='22023'; END;
 PERFORM 1 FROM public.field_message_metadata m JOIN public.work_order_updates u ON u.business_id=m.business_id AND u.work_order_id=m.thread_id AND u.id=m.message_id
 WHERE m.business_id=p_business_id AND m.kind='job' AND m.thread_id=p_job_id AND m.message_id=v_id AND m.file IS NOT NULL FOR SHARE OF m,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'File unavailable' USING ERRCODE='42501'; END IF;
 IF v_folder IS NULL THEN DELETE FROM public.field_job_file_locations WHERE business_id=p_business_id AND job_id=p_job_id AND message_id=v_id;
 ELSE
 PERFORM 1 FROM public.field_job_folders WHERE business_id=p_business_id AND job_id=p_job_id AND id=v_folder FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Folder unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO public.field_job_file_locations(business_id,job_id,message_id,folder_id) VALUES(p_business_id,p_job_id,v_id,v_folder)
 ON CONFLICT(business_id,job_id,message_id) DO UPDATE SET folder_id=excluded.folder_id;
 END IF;
 RETURN 'true'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.field_job_files(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.field_job_files(uuid,uuid,text,jsonb) TO authenticated;
