-- Atomic accepted-quote -> draft work-order handoff.
-- The quote remains the authoritative commercial document; this command only
-- creates the minimum linked delivery record and is idempotent under retry.

DO $$
BEGIN
  IF EXISTS(
    SELECT 1 FROM public.work_orders w
    GROUP BY w.business_id,w.number HAVING pg_catalog.count(*)>1
  ) THEN
    RAISE EXCEPTION 'cannot enforce work-order numbering: duplicate business number';
  END IF;
  IF to_regclass('public.work_orders_business_number_uidx') IS NOT NULL
     AND NOT EXISTS(
       SELECT 1 FROM pg_catalog.pg_index i
       WHERE i.indexrelid=to_regclass('public.work_orders_business_number_uidx')
         AND i.indrelid='public.work_orders'::regclass
         AND i.indisunique
         AND i.indpred IS NULL
         AND i.indexprs IS NULL
         AND i.indnkeyatts=2
         AND pg_catalog.pg_get_indexdef(i.indexrelid,1,TRUE)='business_id'
         AND pg_catalog.pg_get_indexdef(i.indexrelid,2,TRUE)='number'
     ) THEN
    RAISE EXCEPTION 'work_orders_business_number_uidx exists with an incompatible definition';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS work_orders_business_number_uidx
  ON public.work_orders(business_id,number);

CREATE OR REPLACE FUNCTION public.create_work_order_from_accepted_quote_v1(
  p_business_id UUID,
  p_quote_id UUID,
  p_actor_id UUID
)
RETURNS TABLE(
  quote_id UUID,
  work_order_id UUID,
  work_order_number TEXT,
  lead_id UUID,
  customer_id UUID,
  already_created BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_work_order public.work_orders%ROWTYPE;
  v_prefix TEXT;
  v_sequence INTEGER;
  v_number TEXT;
  v_scope TEXT;
  v_business_owner UUID;
  v_membership_id UUID;
  v_role TEXT := auth.role();
BEGIN
  IF p_business_id IS NULL OR p_quote_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'business, quote and actor are required' USING ERRCODE='22023';
  END IF;

  IF v_role IS NULL OR v_role NOT IN ('authenticated','service_role') THEN
    RAISE EXCEPTION 'authenticated or service actor required' USING ERRCODE='42501';
  END IF;
  IF v_role='authenticated' AND auth.uid() IS DISTINCT FROM p_actor_id THEN
    RAISE EXCEPTION 'actor does not match authenticated user' USING ERRCODE='42501';
  END IF;

  -- Lock the authority source before validating it. Owner transfer and member
  -- revocation therefore serialize with the command rather than racing it.
  SELECT b.user_id,b.work_order_prefix,b.work_order_next_number
  INTO v_business_owner,v_prefix,v_sequence
  FROM public.businesses b WHERE b.id=p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'business not found' USING ERRCODE='P0002';
  END IF;
  IF v_business_owner IS DISTINCT FROM p_actor_id THEN
    SELECT bm.id INTO v_membership_id
    FROM public.business_members bm
    WHERE bm.business_id=p_business_id AND bm.user_id=p_actor_id
      AND bm.status='active' AND bm.role IN ('admin','editor')
    ORDER BY bm.id
    LIMIT 1
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'actor cannot create work from quotes in this business'
        USING ERRCODE='42501';
    END IF;
  END IF;

  SELECT q.* INTO v_quote
  FROM public.quotes q
  WHERE q.id=p_quote_id AND q.business_id=p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quote not found in business' USING ERRCODE='P0002';
  END IF;
  IF v_quote.status<>'accepted' THEN
    RAISE EXCEPTION 'quote must be accepted' USING ERRCODE='55000';
  END IF;
  IF v_quote.customer_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.customers c
    WHERE c.id=v_quote.customer_id AND c.business_id=p_business_id
  ) THEN
    RAISE EXCEPTION 'quote customer is missing or outside the business'
      USING ERRCODE='23514';
  END IF;
  IF v_quote.lead_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.leads l
    WHERE l.id=v_quote.lead_id AND l.business_id=p_business_id
      AND l.customer_id=v_quote.customer_id
  ) THEN
    RAISE EXCEPTION 'quote Lead does not match its business and customer'
      USING ERRCODE='23514';
  END IF;

  IF v_quote.work_order_id IS NOT NULL THEN
    SELECT w.* INTO v_work_order
    FROM public.work_orders w
    WHERE w.id=v_quote.work_order_id
    FOR KEY SHARE;
    IF NOT FOUND
       OR v_work_order.business_id IS DISTINCT FROM p_business_id
       OR v_work_order.customer_id IS DISTINCT FROM v_quote.customer_id
       OR v_work_order.lead_id IS DISTINCT FROM v_quote.lead_id THEN
      RAISE EXCEPTION 'quote has an invalid work-order relationship'
        USING ERRCODE='23514';
    END IF;
    RETURN QUERY SELECT v_quote.id,v_work_order.id,v_work_order.number,
      v_work_order.lead_id,v_work_order.customer_id,TRUE;
    RETURN;
  END IF;

  IF v_sequence IS NULL OR v_sequence<1 OR v_sequence>=2147483647 THEN
    RAISE EXCEPTION 'work-order number allocation failed' USING ERRCODE='55000';
  END IF;
  v_prefix:=COALESCE(NULLIF(pg_catalog.btrim(v_prefix),''),'WO');
  LOOP
    v_number:=v_prefix||'-'||pg_catalog.lpad(
      v_sequence::TEXT,GREATEST(4,pg_catalog.length(v_sequence::TEXT)),'0');
    EXIT WHEN NOT EXISTS(
      SELECT 1 FROM public.work_orders w
      WHERE w.business_id=p_business_id AND w.number=v_number
    );
    v_sequence:=v_sequence+1;
    IF v_sequence>=2147483647 THEN
      RAISE EXCEPTION 'work-order number allocation exhausted' USING ERRCODE='54000';
    END IF;
  END LOOP;
  UPDATE public.businesses b SET work_order_next_number=v_sequence+1
  WHERE b.id=p_business_id;

  -- Build a delivery-only scope from a bounded number of valid line items.
  -- Financial fields and quote notes/terms are deliberately never read.
  SELECT pg_catalog.left(
    pg_catalog.string_agg(x.scope_line,E'\n' ORDER BY x.ordinality),8000)
  INTO v_scope
  FROM (
    SELECT e.ordinality,
      pg_catalog.left(e.item->>'quantity',32)||' x '||
      pg_catalog.regexp_replace(
        pg_catalog.btrim(pg_catalog.left(e.item->>'name',200)),
        '[[:space:]]+',' ','g')||
      CASE WHEN pg_catalog.jsonb_typeof(e.item->'description')='string'
             AND pg_catalog.btrim(e.item->>'description')<>''
        THEN E'\n  '||pg_catalog.regexp_replace(
          pg_catalog.btrim(pg_catalog.left(e.item->>'description',500)),
          '[[:space:]]+',' ','g')
        ELSE '' END AS scope_line
    FROM pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(v_quote.line_items)='array'
        THEN v_quote.line_items ELSE '[]'::JSONB END
    ) WITH ORDINALITY AS e(item,ordinality)
    WHERE pg_catalog.jsonb_typeof(e.item)='object'
      AND pg_catalog.jsonb_path_exists(
        e.item,'$ ? (@.quantity.type() == "number" && @.quantity > 0)')
      AND pg_catalog.length(e.item->>'quantity')<=32
      AND pg_catalog.jsonb_typeof(e.item->'name')='string'
      AND pg_catalog.btrim(e.item->>'name')<>''
    ORDER BY e.ordinality
    LIMIT 200
  ) x;
  v_scope:=COALESCE(NULLIF(v_scope,''),
    'Scope available on accepted quote '||
    COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.left(v_quote.number,200)),''),'(number unavailable)'));

  INSERT INTO public.work_orders(
    business_id,user_id,number,title,customer_id,lead_id,property_address,
    scope_of_work,
    status,assigned_to,assigned_to_email,assigned_to_profile_id,
    scheduled_date,start_time,end_time,photos
  ) VALUES(
    p_business_id,p_actor_id,v_number,'Work from quote '||v_quote.number,
    v_quote.customer_id,v_quote.lead_id,v_quote.property_address,
    v_scope,
    'draft',NULL,NULL,NULL,NULL,NULL,NULL,'[]'::JSONB
  ) RETURNING * INTO v_work_order;

  UPDATE public.quotes q SET work_order_id=v_work_order.id
  WHERE q.id=v_quote.id AND q.business_id=p_business_id AND q.work_order_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quote work-order link changed during handoff' USING ERRCODE='40001';
  END IF;

  RETURN QUERY SELECT v_quote.id,v_work_order.id,v_work_order.number,
    v_work_order.lead_id,v_work_order.customer_id,FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.create_work_order_from_accepted_quote_v1(UUID,UUID,UUID)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_work_order_from_accepted_quote_v1(UUID,UUID,UUID)
  TO authenticated,service_role;

COMMENT ON FUNCTION public.create_work_order_from_accepted_quote_v1(UUID,UUID,UUID) IS
  'Creates or returns one unscheduled, unassigned draft work order for an accepted same-business quote after current actor authorization.';
