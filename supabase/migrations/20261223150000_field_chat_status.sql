-- Additive status only: no message/alert rewrites, receipt backfill, push change,
-- draft text or public table grants. Apply once through the migration ledger.
-- Depends on staff conversations and 20261219000000_field_messaging.sql.
CREATE TABLE public.field_message_receipts (
 alert_id uuid PRIMARY KEY REFERENCES public.field_message_alerts(id) ON DELETE CASCADE,
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 delivered_at timestamptz NOT NULL,
 seen_at timestamptz,
 CHECK (seen_at IS NULL OR seen_at>=delivered_at)
);
CREATE TABLE public.field_chat_typing (
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('job','staff')),
 thread_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY (business_id,kind,thread_id,user_id)
);
ALTER TABLE public.field_message_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_chat_typing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_message_receipts,public.field_chat_typing FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.field_chat_status(p_business_id uuid,p_kind text,p_thread_id uuid,p_message_ids uuid[],p_delivered uuid[],p_seen uuid[],p_typing boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_now timestamptz:=clock_timestamp(); v_typing jsonb; v_receipts jsonb; v_latest uuid;
BEGIN
 IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,v_actor,false),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 IF p_message_ids IS NULL OR p_delivered IS NULL OR p_seen IS NULL
  OR cardinality(p_message_ids)>200 OR cardinality(p_delivered)>200 OR cardinality(p_seen)>200
  OR array_position(p_message_ids,NULL) IS NOT NULL OR array_position(p_delivered,NULL) IS NOT NULL OR array_position(p_seen,NULL) IS NOT NULL
  THEN RAISE EXCEPTION 'Invalid message list' USING ERRCODE='22023'; END IF;
 -- Only keep activity for the live window when this conversation is active.
 DELETE FROM public.field_chat_typing WHERE business_id=p_business_id AND kind=p_kind AND thread_id=p_thread_id AND expires_at<=v_now;
 IF p_typing IS TRUE THEN
  IF NOT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,v_actor,true),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
  INSERT INTO public.field_chat_typing(business_id,kind,thread_id,user_id,expires_at)
  VALUES(p_business_id,p_kind,p_thread_id,v_actor,v_now+interval '7 seconds')
  ON CONFLICT (business_id,kind,thread_id,user_id) DO UPDATE SET expires_at=excluded.expires_at;
 ELSIF p_typing IS FALSE THEN
  DELETE FROM public.field_chat_typing WHERE business_id=p_business_id AND kind=p_kind AND thread_id=p_thread_id AND user_id=v_actor;
 END IF;
 -- Receipt identity comes only from this actor's original alert in this thread.
 -- Unrelated, nonexistent and newly joined recipients' IDs are ignored equally.
 -- Mark-read and push delivery never populate these timestamps.
 INSERT INTO public.field_message_receipts(alert_id,business_id,user_id,delivered_at,seen_at)
 SELECT a.id,a.business_id,a.user_id,v_now,CASE WHEN a.message_id=ANY(p_seen) THEN v_now END
 FROM public.field_message_alerts a
 WHERE a.business_id=p_business_id AND a.kind=p_kind AND a.thread_id=p_thread_id AND a.user_id=v_actor
 AND a.message_id=ANY(p_delivered||p_seen) AND public.field_message_exists(a.business_id,a.kind,a.thread_id,a.message_id)
 ON CONFLICT (alert_id) DO UPDATE SET seen_at=coalesce(field_message_receipts.seen_at,greatest(excluded.seen_at,field_message_receipts.delivered_at))
 WHERE field_message_receipts.seen_at IS NULL AND excluded.seen_at IS NOT NULL;
 SELECT coalesce(jsonb_agg(t.user_id ORDER BY t.user_id),'[]'::jsonb) INTO v_typing
 FROM public.field_chat_typing t
 WHERE t.business_id=p_business_id AND t.kind=p_kind AND t.thread_id=p_thread_id AND t.user_id<>v_actor
 AND t.expires_at>clock_timestamp() AND public.field_access(t.business_id,t.kind,t.thread_id,t.user_id,true);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.message_id,'total',x.total,'delivered',x.delivered,'seen',x.seen) ORDER BY x.message_id),'[]'::jsonb) INTO v_receipts
 FROM (
  SELECT a.message_id,count(*)::integer AS total,count(r.delivered_at)::integer AS delivered,count(r.seen_at)::integer AS seen
  FROM public.field_message_alerts a
  LEFT JOIN public.field_message_receipts r ON r.alert_id=a.id AND r.business_id=a.business_id AND r.user_id=a.user_id
  WHERE a.business_id=p_business_id AND a.kind=p_kind AND a.thread_id=p_thread_id AND a.message_id=ANY(p_message_ids) AND a.user_id<>v_actor
  AND public.field_access(a.business_id,a.kind,a.thread_id,a.user_id,false)
  AND (
   (p_kind='job' AND EXISTS(SELECT 1 FROM public.work_order_updates m WHERE m.business_id=p_business_id AND m.work_order_id=p_thread_id AND m.id=a.message_id AND m.author_user_id=v_actor))
   OR (p_kind='staff' AND EXISTS(SELECT 1 FROM public.staff_conversation_messages m WHERE m.business_id=p_business_id AND m.conversation_id=p_thread_id AND m.id=a.message_id AND m.sender_id=v_actor))
  )
  GROUP BY a.message_id
 ) x;
 IF p_kind='job' THEN
  SELECT id INTO v_latest FROM public.work_order_updates WHERE business_id=p_business_id AND work_order_id=p_thread_id ORDER BY created_at DESC,id ASC LIMIT 1;
 ELSE
  SELECT id INTO v_latest FROM public.staff_conversation_messages WHERE business_id=p_business_id AND conversation_id=p_thread_id ORDER BY created_at DESC,id ASC LIMIT 1;
 END IF;
 RETURN jsonb_build_object('typing',v_typing,'receipts',v_receipts,'latest_id',v_latest);
END;
$$;
REVOKE ALL ON FUNCTION public.field_chat_status(uuid,text,uuid,uuid[],uuid[],uuid[],boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.field_chat_status(uuid,text,uuid,uuid[],uuid[],uuid[],boolean) TO authenticated;

CREATE FUNCTION public.field_chat_delivered(p_business_id uuid,p_alert_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid();
BEGIN
 IF NOT coalesce(public.staff_chat_member(p_business_id,v_actor,false),false) THEN RAISE EXCEPTION 'Message access denied' USING ERRCODE='42501'; END IF;
 IF p_alert_ids IS NULL OR cardinality(p_alert_ids)>200 OR array_position(p_alert_ids,NULL) IS NOT NULL THEN RAISE EXCEPTION 'Invalid alert list' USING ERRCODE='22023'; END IF;
 INSERT INTO public.field_message_receipts(alert_id,business_id,user_id,delivered_at)
 SELECT a.id,a.business_id,a.user_id,clock_timestamp() FROM public.field_message_alerts a
 WHERE a.business_id=p_business_id AND a.user_id=v_actor AND a.id=ANY(p_alert_ids)
 AND public.field_access(a.business_id,a.kind,a.thread_id,v_actor,false)
 AND public.field_message_exists(a.business_id,a.kind,a.thread_id,a.message_id)
 ON CONFLICT (alert_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.field_chat_delivered(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.field_chat_delivered(uuid,uuid[]) TO authenticated;
