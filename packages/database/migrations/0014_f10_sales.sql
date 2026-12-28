CREATE TABLE "sales_numbers" (
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"last" bigint NOT NULL,
	CONSTRAINT "sales_number_key" PRIMARY KEY("organization_id","kind"),
	CONSTRAINT "sales_number_valid" CHECK ("sales_numbers"."kind" IN ('SO','SR') AND "sales_numbers"."last" > 0)
);
--> statement-breakpoint
CREATE TABLE "sales_order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"order_version" integer NOT NULL,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_event_order_version" UNIQUE("organization_id","order_id","order_version"),
	CONSTRAINT "sales_event_fields" CHECK ("sales_order_events"."order_version" > 0 AND jsonb_typeof("sales_order_events"."metadata") = 'object'
    AND ("sales_order_events"."reason" IS NULL OR char_length("sales_order_events"."reason") BETWEEN 1 AND 400 AND "sales_order_events"."reason" !~ '[[:cntrl:]]'))
);
--> statement-breakpoint
CREATE TABLE "sales_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"ordered" bigint NOT NULL,
	"dispatched" bigint DEFAULT 0 NOT NULL,
	"returned" bigint DEFAULT 0 NOT NULL,
	"base_per_unit" bigint NOT NULL,
	"unit_price" numeric NOT NULL,
	"tax_bps" integer NOT NULL,
	"discount_bps" integer NOT NULL,
	CONSTRAINT "sales_item_order_variant" UNIQUE("organization_id","order_id","variant_id"),
	CONSTRAINT "sales_item_reservation_scope" UNIQUE("organization_id","warehouse_id","variant_id","id"),
	CONSTRAINT "sales_item_fields" CHECK ("sales_order_items"."ordered" > 0 AND "sales_order_items"."dispatched" IN (0,"sales_order_items"."ordered")
    AND "sales_order_items"."returned" BETWEEN 0 AND "sales_order_items"."dispatched" AND "sales_order_items"."base_per_unit" > 0
    AND "sales_order_items"."unit_price" >= 0 AND "sales_order_items"."unit_price" < 100000000000000 AND scale("sales_order_items"."unit_price") <= 4
    AND "sales_order_items"."tax_bps" BETWEEN 0 AND 10000 AND "sales_order_items"."discount_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "sales_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"address_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"creator_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_name" text NOT NULL,
	"address_snapshot" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"subtotal" numeric DEFAULT '0' NOT NULL,
	"discount" numeric DEFAULT '0' NOT NULL,
	"tax" numeric DEFAULT '0' NOT NULL,
	"total" numeric DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_order_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_order_warehouse_id" UNIQUE("organization_id","warehouse_id","id"),
	CONSTRAINT "sales_order_tenant_number" UNIQUE("organization_id","number"),
	CONSTRAINT "sales_order_fields" CHECK ("sales_orders"."number" ~ '^SO-[0-9]{8,19}$' AND "sales_orders"."version" > 0 AND "sales_orders"."currency" ~ '^[A-Z]{3}$'
    AND "sales_orders"."status" IN ('draft','reserved','picking','packed','needs_reservation','dispatched','delivered','cancelled')
    AND "sales_orders"."subtotal" >= "sales_orders"."discount" AND "sales_orders"."discount" >= 0 AND "sales_orders"."tax" >= 0
    AND "sales_orders"."total" = "sales_orders"."subtotal" - "sales_orders"."discount" + "sales_orders"."tax" AND "sales_orders"."total" < 100000000000000)
);
--> statement-breakpoint
ALTER TABLE "sales_numbers" ADD CONSTRAINT "sales_numbers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_events" ADD CONSTRAINT "sales_event_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."sales_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_events" ADD CONSTRAINT "sales_event_command_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_events" ADD CONSTRAINT "sales_event_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_item_order_fk" FOREIGN KEY ("organization_id","warehouse_id","order_id") REFERENCES "public"."sales_orders"("organization_id","warehouse_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_item_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_order_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_order_address_fk" FOREIGN KEY ("organization_id","customer_id","address_id") REFERENCES "public"."customer_addresses"("organization_id","customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_order_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_order_creator_fk" FOREIGN KEY ("organization_id","creator_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_item_variant_idx" ON "sales_order_items" USING btree ("organization_id","variant_id");--> statement-breakpoint
CREATE INDEX "sales_order_customer_status" ON "sales_orders" USING btree ("organization_id","customer_id","status");--> statement-breakpoint
CREATE INDEX "sales_order_warehouse_status" ON "sales_orders" USING btree ("organization_id","warehouse_id","status");
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOREACH relation IN ARRAY ARRAY['sales_numbers','sales_orders','sales_order_items','sales_order_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f10_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,helper);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I',relation,helper);
    IF relation<>'sales_order_events' THEN EXECUTE format('GRANT UPDATE ON public.%I TO %I',relation,helper); END IF;
  END LOOP;
  EXECUTE format('GRANT DELETE ON public.sales_order_items TO %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key='sales:read';
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_number(p_org uuid,p_kind text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE value text;
BEGIN
  INSERT INTO public.sales_numbers AS numbers(organization_id,kind,last) VALUES(p_org,p_kind,1)
  ON CONFLICT ON CONSTRAINT sales_number_key DO UPDATE SET last=numbers.last+1 RETURNING last::text INTO value;
  RETURN p_kind||'-'||lpad(value,greatest(8,length(value)),'0');
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_event(p_cmd public.inventory_commands,p_order public.sales_orders,
  p_action text,p_reason text,p_request text,p_time timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb := jsonb_build_object('id',p_order.id);
BEGIN
  IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.sales_order_events(organization_id,order_id,operation_id,actor_id,action,order_version,reason,occurred_at)
  VALUES(p_order.organization_id,p_order.id,p_cmd.id,p_cmd.actor_id,p_action,p_order.version,p_reason,p_time);
  INSERT INTO public.outbox_events(organization_id,operation_id,aggregate_type,aggregate_id,aggregate_version,event_type,payload,occurred_at)
  VALUES(p_order.organization_id,p_cmd.id,'sales_order',p_order.id,p_order.version,'sales.order.changed.v1',
    jsonb_build_object('status',p_order.status,'warehouseId',p_order.warehouse_id,'action',p_action),p_time);
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_order.organization_id,p_cmd.actor_id,'sales.'||p_action,'sales_order',p_order.id,
    jsonb_build_object('status',p_order.status,'version',p_order.version),p_request);
  UPDATE public.inventory_commands SET result=jsonb_build_object('id',p_order.id)
    WHERE (organization_id,id)=(p_order.organization_id,p_cmd.id);
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_draft_lines(p_order public.sales_orders,p_lines jsonb,p_price_authority boolean)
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
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 50
    OR EXISTS (SELECT FROM jsonb_array_elements(p_lines) i GROUP BY (i->>'variantId')::uuid HAVING count(*)>1)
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
    INSERT INTO public.sales_order_items(organization_id,order_id,warehouse_id,variant_id,sku,name,ordered,base_per_unit,unit_price,tax_bps,discount_bps)
    VALUES(p_order.organization_id,p_order.id,p_order.warehouse_id,variant.id,variant.sku,product_name,quantity,
      variant.base_per_unit,price,tax_rate,discount_rate);
  END LOOP;
  SELECT sum(a.subtotal) AS subtotal,sum(a.discount) AS discount,sum(a.tax) AS tax INTO amounts
    FROM public.sales_order_items i CROSS JOIN LATERAL public.f09_line_amounts(i.unit_price,i.ordered,i.base_per_unit,
      i.tax_bps,i.discount_bps,public.f09_digits(p_order.currency)) a
    WHERE (i.organization_id,i.order_id)=(p_order.organization_id,p_order.id);
  UPDATE public.sales_orders SET subtotal=amounts.subtotal,discount=amounts.discount,tax=amounts.tax,
    total=amounts.subtotal-amounts.discount+amounts.tax
    WHERE (organization_id,id)=(p_order.organization_id,p_order.id) RETURNING * INTO p_order;
  RETURN p_order;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_draft(p_org uuid,p_session text,p_order uuid,p_input jsonb,p_key text,p_request text)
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
CREATE FUNCTION public.f10_sales_can_read(o public.sales_orders,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f07_allowed(o.organization_id,p_actor,'sales:read',ARRAY[o.warehouse_id])
    OR (o.status<>'draft' AND (public.f07_allowed(o.organization_id,p_actor,'sales:fulfill',ARRAY[o.warehouse_id])
      OR public.f07_allowed(o.organization_id,p_actor,'sales:dispatch',ARRAY[o.warehouse_id])))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_projection(o public.sales_orders,p_actor uuid,p_details boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  pii boolean := public.f07_allowed(o.organization_id,p_actor,'sales:read',ARRAY[o.warehouse_id])
    AND public.f09_has(o.organization_id,p_actor,'customer:read');
  money boolean := public.f07_allowed(o.organization_id,p_actor,'sales:read',ARRAY[o.warehouse_id])
    AND public.f09_has(o.organization_id,p_actor,'product:sell-price:read');
  result jsonb;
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
    result := result || jsonb_build_object('lines',coalesce((SELECT jsonb_agg(
      jsonb_build_object('id',i.id,'variantId',i.variant_id,'sku',i.sku,'name',i.name,'ordered',i.ordered::text,
        'dispatched',i.dispatched::text,'returned',i.returned::text)
      || CASE WHEN money THEN jsonb_build_object('unitPrice',trim_scale(i.unit_price)::text,'basePerUnit',i.base_per_unit::text,
        'discountBps',i.discount_bps,'taxBps',i.tax_bps) ELSE '{}'::jsonb END
      || CASE WHEN o.status='draft' THEN jsonb_build_object('available',coalesce((SELECT sum(b.physical-b.reserved-b.unusable)
        FROM public.stock_batches b LEFT JOIN public.inventory_policies policy
          ON (policy.organization_id,policy.warehouse_id,policy.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
        WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(i.organization_id,i.warehouse_id,i.variant_id)
          AND public.f07_lot_eligible(b,coalesce(policy.min_shelf_life,0),statement_timestamp())),0)::text) ELSE '{}'::jsonb END
      ORDER BY i.sku,i.id) FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id)),'[]'::jsonb));
  END IF;
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_read(p_org uuid,p_session text,p_view text,p_id uuid,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  order_row public.sales_orders;
  cursor_id uuid := (p_filter->>'after')::uuid;
  location uuid := (p_filter->>'warehouseId')::uuid;
  search_filter text := p_filter->>'search';
  result jsonb;
BEGIN
  IF p_view IN ('list','customer') THEN
    IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key IN ('sales:read','sales:fulfill','sales:dispatch'))
      THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    IF p_view='customer' AND (NOT public.f09_has(p_org,actor,'customer:read') OR NOT EXISTS (
      SELECT FROM public.customers c WHERE (c.organization_id,c.id)=(p_org,p_id))) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF char_length(search_filter)>120 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    SELECT coalesce(jsonb_agg(public.f10_sales_projection(page.order_row,actor,false) ORDER BY page.id),'[]'::jsonb) INTO result
    FROM (SELECT o AS order_row,o.id FROM public.sales_orders o WHERE o.organization_id=p_org
      AND (p_view<>'customer' OR o.customer_id=p_id)
      AND (cursor_id IS NULL OR o.id>cursor_id) AND (location IS NULL OR o.warehouse_id=location)
      AND (p_filter->>'status' IS NULL OR o.status=p_filter->>'status')
      AND (p_filter->>'from' IS NULL OR o.created_at>=(p_filter->>'from')::date::timestamp AT TIME ZONE 'UTC')
      AND (p_filter->>'through' IS NULL OR o.created_at<((p_filter->>'through')::date+1)::timestamp AT TIME ZONE 'UTC')
      AND (search_filter IS NULL OR strpos(lower(o.number),lower(search_filter))>0)
      AND public.f10_sales_can_read(o,actor) ORDER BY o.id LIMIT 51) page;
    RETURN jsonb_build_object('items',result-50,'nextCursor',CASE WHEN jsonb_array_length(result)=51 THEN result->49->>'id' END);
  END IF;
  SELECT * INTO order_row FROM public.sales_orders WHERE (organization_id,id)=(p_org,p_id);
  IF NOT FOUND OR public.f10_sales_can_read(order_row,actor) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_view='detail' THEN RETURN public.f10_sales_projection(order_row,actor,true); END IF;
  IF p_view='timeline' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'version',e.order_version,'occurredAt',e.occurred_at)
      ORDER BY e.order_version),'[]'::jsonb) INTO result FROM public.sales_order_events e WHERE (e.organization_id,e.order_id)=(p_org,p_id);
    RETURN result;
  END IF;
  RAISE EXCEPTION USING ERRCODE='SG422';
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  routine record;
BEGIN
  FOR routine IN SELECT proname,p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND starts_with(proname,'f10_sales_') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine.signature);
    IF routine.proname IN ('f10_sales_read','f10_sales_draft') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,runtime);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
END
$$;
