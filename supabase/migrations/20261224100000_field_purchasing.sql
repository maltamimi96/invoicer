-- Additive internal purchasing. No supplier communication, historical backfill,
-- existing-table grant changes or deployment. One-shot ledger migration.
CREATE TABLE public.field_supplier_offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES public.businesses(id),
 product_id uuid NOT NULL REFERENCES public.products(id), supplier text NOT NULL CHECK(char_length(supplier) BETWEEN 1 AND 120),
 unit_cost numeric(12,2) NOT NULL CHECK(unit_cost>=0), lead_days integer NOT NULL CHECK(lead_days BETWEEN 0 AND 365),
 currency text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.field_purchase_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES public.businesses(id),
 job_id uuid NOT NULL REFERENCES public.work_orders(id), offer_id uuid NOT NULL REFERENCES public.field_supplier_offers(id),
 product_id uuid NOT NULL REFERENCES public.products(id), supplier text NOT NULL, unit_cost numeric(12,2) NOT NULL CHECK(unit_cost>=0),
 currency text NOT NULL, quantity numeric(12,3) NOT NULL CHECK(quantity>0), received numeric(12,3) NOT NULL DEFAULT 0 CHECK(received>=0 AND received<=quantity),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','ordered','partial','received','cancelled')),
 due_date date, reference text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX field_purchase_job ON public.field_purchase_orders(business_id,job_id,created_at DESC);
CREATE INDEX field_offer_business ON public.field_supplier_offers(business_id,product_id);
CREATE TABLE public.field_purchase_requests (
 business_id uuid NOT NULL REFERENCES public.businesses(id), actor_id uuid NOT NULL REFERENCES auth.users(id),
 key uuid NOT NULL, job_id uuid NOT NULL REFERENCES public.work_orders(id), action text NOT NULL, payload jsonb NOT NULL,
 PRIMARY KEY(business_id,actor_id,key)
);
ALTER TABLE public.field_supplier_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_purchase_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_supplier_offers,public.field_purchase_orders,public.field_purchase_requests FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.field_purchasing(p_business_id uuid,p_job_id uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid(); v_owner uuid; v_currency text; v_key uuid; v_product_id uuid; v_order_id uuid; v_offer_id uuid;
 v_qty numeric; v_cost numeric; v_days integer; v_date date; v_supplier text; v_allowed text[];
 v_old public.field_purchase_requests; v_order public.field_purchase_orders; v_offer public.field_supplier_offers; v_product public.products;
 v_repeat boolean:=false; v_snapshot jsonb;
BEGIN
 IF v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=p_business_id AND (b.user_id=v_actor OR EXISTS(SELECT 1 FROM public.business_members m WHERE m.business_id=b.id AND m.user_id=v_actor AND m.status='active' AND m.role='admin')))
 OR NOT EXISTS(SELECT 1 FROM public.work_orders WHERE business_id=p_business_id AND id=p_job_id) THEN RAISE EXCEPTION 'Purchasing access denied' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('load','offer','draft','approve','ordered','cancel','receive','use') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid purchasing request' USING ERRCODE='22023'; END IF;
 v_allowed:=CASE p_action WHEN 'load' THEN ARRAY[]::text[] WHEN 'offer' THEN ARRAY['key','product_id','supplier','unit_cost','lead_days'] WHEN 'draft' THEN ARRAY['key','offer_id','quantity','due_date'] WHEN 'ordered' THEN ARRAY['key','order_id','due_date'] WHEN 'receive' THEN ARRAY['key','order_id','quantity'] WHEN 'use' THEN ARRAY['key','product_id','quantity'] ELSE ARRAY['key','order_id'] END;
 IF (p_payload-v_allowed)<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid purchasing request' USING ERRCODE='22023'; END IF;
 -- Hold the exact authorization rows through the complete transaction, even
 -- for load. Ordering is business -> membership -> advisory -> job -> order/product.
 -- A committed revocation wins before these locks, or waits for this operation;
 -- authorization cannot expire while this call queues on a product row.
 SELECT user_id,currency INTO v_owner,v_currency FROM public.businesses WHERE id=p_business_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchasing access denied' USING ERRCODE='42501'; END IF;
 IF v_owner IS DISTINCT FROM v_actor THEN
  PERFORM 1 FROM public.business_members WHERE business_id=p_business_id AND user_id=v_actor AND status='active' AND role='admin' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchasing access denied' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text,724));
 PERFORM 1 FROM public.work_orders WHERE business_id=p_business_id AND id=p_job_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Purchasing access denied' USING ERRCODE='42501'; END IF;
 IF p_action<>'load' THEN
  BEGIN v_key:=(p_payload->>'key')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid purchasing request' USING ERRCODE='22023'; END;
  IF v_key IS NULL THEN RAISE EXCEPTION 'Invalid purchasing request' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_old FROM public.field_purchase_requests WHERE business_id=p_business_id AND actor_id=v_actor AND key=v_key;
  v_repeat:=FOUND;
  IF v_repeat AND (v_old.job_id IS DISTINCT FROM p_job_id OR v_old.action IS DISTINCT FROM p_action OR v_old.payload IS DISTINCT FROM p_payload) THEN RAISE EXCEPTION 'Request key reused with different payload' USING ERRCODE='22023'; END IF;
 END IF;
 IF NOT v_repeat AND p_action<>'load' THEN
  IF p_action IN ('draft','receive','use') THEN
   IF jsonb_typeof(p_payload->'quantity') IS DISTINCT FROM 'number' OR (p_payload->>'quantity') !~ '^[0-9]{1,9}(\.[0-9]{1,3})?$' THEN RAISE EXCEPTION 'Invalid quantity' USING ERRCODE='22023'; END IF;
   v_qty:=(p_payload->>'quantity')::numeric;
   IF v_qty<=0 THEN RAISE EXCEPTION 'Invalid quantity' USING ERRCODE='22023'; END IF;
  END IF;
  IF p_payload ? 'due_date' AND p_payload->'due_date'<>'null'::jsonb THEN
   BEGIN
    IF (p_payload->>'due_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'bad date'; END IF;
    v_date:=(p_payload->>'due_date')::date;
   EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Invalid due date' USING ERRCODE='22023'; END;
  END IF;
  IF p_action IN ('offer','use') THEN
   BEGIN v_product_id:=(p_payload->>'product_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid product' USING ERRCODE='22023'; END;
  ELSIF p_action='draft' THEN
   BEGIN v_offer_id:=(p_payload->>'offer_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid offer' USING ERRCODE='22023'; END;
   SELECT * INTO v_offer FROM public.field_supplier_offers WHERE id=v_offer_id AND business_id=p_business_id;
   IF NOT FOUND OR v_offer.currency IS DISTINCT FROM v_currency THEN RAISE EXCEPTION 'Invalid offer' USING ERRCODE='22023'; END IF;
   v_product_id:=v_offer.product_id;
  ELSE
   BEGIN v_order_id:=(p_payload->>'order_id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid order' USING ERRCODE='22023'; END;
   SELECT * INTO v_order FROM public.field_purchase_orders WHERE id=v_order_id AND business_id=p_business_id AND job_id=p_job_id FOR UPDATE;
   IF NOT FOUND OR v_order.currency IS DISTINCT FROM v_currency THEN RAISE EXCEPTION 'Invalid order' USING ERRCODE='22023'; END IF;
   v_product_id:=v_order.product_id;
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id=v_product_id AND business_id=p_business_id FOR UPDATE;
  IF NOT FOUND OR NOT v_product.track_stock OR v_product.archived THEN RAISE EXCEPTION 'Invalid product' USING ERRCODE='22023'; END IF;
  IF v_product.stock_qty::text IN ('NaN','Infinity','-Infinity') OR v_product.stock_qty<0 THEN RAISE EXCEPTION 'Invalid stock state' USING ERRCODE='22023'; END IF;
  IF p_action='offer' THEN
   v_supplier:=btrim(p_payload->>'supplier');
   IF jsonb_typeof(p_payload->'supplier') IS DISTINCT FROM 'string' OR char_length(v_supplier) NOT BETWEEN 1 AND 120
    OR jsonb_typeof(p_payload->'unit_cost') IS DISTINCT FROM 'number' OR (p_payload->>'unit_cost') !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$'
    OR jsonb_typeof(p_payload->'lead_days') IS DISTINCT FROM 'number' OR (p_payload->>'lead_days') !~ '^[0-9]{1,3}$' THEN RAISE EXCEPTION 'Invalid offer' USING ERRCODE='22023'; END IF;
   v_cost:=(p_payload->>'unit_cost')::numeric; v_days:=(p_payload->>'lead_days')::integer;
   IF v_days>365 THEN RAISE EXCEPTION 'Invalid offer' USING ERRCODE='22023'; END IF;
   INSERT INTO public.field_supplier_offers(business_id,product_id,supplier,unit_cost,lead_days,currency) VALUES(p_business_id,v_product_id,v_supplier,v_cost,v_days,v_currency);
  ELSIF p_action='draft' THEN
   v_order_id:=gen_random_uuid();
   INSERT INTO public.field_purchase_orders(id,business_id,job_id,offer_id,product_id,supplier,unit_cost,currency,quantity,due_date,reference)
   VALUES(v_order_id,p_business_id,p_job_id,v_offer_id,v_product_id,v_offer.supplier,v_offer.unit_cost,v_currency,v_qty,v_date,'PO-'||v_order_id::text);
  ELSIF p_action='approve' THEN
   IF v_order.status<>'draft' THEN RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023'; END IF;
   UPDATE public.field_purchase_orders SET status='approved' WHERE id=v_order.id;
  ELSIF p_action='ordered' THEN
   IF v_order.status<>'approved' THEN RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023'; END IF;
   UPDATE public.field_purchase_orders SET status='ordered',due_date=CASE WHEN p_payload ? 'due_date' THEN v_date ELSE due_date END WHERE id=v_order.id;
  ELSIF p_action='cancel' THEN
   IF v_order.status NOT IN ('draft','approved','ordered') OR v_order.received<>0 THEN RAISE EXCEPTION 'Invalid order transition' USING ERRCODE='22023'; END IF;
   UPDATE public.field_purchase_orders SET status='cancelled' WHERE id=v_order.id;
  ELSIF p_action='receive' THEN
   IF v_order.status NOT IN ('ordered','partial') OR v_order.received+v_qty>v_order.quantity THEN RAISE EXCEPTION 'Invalid receipt' USING ERRCODE='22023'; END IF;
   IF v_product.stock_qty>0 AND (v_product.unit_cost IS NULL OR v_product.unit_cost::text IN ('NaN','Infinity','-Infinity') OR v_product.unit_cost<0 OR v_product.unit_cost>=10000000000) THEN RAISE EXCEPTION 'Missing stock cost' USING ERRCODE='22023'; END IF;
   UPDATE public.products SET stock_qty=stock_qty+v_qty,unit_cost=round(((CASE WHEN stock_qty=0 THEN 0 ELSE stock_qty*unit_cost END)+v_qty*v_order.unit_cost)/(stock_qty+v_qty),2) WHERE id=v_product_id;
   UPDATE public.field_purchase_orders SET received=received+v_qty,status=CASE WHEN received+v_qty=quantity THEN 'received' ELSE 'partial' END WHERE id=v_order.id;
   INSERT INTO public.stock_movements(business_id,product_id,delta,reason,work_order_id,note,created_by) VALUES(p_business_id,v_product_id,v_qty,'received',p_job_id,v_order.reference,v_actor);
  ELSIF p_action='use' THEN
   IF v_product.stock_qty<v_qty THEN RAISE EXCEPTION 'Insufficient stock' USING ERRCODE='22023'; END IF;
   IF v_product.unit_cost IS NULL OR v_product.unit_cost::text IN ('NaN','Infinity','-Infinity') OR v_product.unit_cost<0 OR v_product.unit_cost>=10000000000 THEN RAISE EXCEPTION 'Missing stock cost' USING ERRCODE='22023'; END IF;
   UPDATE public.products SET stock_qty=stock_qty-v_qty WHERE id=v_product_id;
   INSERT INTO public.stock_movements(business_id,product_id,delta,reason,work_order_id,note,created_by) VALUES(p_business_id,v_product_id,-v_qty,'usage',p_job_id,'Used on job',v_actor);
   INSERT INTO public.job_materials(business_id,work_order_id,product_id,name,qty,unit,unit_cost,unit_price,added_by)
   VALUES(p_business_id,p_job_id,v_product_id,v_product.name,v_qty,v_product.unit,round(v_product.unit_cost,2),v_product.unit_price,v_actor);
  END IF;
  INSERT INTO public.field_purchase_requests(business_id,actor_id,key,job_id,action,payload) VALUES(p_business_id,v_actor,v_key,p_job_id,p_action,p_payload);
 END IF;
 SELECT jsonb_build_object(
  'products',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'unit',p.unit,'stock',p.stock_qty,'unit_cost',p.unit_cost,'sku',to_jsonb(p)->>'sku') ORDER BY p.name,p.id) FROM public.products p WHERE p.business_id=p_business_id AND p.track_stock AND NOT p.archived),'[]'::jsonb),
  'offers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'product_id',o.product_id,'supplier',o.supplier,'unit_cost',o.unit_cost,'lead_days',o.lead_days) ORDER BY o.created_at DESC,o.id) FROM public.field_supplier_offers o WHERE o.business_id=p_business_id AND o.currency=v_currency),'[]'::jsonb),
  'orders',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'product_id',o.product_id,'supplier',o.supplier,'unit_cost',o.unit_cost,'quantity',o.quantity,'received',o.received,'status',o.status,'due_date',o.due_date,'reference',o.reference,'created_at',o.created_at) ORDER BY o.created_at DESC,o.id) FROM public.field_purchase_orders o WHERE o.business_id=p_business_id AND o.job_id=p_job_id AND o.currency=v_currency),'[]'::jsonb),
  'movements',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'product_id',m.product_id,'delta',m.delta,'reason',m.reason,'created_at',m.created_at,'note',m.note) ORDER BY m.created_at DESC,m.id) FROM public.stock_movements m WHERE m.business_id=p_business_id AND m.work_order_id=p_job_id),'[]'::jsonb)
 ) INTO v_snapshot;
 RETURN v_snapshot;
END;
$$;
REVOKE ALL ON FUNCTION public.field_purchasing(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.field_purchasing(uuid,uuid,text,jsonb) TO authenticated;
