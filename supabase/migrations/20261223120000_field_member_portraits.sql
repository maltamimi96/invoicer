-- Additive private thumbnails. Run once through the migration ledger; an existing
-- object is a preflight conflict, never silently replace its schema or policies.
-- Depends on 20261218120000_staff_conversations.sql (staff_chat_member).
CREATE FUNCTION public.field_portrait_png_valid(p_png text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 v_data bytea; v_size integer; v_pos integer:=8; v_len bigint; v_kind text;
 v_width bigint; v_height bigint; v_idat boolean:=false; v_header boolean:=false;
 v_crc bigint; v_expected bigint; v_crc_table bigint[]:=ARRAY[]::bigint[]; v_i integer; v_j integer; v_chunk bytea;
BEGIN
 -- Canonical raw base64 only: reject data URLs, whitespace, bad padding and
 -- oversized input before decoding. Structural validation does not decompress
 -- IDAT; the native image decoder must still reject undecodable image content.
 IF p_png IS NULL OR octet_length(p_png)>349528 OR p_png !~ '^[A-Za-z0-9+/]+={0,2}$' THEN RETURN false; END IF;
 BEGIN v_data:=decode(p_png,'base64'); EXCEPTION WHEN invalid_parameter_value THEN RETURN false; END;
 v_size:=octet_length(v_data);
 IF v_size<57 OR v_size>262144 OR replace(encode(v_data,'base64'),E'\n','')<>p_png OR substring(v_data FROM 1 FOR 8)<>decode('89504e470d0a1a0a','hex') THEN RETURN false; END IF;
 -- PNG CRC-32 checks catch corrupted chunks as well as truncated framing.
 FOR v_i IN 0..255 LOOP
  v_crc:=v_i;
  FOR v_j IN 1..8 LOOP
   IF (v_crc & 1)=1 THEN v_crc:=(v_crc >> 1) # 3988292384::bigint; ELSE v_crc:=v_crc >> 1; END IF;
  END LOOP;
  v_crc_table:=array_append(v_crc_table,v_crc);
 END LOOP;
 WHILE v_pos<v_size LOOP
  IF v_pos+12>v_size THEN RETURN false; END IF;
  v_len:=get_byte(v_data,v_pos)::bigint*16777216+get_byte(v_data,v_pos+1)*65536+get_byte(v_data,v_pos+2)*256+get_byte(v_data,v_pos+3);
  IF v_len>262144 OR v_pos+12+v_len>v_size THEN RETURN false; END IF;
  v_chunk:=substring(v_data FROM v_pos+5 FOR 4);
  FOR v_i IN 0..3 LOOP
   IF NOT (get_byte(v_chunk,v_i) BETWEEN 65 AND 90 OR get_byte(v_chunk,v_i) BETWEEN 97 AND 122) THEN RETURN false; END IF;
  END LOOP;
  v_kind:=encode(v_chunk,'hex');
  v_crc:=4294967295;
  FOR v_i IN (v_pos+4)..(v_pos+7+v_len::integer) LOOP
   v_crc:=(v_crc >> 8) # v_crc_table[((v_crc # get_byte(v_data,v_i)) & 255)::integer+1];
  END LOOP;
  v_i:=v_pos+8+v_len::integer;
  v_expected:=get_byte(v_data,v_i)::bigint*16777216+get_byte(v_data,v_i+1)*65536+get_byte(v_data,v_i+2)*256+get_byte(v_data,v_i+3);
  IF (v_crc # 4294967295::bigint)<>v_expected THEN RETURN false; END IF;
  IF NOT v_header THEN
   IF v_kind<>'49484452' OR v_len<>13 THEN RETURN false; END IF;
   v_width:=get_byte(v_data,v_pos+8)::bigint*16777216+get_byte(v_data,v_pos+9)*65536+get_byte(v_data,v_pos+10)*256+get_byte(v_data,v_pos+11);
   v_height:=get_byte(v_data,v_pos+12)::bigint*16777216+get_byte(v_data,v_pos+13)*65536+get_byte(v_data,v_pos+14)*256+get_byte(v_data,v_pos+15);
   IF v_width NOT BETWEEN 1 AND 512 OR v_height NOT BETWEEN 1 AND 512
    OR get_byte(v_data,v_pos+18)<>0 OR get_byte(v_data,v_pos+19)<>0 OR get_byte(v_data,v_pos+20) NOT IN (0,1)
    OR NOT ((get_byte(v_data,v_pos+17)=0 AND get_byte(v_data,v_pos+16) IN (1,2,4,8,16))
     OR (get_byte(v_data,v_pos+17) IN (2,4,6) AND get_byte(v_data,v_pos+16) IN (8,16))
     OR (get_byte(v_data,v_pos+17)=3 AND get_byte(v_data,v_pos+16) IN (1,2,4,8))) THEN RETURN false; END IF;
   v_header:=true;
  ELSIF v_kind='49484452' THEN RETURN false;
  ELSIF v_kind='49444154' THEN v_idat:=v_idat OR v_len>0;
  ELSIF v_kind='49454e44' THEN RETURN v_len=0 AND v_idat AND v_pos+12=v_size;
  END IF;
  v_pos:=v_pos+12+v_len::integer;
 END LOOP;
 RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.field_portrait_png_valid(text) FROM PUBLIC,anon,authenticated;
CREATE TABLE public.field_member_portraits (
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 png_base64 text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (business_id,user_id)
);
CREATE FUNCTION public.field_portrait_access(p_business_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND public.staff_chat_member(p_business_id,auth.uid(),false) AND public.staff_chat_member(p_business_id,p_user_id,false);
$$;
REVOKE ALL ON FUNCTION public.field_portrait_access(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.field_portrait_access(uuid,uuid) TO authenticated;
CREATE FUNCTION public.field_portrait_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.business_id IS DISTINCT FROM OLD.business_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
  RAISE EXCEPTION 'Portrait keys are immutable' USING ERRCODE='42501';
 END IF;
 IF auth.uid() IS NULL OR NEW.user_id IS DISTINCT FROM auth.uid() OR NOT public.field_portrait_access(NEW.business_id,NEW.user_id) THEN
  RAISE EXCEPTION 'Portrait access denied' USING ERRCODE='42501';
 END IF;
 IF NOT public.field_portrait_png_valid(NEW.png_base64) THEN RAISE EXCEPTION 'Invalid portrait PNG' USING ERRCODE='22023'; END IF;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.field_portrait_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER field_portrait_before_write BEFORE INSERT OR UPDATE ON public.field_member_portraits FOR EACH ROW EXECUTE FUNCTION public.field_portrait_guard();
ALTER TABLE public.field_member_portraits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_member_portraits FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.field_member_portraits TO authenticated;
CREATE POLICY field_portrait_read ON public.field_member_portraits FOR SELECT TO authenticated USING(public.field_portrait_access(business_id,user_id));
CREATE POLICY field_portrait_insert ON public.field_member_portraits FOR INSERT TO authenticated WITH CHECK(user_id=auth.uid() AND public.field_portrait_access(business_id,user_id));
CREATE POLICY field_portrait_update ON public.field_member_portraits FOR UPDATE TO authenticated USING(user_id=auth.uid() AND public.field_portrait_access(business_id,user_id)) WITH CHECK(user_id=auth.uid() AND public.field_portrait_access(business_id,user_id));
CREATE POLICY field_portrait_delete ON public.field_member_portraits FOR DELETE TO authenticated USING(user_id=auth.uid() AND public.field_portrait_access(business_id,user_id));
