-- Opt-in push delivery; no schedules, network calls or existing-row backfills.
CREATE TABLE public.field_push_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id),
 business_id uuid NOT NULL REFERENCES public.businesses(id), token text NOT NULL UNIQUE,
 generation uuid NOT NULL DEFAULT gen_random_uuid(), enabled boolean NOT NULL DEFAULT true,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
 CHECK (token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$')
);
CREATE TABLE public.field_push_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), alert_id uuid NOT NULL REFERENCES public.field_message_alerts(id),
 device_id uuid NOT NULL REFERENCES public.field_push_devices(id), generation uuid NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','sending','receipt','delivered','cancelled','failed','unknown')),
 attempts integer NOT NULL DEFAULT 0, receipt_attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT now(), lease_id uuid, lease_until timestamptz,
 ticket_id text, last_code text, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(alert_id,device_id)
);
CREATE INDEX field_push_due ON public.field_push_outbox(available_at) WHERE state IN ('pending','receipt','leased','sending');
ALTER TABLE public.field_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_push_devices,public.field_push_outbox FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.field_push_device(p_business_id uuid,p_token text,p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid();
BEGIN
 IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_enabled IS NULL OR p_token IS NULL OR p_token !~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$' THEN RAISE EXCEPTION 'Invalid device' USING ERRCODE='22023'; END IF;
 IF NOT p_enabled THEN
  UPDATE public.field_push_devices SET enabled=false,generation=gen_random_uuid() WHERE token=p_token AND user_id=v_actor;
  RETURN;
 END IF;
 IF NOT coalesce(public.staff_chat_member(p_business_id,v_actor,false),false) THEN RAISE EXCEPTION 'Business access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO public.field_push_devices(user_id,business_id,token) VALUES(v_actor,p_business_id,p_token)
 ON CONFLICT(token) DO UPDATE SET user_id=excluded.user_id,business_id=excluded.business_id,enabled=true,expires_at=now()+interval '30 days',generation=CASE WHEN field_push_devices.business_id=excluded.business_id AND field_push_devices.enabled THEN field_push_devices.generation ELSE gen_random_uuid() END
 WHERE field_push_devices.user_id=v_actor OR NOT field_push_devices.enabled;
 IF NOT FOUND THEN RAISE EXCEPTION 'Device unavailable' USING ERRCODE='42501'; END IF;
END;
$$;
CREATE FUNCTION public.field_push_enqueue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.field_push_outbox(alert_id,device_id,generation)
 SELECT NEW.id,d.id,d.generation FROM public.field_push_devices d
 WHERE d.user_id=NEW.user_id AND d.business_id=NEW.business_id AND d.enabled AND d.expires_at>now() AND NEW.read_at IS NULL
 AND public.field_access(NEW.business_id,NEW.kind,NEW.thread_id,NEW.user_id)
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END;
$$;
CREATE TRIGGER field_push_alert AFTER INSERT ON public.field_message_alerts FOR EACH ROW EXECUTE FUNCTION public.field_push_enqueue();
CREATE FUNCTION public.field_push_claim(p_limit integer DEFAULT 20)
RETURNS TABLE(id uuid,lease_id uuid,phase text,ticket_id text) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 -- A crashed sender may have reached Expo: never resend an expired sending lease.
 UPDATE public.field_push_outbox o SET state=CASE WHEN o.ticket_id IS NULL THEN 'unknown' ELSE 'receipt' END,last_code='lease_expired' WHERE o.state='sending' AND o.lease_until<now();
 RETURN QUERY
 WITH candidates AS (
 SELECT o.id FROM public.field_push_outbox o WHERE o.available_at<=now() AND
 (o.state IN ('pending','receipt') OR (o.state='leased' AND o.lease_until<now()))
 ORDER BY o.available_at,o.id LIMIT greatest(1,least(coalesce(p_limit,20),100)) FOR UPDATE SKIP LOCKED
 ) UPDATE public.field_push_outbox o SET state='leased',lease_id=gen_random_uuid(),lease_until=now()+interval '2 minutes'
 FROM candidates c WHERE c.id=o.id RETURNING o.id,o.lease_id,CASE WHEN o.ticket_id IS NULL THEN 'send' ELSE 'receipt' END,o.ticket_id;
END;
$$;
CREATE FUNCTION public.field_push_authorize(p_id uuid,p_lease_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.field_push_outbox; d public.field_push_devices; a public.field_message_alerts;
BEGIN
 SELECT * INTO o FROM public.field_push_outbox WHERE id=p_id AND lease_id=p_lease_id AND state='leased' AND lease_until>now() FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO d FROM public.field_push_devices WHERE id=o.device_id;
 SELECT * INTO a FROM public.field_message_alerts WHERE id=o.alert_id;
 IF NOT coalesce(d.enabled AND d.expires_at>now() AND d.generation=o.generation AND d.user_id=a.user_id AND d.business_id=a.business_id AND a.read_at IS NULL
 AND a.created_at>now()-interval '24 hours' AND public.field_access(a.business_id,a.kind,a.thread_id,a.user_id)
 AND public.field_message_exists(a.business_id,a.kind,a.thread_id,a.message_id),false) THEN
 UPDATE public.field_push_outbox SET state='cancelled',last_code='not_eligible' WHERE id=o.id; RETURN NULL;
 END IF;
 UPDATE public.field_push_outbox SET state='sending',attempts=attempts+CASE WHEN ticket_id IS NULL THEN 1 ELSE 0 END,receipt_attempts=receipt_attempts+CASE WHEN ticket_id IS NOT NULL THEN 1 ELSE 0 END WHERE id=o.id;
 RETURN jsonb_build_object('to',d.token,'alert',a.id,'ticket',o.ticket_id);
END;
$$;
CREATE FUNCTION public.field_push_finish(p_id uuid,p_lease_id uuid,p_result text,p_ticket text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.field_push_outbox;
BEGIN
 SELECT * INTO o FROM public.field_push_outbox WHERE id=p_id AND lease_id=p_lease_id AND state='sending' AND lease_until>now() FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 IF p_result='invalid_token' THEN
 UPDATE public.field_push_devices SET enabled=false WHERE id=o.device_id AND generation=o.generation;
 END IF;
 IF p_result='ticket' AND p_ticket IS NOT NULL AND char_length(p_ticket) BETWEEN 1 AND 200 AND o.ticket_id IS NULL THEN
 UPDATE public.field_push_outbox SET state='receipt',ticket_id=p_ticket,available_at=now()+interval '15 minutes',lease_id=NULL WHERE id=o.id;
 ELSIF p_result='delivered' AND o.ticket_id IS NOT NULL THEN UPDATE public.field_push_outbox SET state='delivered',lease_id=NULL WHERE id=o.id;
 ELSIF p_result='retry' AND ((o.ticket_id IS NULL AND o.attempts<5) OR (o.ticket_id IS NOT NULL AND o.receipt_attempts<20)) THEN
 UPDATE public.field_push_outbox SET state=CASE WHEN ticket_id IS NULL THEN 'pending' ELSE 'receipt' END,available_at=now()+make_interval(secs=>least(3600,60*power(2,least(o.attempts+o.receipt_attempts,6)))::integer),lease_id=NULL,last_code='retry' WHERE id=o.id;
 ELSE UPDATE public.field_push_outbox SET state=CASE WHEN p_result='unknown' THEN 'unknown' ELSE 'failed' END,last_code=CASE WHEN p_result IN ('unknown','invalid_token','failed','retry') THEN p_result ELSE 'invalid_result' END,lease_id=NULL WHERE id=o.id;
 END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.field_push_device(uuid,text,boolean),public.field_push_enqueue(),public.field_push_claim(integer),public.field_push_authorize(uuid,uuid),public.field_push_finish(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.field_push_device(uuid,text,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.field_push_claim(integer),public.field_push_authorize(uuid,uuid),public.field_push_finish(uuid,uuid,text,text) TO service_role;
