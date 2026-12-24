-- Private invalidation hints, not authoritative message/receipt/typing state.
-- No backfill, cascade, user identity, content or timestamps. Clients must retain
-- foreground/reconnect reconciliation because realtime is best effort.
DO $$ BEGIN
 IF to_regprocedure('public.field_access(uuid,text,uuid,uuid,boolean)') IS NULL
 OR to_regprocedure('public.field_chat_status(uuid,text,uuid,uuid[],uuid[],uuid[],boolean)') IS NULL
 OR to_regclass('public.field_message_receipts') IS NULL OR to_regclass('public.field_chat_typing') IS NULL
 THEN RAISE EXCEPTION 'Field chat signals require messaging and chat status migrations'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime' AND pubinsert AND pubupdate) THEN
 RAISE EXCEPTION 'Field chat signals require supabase_realtime with INSERT and UPDATE enabled'; END IF;
END $$;
CREATE TABLE public.field_chat_signals (
 business_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('job','staff')),
 thread_id uuid NOT NULL,
 event text NOT NULL CHECK(event IN ('message','typing','receipt')),
 nonce uuid NOT NULL DEFAULT gen_random_uuid(),
 PRIMARY KEY(business_id,kind,thread_id,event)
);
ALTER TABLE public.field_chat_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_chat_signals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.field_chat_signals TO authenticated;
CREATE FUNCTION public.field_chat_signal_access(p_business_id uuid,p_kind text,p_thread_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(public.field_access(p_business_id,p_kind,p_thread_id,auth.uid(),false),false);
$$;
REVOKE ALL ON FUNCTION public.field_chat_signal_access(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.field_chat_signal_access(uuid,text,uuid) TO authenticated;
CREATE POLICY field_chat_signals_read ON public.field_chat_signals FOR SELECT TO authenticated USING(public.field_chat_signal_access(business_id,kind,thread_id));
-- Shared publication options apply globally, not per table. Prevent DELETE and
-- TRUNCATE at the source, including privileged maintenance and parent removal.
-- No FK on this table can cascade an identity-bearing DELETE to realtime.
CREATE FUNCTION public.field_chat_signals_keep_rows() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Field chat signals cannot be deleted or truncated' USING ERRCODE='42501'; END;
$$;
REVOKE ALL ON FUNCTION public.field_chat_signals_keep_rows() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER field_chat_signals_no_delete BEFORE DELETE ON public.field_chat_signals FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signals_keep_rows();
CREATE TRIGGER field_chat_signals_no_truncate BEFORE TRUNCATE ON public.field_chat_signals FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signals_keep_rows();
CREATE FUNCTION public.field_chat_signal_emit(p_business_id uuid,p_kind text,p_thread_id uuid,p_event text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- Cascading cleanup of source typing rows must not create a signal for a
 -- removed business/thread. Orphaned historical signal rows stay RLS-invisible.
 IF NOT EXISTS(SELECT 1 FROM public.businesses WHERE id=p_business_id) OR NOT (
  (p_kind='job' AND EXISTS(SELECT 1 FROM public.work_orders WHERE business_id=p_business_id AND id=p_thread_id))
  OR (p_kind='staff' AND EXISTS(SELECT 1 FROM public.staff_conversations WHERE business_id=p_business_id AND id=p_thread_id))
 ) THEN RETURN; END IF;
 INSERT INTO public.field_chat_signals(business_id,kind,thread_id,event) VALUES(p_business_id,p_kind,p_thread_id,p_event)
 ON CONFLICT(business_id,kind,thread_id,event) DO UPDATE SET nonce=gen_random_uuid();
END;
$$;
REVOKE ALL ON FUNCTION public.field_chat_signal_emit(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.field_chat_signal_changes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record;
BEGIN
 -- Transition tables coalesce multi-recipient statements into one write per
 -- thread. Deterministic order avoids inverted locks for cross-thread batches.
 IF TG_TABLE_NAME='work_order_updates' THEN
  FOR r IN SELECT DISTINCT business_id,work_order_id AS thread_id FROM new_rows ORDER BY business_id,work_order_id LOOP
   PERFORM public.field_chat_signal_emit(r.business_id,'job',r.thread_id,'message');
  END LOOP;
 ELSIF TG_TABLE_NAME='staff_conversation_messages' THEN
  FOR r IN SELECT DISTINCT business_id,conversation_id AS thread_id FROM new_rows ORDER BY business_id,conversation_id LOOP
   PERFORM public.field_chat_signal_emit(r.business_id,'staff',r.thread_id,'message');
  END LOOP;
 ELSIF TG_TABLE_NAME='field_message_receipts' THEN
  IF TG_OP='INSERT' THEN
   FOR r IN SELECT DISTINCT a.business_id,a.kind,a.thread_id FROM new_rows n JOIN public.field_message_alerts a ON a.id=n.alert_id AND a.business_id=n.business_id AND a.user_id=n.user_id ORDER BY a.business_id,a.kind,a.thread_id LOOP
    PERFORM public.field_chat_signal_emit(r.business_id,r.kind,r.thread_id,'receipt');
   END LOOP;
  ELSE
   FOR r IN SELECT DISTINCT a.business_id,a.kind,a.thread_id FROM new_rows n JOIN old_rows o ON o.alert_id=n.alert_id JOIN public.field_message_alerts a ON a.id=n.alert_id AND a.business_id=n.business_id AND a.user_id=n.user_id WHERE n.delivered_at IS DISTINCT FROM o.delivered_at OR n.seen_at IS DISTINCT FROM o.seen_at ORDER BY a.business_id,a.kind,a.thread_id LOOP
    PERFORM public.field_chat_signal_emit(r.business_id,r.kind,r.thread_id,'receipt');
   END LOOP;
  END IF;
 ELSIF TG_TABLE_NAME='field_chat_typing' THEN
  IF TG_OP='DELETE' THEN
   FOR r IN SELECT DISTINCT business_id,kind,thread_id FROM old_rows ORDER BY business_id,kind,thread_id LOOP
    PERFORM public.field_chat_signal_emit(r.business_id,r.kind,r.thread_id,'typing');
   END LOOP;
  ELSIF TG_OP='INSERT' THEN
   FOR r IN SELECT DISTINCT business_id,kind,thread_id FROM new_rows ORDER BY business_id,kind,thread_id LOOP
    PERFORM public.field_chat_signal_emit(r.business_id,r.kind,r.thread_id,'typing');
   END LOOP;
  ELSE
   FOR r IN SELECT DISTINCT n.business_id,n.kind,n.thread_id FROM new_rows n JOIN old_rows o USING(business_id,kind,thread_id,user_id) WHERE n.expires_at IS DISTINCT FROM o.expires_at ORDER BY n.business_id,n.kind,n.thread_id LOOP
    PERFORM public.field_chat_signal_emit(r.business_id,r.kind,r.thread_id,'typing');
   END LOOP;
  END IF;
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 -- Never sacrifice a valid company record for a failed best-effort hint.
 -- No query, identity, payload or private exception detail enters logs.
 RAISE LOG 'Field chat signal emission skipped (SQLSTATE %)',SQLSTATE;
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.field_chat_signal_changes() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER field_signal_job_message AFTER INSERT ON public.work_order_updates REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
CREATE TRIGGER field_signal_staff_message AFTER INSERT ON public.staff_conversation_messages REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
CREATE TRIGGER field_signal_receipt_insert AFTER INSERT ON public.field_message_receipts REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
CREATE TRIGGER field_signal_receipt_update AFTER UPDATE ON public.field_message_receipts REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
CREATE TRIGGER field_signal_typing_insert AFTER INSERT ON public.field_chat_typing REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
CREATE TRIGGER field_signal_typing_update AFTER UPDATE ON public.field_chat_typing REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
CREATE TRIGGER field_signal_typing_delete AFTER DELETE ON public.field_chat_typing REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.field_chat_signal_changes();
ALTER PUBLICATION supabase_realtime ADD TABLE public.field_chat_signals;
