ALTER TABLE "sales_order_items" DROP CONSTRAINT "sales_item_order_variant";--> statement-breakpoint
ALTER TABLE "sales_orders" DROP CONSTRAINT "sales_order_fields";--> statement-breakpoint
ALTER TABLE "stock_reservations" ALTER COLUMN "fixture_owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD COLUMN "sales_item_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD COLUMN "catalog_price" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "pricing_overridden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservation_sales_item_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","sales_item_id") REFERENCES "public"."sales_order_items"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_reservation_active_sales_item" ON "stock_reservations" USING btree ("organization_id","sales_item_id") WHERE "stock_reservations"."status" = 'active';--> statement-breakpoint
CREATE INDEX "sales_item_order_variant" ON "sales_order_items" USING btree ("organization_id","order_id","variant_id");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservation_exactly_one_owner" CHECK (num_nonnulls("stock_reservations"."fixture_owner_id","stock_reservations"."sales_item_id") = 1);--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_order_fields" CHECK ("sales_orders"."number" ~ '^SO-[0-9]{8,19}$' AND "sales_orders"."version" > 0 AND "sales_orders"."currency" ~ '^[A-Z]{3}$'
    AND "sales_orders"."status" IN ('draft','reserved','picking','packed','needs_reservation','dispatched','delivered','cancelled')
    AND "sales_orders"."subtotal" >= "sales_orders"."discount" AND "sales_orders"."discount" >= 0 AND "sales_orders"."tax" >= 0
    AND "sales_orders"."subtotal" < 100000000000000
    AND "sales_orders"."total" = "sales_orders"."subtotal" - "sales_orders"."discount" + "sales_orders"."tax" AND "sales_orders"."total" < 100000000000000);
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  IF current_database()<>'supplygrid_test' THEN
    ALTER TABLE public.stock_reservations DROP CONSTRAINT stock_reservations_inactive;
    ALTER TABLE public.stock_reservations ADD CONSTRAINT stock_reservation_no_fixture CHECK (fixture_owner_id IS NULL);
  END IF;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('sales:fulfill','sales:dispatch');
--> statement-breakpoint
CREATE FUNCTION public.f07_reserve_for_owner(p_cmd public.inventory_commands,p_input jsonb,p_now timestamptz,p_expiry timestamptz,p_note text,p_owner_kind text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  warehouse uuid := (p_input->>'warehouseId')::uuid;
  variant uuid := (p_input->>'variantId')::uuid;
  owner_id uuid := (p_input->>'ownerId')::uuid;
  quantity_left bigint;
  portion bigint;
  row_number integer := 0;
  header_id uuid;
  lot public.stock_batches;
  base_factor bigint;
  minimum integer;
BEGIN
  SELECT CASE p_input->>'basis' WHEN 'base' THEN 1 WHEN 'unit' THEN v.base_per_unit WHEN 'pack' THEN v.base_per_pack END,
    greatest(coalesce(ip.min_shelf_life,0),coalesce((p_input->>'minShelfLife')::integer,0))
  INTO base_factor,minimum FROM public.product_variants v
    JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
    JOIN public.warehouses w ON (w.organization_id,w.id)=(v.organization_id,warehouse)
    LEFT JOIN public.inventory_policies ip ON (ip.organization_id,ip.warehouse_id,ip.variant_id)=(v.organization_id,warehouse,v.id)
    WHERE (v.organization_id,v.id)=(p_cmd.organization_id,variant) AND w.status='active' AND NOT (v.archived OR p.archived);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_owner_kind='fixture' THEN
    IF current_database()<>'supplygrid_test' OR session_user<>'supplygrid_test_runtime' THEN
      RAISE EXCEPTION USING ERRCODE='SG403';
    END IF;
    IF NOT EXISTS (SELECT FROM public.inventory_test_owners o
      WHERE (o.organization_id,o.warehouse_id,o.variant_id,o.id)=(p_cmd.organization_id,warehouse,variant,owner_id))
      THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  ELSIF p_owner_kind='sales' THEN
    IF p_expiry IS NULL OR NOT EXISTS (SELECT FROM public.sales_order_items i JOIN public.sales_orders o
      ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
      WHERE (i.organization_id,i.warehouse_id,i.variant_id,i.id)=(p_cmd.organization_id,warehouse,variant,owner_id)
        AND i.ordered=(p_input->>'quantity')::bigint AND p_input->>'basis'='base'
        AND o.status IN ('draft','needs_reservation'))
      THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  IF EXISTS (SELECT FROM public.stock_reservations r
    WHERE (r.organization_id,r.warehouse_id,r.variant_id,r.status)=(p_cmd.organization_id,warehouse,variant,'active')
      AND ((p_owner_kind='fixture' AND r.fixture_owner_id=owner_id) OR (p_owner_kind='sales' AND r.sales_item_id=owner_id)))
    THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF minimum NOT BETWEEN 0 AND 3650 OR coalesce((p_input->>'minShelfLife')::integer,0)<0
    OR (p_input->>'basis'='base' AND p_input->>'quantity' LIKE '%.%') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  quantity_left := public.f07_quantity(p_input->>'quantity',base_factor,false);
  PERFORM 1 FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
    AND b.physical-b.reserved-b.unusable>=quantity_left FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
    ORDER BY b.id FOR UPDATE;
  INSERT INTO public.stock_reservations(organization_id,warehouse_id,variant_id,fixture_owner_id,sales_item_id,original,min_shelf_life,expires_at,created_at,updated_at)
  VALUES(p_cmd.organization_id,warehouse,variant,CASE WHEN p_owner_kind='fixture' THEN owner_id END,
    CASE WHEN p_owner_kind='sales' THEN owner_id END,quantity_left,minimum,p_expiry,p_now,p_now) RETURNING id INTO header_id;
  FOR lot IN SELECT b.* FROM public.stock_batches b
    LEFT JOIN public.stock_batch_codes c ON (c.organization_id,c.warehouse_id,c.variant_id,c.code)
      =(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
    WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
      AND b.physical-b.reserved-b.unusable>0 AND public.f07_eligible(c.expires_on,c.expiry_timezone,minimum,p_now,b.on_hold)
    ORDER BY c.expires_on NULLS LAST,b.received_at,b.id
  LOOP
    portion := least(quantity_left,lot.physical-lot.reserved-lot.unusable);
    row_number := row_number+1;
    INSERT INTO public.reservation_allocations(organization_id,warehouse_id,variant_id,reservation_id,batch_id,sequence,original)
    VALUES(p_cmd.organization_id,warehouse,variant,header_id,lot.id,row_number,portion);
    PERFORM public.f07_move(p_cmd,lot,'SALES_RESERVATION','stock_reservation',header_id,0,portion,0,p_note,p_now);
    quantity_left := quantity_left-portion;
    EXIT WHEN quantity_left=0;
  END LOOP;
  IF quantity_left<>0 THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  RETURN header_id;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f07_reserve_line(p_cmd public.inventory_commands,p_input jsonb,
  p_now timestamptz,p_expiry timestamptz,p_note text)
RETURNS uuid LANGUAGE sql SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f07_reserve_for_owner(p_cmd,p_input,p_now,p_expiry,p_note,'fixture')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.f07_reserve_for_owner(public.inventory_commands,jsonb,timestamptz,timestamptz,text,text) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_allocations(o public.sales_orders,p_active boolean,p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('itemId',i.id,'reservationId',r.id,'batchId',b.id,'batchCode',b.batch_code,
    'quantity',(CASE WHEN p_active THEN a.original-a.released-a.consumed ELSE a.consumed END)::text,
    'expiresOn',c.expires_on,'eligible',r.status='active' AND r.expires_at>p_at AND
      public.f07_eligible(c.expires_on,c.expiry_timezone,greatest(r.min_shelf_life,coalesce(policy.min_shelf_life,0)),p_at,b.on_hold))
    ORDER BY r.id,b.id),'[]'::jsonb)
  FROM public.sales_order_items i JOIN public.stock_reservations r
    ON (r.organization_id,r.warehouse_id,r.variant_id,r.sales_item_id)=(i.organization_id,i.warehouse_id,i.variant_id,i.id)
  JOIN public.reservation_allocations a ON (a.organization_id,a.reservation_id)=(r.organization_id,r.id)
  JOIN public.stock_batches b ON (b.organization_id,b.warehouse_id,b.variant_id,b.id)=(a.organization_id,a.warehouse_id,a.variant_id,a.batch_id)
  LEFT JOIN public.stock_batch_codes c ON (c.organization_id,c.warehouse_id,c.variant_id,c.code)
    =(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
  LEFT JOIN public.inventory_policies policy ON (policy.organization_id,policy.warehouse_id,policy.variant_id)
    =(b.organization_id,b.warehouse_id,b.variant_id)
  WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id)
    AND CASE WHEN p_active THEN r.status='active' AND a.original>a.released+a.consumed ELSE a.consumed>0 END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_verify_allocations(p_expected jsonb,p_actual jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE actual jsonb;
BEGIN
  IF jsonb_typeof(p_actual) IS DISTINCT FROM 'array' OR jsonb_array_length(p_actual)<>jsonb_array_length(p_expected)
    OR jsonb_array_length(p_expected)=0 THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  SELECT jsonb_agg(value ORDER BY value->>'reservationId',value->>'batchId') INTO actual FROM jsonb_array_elements(p_actual);
  IF actual IS DISTINCT FROM (SELECT jsonb_agg(value - ARRAY['itemId','expiresOn','eligible'] ORDER BY value->>'reservationId',value->>'batchId')
    FROM jsonb_array_elements(p_expected)) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_actions(o public.sales_orders,p_actor uuid,p_allocations jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT to_jsonb(array_remove(ARRAY[
    CASE WHEN o.status='draft' AND a.can_sell AND (NOT o.pricing_overridden OR a.is_owner) THEN 'edit' END,
    CASE WHEN o.status IN ('draft','needs_reservation') AND a.can_sell THEN 'confirm' END,
    CASE WHEN o.status IN ('draft','reserved','needs_reservation') AND a.can_sell
      OR o.status IN ('picking','packed') AND a.can_sell AND a.can_fulfill THEN 'cancel' END,
    CASE WHEN o.status='reserved' AND a.can_fulfill AND a.usable THEN 'pick' END,
    CASE WHEN o.status='picking' AND a.can_fulfill AND a.usable THEN 'pack' END,
    CASE WHEN o.status='packed' AND a.can_dispatch AND a.usable THEN 'dispatch' END,
    CASE WHEN o.status='dispatched' AND a.can_dispatch THEN 'deliver' END,
    CASE WHEN o.status IN ('reserved','picking','packed') AND a.can_fulfill AND NOT a.usable THEN 'recover' END
  ],NULL)) FROM (SELECT
    public.f07_allowed(o.organization_id,p_actor,'sales:create',ARRAY[o.warehouse_id]) AS can_sell,
    public.f07_allowed(o.organization_id,p_actor,'sales:fulfill',ARRAY[o.warehouse_id]) AS can_fulfill,
    public.f07_allowed(o.organization_id,p_actor,'sales:dispatch',ARRAY[o.warehouse_id]) AS can_dispatch,
    EXISTS (SELECT FROM public.organizations WHERE id=o.organization_id AND owner_membership_id=p_actor) AS is_owner,
    jsonb_array_length(p_allocations)>0 AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_allocations) a
      WHERE (a->>'eligible')::boolean IS DISTINCT FROM true) AS usable) a
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_work(p_org uuid,p_session text,p_action text,p_order uuid,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  o public.sales_orders;
  loc uuid[];
  permission_key text;
  command public.inventory_commands;
  now_at timestamptz;
  line public.sales_order_items;
  header public.stock_reservations;
  allocations jsonb;
  settle_input jsonb;
  reason text := nullif(btrim(p_input->>'reason'),'');
  next_status text;
  settle_action text;
BEGIN
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT * INTO o FROM public.sales_orders WHERE (organization_id,id)=(p_org,p_order) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  loc := ARRAY[o.warehouse_id];
  permission_key := CASE
    WHEN p_action IN ('confirm','cancel') THEN 'sales:create'
    WHEN p_action IN ('pick','pack','recover','expire') THEN 'sales:fulfill'
    WHEN p_action IN ('dispatch','deliver') THEN 'sales:dispatch' END;
  actor := public.f07_actor(p_org,p_session,true);
  IF permission_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF public.f07_allowed(p_org,actor,permission_key,loc) IS DISTINCT FROM true OR
    (p_action='cancel' AND p_input ? 'allocations' AND public.f07_allowed(p_org,actor,'sales:fulfill',loc) IS DISTINCT FROM true)
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  command := public.f07_begin_command(p_org,actor,'sales.'||p_action,p_key,p_input||jsonb_build_object('orderId',p_order),loc);
  IF command.result<>'{}'::jsonb THEN RETURN command.result; END IF;
  IF o.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id)=(p_org,o.warehouse_id) AND status='active')
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action IN ('cancel','recover','expire') AND (reason IS NULL OR char_length(reason)>400 OR reason ~ '[[:cntrl:]]')
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_action IN ('confirm','pick','pack','dispatch','recover','expire') OR (p_action='cancel' AND o.status IN ('reserved','picking','packed')) THEN
    PERFORM 1 FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(p_org,p_order)
      ORDER BY i.variant_id,i.id FOR UPDATE;
    PERFORM 1 FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id)=(p_org,o.warehouse_id)
      AND EXISTS (SELECT FROM public.sales_order_items i WHERE (i.organization_id,i.order_id,i.variant_id)=(p_org,p_order,b.variant_id))
      ORDER BY b.warehouse_id,b.variant_id FOR UPDATE;
    PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id)=(p_org,o.warehouse_id)
      AND EXISTS (SELECT FROM public.sales_order_items i WHERE (i.organization_id,i.order_id,i.variant_id)=(p_org,p_order,b.variant_id))
      ORDER BY b.warehouse_id,b.variant_id,b.id FOR UPDATE;
  END IF;
  PERFORM public.f07_actor(p_org,p_session,true);
  now_at := clock_timestamp();
  allocations := public.f10_sales_allocations(o,true,now_at);
  CASE p_action
    WHEN 'confirm' THEN
      IF o.status NOT IN ('draft','needs_reservation') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF NOT EXISTS (SELECT FROM public.customers c JOIN public.customer_addresses a
        ON (a.organization_id,a.customer_id)=(c.organization_id,c.id)
        WHERE (c.organization_id,c.id,a.id)=(p_org,o.customer_id,o.address_id) AND c.active AND a.active)
        THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
      IF o.status='draft' AND EXISTS (SELECT FROM public.sales_order_items i JOIN public.product_variants v
        ON (v.organization_id,v.id)=(i.organization_id,i.variant_id) WHERE (i.organization_id,i.order_id)=(p_org,p_order)
        AND i.catalog_price AND (i.unit_price,o.currency) IS DISTINCT FROM (v.selling_price,v.currency))
        THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
      FOR line IN SELECT * FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(p_org,p_order) ORDER BY i.variant_id,i.id LOOP
        PERFORM public.f07_reserve_for_owner(command,jsonb_build_object('warehouseId',line.warehouse_id,'variantId',line.variant_id,
          'ownerId',line.id,'basis','base','quantity',line.ordered::text),now_at,now_at+interval '24 hours','Sales confirmation','sales');
      END LOOP;
      IF jsonb_array_length(public.f10_sales_allocations(o,true,now_at)) NOT BETWEEN 1 AND 1000
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      next_status := 'reserved';
    WHEN 'pick','pack','dispatch' THEN
      IF o.status<>(CASE p_action WHEN 'pick' THEN 'reserved' WHEN 'pack' THEN 'picking' ELSE 'packed' END)
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF jsonb_array_length(allocations)=0 OR EXISTS (SELECT FROM jsonb_array_elements(allocations) a
        WHERE (a->>'eligible')::boolean IS DISTINCT FROM true) THEN RAISE EXCEPTION USING ERRCODE='SG414'; END IF;
      IF p_action IN ('pick','pack') THEN
        PERFORM public.f10_sales_verify_allocations(allocations,p_input->'allocations');
      ELSE
        settle_action := 'consume';
      END IF;
      next_status := CASE p_action WHEN 'pick' THEN 'picking' WHEN 'pack' THEN 'packed' ELSE 'dispatched' END;
    WHEN 'deliver' THEN
      IF o.status<>'dispatched' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      next_status := 'delivered';
    WHEN 'cancel','recover','expire' THEN
      IF (p_action='cancel' AND o.status NOT IN ('draft','reserved','picking','packed','needs_reservation')) OR
         (p_action<>'cancel' AND o.status NOT IN ('reserved','picking','packed')) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF o.status IN ('picking','packed') THEN
        IF public.f07_allowed(p_org,actor,'sales:fulfill',loc) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
        PERFORM public.f10_sales_verify_allocations(allocations,p_input->'allocations');
      END IF;
      IF p_action='recover' AND NOT EXISTS (SELECT FROM jsonb_array_elements(allocations) a
        WHERE (a->>'eligible')::boolean IS DISTINCT FROM true) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF o.status IN ('reserved','picking','packed') THEN settle_action := CASE WHEN p_action='expire' THEN 'expire' ELSE 'release' END; END IF;
      next_status := CASE WHEN p_action='cancel' THEN 'cancelled' ELSE 'needs_reservation' END;
  END CASE;
  IF settle_action IS NOT NULL THEN
    FOR header IN SELECT r.* FROM public.stock_reservations r JOIN public.sales_order_items i
      ON (r.organization_id,r.warehouse_id,r.variant_id,r.sales_item_id)=(i.organization_id,i.warehouse_id,i.variant_id,i.id)
      WHERE (i.organization_id,i.order_id)=(p_org,p_order) AND r.status='active' ORDER BY r.warehouse_id,r.variant_id,r.id LOOP
      settle_input := jsonb_build_object('version',header.version);
      IF settle_action='consume' THEN
        settle_input := settle_input || jsonb_build_object('allocations',(SELECT jsonb_agg(jsonb_build_object(
          'batchId',a->>'batchId','quantity',a->>'quantity')) FROM jsonb_array_elements(allocations) a WHERE a->>'reservationId'=header.id::text));
      END IF;
      PERFORM public.f07_settle_reservation(command,header,settle_input,settle_action,now_at,coalesce(reason,'Sales dispatch'));
    END LOOP;
    IF settle_action='consume' THEN
      UPDATE public.sales_order_items i SET dispatched=ordered WHERE (i.organization_id,i.order_id)=(p_org,p_order)
        AND i.ordered=(SELECT coalesce(sum(r.consumed),0) FROM public.stock_reservations r
          WHERE (r.organization_id,r.warehouse_id,r.variant_id,r.sales_item_id)=(i.organization_id,i.warehouse_id,i.variant_id,i.id));
      IF EXISTS (SELECT FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(p_org,p_order) AND i.dispatched<>i.ordered)
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    END IF;
  END IF;
  UPDATE public.sales_orders SET status=next_status,version=version+1,updated_at=now_at
    WHERE (organization_id,id)=(p_org,p_order) RETURNING * INTO o;
  RETURN public.f10_sales_event(command,o,p_action,reason,p_request,now_at);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f10_sales_draft_lines(p_order public.sales_orders,p_lines jsonb,p_price_authority boolean)
RETURNS public.sales_orders LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  line jsonb;
  variant public.product_variants;
  product_name text;
  price numeric;
  quantity bigint;
  tax_rate integer;
  discount_rate integer;
  amounts record;
  overridden boolean := false;
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 50
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p_lines) ORDER BY (value->>'variantId')::uuid LOOP
    IF line->>'quantity' IS NULL OR line->>'quantity' !~ '^[1-9][0-9]{0,18}$'
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    quantity := public.f07_quantity(line->>'quantity',1,false);
    SELECT v.* INTO variant FROM public.product_variants v JOIN public.products p
      ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
    WHERE (v.organization_id,v.id)=(p_order.organization_id,(line->>'variantId')::uuid)
      AND NOT (v.archived OR p.archived);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    SELECT name INTO product_name FROM public.products WHERE (organization_id,id)=(variant.organization_id,variant.product_id);
    tax_rate := coalesce((line->>'taxBps')::integer,0);
    discount_rate := coalesce((line->>'discountBps')::integer,0);
    IF NOT p_price_authority AND (line->>'unitPrice' IS NOT NULL OR tax_rate<>0 OR discount_rate<>0)
      THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    IF line->>'unitPrice' IS NOT NULL AND line->>'unitPrice' !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$'
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    price := coalesce((line->>'unitPrice')::numeric,CASE WHEN variant.currency=p_order.currency THEN variant.selling_price END);
    IF price IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    overridden := overridden OR line->>'unitPrice' IS NOT NULL OR tax_rate<>0 OR discount_rate<>0;
    INSERT INTO public.sales_order_items(organization_id,order_id,warehouse_id,variant_id,sku,name,ordered,base_per_unit,unit_price,
      catalog_price,tax_bps,discount_bps)
    VALUES(p_order.organization_id,p_order.id,p_order.warehouse_id,variant.id,variant.sku,product_name,quantity,
      variant.base_per_unit,price,line->>'unitPrice' IS NULL,tax_rate,discount_rate);
  END LOOP;
  SELECT sum(a.subtotal) AS subtotal,sum(a.discount) AS discount,sum(a.tax) AS tax INTO amounts
    FROM public.sales_order_items i CROSS JOIN LATERAL public.f09_line_amounts(i.unit_price,i.ordered,i.base_per_unit,
      i.tax_bps,i.discount_bps,public.f09_digits(p_order.currency)) a
    WHERE (i.organization_id,i.order_id)=(p_order.organization_id,p_order.id);
  UPDATE public.sales_orders SET subtotal=amounts.subtotal,discount=amounts.discount,tax=amounts.tax,
    total=amounts.subtotal-amounts.discount+amounts.tax,pricing_overridden=overridden
    WHERE (organization_id,id)=(p_order.organization_id,p_order.id) RETURNING * INTO p_order;
  RETURN p_order;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f10_sales_draft(p_org uuid,p_session text,p_order uuid,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  order_row public.sales_orders;
  customer public.customers;
  address_row public.customer_addresses;
  location uuid := (p_input->>'warehouseId')::uuid;
  locations uuid[] := ARRAY[location];
  command public.inventory_commands;
  denomination text;
  can_override boolean;
  now_at timestamptz;
BEGIN
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>32768 OR location IS NULL
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_order IS NOT NULL THEN
    SELECT * INTO order_row FROM public.sales_orders WHERE (organization_id,id)=(p_org,p_order) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    locations := ARRAY(SELECT DISTINCT id FROM unnest(ARRAY[location,order_row.warehouse_id]) id ORDER BY id);
  END IF;
  actor := public.f07_actor(p_org,p_session,true);
  IF public.f07_allowed(p_org,actor,'sales:create',locations) IS DISTINCT FROM true
    OR NOT public.f09_has(p_org,actor,'customer:read') THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  command := public.f07_begin_command(p_org,actor,'sales.draft',p_key,p_input||jsonb_build_object('orderId',p_order),locations);
  IF command.result<>'{}'::jsonb THEN
    IF public.f07_allowed(p_org,actor,'sales:create',command.warehouse_ids) IS DISTINCT FROM true
      OR NOT EXISTS (SELECT FROM public.sales_orders existing WHERE (existing.organization_id,existing.id)=(p_org,(command.result->>'id')::uuid)
        AND public.f07_allowed(p_org,actor,'sales:create',ARRAY[existing.warehouse_id])) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    RETURN command.result;
  END IF;
  IF p_order IS NOT NULL AND order_row.status<>'draft' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF p_order IS NOT NULL AND order_row.version IS DISTINCT FROM (p_input->>'version')::integer
    THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id)=(p_org,location) AND status='active')
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO customer FROM public.customers WHERE (organization_id,id)=(p_org,(p_input->>'customerId')::uuid) AND active;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO address_row FROM public.customer_addresses
    WHERE (organization_id,customer_id,id)=(p_org,customer.id,(p_input->>'addressId')::uuid) AND active;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT currency,owner_membership_id=actor INTO denomination,can_override FROM public.organizations WHERE id=p_org;
  IF p_order IS NOT NULL AND order_row.pricing_overridden AND NOT can_override THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  now_at := clock_timestamp();
  IF p_order IS NULL THEN
    INSERT INTO public.sales_orders(organization_id,customer_id,address_id,warehouse_id,creator_id,number,customer_name,
      address_snapshot,currency,created_at,updated_at)
    VALUES(p_org,customer.id,address_row.id,location,actor,public.f10_sales_number(p_org,'SO'),customer.name,
      address_row.address,denomination,now_at,now_at) RETURNING * INTO order_row;
  ELSE
    DELETE FROM public.sales_order_items WHERE (organization_id,order_id)=(p_org,p_order);
    UPDATE public.sales_orders SET customer_id=customer.id,address_id=address_row.id,warehouse_id=location,
      customer_name=customer.name,address_snapshot=address_row.address,currency=denomination,version=version+1,updated_at=now_at
      WHERE (organization_id,id)=(p_org,p_order) RETURNING * INTO order_row;
  END IF;
  order_row := public.f10_sales_draft_lines(order_row,p_input->'lines',can_override);
  UPDATE public.organizations SET catalog_currency_locked=true WHERE id=p_org AND NOT catalog_currency_locked;
  RETURN public.f10_sales_event(command,order_row,CASE WHEN p_order IS NULL THEN 'create' ELSE 'edit' END,NULL,p_request,now_at);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f10_sales_can_read(o public.sales_orders,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f07_allowed(o.organization_id,p_actor,'sales:read',ARRAY[o.warehouse_id])
    OR (o.status IN ('reserved','picking','packed','needs_reservation','dispatched','delivered') AND (public.f07_allowed(o.organization_id,p_actor,'sales:fulfill',ARRAY[o.warehouse_id])
      OR public.f07_allowed(o.organization_id,p_actor,'sales:dispatch',ARRAY[o.warehouse_id])))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f10_sales_projection(o public.sales_orders,p_actor uuid,p_details boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  pii boolean := public.f07_allowed(o.organization_id,p_actor,'sales:read',ARRAY[o.warehouse_id])
    AND public.f09_has(o.organization_id,p_actor,'customer:read');
  money boolean := public.f07_allowed(o.organization_id,p_actor,'sales:read',ARRAY[o.warehouse_id])
    AND public.f09_has(o.organization_id,p_actor,'product:sell-price:read');
  result jsonb;
  allocations jsonb;
  expiry timestamptz;
BEGIN
  SELECT jsonb_build_object('id',o.id,'number',o.number,'warehouseId',o.warehouse_id,'warehouseName',w.name,
    'status',o.status,'version',o.version,'createdAt',o.created_at,'updatedAt',o.updated_at)
  INTO result FROM public.warehouses w WHERE (w.organization_id,w.id)=(o.organization_id,o.warehouse_id);
  IF pii THEN
    result := result || jsonb_build_object('customerId',o.customer_id,'customerName',o.customer_name);
    IF p_details THEN result := result || jsonb_build_object('addressId',o.address_id,'address',o.address_snapshot); END IF;
  END IF;
  IF money THEN
    result := result || jsonb_build_object('currency',o.currency,'subtotal',trim_scale(o.subtotal)::text,
      'discount',trim_scale(o.discount)::text,'tax',trim_scale(o.tax)::text,'total',trim_scale(o.total)::text);
  END IF;
  IF p_details THEN
    allocations := public.f10_sales_allocations(o,o.status NOT IN ('dispatched','delivered'),statement_timestamp());
    SELECT min(r.expires_at) INTO expiry FROM public.stock_reservations r JOIN public.sales_order_items i
      ON (r.organization_id,r.warehouse_id,r.variant_id,r.sales_item_id)=(i.organization_id,i.warehouse_id,i.variant_id,i.id)
      WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id) AND r.status='active';
    result := result || jsonb_build_object('allocations',allocations,'reservationExpiresAt',expiry,
      'actions',public.f10_sales_actions(o,p_actor,allocations));
    IF money THEN result := result || jsonb_build_object('pricingOverridden',o.pricing_overridden); END IF;
    result := result || jsonb_build_object('lines',coalesce((SELECT jsonb_agg(
      jsonb_build_object('id',i.id,'variantId',i.variant_id,'sku',i.sku,'name',i.name,'ordered',i.ordered::text,
        'dispatched',i.dispatched::text,'returned',i.returned::text)
      || CASE WHEN money THEN jsonb_build_object('unitPrice',trim_scale(i.unit_price)::text,'basePerUnit',i.base_per_unit::text,
        'discountBps',i.discount_bps,'taxBps',i.tax_bps,'catalogPrice',i.catalog_price) ELSE '{}'::jsonb END
      || CASE WHEN o.status='draft' THEN jsonb_build_object('available',coalesce((SELECT sum(public.f07_lot_eligible(b,coalesce(policy.min_shelf_life,0),statement_timestamp()))
        FROM public.stock_batches b LEFT JOIN public.inventory_policies policy
          ON (policy.organization_id,policy.warehouse_id,policy.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
        WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(i.organization_id,i.warehouse_id,i.variant_id)),0)::text) ELSE '{}'::jsonb END
      ORDER BY i.sku,i.id) FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id)),'[]'::jsonb));
  END IF;
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_archive_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE blocked boolean := false;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'customers' THEN
      IF OLD.active AND NOT NEW.active THEN
        SELECT EXISTS (SELECT FROM public.sales_orders o WHERE (o.organization_id,o.customer_id)=(OLD.organization_id,OLD.id)
          AND o.status NOT IN ('delivered','cancelled')) INTO blocked;
      END IF;
    WHEN 'customer_addresses' THEN
      IF OLD.active AND NOT NEW.active THEN
        SELECT EXISTS (SELECT FROM public.sales_orders o WHERE (o.organization_id,o.customer_id,o.address_id)=(OLD.organization_id,OLD.customer_id,OLD.id)
          AND o.status IN ('draft','reserved','picking','packed','needs_reservation')) INTO blocked;
      END IF;
    WHEN 'warehouses' THEN
      IF OLD.status='active' AND NEW.status='archived' THEN
        SELECT EXISTS (SELECT FROM public.sales_orders o WHERE (o.organization_id,o.warehouse_id)=(OLD.organization_id,OLD.id)
          AND o.status NOT IN ('delivered','cancelled')) INTO blocked;
      END IF;
    WHEN 'products' THEN
      SELECT EXISTS (SELECT FROM public.sales_order_items i JOIN public.product_variants v
        ON (v.organization_id,v.id)=(i.organization_id,i.variant_id) JOIN public.sales_orders o
        ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
        WHERE (v.organization_id,v.product_id)=(OLD.organization_id,OLD.id)
          AND ((OLD.batch_tracking,OLD.expiry_tracking) IS DISTINCT FROM (NEW.batch_tracking,NEW.expiry_tracking)
            OR (NOT OLD.archived AND NEW.archived AND o.status NOT IN ('delivered','cancelled')))) INTO blocked;
    WHEN 'product_variants' THEN
      SELECT EXISTS (SELECT FROM public.sales_order_items i JOIN public.sales_orders o
        ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
        WHERE (i.organization_id,i.variant_id)=(OLD.organization_id,OLD.id)
          AND ((OLD.unit_id,OLD.base_per_unit,OLD.base_per_pack,OLD.pack_multiple)
            IS DISTINCT FROM (NEW.unit_id,NEW.base_per_unit,NEW.base_per_pack,NEW.pack_multiple)
            OR (NOT OLD.archived AND NEW.archived AND o.status NOT IN ('delivered','cancelled')))) INTO blocked;
  END CASE;
  IF blocked THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DO $$
DECLARE runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f10_sales_work(uuid,text,text,uuid,jsonb,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f10_sales_archive_guard() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f10_sales_allocations(public.sales_orders,boolean,timestamptz) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f10_sales_verify_allocations(jsonb,jsonb) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f10_sales_actions(public.sales_orders,uuid,jsonb) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f10_sales_work(uuid,text,text,uuid,jsonb,text,text) TO %I',runtime);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f10_sales_archive_guard() TO %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f10_sales_customer_archive BEFORE UPDATE OF active ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.f10_sales_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_sales_address_archive BEFORE UPDATE OF active ON public.customer_addresses
  FOR EACH ROW EXECUTE FUNCTION public.f10_sales_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_sales_warehouse_archive BEFORE UPDATE OF status ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.f10_sales_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_sales_product_archive BEFORE UPDATE OF archived,batch_tracking,expiry_tracking ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.f10_sales_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_sales_variant_archive BEFORE UPDATE OF archived,unit_id,base_per_unit,base_per_pack,pack_multiple ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.f10_sales_archive_guard();
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f10_sales_archive_guard() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
