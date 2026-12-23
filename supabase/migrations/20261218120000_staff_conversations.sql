-- Additive private staff messaging. No changes to existing tables or grants.
CREATE TABLE public.staff_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id),
  kind text NOT NULL CHECK (kind IN ('direct','group')),
  title text CHECK (char_length(title) BETWEEN 1 AND 120),
  created_by uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  direct_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,id),
  UNIQUE (business_id,created_by,request_id),
  UNIQUE (business_id,direct_key),
  CHECK ((kind='direct' AND direct_key IS NOT NULL AND title IS NULL) OR (kind='group' AND direct_key IS NULL AND title IS NOT NULL))
);
-- Private request ledger also records retries that reuse an existing direct pair.
CREATE TABLE public.staff_conversation_requests (
  business_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  kind text NOT NULL,
  title text,
  participant_ids uuid[] NOT NULL,
  PRIMARY KEY (business_id,actor_id,request_id),
  FOREIGN KEY (business_id,conversation_id) REFERENCES public.staff_conversations(business_id,id)
);
ALTER TABLE public.staff_conversation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_conversation_requests FROM PUBLIC,anon,authenticated;
CREATE TABLE public.staff_conversation_participants (
  business_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id),
  joined_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (business_id,conversation_id,user_id),
  FOREIGN KEY (business_id,conversation_id) REFERENCES public.staff_conversations(business_id,id)
);
CREATE TABLE public.staff_conversation_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  sender_id uuid NOT NULL REFERENCES auth.users(id),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 10000),
  client_message_id uuid NOT NULL,
  reply_to_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,conversation_id,id),
  UNIQUE (business_id,conversation_id,sender_id,client_message_id),
  -- Direct relationship for per-conversation previews in the authenticated inbox.
  FOREIGN KEY (business_id,conversation_id) REFERENCES public.staff_conversations(business_id,id),
  FOREIGN KEY (business_id,conversation_id,sender_id) REFERENCES public.staff_conversation_participants(business_id,conversation_id,user_id),
  FOREIGN KEY (business_id,conversation_id,reply_to_id) REFERENCES public.staff_conversation_messages(business_id,conversation_id,id)
);
CREATE INDEX staff_participant_user_idx ON public.staff_conversation_participants(user_id,business_id) WHERE revoked_at IS NULL;
CREATE INDEX staff_message_timeline_idx ON public.staff_conversation_messages(business_id,conversation_id,created_at,id);

-- Internal helpers are not exposed as arbitrary membership lookup RPCs.
CREATE FUNCTION public.staff_chat_member(p_business_id uuid,p_user_id uuid,p_write boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT p_user_id IS NOT NULL AND (
   EXISTS (SELECT 1 FROM public.businesses b WHERE b.id=p_business_id AND b.user_id=p_user_id)
   OR EXISTS (SELECT 1 FROM public.business_members m WHERE m.business_id=p_business_id AND m.user_id=p_user_id AND m.status='active' AND (NOT p_write OR m.role IN ('admin','editor','worker')))
 );
$$;
REVOKE ALL ON FUNCTION public.staff_chat_member(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.staff_chat_can_read(p_business_id uuid,p_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.staff_chat_member(p_business_id,auth.uid(),false) AND EXISTS (
 SELECT 1 FROM public.staff_conversation_participants p WHERE p.business_id=p_business_id AND p.conversation_id=p_conversation_id AND p.user_id=auth.uid() AND p.revoked_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public.staff_chat_can_read(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.staff_chat_can_read(uuid,uuid) TO authenticated;
ALTER TABLE public.staff_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_conversation_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_conversations,public.staff_conversation_participants,public.staff_conversation_messages FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.staff_conversations,public.staff_conversation_participants,public.staff_conversation_messages TO authenticated;
CREATE POLICY staff_conversations_read ON public.staff_conversations FOR SELECT TO authenticated USING (public.staff_chat_can_read(business_id,id));
CREATE POLICY staff_participants_read ON public.staff_conversation_participants FOR SELECT TO authenticated USING (public.staff_chat_can_read(business_id,conversation_id));
CREATE POLICY staff_messages_read ON public.staff_conversation_messages FOR SELECT TO authenticated USING (public.staff_chat_can_read(business_id,conversation_id));

CREATE FUNCTION public.staff_create_conversation(p_business_id uuid,p_kind text,p_participant_ids uuid[],p_title text DEFAULT NULL,p_request_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 v_actor uuid := auth.uid(); v_ids uuid[]; v_id uuid; v_key text;
 v_existing public.staff_conversation_requests; v_title text := nullif(btrim(p_title),'');
BEGIN
 IF NOT public.staff_chat_member(p_business_id,v_actor,true) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('direct','group') OR p_participant_ids IS NULL OR array_position(p_participant_ids,NULL) IS NOT NULL THEN
 RAISE EXCEPTION 'Invalid conversation request' USING ERRCODE='22023'; END IF;
 SELECT array_agg(x ORDER BY x) INTO v_ids FROM (SELECT DISTINCT unnest(p_participant_ids || ARRAY[v_actor]) x) s;
 IF cardinality(v_ids)<2 OR cardinality(v_ids)>100 OR (p_kind='direct' AND cardinality(v_ids)<>2) OR (p_kind='group' AND (v_title IS NULL OR char_length(v_title)>120)) THEN
 RAISE EXCEPTION 'Invalid participants or title' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT 1 FROM unnest(v_ids) u WHERE NOT public.staff_chat_member(p_business_id,u,false)) THEN RAISE EXCEPTION 'Participant is not an active business member' USING ERRCODE='42501'; END IF;
 IF p_kind='direct' THEN v_key := array_to_string(v_ids,':'); v_title:=NULL; END IF;
 -- Serialize create/retry per business; unique indexes also protect direct pairs.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text,718));
 SELECT * INTO v_existing FROM public.staff_conversation_requests WHERE business_id=p_business_id AND actor_id=v_actor AND request_id=p_request_id;
 IF FOUND THEN
 IF v_existing.kind<>p_kind OR v_existing.title IS DISTINCT FROM v_title OR v_existing.participant_ids IS DISTINCT FROM v_ids THEN
 RAISE EXCEPTION 'Request id reused with different payload' USING ERRCODE='22023'; END IF;
 IF NOT public.staff_chat_can_read(p_business_id,v_existing.conversation_id) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 RETURN v_existing.conversation_id;
 END IF;
 IF v_key IS NOT NULL THEN
 SELECT id INTO v_id FROM public.staff_conversations WHERE business_id=p_business_id AND direct_key=v_key;
 IF FOUND THEN
 IF NOT public.staff_chat_can_read(p_business_id,v_id) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO public.staff_conversation_requests(business_id,actor_id,request_id,conversation_id,kind,title,participant_ids) VALUES(p_business_id,v_actor,p_request_id,v_id,p_kind,v_title,v_ids);
 RETURN v_id;
 END IF;
 END IF;
 INSERT INTO public.staff_conversations(business_id,kind,title,created_by,request_id,direct_key) VALUES(p_business_id,p_kind,v_title,v_actor,p_request_id,v_key) RETURNING id INTO v_id;
 INSERT INTO public.staff_conversation_participants(business_id,conversation_id,user_id) SELECT p_business_id,v_id,unnest(v_ids);
 INSERT INTO public.staff_conversation_requests(business_id,actor_id,request_id,conversation_id,kind,title,participant_ids) VALUES(p_business_id,v_actor,p_request_id,v_id,p_kind,v_title,v_ids);
 RETURN v_id;
END;
$$;
CREATE FUNCTION public.staff_send_message(p_business_id uuid,p_conversation_id uuid,p_body text,p_client_message_id uuid,p_reply_to_id uuid DEFAULT NULL)
RETURNS public.staff_conversation_messages LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid:=auth.uid(); v_result public.staff_conversation_messages; v_body text:=btrim(p_body);
BEGIN
 -- Same lock as participant revocation ensures no send can overtake that operation.
 PERFORM 1 FROM public.staff_conversations WHERE business_id=p_business_id AND id=p_conversation_id FOR UPDATE;
 IF NOT public.staff_chat_member(p_business_id,v_actor,true) OR NOT public.staff_chat_can_read(p_business_id,p_conversation_id) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 IF EXISTS (SELECT 1 FROM public.staff_conversations c JOIN public.staff_conversation_participants p ON p.business_id=c.business_id AND p.conversation_id=c.id WHERE c.business_id=p_business_id AND c.id=p_conversation_id AND c.kind='direct' AND (p.revoked_at IS NOT NULL OR NOT public.staff_chat_member(p_business_id,p.user_id,false))) THEN RAISE EXCEPTION 'Direct participant is unavailable' USING ERRCODE='42501'; END IF;
 IF v_body IS NULL OR char_length(v_body) NOT BETWEEN 1 AND 10000 OR p_client_message_id IS NULL THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_result FROM public.staff_conversation_messages WHERE business_id=p_business_id AND conversation_id=p_conversation_id AND sender_id=v_actor AND client_message_id=p_client_message_id;
 IF FOUND THEN
 IF v_result.body IS DISTINCT FROM v_body OR v_result.reply_to_id IS DISTINCT FROM p_reply_to_id THEN RAISE EXCEPTION 'Message id reused with different payload' USING ERRCODE='22023'; END IF;
 RETURN v_result;
 END IF;
 IF p_reply_to_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff_conversation_messages WHERE business_id=p_business_id AND conversation_id=p_conversation_id AND id=p_reply_to_id) THEN RAISE EXCEPTION 'Invalid reply target' USING ERRCODE='22023'; END IF;
 INSERT INTO public.staff_conversation_messages(business_id,conversation_id,sender_id,body,client_message_id,reply_to_id) VALUES(p_business_id,p_conversation_id,v_actor,v_body,p_client_message_id,p_reply_to_id) RETURNING * INTO v_result;
 UPDATE public.staff_conversations SET updated_at=now() WHERE business_id=p_business_id AND id=p_conversation_id;
 RETURN v_result;
END;
$$;
CREATE FUNCTION public.staff_revoke_participant(p_business_id uuid,p_conversation_id uuid,p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid:=auth.uid(); v_creator uuid;
BEGIN
 SELECT created_by INTO v_creator FROM public.staff_conversations WHERE business_id=p_business_id AND id=p_conversation_id FOR UPDATE;
 IF NOT public.staff_chat_member(p_business_id,v_actor,v_actor IS DISTINCT FROM p_user_id) OR NOT public.staff_chat_can_read(p_business_id,p_conversation_id) OR p_user_id IS NULL OR (v_actor<>p_user_id AND v_actor IS DISTINCT FROM v_creator) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 UPDATE public.staff_conversation_participants SET revoked_at=coalesce(revoked_at,now()) WHERE business_id=p_business_id AND conversation_id=p_conversation_id AND user_id=p_user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.staff_create_conversation(uuid,text,uuid[],text,uuid),public.staff_send_message(uuid,uuid,text,uuid,uuid),public.staff_revoke_participant(uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.staff_create_conversation(uuid,text,uuid[],text,uuid),public.staff_send_message(uuid,uuid,text,uuid,uuid),public.staff_revoke_participant(uuid,uuid,uuid) TO authenticated;
