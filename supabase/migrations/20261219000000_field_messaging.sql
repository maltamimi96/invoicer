-- Additive field messaging. Existing message rows/tables/policies are untouched.
-- Run only through isolated hosted migration CI; production is a separate gate.
CREATE TABLE public.field_message_metadata (
 business_id uuid NOT NULL REFERENCES public.businesses(id),
 kind text NOT NULL CHECK (kind IN ('job','staff')),
 thread_id uuid NOT NULL,
 message_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),
 request_id uuid NOT NULL,
 request_payload jsonb NOT NULL,
 reply_id uuid,
 file jsonb,
 refs jsonb NOT NULL DEFAULT '[]',
 forwarded boolean NOT NULL DEFAULT false,
 PRIMARY KEY (business_id,kind,thread_id,message_id),
 UNIQUE (business_id,actor_id,request_id)
);
CREATE UNIQUE INDEX field_file_single_message ON public.field_message_metadata((file->>'path')) WHERE file IS NOT NULL;
CREATE TABLE public.field_message_reactions (
 business_id uuid NOT NULL REFERENCES public.businesses(id),
 kind text NOT NULL CHECK (kind IN ('job','staff')),
 thread_id uuid NOT NULL,
 message_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES auth.users(id),
 emoji text NOT NULL CHECK (emoji IN ('👍','❤️','😂','😮','😢','🙏')),
 PRIMARY KEY (business_id,kind,thread_id,message_id,user_id)
);
CREATE TABLE public.field_message_alerts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES public.businesses(id),
 kind text NOT NULL CHECK (kind IN ('job','staff')),
 thread_id uuid NOT NULL,
 message_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES auth.users(id),
 event text NOT NULL CHECK (event IN ('message','reply','mention')),
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 UNIQUE (business_id,kind,thread_id,message_id,user_id)
);
CREATE INDEX field_alert_inbox ON public.field_message_alerts(business_id,user_id,created_at DESC) WHERE read_at IS NULL;
ALTER TABLE public.field_message_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_message_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_message_metadata,public.field_message_reactions,public.field_message_alerts FROM PUBLIC,anon,authenticated;
-- Private helper supports recipient authorization without impersonating callers.
CREATE FUNCTION public.field_access(p_business_id uuid,p_kind text,p_thread_id uuid,p_user_id uuid,p_write boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.staff_chat_member(p_business_id,p_user_id,p_write) AND CASE p_kind
 WHEN 'staff' THEN EXISTS (SELECT 1 FROM public.staff_conversation_participants p WHERE p.business_id=p_business_id AND p.conversation_id=p_thread_id AND p.user_id=p_user_id AND p.revoked_at IS NULL)
 WHEN 'job' THEN EXISTS (
  SELECT 1 FROM public.work_orders w WHERE w.business_id=p_business_id AND w.id=p_thread_id AND (
   EXISTS (SELECT 1 FROM public.businesses b WHERE b.id=p_business_id AND b.user_id=p_user_id)
   OR EXISTS (SELECT 1 FROM public.business_members m WHERE m.business_id=p_business_id AND m.user_id=p_user_id AND m.status='active' AND (
    m.role IN ('admin','editor') OR (NOT p_write AND m.role='viewer') OR (m.role='worker' AND EXISTS (
     SELECT 1 FROM public.member_profiles mp WHERE mp.business_id=p_business_id AND mp.user_id=p_user_id AND mp.is_active AND (
      mp.id=w.assigned_to_profile_id OR EXISTS (SELECT 1 FROM public.work_order_assignments a WHERE a.business_id=p_business_id AND a.work_order_id=w.id AND a.member_profile_id=mp.id)
     )
    ))
   ))
  )
 ) ELSE false END;
$$;
CREATE FUNCTION public.field_message_exists(p_business_id uuid,p_kind text,p_thread_id uuid,p_message_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE p_kind WHEN 'job' THEN EXISTS (SELECT 1 FROM public.work_order_updates WHERE business_id=p_business_id AND work_order_id=p_thread_id AND id=p_message_id)
 WHEN 'staff' THEN EXISTS (SELECT 1 FROM public.staff_conversation_messages WHERE business_id=p_business_id AND conversation_id=p_thread_id AND id=p_message_id) ELSE false END;
$$;
CREATE FUNCTION public.field_ref_access(p_business_id uuid,p_ref jsonb,p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_nonworker boolean;
BEGIN
 IF jsonb_typeof(p_ref) IS DISTINCT FROM 'object' OR (p_ref-'kind'-'id')<>'{}'::jsonb OR NOT public.staff_chat_member(p_business_id,p_user_id,false) THEN RETURN false; END IF;
 BEGIN v_id:=(p_ref->>'id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 v_nonworker:=EXISTS (SELECT 1 FROM public.businesses WHERE id=p_business_id AND user_id=p_user_id) OR EXISTS (SELECT 1 FROM public.business_members WHERE business_id=p_business_id AND user_id=p_user_id AND status='active' AND role IN ('admin','editor','viewer'));
 RETURN CASE p_ref->>'kind'
 WHEN 'person' THEN public.staff_chat_member(p_business_id,v_id,false)
 WHEN 'job' THEN public.field_access(p_business_id,'job',v_id,p_user_id)
 WHEN 'staff' THEN public.field_access(p_business_id,'staff',v_id,p_user_id)
 WHEN 'task' THEN EXISTS (
  SELECT 1 FROM public.tasks t WHERE t.business_id=p_business_id AND t.id=v_id
   AND (v_nonworker OR (
    t.assignee_user_id=p_user_id
    -- The optional lead module adds this column. A direct column reference
    -- would break *every* kind in this CASE on older task schemas.
    AND (to_jsonb(t)->>'related_lead_id') IS NULL
    AND public.field_access(p_business_id,'job',t.related_work_order_id,p_user_id)
   ))
 )
 WHEN 'material' THEN EXISTS (SELECT 1 FROM public.job_materials m WHERE m.business_id=p_business_id AND m.id=v_id AND public.field_access(p_business_id,'job',m.work_order_id,p_user_id))
 ELSE false END;
END;
$$;
CREATE FUNCTION public.field_storage_allowed(p_name text,p_write boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_parts text[]:=string_to_array(p_name,'/'); v_business uuid; v_thread uuid;
BEGIN
 IF array_length(v_parts,1) IS DISTINCT FROM 5 OR v_parts[2] NOT IN ('job','staff') OR v_parts[5] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|pdf|m4a)$' THEN RETURN false; END IF;
 BEGIN v_business:=v_parts[1]::uuid; v_thread:=v_parts[3]::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN false; END;
 IF NOT public.field_access(v_business,v_parts[2],v_thread,auth.uid(),p_write) THEN RETURN false; END IF;
 IF p_write THEN RETURN v_parts[4]=auth.uid()::text AND NOT EXISTS (SELECT 1 FROM public.field_message_metadata WHERE file->>'path'=p_name); END IF;
 RETURN EXISTS (SELECT 1 FROM public.field_message_metadata m WHERE m.business_id=v_business AND m.kind=v_parts[2] AND m.thread_id=v_thread AND m.file->>'path'=p_name AND public.field_message_exists(m.business_id,m.kind,m.thread_id,m.message_id));
END;
$$;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('field-chat','field-chat',false,8388608,ARRAY['image/jpeg','image/png','application/pdf','audio/mp4']);
CREATE POLICY field_chat_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='field-chat' AND public.field_storage_allowed(name,true));
CREATE POLICY field_chat_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='field-chat' AND public.field_storage_allowed(name,false));
-- Restrictive guards prevent any generic permissive storage policy from widening this bucket.
CREATE POLICY field_chat_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(bucket_id<>'field-chat' OR public.field_storage_allowed(name,true));
CREATE POLICY field_chat_read_guard ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING(bucket_id<>'field-chat' OR public.field_storage_allowed(name,false));
CREATE POLICY field_chat_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated USING(bucket_id<>'field-chat') WITH CHECK(bucket_id<>'field-chat');
CREATE POLICY field_chat_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING(bucket_id<>'field-chat');

CREATE FUNCTION public.field_send_message(p_business_id uuid,p_kind text,p_thread_id uuid,p_request_id uuid,p_body text,p_reply_id uuid DEFAULT NULL,p_file jsonb DEFAULT NULL,p_refs jsonb DEFAULT '[]',p_forward jsonb DEFAULT NULL,p_receipt_only boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid(); v_body text:=btrim(coalesce(p_body,'')); v_id uuid; v_old public.field_message_metadata;
 v_payload jsonb; v_ref jsonb; v_path text; v_mime text; v_bytes bigint; v_source_kind text; v_source_thread uuid; v_source_message uuid;
 v_reply_author uuid; v_name text;
BEGIN
 IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,v_actor,true),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR jsonb_typeof(p_refs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_refs)>20 OR char_length(v_body)>(CASE WHEN p_kind='job' THEN 2000 ELSE 10000 END) THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 v_payload:=jsonb_build_object('kind',p_kind,'thread',p_thread_id,'body',v_body,'reply',p_reply_id,'file',p_file,'refs',p_refs,'forward',p_forward);
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text||v_actor::text||p_request_id::text,719));
 IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,v_actor,true),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_old FROM public.field_message_metadata WHERE business_id=p_business_id AND actor_id=v_actor AND request_id=p_request_id;
 IF FOUND THEN
  IF v_old.request_payload IS DISTINCT FROM v_payload THEN RAISE EXCEPTION 'Request id reused with different payload' USING ERRCODE='22023'; END IF;
  RETURN v_old.message_id;
 END IF;
 -- Storage may deny an upload retry because the original file is already attached.
 -- Recovery can only confirm the exact request by the same authenticated actor.
 IF p_receipt_only THEN RAISE EXCEPTION 'No matching receipt' USING ERRCODE='P0002'; END IF;
 IF p_forward IS NOT NULL THEN
  IF p_reply_id IS NOT NULL OR p_refs <> '[]'::jsonb OR jsonb_typeof(p_forward) IS DISTINCT FROM 'object' OR (p_forward-'kind'-'thread_id'-'message_id')<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid forward' USING ERRCODE='22023'; END IF;
  BEGIN v_source_kind:=p_forward->>'kind'; v_source_thread:=(p_forward->>'thread_id')::uuid; v_source_message:=(p_forward->>'message_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid forward' USING ERRCODE='22023'; END;
  IF NOT coalesce(public.field_access(p_business_id,v_source_kind,v_source_thread,v_actor),false) OR NOT public.field_message_exists(p_business_id,v_source_kind,v_source_thread,v_source_message) THEN RAISE EXCEPTION 'Forward access denied' USING ERRCODE='42501'; END IF;
  IF v_source_kind='job' THEN SELECT content INTO v_body FROM public.work_order_updates WHERE business_id=p_business_id AND work_order_id=v_source_thread AND id=v_source_message;
  ELSE SELECT body INTO v_body FROM public.staff_conversation_messages WHERE business_id=p_business_id AND conversation_id=v_source_thread AND id=v_source_message; END IF;
  -- A copy is inert: source references and reply/action metadata are never inherited.
 END IF;
 FOR v_ref IN SELECT value FROM jsonb_array_elements(p_refs) LOOP
  IF NOT coalesce(public.field_ref_access(p_business_id,v_ref,v_actor),false) THEN RAISE EXCEPTION 'Reference access denied' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF p_reply_id IS NOT NULL THEN
  IF NOT public.field_message_exists(p_business_id,p_kind,p_thread_id,p_reply_id) THEN RAISE EXCEPTION 'Invalid reply target' USING ERRCODE='22023'; END IF;
  IF p_kind='job' THEN SELECT author_user_id INTO v_reply_author FROM public.work_order_updates WHERE id=p_reply_id AND business_id=p_business_id AND work_order_id=p_thread_id;
  ELSE SELECT sender_id INTO v_reply_author FROM public.staff_conversation_messages WHERE id=p_reply_id AND business_id=p_business_id AND conversation_id=p_thread_id; END IF;
 END IF;
 IF p_file IS NOT NULL THEN
  IF jsonb_typeof(p_file) IS DISTINCT FROM 'object' OR (p_file-'path'-'name'-'mime'-'bytes'-'duration')<>'{}'::jsonb
   OR jsonb_typeof(p_file->'name') IS DISTINCT FROM 'string' OR char_length(p_file->>'name') NOT BETWEEN 1 AND 200
   OR jsonb_typeof(p_file->'bytes') IS DISTINCT FROM 'number' OR (p_file->>'bytes') !~ '^[0-9]{1,8}$'
   THEN RAISE EXCEPTION 'Invalid attachment' USING ERRCODE='22023'; END IF;
  v_path:=p_file->>'path'; v_mime:=p_file->>'mime'; v_bytes:=(p_file->>'bytes')::bigint;
  IF v_bytes NOT BETWEEN 1 AND 8388608 OR v_mime IS NULL OR v_mime NOT IN ('image/jpeg','image/png','application/pdf','audio/mp4')
   OR v_path IS DISTINCT FROM p_business_id::text||'/'||p_kind||'/'||p_thread_id::text||'/'||v_actor::text||'/'||p_request_id::text||(CASE v_mime WHEN 'image/jpeg' THEN '.jpg' WHEN 'image/png' THEN '.png' WHEN 'application/pdf' THEN '.pdf' ELSE '.m4a' END)
   OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='field-chat' AND o.name=v_path AND o.metadata->>'mimetype'=v_mime AND o.metadata->>'size'=v_bytes::text)
   THEN RAISE EXCEPTION 'Invalid attachment' USING ERRCODE='22023'; END IF;
  IF v_mime='audio/mp4' THEN
   IF jsonb_typeof(p_file->'duration') IS DISTINCT FROM 'number' OR (p_file->>'duration') !~ '^[0-9]{1,3}(\.[0-9]{1,3})?$' THEN RAISE EXCEPTION 'Invalid attachment' USING ERRCODE='22023'; END IF;
   IF (p_file->>'duration')::numeric<=0 OR (p_file->>'duration')::numeric>120 THEN RAISE EXCEPTION 'Invalid attachment' USING ERRCODE='22023'; END IF;
  ELSIF p_file ? 'duration' THEN RAISE EXCEPTION 'Invalid attachment' USING ERRCODE='22023'; END IF;
  IF v_body='' THEN v_body:=p_file->>'name'; END IF;
 END IF;
 IF v_body IS NULL OR char_length(btrim(v_body)) NOT BETWEEN 1 AND (CASE WHEN p_kind='job' THEN 2000 ELSE 10000 END) THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 IF p_kind='staff' THEN
  SELECT m.id INTO v_id FROM public.staff_send_message(p_business_id,p_thread_id,v_body,p_request_id,p_reply_id) m;
 ELSE
  SELECT coalesce(nullif(mp.name,''),nullif(u.raw_user_meta_data->>'full_name',''),'Team member') INTO v_name FROM auth.users u LEFT JOIN public.member_profiles mp ON mp.business_id=p_business_id AND mp.user_id=u.id AND mp.is_active WHERE u.id=v_actor LIMIT 1;
  INSERT INTO public.work_order_updates(business_id,work_order_id,author_user_id,author_email,author_name,content)
  VALUES(p_business_id,p_thread_id,v_actor,'',coalesce(v_name,'Team member'),v_body) RETURNING id INTO v_id;
 END IF;
 INSERT INTO public.field_message_metadata(business_id,kind,thread_id,message_id,actor_id,request_id,request_payload,reply_id,file,refs,forwarded)
 VALUES(p_business_id,p_kind,p_thread_id,v_id,v_actor,p_request_id,v_payload,p_reply_id,p_file,p_refs,p_forward IS NOT NULL);
 INSERT INTO public.field_message_alerts(business_id,kind,thread_id,message_id,user_id,event)
 SELECT p_business_id,p_kind,p_thread_id,v_id,u.id,
 CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(p_refs) r WHERE r->>'kind'='person' AND r->>'id'=u.id::text) THEN 'mention' WHEN u.id=v_reply_author THEN 'reply' ELSE 'message' END
 FROM (SELECT user_id AS id FROM public.businesses WHERE id=p_business_id UNION SELECT user_id FROM public.business_members WHERE business_id=p_business_id AND status='active') u
 WHERE u.id<>v_actor AND public.field_access(p_business_id,p_kind,p_thread_id,u.id,false);
 RETURN v_id;
END;
$$;
CREATE FUNCTION public.field_message_details(p_business_id uuid,p_kind text,p_thread_id uuid,p_message_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_result jsonb;
BEGIN
 IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,auth.uid()),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 IF p_message_ids IS NULL OR cardinality(p_message_ids)>200 THEN RAISE EXCEPTION 'Invalid message list' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',ids.id,'reply_id',coalesce(m.reply_id,(SELECT s.reply_to_id FROM public.staff_conversation_messages s WHERE p_kind='staff' AND s.business_id=p_business_id AND s.conversation_id=p_thread_id AND s.id=ids.id)),
 'file',m.file,'refs',coalesce((SELECT jsonb_agg(r.value) FROM jsonb_array_elements(coalesce(m.refs,'[]')) r WHERE public.field_ref_access(p_business_id,r.value,auth.uid())),'[]'),
 'forwarded',coalesce(m.forwarded,false),'reactions',coalesce((SELECT jsonb_agg(jsonb_build_object('emoji',r.emoji,'count',r.n,'mine',r.mine)) FROM (
  SELECT emoji,count(*) n,bool_or(user_id=auth.uid()) mine FROM public.field_message_reactions WHERE business_id=p_business_id AND kind=p_kind AND thread_id=p_thread_id AND message_id=ids.id AND public.field_access(p_business_id,p_kind,p_thread_id,user_id) GROUP BY emoji
 ) r),'[]'))),'[]') INTO v_result
 FROM (SELECT DISTINCT unnest(p_message_ids) id) ids LEFT JOIN public.field_message_metadata m ON m.business_id=p_business_id AND m.kind=p_kind AND m.thread_id=p_thread_id AND m.message_id=ids.id
 WHERE public.field_message_exists(p_business_id,p_kind,p_thread_id,ids.id);
 RETURN v_result;
END;
$$;
CREATE FUNCTION public.field_react(p_business_id uuid,p_kind text,p_thread_id uuid,p_message_id uuid,p_emoji text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,auth.uid(),true),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 IF NOT public.field_message_exists(p_business_id,p_kind,p_thread_id,p_message_id) OR (p_emoji IS NOT NULL AND p_emoji NOT IN ('👍','❤️','😂','😮','😢','🙏')) THEN RAISE EXCEPTION 'Invalid reaction' USING ERRCODE='22023'; END IF;
 IF p_emoji IS NULL THEN DELETE FROM public.field_message_reactions WHERE business_id=p_business_id AND kind=p_kind AND thread_id=p_thread_id AND message_id=p_message_id AND user_id=auth.uid();
 ELSE INSERT INTO public.field_message_reactions(business_id,kind,thread_id,message_id,user_id,emoji) VALUES(p_business_id,p_kind,p_thread_id,p_message_id,auth.uid(),p_emoji)
 ON CONFLICT (business_id,kind,thread_id,message_id,user_id) DO UPDATE SET emoji=excluded.emoji; END IF;
END;
$$;
CREATE FUNCTION public.field_alerts(p_business_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'thread_id',thread_id,'message_id',message_id,'event',event,'created_at',created_at) ORDER BY created_at DESC),'[]') FROM (
 SELECT * FROM public.field_message_alerts WHERE business_id=p_business_id AND user_id=auth.uid() AND read_at IS NULL AND public.field_access(business_id,kind,thread_id,auth.uid()) AND public.field_message_exists(business_id,kind,thread_id,message_id) ORDER BY created_at DESC LIMIT 200
 ) a;
$$;
CREATE FUNCTION public.field_read_alerts(p_business_id uuid,p_kind text,p_thread_id uuid,p_message_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,auth.uid()),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 IF p_message_ids IS NULL OR cardinality(p_message_ids)>200 THEN RAISE EXCEPTION 'Invalid message list' USING ERRCODE='22023'; END IF;
 UPDATE public.field_message_alerts SET read_at=now() WHERE business_id=p_business_id AND kind=p_kind AND thread_id=p_thread_id AND user_id=auth.uid() AND message_id=ANY(p_message_ids) AND read_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.field_access(uuid,text,uuid,uuid,boolean),public.field_message_exists(uuid,text,uuid,uuid),public.field_ref_access(uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.field_storage_allowed(text,boolean),public.field_send_message(uuid,text,uuid,uuid,text,uuid,jsonb,jsonb,jsonb,boolean),public.field_message_details(uuid,text,uuid,uuid[]),public.field_react(uuid,text,uuid,uuid,text),public.field_alerts(uuid),public.field_read_alerts(uuid,text,uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.field_storage_allowed(text,boolean),public.field_send_message(uuid,text,uuid,uuid,text,uuid,jsonb,jsonb,jsonb,boolean),public.field_message_details(uuid,text,uuid,uuid[]),public.field_react(uuid,text,uuid,uuid,text),public.field_alerts(uuid),public.field_read_alerts(uuid,text,uuid,uuid[]) TO authenticated;
