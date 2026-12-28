CREATE TABLE "demand_history" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"sale_item_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"kind" text NOT NULL,
	"quantity" bigint NOT NULL,
	CONSTRAINT "demand_history_source_key" PRIMARY KEY("organization_id","operation_id","sale_item_id","kind"),
	CONSTRAINT "demand_history_fields" CHECK ("demand_history"."quantity" > 0 AND "demand_history"."kind" IN ('ordered','fulfilled','known_unmet','returned'))
);
--> statement-breakpoint
CREATE TABLE "sales_return_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"role_key" text DEFAULT 'operations_manager' NOT NULL,
	"role_generation" timestamp with time zone DEFAULT now() NOT NULL,
	"delegated_by" uuid NOT NULL,
	"delegation_generation" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"maximum" numeric NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "sales_return_grant_scope" UNIQUE("organization_id","warehouse_id","member_id","id"),
	CONSTRAINT "sales_return_grant_fields" CHECK ("sales_return_grants"."member_id" <> "sales_return_grants"."delegated_by" AND "sales_return_grants"."role_key" = 'operations_manager' AND "sales_return_grants"."currency" ~ '^[A-Z]{3}$'
    AND "sales_return_grants"."maximum" >= 0 AND "sales_return_grants"."maximum" < 100000000000000 AND scale("sales_return_grants"."maximum") <= 4)
);
--> statement-breakpoint
CREATE TABLE "sales_return_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"sale_item_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"receipt_lot_id" uuid,
	"quantity" bigint NOT NULL,
	"condition" text,
	"disposition" text,
	CONSTRAINT "sales_return_lot_key" UNIQUE("organization_id","return_id","reservation_id","batch_id"),
	CONSTRAINT "sales_return_item_fields" CHECK ("sales_return_items"."quantity" > 0 AND ("sales_return_items"."condition" IS NULL) = ("sales_return_items"."disposition" IS NULL)
    AND ("sales_return_items"."condition" IS NULL OR "sales_return_items"."condition" IN ('sound','damaged','expired','unverified'))
    AND ("sales_return_items"."disposition" IS NULL OR "sales_return_items"."disposition" IN ('sellable','quarantine','noncustody','disposal'))
    AND ("sales_return_items"."disposition" IS DISTINCT FROM 'sellable' OR "sales_return_items"."condition" = 'sound')
    AND ("sales_return_items"."receipt_lot_id" IS NULL OR "sales_return_items"."disposition" IN ('sellable','quarantine')))
);
--> statement-breakpoint
CREATE TABLE "sales_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"requester" uuid NOT NULL,
	"inspector" uuid,
	"approver" uuid,
	"grant_id" uuid,
	"number" text NOT NULL,
	"reference" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_return_order_id" UNIQUE("organization_id","order_id","id"),
	CONSTRAINT "sales_return_number" UNIQUE("organization_id","number"),
	CONSTRAINT "sales_return_order_reference" UNIQUE("organization_id","order_id","reference"),
	CONSTRAINT "sales_return_fields" CHECK ("sales_returns"."number" ~ '^SR-[0-9]{8,19}$' AND "sales_returns"."reference" ~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$'
    AND char_length("sales_returns"."reason") BETWEEN 1 AND 400 AND "sales_returns"."reason" !~ '[[:cntrl:]]' AND "sales_returns"."version" > 0
    AND "sales_returns"."status" IN ('requested','inspected','approved','executed','rejected')
    AND ("sales_returns"."status" IN ('requested','rejected') OR "sales_returns"."inspector" IS NOT NULL)
    AND ("sales_returns"."approver" IS NULL) = ("sales_returns"."grant_id" IS NULL)
    AND ("sales_returns"."approver" IS NOT NULL) = ("sales_returns"."status" IN ('approved','executed'))
    AND ("sales_returns"."approver" IS NULL OR ("sales_returns"."approver" <> "sales_returns"."requester" AND "sales_returns"."approver" <> "sales_returns"."inspector")))
);
--> statement-breakpoint
ALTER TABLE "sales_orders" DROP CONSTRAINT "sales_order_fields";--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "demand_history" ADD CONSTRAINT "demand_history_sale_item_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","sale_item_id") REFERENCES "public"."sales_order_items"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_history" ADD CONSTRAINT "demand_history_command_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_grants" ADD CONSTRAINT "sales_return_grant_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_grants" ADD CONSTRAINT "sales_return_grant_member_fk" FOREIGN KEY ("organization_id","member_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_grants" ADD CONSTRAINT "sales_return_grant_role_fk" FOREIGN KEY ("organization_id","role_id","role_key") REFERENCES "public"."roles"("organization_id","id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_grants" ADD CONSTRAINT "sales_return_grant_delegator_fk" FOREIGN KEY ("organization_id","delegated_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_item_return_fk" FOREIGN KEY ("organization_id","order_id","return_id") REFERENCES "public"."sales_returns"("organization_id","order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_item_original_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","sale_item_id") REFERENCES "public"."sales_order_items"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_item_allocation_fk" FOREIGN KEY ("organization_id","reservation_id","batch_id") REFERENCES "public"."reservation_allocations"("organization_id","reservation_id","batch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_receipt_lot_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","receipt_lot_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_return_order_fk" FOREIGN KEY ("organization_id","warehouse_id","order_id") REFERENCES "public"."sales_orders"("organization_id","warehouse_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_return_requester_fk" FOREIGN KEY ("organization_id","requester") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_return_inspector_fk" FOREIGN KEY ("organization_id","inspector") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_return_approval_fk" FOREIGN KEY ("organization_id","warehouse_id","approver","grant_id") REFERENCES "public"."sales_return_grants"("organization_id","warehouse_id","member_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "demand_history_period" ON "demand_history" USING btree ("organization_id","warehouse_id","variant_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_return_live_grant" ON "sales_return_grants" USING btree ("organization_id","warehouse_id","member_id") WHERE "sales_return_grants"."active";--> statement-breakpoint
CREATE INDEX "sales_return_origin_lot_idx" ON "sales_return_items" USING btree ("organization_id","reservation_id","batch_id");--> statement-breakpoint
CREATE INDEX "sales_return_warehouse_status" ON "sales_returns" USING btree ("organization_id","warehouse_id","status");--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_order_fields" CHECK ("sales_orders"."number" ~ '^SO-[0-9]{8,19}$' AND "sales_orders"."version" > 0 AND "sales_orders"."currency" ~ '^[A-Z]{3}$'
    AND "sales_orders"."status" IN ('draft','reserved','picking','packed','needs_reservation','dispatched','delivered','cancelled')
    AND ("sales_orders"."notes" IS NULL OR char_length("sales_orders"."notes") BETWEEN 1 AND 400)
    AND "sales_orders"."subtotal" >= "sales_orders"."discount" AND "sales_orders"."discount" >= 0 AND "sales_orders"."tax" >= 0
    AND "sales_orders"."subtotal" < 100000000000000
    AND "sales_orders"."total" = "sales_orders"."subtotal" - "sales_orders"."discount" + "sales_orders"."tax" AND "sales_orders"."total" < 100000000000000);
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOREACH relation IN ARRAY ARRAY['sales_return_grants','sales_returns','sales_return_items','demand_history'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f10_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,helper);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I',relation,helper);
    IF relation<>'demand_history' THEN EXECUTE format('GRANT UPDATE ON public.%I TO %I',relation,helper); END IF;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key='sales:exception:approve';
--> statement-breakpoint
CREATE FUNCTION public.f10_return_live_grant(p_org uuid,p_member uuid,p_location uuid)
RETURNS public.sales_return_grants LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT g FROM public.sales_return_grants g
    JOIN public.organizations o ON (o.id,o.owner_membership_id,o.currency)=(g.organization_id,g.delegated_by,g.currency)
    JOIN public.membership_roles r ON (r.organization_id,r.membership_id,r.role_id,r.created_at,r.role_key)
      =(g.organization_id,g.member_id,g.role_id,g.role_generation,'operations_manager')
    JOIN public.membership_roles d ON (d.organization_id,d.membership_id,d.created_at,d.role_key)
      =(g.organization_id,g.delegated_by,g.delegation_generation,'owner')
    JOIN public.f06_scope(p_org,p_member,'sales:exception:approve') scope ON scope.role_id=g.role_id
  WHERE (g.organization_id,g.member_id,g.warehouse_id)=(p_org,p_member,p_location) AND g.active
    AND (scope.all_locations OR p_location=ANY(scope.warehouse_ids))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_exposure(r public.sales_returns,p_currency text)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT sum(div(i.unit_price*10000*l.quantity*(10000+i.tax_bps)*power(10::numeric,public.f09_digits(p_currency))
    + 100000000*i.base_per_unit::numeric - 1,100000000*i.base_per_unit::numeric)
    *power(10::numeric,-public.f09_digits(p_currency)))
  FROM public.sales_return_items l JOIN public.sales_order_items i
    ON (i.organization_id,i.warehouse_id,i.variant_id,i.id)=(l.organization_id,l.warehouse_id,l.variant_id,l.sale_item_id)
  WHERE (l.organization_id,l.return_id)=(r.organization_id,r.id)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_delegate(p_org uuid,p_session text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  warehouse uuid := (p_input->>'warehouseId')::uuid;
  target uuid := (p_input->>'membershipId')::uuid;
  cap text := p_input->>'maximum';
  denomination text;
  generation timestamptz;
  assignment public.membership_roles;
  command public.inventory_commands;
BEGIN
  SELECT o.currency,m.created_at INTO denomination,generation FROM public.organizations o JOIN public.membership_roles m
    ON (m.organization_id,m.membership_id,m.role_key)=(o.id,o.owner_membership_id,'owner')
    WHERE (o.id,o.owner_membership_id)=(p_org,actor);
  IF NOT FOUND OR target IS NULL OR target=actor THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id)=(p_org,warehouse) AND status='active')
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  command := public.f07_begin_command(p_org,actor,'sales.return.delegate',p_key,p_input,ARRAY[warehouse]);
  IF command.result<>'{}'::jsonb THEN RETURN command.result; END IF;
  UPDATE public.sales_return_grants SET active=false WHERE (organization_id,warehouse_id,member_id)=(p_org,warehouse,target) AND active;
  IF cap IS NOT NULL THEN
    IF cap !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$' OR scale(trim_scale(cap::numeric))>public.f09_digits(denomination)
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    SELECT r.* INTO assignment FROM public.membership_roles r JOIN public.f06_scope(p_org,target,'sales:exception:approve') scope
      ON scope.role_id=r.role_id WHERE (r.organization_id,r.membership_id,r.role_key)=(p_org,target,'operations_manager')
      AND (scope.all_locations OR warehouse=ANY(scope.warehouse_ids));
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    INSERT INTO public.sales_return_grants(organization_id,warehouse_id,member_id,role_id,role_generation,delegated_by,
      delegation_generation,currency,maximum)
    VALUES(p_org,warehouse,target,assignment.role_id,assignment.created_at,actor,generation,denomination,trim_scale(cap::numeric));
  END IF;
  PERFORM public.f07_finish_command(command,command.id,1,p_request,jsonb_build_object('warehouseId',warehouse,'membershipId',target,'revoked',cap IS NULL));
  UPDATE public.inventory_commands SET result=jsonb_build_object('id',command.id) WHERE (organization_id,id)=(p_org,command.id);
  RETURN jsonb_build_object('id',command.id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_request_items(r public.sales_returns,p_items jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  input jsonb;
  original record;
  quantity bigint;
  already numeric;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 50
    OR EXISTS (SELECT FROM jsonb_array_elements(p_items) i GROUP BY (i->>'reservationId')::uuid,(i->>'batchId')::uuid HAVING count(*)>1)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  FOR input IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY (value->>'reservationId')::uuid,(value->>'batchId')::uuid LOOP
    IF input->>'quantity' IS NULL OR input->>'quantity' !~ '^[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    quantity := public.f07_quantity(input->>'quantity',1,false);
    SELECT i.id AS item_id,a.reservation_id,a.batch_id,i.variant_id,a.consumed INTO original FROM public.sales_order_items i
      JOIN public.stock_reservations reserve ON (reserve.organization_id,reserve.sales_item_id)=(i.organization_id,i.id)
      JOIN public.reservation_allocations a ON (a.organization_id,a.reservation_id)=(reserve.organization_id,reserve.id)
      JOIN public.product_variants v ON (v.organization_id,v.id)=(i.organization_id,i.variant_id)
      JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
      WHERE (i.organization_id,i.order_id,a.reservation_id,a.batch_id)=(r.organization_id,r.order_id,
        (input->>'reservationId')::uuid,(input->>'batchId')::uuid) AND a.consumed>0 AND NOT(v.archived OR p.archived);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    SELECT coalesce(sum(l.quantity),0) INTO already FROM public.sales_return_items l JOIN public.sales_returns other
      ON (other.organization_id,other.id)=(l.organization_id,l.return_id)
      WHERE (l.organization_id,l.reservation_id,l.batch_id)=(r.organization_id,original.reservation_id,original.batch_id)
        AND other.status<>'rejected';
    IF quantity+already>original.consumed THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    INSERT INTO public.sales_return_items(organization_id,order_id,return_id,sale_item_id,warehouse_id,variant_id,reservation_id,batch_id,quantity)
    VALUES(r.organization_id,r.order_id,r.id,original.item_id,r.warehouse_id,original.variant_id,original.reservation_id,original.batch_id,quantity);
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_inspect(r public.sales_returns,p_items jsonb,p_now timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  input jsonb;
  measured_condition text;
  chosen_disposition text;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)<>(SELECT count(*) FROM public.sales_return_items
    WHERE (organization_id,return_id)=(r.organization_id,r.id)) OR EXISTS (SELECT FROM jsonb_array_elements(p_items) i
      GROUP BY (i->>'id')::uuid HAVING count(*)>1) THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  FOR input IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY (value->>'id')::uuid LOOP
    measured_condition := input->>'condition';
    chosen_disposition := input->>'disposition';
    IF measured_condition IS NULL OR chosen_disposition IS NULL OR (chosen_disposition='disposal' AND input->'disposedOutsideCustody' IS DISTINCT FROM 'true'::jsonb)
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    UPDATE public.sales_return_items i SET condition=measured_condition,disposition=chosen_disposition
      FROM public.stock_batches b LEFT JOIN public.stock_batch_codes c
        ON (c.organization_id,c.warehouse_id,c.variant_id,c.code)=(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
      WHERE (i.organization_id,i.return_id,i.id)=(r.organization_id,r.id,(input->>'id')::uuid)
        AND (b.organization_id,b.warehouse_id,b.variant_id,b.id)=(i.organization_id,i.warehouse_id,i.variant_id,i.batch_id)
        AND (chosen_disposition<>'sellable' OR public.f07_eligible(c.expires_on,c.expiry_timezone,0,p_now,b.on_hold));
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_receive(p_cmd public.inventory_commands,r public.sales_returns,p_now timestamptz,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  line record;
  receipt_lines jsonb := '[]'::jsonb;
  receipt_items uuid[] := ARRAY[]::uuid[];
  business_day date;
BEGIN
  FOR line IN SELECT i.*,b.batch_code,b.unit_cost,b.currency,b.on_hold,c.manufactured_on,c.expires_on
    FROM public.sales_return_items i JOIN public.stock_batches b
      ON (b.organization_id,b.warehouse_id,b.variant_id,b.id)=(i.organization_id,i.warehouse_id,i.variant_id,i.batch_id)
    LEFT JOIN public.stock_batch_codes c ON (c.organization_id,c.warehouse_id,c.variant_id,c.code)
      =(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
    WHERE (i.organization_id,i.return_id)=(r.organization_id,r.id) AND i.disposition IN ('sellable','quarantine')
    ORDER BY i.variant_id,i.id LOOP
    IF line.disposition='sellable' AND line.on_hold THEN RAISE EXCEPTION USING ERRCODE='SG410'; END IF;
    receipt_lines := receipt_lines || jsonb_build_array(public.f07_receipt_line(r.organization_id,jsonb_build_object(
      'warehouseId',line.warehouse_id,'variantId',line.variant_id,'basis','base','batchCode',line.batch_code,
      'manufacturedOn',line.manufactured_on,'expiresOn',line.expires_on,'unitCost',line.unit_cost::text,'currency',line.currency,
      'accepted',CASE WHEN line.disposition='sellable' THEN line.quantity::text ELSE '0' END,
      'quarantined',CASE WHEN line.disposition='quarantine' THEN line.quantity::text ELSE '0' END),p_now,false));
    receipt_items := array_append(receipt_items,line.id);
  END LOOP;
  IF cardinality(receipt_items)>0 THEN
    PERFORM public.f07_receive(p_cmd,receipt_lines,'CUSTOMER_RETURN','sales_return',r.id,p_reason,p_now);
    UPDATE public.sales_return_items i SET receipt_lot_id=b.id FROM public.stock_batches b
      WHERE (b.organization_id,b.receipt_id)=(r.organization_id,p_cmd.id) AND (i.organization_id,i.id)=(r.organization_id,receipt_items[b.receipt_line]);
  END IF;
  UPDATE public.sales_order_items i SET returned=i.returned+lot.quantity FROM (
    SELECT sale_item_id,sum(quantity)::bigint AS quantity FROM public.sales_return_items
    WHERE (organization_id,return_id)=(r.organization_id,r.id) GROUP BY sale_item_id
  ) lot WHERE (i.organization_id,i.order_id,i.id)=(r.organization_id,r.order_id,lot.sale_item_id);
  SELECT (p_now AT TIME ZONE w.timezone)::date INTO business_day FROM public.warehouses w
    WHERE (w.organization_id,w.id)=(r.organization_id,r.warehouse_id);
  INSERT INTO public.demand_history(organization_id,warehouse_id,variant_id,sale_item_id,operation_id,business_date,kind,quantity)
  SELECT r.organization_id,r.warehouse_id,variant_id,sale_item_id,p_cmd.id,business_day,'returned',sum(quantity)
    FROM public.sales_return_items WHERE (organization_id,return_id)=(r.organization_id,r.id) GROUP BY variant_id,sale_item_id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_write(p_org uuid,p_session text,p_action text,p_order uuid,p_return uuid,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  o public.sales_orders;
  returned public.sales_returns;
  grant_row public.sales_return_grants;
  command public.inventory_commands;
  permission_key text;
  reason text := nullif(btrim(p_input->>'reason'),'');
  now_at timestamptz;
BEGIN
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR reason IS NULL OR char_length(reason)>400 OR reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT * INTO o FROM public.sales_orders WHERE (organization_id,id)=(p_org,p_order) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action<>'request' THEN
    SELECT * INTO returned FROM public.sales_returns WHERE (organization_id,order_id,id)=(p_org,p_order,p_return) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  END IF;
  actor := public.f07_actor(p_org,p_session,true);
  permission_key := CASE WHEN p_action='request' THEN 'sales:create' WHEN p_action IN ('approve','reject') THEN 'sales:exception:approve'
    WHEN p_action IN ('inspect','execute') THEN 'sales:fulfill' END;
  IF permission_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF public.f07_allowed(p_org,actor,permission_key,ARRAY[o.warehouse_id]) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action IN ('approve','reject') THEN
    grant_row := public.f10_return_live_grant(p_org,actor,o.warehouse_id);
    IF grant_row.id IS NULL OR actor=returned.requester OR actor=returned.inspector THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  ELSIF p_action='execute' THEN
    grant_row := public.f10_return_live_grant(p_org,returned.approver,o.warehouse_id);
    IF grant_row.id IS NULL OR grant_row.id<>returned.grant_id THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  END IF;
  command := public.f07_begin_command(p_org,actor,'sales.return.'||p_action,p_key,
    p_input||jsonb_build_object('orderId',p_order,'returnId',p_return),ARRAY[o.warehouse_id]);
  IF command.result<>'{}'::jsonb THEN RETURN command.result; END IF;
  IF o.status NOT IN ('dispatched','delivered') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id)=(p_org,o.warehouse_id) AND status='active')
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action<>'request' AND returned.version IS DISTINCT FROM (p_input->>'version')::integer
    THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  now_at := clock_timestamp();
  CASE p_action
    WHEN 'request' THEN
      IF o.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
      INSERT INTO public.sales_returns(organization_id,order_id,warehouse_id,requester,number,reference,reason,created_at,updated_at)
      VALUES(p_org,p_order,o.warehouse_id,actor,public.f10_sales_number(p_org,'SR'),upper(btrim(p_input->>'reference') COLLATE "C"),reason,now_at,now_at)
      RETURNING * INTO returned;
      PERFORM public.f10_return_request_items(returned,p_input->'items');
    WHEN 'inspect' THEN
      IF returned.status NOT IN ('requested','inspected') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      PERFORM public.f10_return_inspect(returned,p_input->'items',now_at);
      UPDATE public.sales_returns SET status='inspected',inspector=actor,version=version+1,updated_at=now_at
        WHERE (organization_id,id)=(p_org,p_return) RETURNING * INTO returned;
    WHEN 'approve','reject' THEN
      IF returned.status NOT IN ('inspected','approved') AND NOT (p_action='reject' AND returned.status='requested')
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF p_action='approve' AND public.f10_return_exposure(returned,o.currency)>grant_row.maximum
        THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      UPDATE public.sales_returns SET status=CASE WHEN p_action='approve' THEN 'approved' ELSE 'rejected' END,
        approver=CASE WHEN p_action='approve' THEN actor END,grant_id=CASE WHEN p_action='approve' THEN grant_row.id END,
        version=version+1,updated_at=now_at WHERE (organization_id,id)=(p_org,p_return) RETURNING * INTO returned;
    WHEN 'execute' THEN
      IF returned.status<>'approved' OR p_input->'receivedIntoCustody' IS DISTINCT FROM to_jsonb(EXISTS (
        SELECT FROM public.sales_return_items i WHERE (i.organization_id,i.return_id)=(p_org,p_return) AND i.disposition IN ('sellable','quarantine')
      )) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      PERFORM 1 FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id)=(p_org,o.warehouse_id) AND EXISTS (
        SELECT FROM public.sales_return_items i WHERE (i.organization_id,i.return_id,i.variant_id)=(p_org,p_return,b.variant_id))
        ORDER BY b.warehouse_id,b.variant_id FOR UPDATE;
      PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id)=(p_org,o.warehouse_id) AND EXISTS (
        SELECT FROM public.sales_return_items i WHERE (i.organization_id,i.return_id,i.batch_id)=(p_org,p_return,b.id))
        ORDER BY b.warehouse_id,b.variant_id,b.id FOR UPDATE;
      PERFORM public.f07_actor(p_org,p_session,true);
      now_at := clock_timestamp();
      PERFORM public.f10_return_receive(command,returned,now_at,reason);
      UPDATE public.sales_returns SET status='executed',version=version+1,updated_at=now_at
        WHERE (organization_id,id)=(p_org,p_return) RETURNING * INTO returned;
  END CASE;
  UPDATE public.sales_orders SET version=version+1,updated_at=now_at WHERE (organization_id,id)=(p_org,p_order) RETURNING * INTO o;
  PERFORM public.f10_sales_event(command,o,'return.'||p_action,reason,p_request,now_at);
  INSERT INTO public.outbox_events(organization_id,operation_id,aggregate_type,aggregate_id,aggregate_version,event_type,payload,occurred_at)
  VALUES(p_org,command.id,'sales_return',returned.id,returned.version,'sales.return.changed.v1',
    jsonb_build_object('orderId',p_order,'warehouseId',o.warehouse_id,'status',returned.status),now_at);
  UPDATE public.inventory_commands SET result=jsonb_build_object('id',returned.id) WHERE (organization_id,id)=(p_org,command.id);
  RETURN jsonb_build_object('id',returned.id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_projection(r public.sales_returns,o public.sales_orders,p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('id',r.id,'orderId',o.id,'orderNumber',o.number,'warehouseId',o.warehouse_id,
    'number',r.number,'reference',r.reference,'status',r.status,'version',r.version,'createdAt',r.created_at,
    'items',(SELECT jsonb_agg(jsonb_build_object('id',i.id,'reservationId',i.reservation_id,'batchId',i.batch_id,
      'sku',sale.sku,'quantity',i.quantity::text,'condition',i.condition,'disposition',i.disposition,'receiptLotId',i.receipt_lot_id) ORDER BY i.id)
      FROM public.sales_return_items i JOIN public.sales_order_items sale ON (sale.organization_id,sale.id)=(i.organization_id,i.sale_item_id)
      WHERE (i.organization_id,i.return_id)=(r.organization_id,r.id)),
    'actions',to_jsonb(array_remove(ARRAY[
      CASE WHEN r.status IN ('requested','inspected') AND p.fulfill THEN 'inspect' END,
      CASE WHEN r.status IN ('inspected','approved') AND p.peer THEN 'approve' END,
      CASE WHEN r.status IN ('requested','inspected','approved') AND p.peer THEN 'reject' END,
      CASE WHEN r.status='approved' AND p.fulfill THEN 'execute' END
    ],NULL)))
  FROM (SELECT public.f07_allowed(r.organization_id,p_actor,'sales:fulfill',ARRAY[r.warehouse_id]) AS fulfill,
    (public.f10_return_live_grant(r.organization_id,p_actor,r.warehouse_id)).id IS NOT NULL
      AND p_actor<>r.requester AND p_actor IS DISTINCT FROM r.inspector AS peer) p
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_read(p_org uuid,p_session text,p_view text,p_id uuid,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  cursor_id uuid := (p_filter->>'after')::uuid;
  o public.sales_orders;
  r public.sales_returns;
  result jsonb;
BEGIN
  IF p_view='grants' THEN
    IF NOT EXISTS (SELECT FROM public.organizations WHERE id=p_org AND owner_membership_id=actor) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.id,'warehouseId',g.warehouse_id,'membershipId',g.member_id,
      'maximum',trim_scale(g.maximum)::text,'currency',g.currency) ORDER BY g.id),'[]'::jsonb) INTO result
    FROM (SELECT * FROM public.sales_return_grants WHERE organization_id=p_org AND active AND (cursor_id IS NULL OR id>cursor_id)
      ORDER BY id LIMIT 51) g;
  ELSIF p_view='detail' THEN
    SELECT * INTO r FROM public.sales_returns WHERE (organization_id,id)=(p_org,p_id);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    SELECT * INTO o FROM public.sales_orders WHERE (organization_id,id)=(p_org,r.order_id);
    IF public.f10_sales_can_read(o,actor) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    RETURN public.f10_return_projection(r,o,actor);
  ELSIF p_view IN ('orders','list') THEN
    IF p_view='orders' THEN
      SELECT * INTO o FROM public.sales_orders WHERE (organization_id,id)=(p_org,p_id);
      IF NOT FOUND OR public.f10_sales_can_read(o,actor) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    ELSIF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key IN ('sales:read','sales:fulfill','sales:dispatch'))
      THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    SELECT coalesce(jsonb_agg(public.f10_return_projection(page.return_row,page.order_row,actor) ORDER BY page.id),'[]'::jsonb) INTO result
    FROM (SELECT t AS return_row,s AS order_row,t.id FROM public.sales_returns t JOIN public.sales_orders s
      ON (s.organization_id,s.id)=(t.organization_id,t.order_id) WHERE t.organization_id=p_org
      AND (p_view='list' OR t.order_id=p_id) AND (cursor_id IS NULL OR t.id>cursor_id)
      AND (p_filter->>'status' IS NULL OR t.status=p_filter->>'status')
      AND (p_filter->>'warehouseId' IS NULL OR t.warehouse_id=(p_filter->>'warehouseId')::uuid)
      AND public.f10_sales_can_read(s,actor) ORDER BY t.id LIMIT 51) page;
  ELSE RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  RETURN jsonb_build_object('items',result-50,'nextCursor',CASE WHEN jsonb_array_length(result)=51 THEN result->49->>'id' END);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_sales_observe_demand(p_cmd public.inventory_commands,o public.sales_orders,p_action text,p_time timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE business_day date;
BEGIN
  IF p_action NOT IN ('confirm','dispatch','cancel-stockout') THEN RETURN; END IF;
  SELECT (p_time AT TIME ZONE w.timezone)::date INTO business_day FROM public.warehouses w
    WHERE (w.organization_id,w.id)=(o.organization_id,o.warehouse_id);
  IF p_action IN ('confirm','cancel-stockout') THEN
    INSERT INTO public.demand_history(organization_id,warehouse_id,variant_id,sale_item_id,operation_id,business_date,kind,quantity)
    SELECT i.organization_id,i.warehouse_id,i.variant_id,i.id,p_cmd.id,business_day,'ordered',i.ordered
    FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id) AND NOT EXISTS (
      SELECT FROM public.demand_history d WHERE (d.organization_id,d.sale_item_id,d.kind)=(i.organization_id,i.id,'ordered'));
  END IF;
  IF p_action='dispatch' THEN
    INSERT INTO public.demand_history(organization_id,warehouse_id,variant_id,sale_item_id,operation_id,business_date,kind,quantity)
    SELECT i.organization_id,i.warehouse_id,i.variant_id,i.id,p_cmd.id,business_day,'fulfilled',i.dispatched
    FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id);
  ELSIF p_action='cancel-stockout' THEN
    INSERT INTO public.demand_history(organization_id,warehouse_id,variant_id,sale_item_id,operation_id,business_date,kind,quantity)
    SELECT o.organization_id,o.warehouse_id,d.variant_id,d.id,p_cmd.id,business_day,'known_unmet',d.shortage FROM (
      SELECT i.id,i.variant_id,greatest(0,least(i.ordered,sum(i.ordered) OVER (PARTITION BY i.variant_id ORDER BY i.id)
        -coalesce((SELECT sum(public.f07_lot_eligible(b,coalesce(policy.min_shelf_life,0),p_time))
        FROM public.stock_batches b LEFT JOIN public.inventory_policies policy
        ON (policy.organization_id,policy.warehouse_id,policy.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
        WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(i.organization_id,i.warehouse_id,i.variant_id)),0))) AS shortage
      FROM public.sales_order_items i WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id)
    ) d WHERE d.shortage>0;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  END IF;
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
  order_notes text := nullif(btrim(p_input->>'notes'),'');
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
      address_snapshot,notes,currency,created_at,updated_at)
    VALUES(p_org,customer.id,address_row.id,location,actor,public.f10_sales_number(p_org,'SO'),customer.name,
      address_row.address,order_notes,denomination,now_at,now_at) RETURNING * INTO order_row;
  ELSE
    DELETE FROM public.sales_order_items WHERE (organization_id,order_id)=(p_org,p_order);
    UPDATE public.sales_orders SET customer_id=customer.id,address_id=address_row.id,warehouse_id=location,
      customer_name=customer.name,address_snapshot=address_row.address,notes=order_notes,currency=denomination,version=version+1,updated_at=now_at
      WHERE (organization_id,id)=(p_org,p_order) RETURNING * INTO order_row;
  END IF;
  order_row := public.f10_sales_draft_lines(order_row,p_input->'lines',can_override);
  UPDATE public.organizations SET catalog_currency_locked=true WHERE id=p_org AND NOT catalog_currency_locked;
  RETURN public.f10_sales_event(command,order_row,CASE WHEN p_order IS NULL THEN 'create' ELSE 'edit' END,NULL,p_request,now_at);
END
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
    IF p_details THEN result := result || jsonb_build_object('addressId',o.address_id,'address',o.address_snapshot,'notes',o.notes); END IF;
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
    IF o.status IN ('dispatched','delivered') AND public.f07_allowed(o.organization_id,p_actor,'sales:create',ARRAY[o.warehouse_id]) THEN
      result := jsonb_set(result,'{actions}',result->'actions' || '["return"]'::jsonb);
    END IF;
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
CREATE OR REPLACE FUNCTION public.f10_sales_event(p_cmd public.inventory_commands,p_order public.sales_orders,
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
  PERFORM public.f10_sales_observe_demand(p_cmd,p_order,p_action,p_time);
  UPDATE public.inventory_commands SET result=jsonb_build_object('id',p_order.id)
    WHERE (organization_id,id)=(p_order.organization_id,p_cmd.id);
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f10_sales_work(p_org uuid,p_session text,p_action text,p_order uuid,p_input jsonb,p_key text,p_request text)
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
  confirm_stockout boolean := p_action='cancel' AND p_input->'stockout' = 'true'::jsonb;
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
  IF confirm_stockout AND o.status NOT IN ('draft','needs_reservation') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF confirm_stockout OR p_action IN ('confirm','pick','pack','dispatch','recover','expire') OR (p_action='cancel' AND o.status IN ('reserved','picking','packed')) THEN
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
  RETURN public.f10_sales_event(command,o,CASE WHEN confirm_stockout THEN 'cancel-stockout' ELSE p_action END,reason,p_request,now_at);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_return_archive_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE blocked boolean := false;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'warehouses' THEN
      IF OLD.status='active' AND NEW.status='archived' THEN
        SELECT EXISTS (SELECT FROM public.sales_returns r WHERE (r.organization_id,r.warehouse_id)=(OLD.organization_id,OLD.id)
          AND r.status NOT IN ('rejected','executed')) INTO blocked;
      END IF;
    WHEN 'customers' THEN
      IF OLD.active AND NOT NEW.active THEN
        SELECT EXISTS (SELECT FROM public.sales_returns r JOIN public.sales_orders o
          ON (o.organization_id,o.id)=(r.organization_id,r.order_id)
          WHERE (o.organization_id,o.customer_id)=(OLD.organization_id,OLD.id) AND r.status NOT IN ('rejected','executed')) INTO blocked;
      END IF;
    WHEN 'products' THEN
      IF NOT OLD.archived AND NEW.archived THEN
        SELECT EXISTS (SELECT FROM public.sales_return_items i JOIN public.sales_returns r
          ON (r.organization_id,r.id)=(i.organization_id,i.return_id) JOIN public.product_variants v
          ON (v.organization_id,v.id)=(i.organization_id,i.variant_id)
          WHERE (v.organization_id,v.product_id)=(OLD.organization_id,OLD.id) AND r.status NOT IN ('rejected','executed')) INTO blocked;
      END IF;
    WHEN 'product_variants' THEN
      IF NOT OLD.archived AND NEW.archived THEN
        SELECT EXISTS (SELECT FROM public.sales_return_items i JOIN public.sales_returns r
          ON (r.organization_id,r.id)=(i.organization_id,i.return_id)
          WHERE (i.organization_id,i.variant_id)=(OLD.organization_id,OLD.id) AND r.status NOT IN ('rejected','executed')) INTO blocked;
      END IF;
  END CASE;
  IF blocked THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  routine record;
BEGIN
  FOR routine IN SELECT proname,p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND (starts_with(proname,'f10_return_') OR proname='f10_sales_observe_demand') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine.signature);
    IF routine.proname IN ('f10_return_read','f10_return_write','f10_return_delegate') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,runtime);
    ELSIF routine.proname='f10_return_archive_guard' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,session_user);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f10_return_customer_archive BEFORE UPDATE OF active ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.f10_return_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_return_warehouse_archive BEFORE UPDATE OF status ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.f10_return_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_return_product_archive BEFORE UPDATE OF archived ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.f10_return_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f10_return_variant_archive BEFORE UPDATE OF archived ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.f10_return_archive_guard();
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f10_return_archive_guard() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
