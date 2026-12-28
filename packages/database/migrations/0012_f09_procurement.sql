CREATE TABLE "goods_receipt_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"original_accepted" bigint NOT NULL,
	"original_held" bigint NOT NULL,
	"original_rejected" bigint NOT NULL,
	"inspection_accepted" bigint DEFAULT 0 NOT NULL,
	"inspection_rejected" bigint DEFAULT 0 NOT NULL,
	"accepted_lot" uuid,
	"held_lot" uuid,
	"batch_code" text,
	"manufactured_on" date,
	"expires_on" date,
	CONSTRAINT "goods_receipt_item_tenant_order_id" UNIQUE("organization_id","order_id","id"),
	CONSTRAINT "goods_receipt_item_fields" CHECK (least("goods_receipt_items"."original_accepted","goods_receipt_items"."original_held","goods_receipt_items"."original_rejected",
    "goods_receipt_items"."inspection_accepted","goods_receipt_items"."inspection_rejected")>=0 AND greatest("goods_receipt_items"."original_accepted","goods_receipt_items"."original_held","goods_receipt_items"."original_rejected")>0
    AND "goods_receipt_items"."inspection_accepted"<="goods_receipt_items"."original_held"-"goods_receipt_items"."inspection_rejected"
    AND ("goods_receipt_items"."original_accepted">0)=("goods_receipt_items"."accepted_lot" IS NOT NULL) AND ("goods_receipt_items"."original_held">0)=("goods_receipt_items"."held_lot" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"number" text NOT NULL,
	"supplier_document" text NOT NULL,
	"received_by" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipt_tenant_order_id" UNIQUE("organization_id","order_id","id"),
	CONSTRAINT "goods_receipt_number" UNIQUE("organization_id","number"),
	CONSTRAINT "goods_receipt_supplier_document" UNIQUE("organization_id","supplier_id","supplier_document"),
	CONSTRAINT "goods_receipt_operation" UNIQUE("organization_id","operation_id"),
	CONSTRAINT "goods_receipt_document_bounds" CHECK ("goods_receipts"."supplier_document" ~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$')
);
--> statement-breakpoint
CREATE TABLE "purchase_approval_grants" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"role_generation" timestamp with time zone DEFAULT now() NOT NULL,
	"delegated_by" uuid NOT NULL,
	"delegate_generation" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"maximum" numeric NOT NULL,
	CONSTRAINT "purchase_approval_grant_key" PRIMARY KEY("organization_id","warehouse_id","member_id"),
	CONSTRAINT "purchase_grant_fields" CHECK ("purchase_approval_grants"."member_id"<>"purchase_approval_grants"."delegated_by" AND "purchase_approval_grants"."maximum">=0 AND "purchase_approval_grants"."maximum"<100000000000000
    AND scale("purchase_approval_grants"."maximum")<=4 AND "purchase_approval_grants"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "purchase_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"version" integer NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"associated_id" uuid,
	"reason" text,
	"decision_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_history_order_version" UNIQUE("organization_id","order_id","version"),
	CONSTRAINT "purchase_history_fields" CHECK ("purchase_approvals"."revision">0 AND "purchase_approvals"."version">0 AND
    ("purchase_approvals"."reason" IS NULL OR char_length("purchase_approvals"."reason") BETWEEN 1 AND 400))
);
--> statement-breakpoint
CREATE TABLE "purchase_numbers" (
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"last" bigint NOT NULL,
	CONSTRAINT "purchase_number_key" PRIMARY KEY("organization_id","kind"),
	CONSTRAINT "purchase_number_fields" CHECK ("purchase_numbers"."kind" IN ('PO','GRN','PR') AND "purchase_numbers"."last">0)
);
--> statement-breakpoint
CREATE TABLE "purchase_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"mapping_id" uuid NOT NULL,
	"mapping_version" integer NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"supplier_sku" text NOT NULL,
	"ordered" bigint NOT NULL,
	"accepted" bigint DEFAULT 0 NOT NULL,
	"pending" bigint DEFAULT 0 NOT NULL,
	"rejected" bigint DEFAULT 0 NOT NULL,
	"base_per_unit" bigint NOT NULL,
	"unit_price" numeric NOT NULL,
	"tax_bps" integer NOT NULL,
	"discount_bps" integer NOT NULL,
	CONSTRAINT "purchase_item_tenant_order_id" UNIQUE("organization_id","order_id","id"),
	CONSTRAINT "purchase_item_variant_key" UNIQUE("organization_id","order_id","variant_id"),
	CONSTRAINT "purchase_item_fields" CHECK ("purchase_order_items"."ordered">0 AND "purchase_order_items"."accepted">=0 AND "purchase_order_items"."pending">=0 AND "purchase_order_items"."rejected">=0
    AND "purchase_order_items"."accepted"<="purchase_order_items"."ordered"-"purchase_order_items"."pending" AND "purchase_order_items"."base_per_unit">0 AND "purchase_order_items"."mapping_version">0
    AND "purchase_order_items"."unit_price">=0 AND "purchase_order_items"."unit_price"<100000000000000 AND scale("purchase_order_items"."unit_price")<=4
    AND "purchase_order_items"."tax_bps" BETWEEN 0 AND 10000 AND "purchase_order_items"."discount_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"creator_id" uuid NOT NULL,
	"requester_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"currency" text NOT NULL,
	"expected_on" date,
	"notes" text,
	"subtotal" numeric DEFAULT '0' NOT NULL,
	"tax" numeric DEFAULT '0' NOT NULL,
	"discount" numeric DEFAULT '0' NOT NULL,
	"total" numeric DEFAULT '0' NOT NULL,
	"amendment" jsonb,
	"prior_status" text,
	"issued_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "purchase_order_tenant_number" UNIQUE("organization_id","number"),
	CONSTRAINT "purchase_order_fields" CHECK ("purchase_orders"."status" IN ('draft','pending_approval','rejected','approved','sent','partially_received','fully_received','amendment_pending','closed','cancelled')
    AND "purchase_orders"."version">0 AND "purchase_orders"."revision">0 AND "purchase_orders"."currency" ~ '^[A-Z]{3}$'
    AND least("purchase_orders"."subtotal","purchase_orders"."tax","purchase_orders"."discount","purchase_orders"."total")>=0 AND "purchase_orders"."discount"<="purchase_orders"."subtotal"
    AND "purchase_orders"."total"="purchase_orders"."subtotal"-"purchase_orders"."discount"+"purchase_orders"."tax" AND greatest("purchase_orders"."subtotal","purchase_orders"."tax","purchase_orders"."total")<100000000000000
    AND ("purchase_orders"."notes" IS NULL OR char_length("purchase_orders"."notes") BETWEEN 1 AND 400)
    AND (("purchase_orders"."status"='amendment_pending' AND "purchase_orders"."amendment" IS NOT NULL AND "purchase_orders"."prior_status" IN ('sent','partially_received','fully_received'))
      OR ("purchase_orders"."status"<>'amendment_pending' AND "purchase_orders"."amendment" IS NULL AND "purchase_orders"."prior_status" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "purchase_return_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"receipt_item_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" bigint NOT NULL,
	"disposition" text NOT NULL,
	"condition" text NOT NULL,
	CONSTRAINT "purchase_return_item_lineage" UNIQUE("organization_id","order_id","return_id","receipt_item_id","lot_id","disposition"),
	CONSTRAINT "purchase_return_item_fields" CHECK ("purchase_return_items"."quantity">0 AND "purchase_return_items"."disposition" IN ('accepted','rejected')
    AND "purchase_return_items"."condition" IN ('available','unusable') AND ("purchase_return_items"."disposition"<>'rejected' OR "purchase_return_items"."condition"='unusable'))
);
--> statement-breakpoint
CREATE TABLE "purchase_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"number" text NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"supplier_reference" text,
	"requester" uuid NOT NULL,
	"approver" uuid,
	"status" text DEFAULT 'requested' NOT NULL,
	"operation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_return_tenant_number" UNIQUE("organization_id","number"),
	CONSTRAINT "purchase_return_tenant_order_id" UNIQUE("organization_id","order_id","id"),
	CONSTRAINT "purchase_return_fields" CHECK ("purchase_returns"."status" IN ('requested','approved','rejected','executed')
    AND ("purchase_returns"."supplier_reference" IS NULL OR "purchase_returns"."supplier_reference" ~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$')
    AND (("purchase_returns"."status"='requested')=("purchase_returns"."approver" IS NULL)) AND (("purchase_returns"."status"='executed')=("purchase_returns"."operation_id" IS NOT NULL))
    AND ("purchase_returns"."approver" IS NULL OR "purchase_returns"."approver"<>"purchase_returns"."requester"))
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_item_receipt_fk" FOREIGN KEY ("organization_id","order_id","receipt_id") REFERENCES "public"."goods_receipts"("organization_id","order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_item_order_item_fk" FOREIGN KEY ("organization_id","order_id","item_id") REFERENCES "public"."purchase_order_items"("organization_id","order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_accepted_lot_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","accepted_lot") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "goods_receipt_held_lot_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","held_lot") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipt_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipt_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipt_actor_fk" FOREIGN KEY ("organization_id","received_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipt_operation_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_approval_grants" ADD CONSTRAINT "purchase_grant_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_approval_grants" ADD CONSTRAINT "purchase_grant_role_fk" FOREIGN KEY ("organization_id","member_id","role_id") REFERENCES "public"."membership_roles"("organization_id","membership_id","role_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_approval_grants" ADD CONSTRAINT "purchase_grant_delegator_fk" FOREIGN KEY ("organization_id","delegated_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_approvals" ADD CONSTRAINT "purchase_history_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_approvals" ADD CONSTRAINT "purchase_history_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_approvals" ADD CONSTRAINT "purchase_history_operation_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_numbers" ADD CONSTRAINT "purchase_numbers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_item_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_item_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_item_mapping_fk" FOREIGN KEY ("organization_id","mapping_id") REFERENCES "public"."supplier_products"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_order_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_order_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_order_creator_fk" FOREIGN KEY ("organization_id","creator_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_order_requester_fk" FOREIGN KEY ("organization_id","requester_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_item_return_fk" FOREIGN KEY ("organization_id","order_id","return_id") REFERENCES "public"."purchase_returns"("organization_id","order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_receipt_fk" FOREIGN KEY ("organization_id","order_id","receipt_item_id") REFERENCES "public"."goods_receipt_items"("organization_id","order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_lot_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","lot_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_return_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_return_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_return_operation_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_return_requester_fk" FOREIGN KEY ("organization_id","requester") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_return_approver_fk" FOREIGN KEY ("organization_id","approver") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goods_receipt_held_lot_idx" ON "goods_receipt_items" USING btree ("organization_id","held_lot");--> statement-breakpoint
CREATE INDEX "purchase_item_variant_idx" ON "purchase_order_items" USING btree ("organization_id","variant_id");--> statement-breakpoint
CREATE INDEX "purchase_order_warehouse_status" ON "purchase_orders" USING btree ("organization_id","warehouse_id","status");--> statement-breakpoint
CREATE INDEX "purchase_order_supplier_status" ON "purchase_orders" USING btree ("organization_id","supplier_id","status");--> statement-breakpoint
CREATE INDEX "purchase_return_receipt_item_idx" ON "purchase_return_items" USING btree ("organization_id","order_id","receipt_item_id");--> statement-breakpoint
CREATE INDEX "purchase_return_warehouse_status" ON "purchase_returns" USING btree ("organization_id","warehouse_id","status");
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOREACH relation IN ARRAY ARRAY['purchase_numbers','purchase_orders','purchase_order_items','purchase_approvals',
    'purchase_approval_grants','goods_receipts','goods_receipt_items','purchase_returns','purchase_return_items'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f09_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,helper);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I',relation,helper);
    IF relation NOT IN ('purchase_approvals','goods_receipts','purchase_return_items') THEN
      EXECUTE format('GRANT UPDATE ON public.%I TO %I',relation,helper);
    END IF;
    IF relation IN ('purchase_approval_grants','purchase_order_items') THEN
      EXECUTE format('GRANT DELETE ON public.%I TO %I',relation,helper);
    END IF;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN
  ('purchase:read','purchase:create','purchase:submit','purchase:approve','purchase:issue','purchase:receive');
--> statement-breakpoint
CREATE FUNCTION public.f09_digits(p_currency text)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN p_currency IN ('AFN','ALL','BIF','CLP','COP','DJF','GNF','HUF','IDR','IQD','IRR','ISK','JPY','KMF',
    'KPW','KRW','LAK','LBP','MGA','MMK','PKR','PYG','RWF','SLL','SOS','SYP','UGX','VND','VUV','XAF','XOF','XPF','YER') THEN 0
    WHEN p_currency IN ('BHD','JOD','KWD','LYD','OMR','TND') THEN 3 ELSE 2 END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_number(p_org uuid,p_kind text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE value text;
BEGIN
  INSERT INTO public.purchase_numbers AS numbers(organization_id,kind,last) VALUES(p_org,p_kind,1)
  ON CONFLICT ON CONSTRAINT purchase_number_key DO UPDATE SET last=numbers.last+1 RETURNING last::text INTO value;
  RETURN p_kind||'-'||lpad(value,greatest(8,length(value)),'0');
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_has(p_org uuid,p_actor uuid,p_permission text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM public.f04_grants(p_org,p_actor) WHERE permission_key=p_permission)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_grant(p_org uuid,p_member uuid,p_warehouse uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT g.maximum FROM public.purchase_approval_grants g
    JOIN public.organizations o ON (o.id,o.owner_membership_id,o.currency)=(g.organization_id,g.delegated_by,g.currency)
    JOIN public.memberships m ON (m.organization_id,m.id,m.status)=(g.organization_id,g.member_id,'active')
    JOIN public.membership_roles r ON (r.organization_id,r.membership_id,r.role_id,r.created_at,r.role_key)
      =(g.organization_id,g.member_id,g.role_id,g.role_generation,'operations_manager')
    JOIN public.membership_roles owner_role ON (owner_role.organization_id,owner_role.membership_id,owner_role.role_key,owner_role.created_at)
      =(g.organization_id,g.delegated_by,'owner',g.delegate_generation)
    JOIN public.f06_scope(p_org,p_member,'purchase:approve') s ON s.role_id=g.role_id
    WHERE (g.organization_id,g.member_id,g.warehouse_id)=(p_org,p_member,p_warehouse)
      AND (s.all_locations OR p_warehouse=ANY(s.warehouse_ids))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_delegate(p_cmd public.inventory_commands,p_input jsonb,p_request text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  target uuid := (p_input->>'membershipId')::uuid;
  location uuid := p_cmd.warehouse_ids[1];
  cap text := p_input->>'maximum';
  denomination text;
  owner_generation timestamptz;
  role_assignment public.membership_roles;
BEGIN
  SELECT r.created_at,o.currency INTO owner_generation,denomination FROM public.organizations o
    JOIN public.membership_roles r ON (r.organization_id,r.membership_id,r.role_key)=(o.id,o.owner_membership_id,'owner')
    WHERE (o.id,o.owner_membership_id)=(p_cmd.organization_id,p_cmd.actor_id);
  IF NOT FOUND OR target IS NULL OR target=p_cmd.actor_id THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF cap IS NULL THEN
    DELETE FROM public.purchase_approval_grants WHERE (organization_id,warehouse_id,member_id)=(p_cmd.organization_id,location,target);
  ELSE
    SELECT r.* INTO role_assignment FROM public.membership_roles r
      JOIN public.memberships m ON (m.organization_id,m.id,m.status)=(r.organization_id,r.membership_id,'active')
      JOIN public.f06_scope(p_cmd.organization_id,target,'purchase:approve') s ON s.role_id=r.role_id
      WHERE (r.organization_id,r.membership_id,r.role_key)=(p_cmd.organization_id,target,'operations_manager')
        AND (s.all_locations OR location=ANY(s.warehouse_ids));
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    IF cap !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$' OR scale(trim_scale(cap::numeric))>public.f09_digits(denomination)
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    INSERT INTO public.purchase_approval_grants(organization_id,warehouse_id,member_id,role_id,role_generation,
      delegated_by,delegate_generation,currency,maximum)
    VALUES(p_cmd.organization_id,location,target,role_assignment.role_id,role_assignment.created_at,
      p_cmd.actor_id,owner_generation,denomination,trim_scale(cap::numeric))
    ON CONFLICT ON CONSTRAINT purchase_approval_grant_key DO UPDATE SET role_id=excluded.role_id,role_generation=excluded.role_generation,
      delegated_by=excluded.delegated_by,delegate_generation=excluded.delegate_generation,currency=excluded.currency,maximum=excluded.maximum;
  END IF;
  PERFORM public.f07_finish_command(p_cmd,p_cmd.id,1,p_request,jsonb_build_object('warehouseId',location,'membershipId',target,'revoked',cap IS NULL));
  RETURN jsonb_build_object('id',p_cmd.id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_line_amounts(p_price numeric,p_quantity bigint,p_conversion bigint,p_tax integer,p_discount integer,p_digits integer)
RETURNS TABLE(subtotal numeric,discount numeric,tax numeric) LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT s.amount,d.amount,round((s.amount-d.amount)*p_tax*0.0001,p_digits)
  FROM (SELECT round(div(2*p_price*p_quantity*power(10::numeric,p_digits)+p_conversion,2::numeric*p_conversion)
    *power(10::numeric,-p_digits),p_digits) AS amount) s
  CROSS JOIN LATERAL (SELECT round(s.amount*p_discount*0.0001,p_digits) AS amount) d
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_amounts(p_order public.purchase_orders,p_proposed jsonb DEFAULT NULL)
RETURNS TABLE(subtotal numeric,discount numeric,tax numeric,total numeric) LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT sum(a.subtotal),sum(a.discount),sum(a.tax),sum(a.subtotal-a.discount+a.tax)
  FROM public.purchase_order_items i
  CROSS JOIN LATERAL public.f09_line_amounts(i.unit_price,coalesce((p_proposed->>i.id::text)::bigint,i.ordered),
    i.base_per_unit,i.tax_bps,i.discount_bps,public.f09_digits(p_order.currency)) a
  WHERE (i.organization_id,i.order_id)=(p_order.organization_id,p_order.id)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_draft_lines(p_order public.purchase_orders,p_lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  input jsonb;
  eligible record;
  amount bigint;
  tax_rate integer;
  discount_rate integer;
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 125
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF (SELECT count(DISTINCT (value->>'mappingId')::uuid) FROM jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  DELETE FROM public.purchase_order_items i WHERE (i.organization_id,i.order_id)=(p_order.organization_id,p_order.id)
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_lines) WHERE (value->>'mappingId')::uuid=i.mapping_id);
  FOR input IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    SELECT m.*,v.sku,v.base_per_unit,p.name INTO eligible FROM public.supplier_products m
      JOIN public.product_variants v ON (v.organization_id,v.id)=(m.organization_id,m.variant_id)
      JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
      JOIN public.suppliers s ON (s.organization_id,s.id)=(m.organization_id,m.supplier_id)
      WHERE (m.organization_id,m.supplier_id,m.id,m.currency)=(p_order.organization_id,p_order.supplier_id,(input->>'mappingId')::uuid,p_order.currency)
        AND s.active AND m.active AND NOT (p.archived OR v.archived);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF input->>'quantity' !~ '^[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    amount := (input->>'quantity')::bigint;
    tax_rate := (input->>'taxBps')::integer;
    discount_rate := (input->>'discountBps')::integer;
    IF amount<eligible.minimum OR amount%eligible.multiple<>0 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    INSERT INTO public.purchase_order_items(organization_id,order_id,variant_id,mapping_id,mapping_version,sku,name,supplier_sku,
      ordered,base_per_unit,unit_price,tax_bps,discount_bps)
    VALUES(p_order.organization_id,p_order.id,eligible.variant_id,eligible.id,eligible.version,eligible.sku,eligible.name,eligible.supplier_sku,
      amount,eligible.base_per_unit,eligible.unit_price,tax_rate,discount_rate)
    ON CONFLICT ON CONSTRAINT purchase_item_variant_key DO UPDATE
      SET ordered=excluded.ordered,tax_bps=excluded.tax_bps,discount_bps=excluded.discount_bps;
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_check_lines(p_order public.purchase_orders,p_proposed jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.suppliers WHERE (organization_id,id,active)=(p_order.organization_id,p_order.supplier_id,true))
    OR EXISTS (
      SELECT FROM public.purchase_order_items i
      JOIN public.supplier_products m ON (m.organization_id,m.id)=(i.organization_id,i.mapping_id)
      JOIN public.product_variants v ON (v.organization_id,v.id)=(i.organization_id,i.variant_id)
      JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
      WHERE (i.organization_id,i.order_id)=(p_order.organization_id,p_order.id)
        AND (NOT m.active OR p.archived OR v.archived OR m.currency<>p_order.currency
          OR coalesce((p_proposed->>i.id::text)::bigint,i.ordered)<m.minimum
          OR coalesce((p_proposed->>i.id::text)::bigint,i.ordered)%m.multiple<>0)
    ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_status(p_order public.purchase_orders)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT FROM public.purchase_order_items
    WHERE (organization_id,order_id)=(p_order.organization_id,p_order.id) AND accepted<>ordered) THEN 'fully_received'
    WHEN EXISTS (SELECT FROM public.goods_receipts WHERE (organization_id,order_id)=(p_order.organization_id,p_order.id)) THEN 'partially_received'
    ELSE 'sent' END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_order_lifecycle(p_cmd public.inventory_commands,p_order public.purchase_orders,p_action text,p_input jsonb)
RETURNS public.purchase_orders LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  o public.purchase_orders := p_order;
  proposal jsonb;
  exposure numeric;
  cap numeric;
  bound_actor uuid;
BEGIN
  CASE p_action
    WHEN 'edit' THEN
      IF o.status<>'draft' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      o.expected_on := (p_input->>'expectedOn')::date;
      IF p_input ? 'notes' THEN o.notes := nullif(btrim(p_input->>'notes'),''); END IF;
      o.revision := o.revision+1;
      PERFORM public.f09_draft_lines(o,p_input->'lines');
      SELECT subtotal,discount,tax,total INTO o.subtotal,o.discount,o.tax,o.total FROM public.f09_amounts(o);
    WHEN 'submit' THEN
      IF o.status<>'draft' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      PERFORM public.f09_check_lines(o);
      o.status := 'pending_approval';
      o.requester_id := p_cmd.actor_id;
    WHEN 'revise' THEN
      IF o.status<>'rejected' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      o.status := 'draft';
      o.revision := o.revision+1;
      o.requester_id := NULL;
    WHEN 'amend' THEN
      IF o.status NOT IN ('sent','partially_received','fully_received') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF jsonb_typeof(p_input->'quantities') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'quantities')>125
        THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      SELECT jsonb_object_agg(i.id,change->>'quantity') INTO proposal
      FROM jsonb_array_elements(p_input->'quantities') change JOIN public.purchase_order_items i
        ON (i.organization_id,i.order_id,i.id)=(o.organization_id,o.id,(change->>'itemId')::uuid)
      WHERE change->>'quantity' ~ '^[1-9][0-9]{0,18}$' AND (change->>'quantity')::bigint>i.ordered;
      IF (SELECT count(*) FROM jsonb_object_keys(coalesce(proposal,'{}')))<>jsonb_array_length(p_input->'quantities')
        OR (proposal IS NULL AND (NOT p_input ? 'expectedOn' OR (p_input->>'expectedOn')::date IS NOT DISTINCT FROM o.expected_on))
        THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      PERFORM public.f09_check_lines(o,proposal);
      SELECT total INTO exposure FROM public.f09_amounts(o,proposal);
      IF exposure>=100000000000000 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      o.requester_id := p_cmd.actor_id;
      o.amendment := jsonb_build_object('quantities',coalesce(proposal,'{}'::jsonb))
        || CASE WHEN p_input ? 'expectedOn' THEN jsonb_build_object('expectedOn',(p_input->>'expectedOn')::date) ELSE '{}'::jsonb END;
      o.prior_status := o.status;
      o.status := 'amendment_pending';
    WHEN 'approve','reject' THEN
      IF o.status NOT IN ('pending_approval','amendment_pending') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      SELECT total INTO exposure FROM public.f09_amounts(o,o.amendment->'quantities');
      cap := public.f09_grant(o.organization_id,p_cmd.actor_id,o.warehouse_id);
      IF p_cmd.actor_id IN (o.creator_id,o.requester_id) OR cap IS NULL OR (p_action='approve' AND cap<exposure)
        THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      IF p_action='approve' THEN
        PERFORM public.f09_check_lines(o,o.amendment->'quantities');
        IF o.amendment IS NOT NULL THEN
          UPDATE public.purchase_order_items i SET ordered=(o.amendment->'quantities'->>i.id::text)::bigint
          WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id) AND (o.amendment->'quantities') ? i.id::text;
          IF o.amendment ? 'expectedOn' THEN o.expected_on := (o.amendment->>'expectedOn')::date; END IF;
          SELECT subtotal,discount,tax,total INTO o.subtotal,o.discount,o.tax,o.total FROM public.f09_amounts(o);
          o.revision := o.revision+1;
        END IF;
        o.status := 'approved';
      ELSE
        o.status := coalesce(o.prior_status,'rejected');
      END IF;
      o.amendment := NULL;
      o.prior_status := NULL;
    WHEN 'send' THEN
      IF o.status<>'approved' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      SELECT actor_id INTO bound_actor FROM public.purchase_approvals
        WHERE (organization_id,order_id,revision,action)=(o.organization_id,o.id,o.revision,'approve')
        ORDER BY version DESC LIMIT 1;
      IF (public.f09_grant(o.organization_id,bound_actor,o.warehouse_id)>=o.total) IS DISTINCT FROM true
        THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      PERFORM public.f09_check_lines(o);
      o.status := public.f09_status(o);
      o.issued_at := clock_timestamp();
    WHEN 'close','cancel' THEN
      IF o.status IN ('closed','cancelled','amendment_pending') OR
        (p_action='close' AND o.status NOT IN ('sent','partially_received','fully_received')) OR EXISTS (
          SELECT FROM public.purchase_order_items WHERE (organization_id,order_id)=(o.organization_id,o.id) AND pending>0
        ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      o.status := CASE WHEN p_action='cancel' AND NOT EXISTS (
        SELECT FROM public.goods_receipts WHERE (organization_id,order_id)=(o.organization_id,o.id)
      ) THEN 'cancelled' ELSE 'closed' END;
    ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END CASE;
  RETURN o;
END
$$;

--> statement-breakpoint
CREATE FUNCTION public.f09_receive(p_cmd public.inventory_commands,p_order public.purchase_orders,p_input jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  o public.purchase_orders := p_order;
  new_receipt uuid := gen_random_uuid();
  document_no text := upper(btrim(p_input->>'supplierDocument') COLLATE "C");
  input jsonb;
  item public.purchase_order_items;
  validated jsonb;
  inventory_lines jsonb := '[]';
  allocations jsonb := '[]';
  accepted_qty bigint;
  held_qty bigint;
  rejected_qty bigint;
  accepted_ordinal integer;
  held_ordinal integer;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF document_no IS NULL OR document_no !~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$'
    OR jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'lines') NOT BETWEEN 1 AND 125
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF EXISTS (SELECT FROM public.goods_receipts WHERE (organization_id,supplier_id,supplier_document)=(o.organization_id,o.supplier_id,document_no))
    THEN RAISE EXCEPTION USING ERRCODE='SG431'; END IF;
  IF o.status NOT IN ('sent','partially_received') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  PERFORM 1 FROM public.purchase_order_items WHERE (organization_id,order_id)=(o.organization_id,o.id) ORDER BY variant_id,id FOR UPDATE;
  IF EXISTS (
    SELECT FROM (
      SELECT (value->>'itemId')::uuid AS item_id,
        sum(public.f07_quantity(value->>'accepted',1,true)::numeric+public.f07_quantity(value->>'quarantined',1,true)
          +public.f07_quantity(value->>'rejected',1,true)) AS delivered
      FROM jsonb_array_elements(p_input->'lines') GROUP BY 1
    ) requested JOIN public.purchase_order_items i ON (i.organization_id,i.order_id,i.id)=(o.organization_id,o.id,requested.item_id)
    WHERE requested.delivered>i.ordered-i.accepted-i.pending
  ) THEN RAISE EXCEPTION USING ERRCODE='SG432'; END IF;
  INSERT INTO public.goods_receipts(id,organization_id,order_id,supplier_id,operation_id,number,supplier_document,received_by,received_at)
  VALUES(new_receipt,o.organization_id,o.id,o.supplier_id,p_cmd.id,public.f09_number(o.organization_id,'GRN'),document_no,p_cmd.actor_id,now_at);
  FOR input IN SELECT value FROM jsonb_array_elements(p_input->'lines') LOOP
    SELECT * INTO item FROM public.purchase_order_items WHERE (organization_id,order_id,id)=(o.organization_id,o.id,(input->>'itemId')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF EXISTS (SELECT FROM unnest(ARRAY[input->>'accepted',input->>'quarantined',input->>'rejected']) units(q)
      WHERE q IS NULL OR q !~ '^(0|[1-9][0-9]{0,18})$') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    validated := public.f07_receipt_line(o.organization_id,input||jsonb_build_object('warehouseId',o.warehouse_id,
      'variantId',item.variant_id,'basis','base','unitCost',trim_scale(item.unit_price)::text,'currency',o.currency),now_at,false);
    accepted_qty := (validated->>'accepted')::bigint;
    held_qty := (validated->>'quarantined')::bigint;
    rejected_qty := (validated->>'rejected')::bigint;
    accepted_ordinal := NULL;
    held_ordinal := NULL;
    IF accepted_qty>0 THEN
      accepted_ordinal := jsonb_array_length(inventory_lines)+1;
      inventory_lines := inventory_lines || (validated || '{"quarantined":"0","rejected":"0"}'::jsonb);
    END IF;
    IF held_qty>0 THEN
      held_ordinal := jsonb_array_length(inventory_lines)+1;
      inventory_lines := inventory_lines || (validated || '{"accepted":"0","rejected":"0"}'::jsonb);
    END IF;
    allocations := allocations || (validated || jsonb_build_object('itemId',item.id,'acceptedOrdinal',accepted_ordinal,'heldOrdinal',held_ordinal));
    UPDATE public.purchase_order_items i SET accepted=i.accepted+accepted_qty,pending=i.pending+held_qty,rejected=i.rejected+rejected_qty
      WHERE (i.organization_id,i.order_id,i.id)=(o.organization_id,o.id,item.id);
  END LOOP;
  PERFORM public.f07_receive(p_cmd,inventory_lines,'PURCHASE_RECEIPT','goods_receipt',new_receipt,'Received against purchase order',now_at);
  INSERT INTO public.goods_receipt_items(organization_id,order_id,receipt_id,item_id,warehouse_id,variant_id,
    original_accepted,original_held,original_rejected,accepted_lot,held_lot,batch_code,manufactured_on,expires_on)
  SELECT o.organization_id,o.id,new_receipt,(line->>'itemId')::uuid,o.warehouse_id,(line->>'variantId')::uuid,
    (line->>'accepted')::bigint,(line->>'quarantined')::bigint,(line->>'rejected')::bigint,a.id,h.id,
    line->>'batchCode',(line->>'manufacturedOn')::date,(line->>'expiresOn')::date
    FROM jsonb_array_elements(allocations) line
    LEFT JOIN public.stock_batches a ON (a.organization_id,a.receipt_id,a.receipt_line)=(o.organization_id,p_cmd.id,(line->>'acceptedOrdinal')::integer)
    LEFT JOIN public.stock_batches h ON (h.organization_id,h.receipt_id,h.receipt_line)=(o.organization_id,p_cmd.id,(line->>'heldOrdinal')::integer);
  RETURN new_receipt;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_inspect(p_cmd public.inventory_commands,p_order public.purchase_orders,p_input jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  line public.goods_receipt_items;
  lot public.stock_batches;
  batch public.stock_batch_codes;
  amount bigint := public.f07_quantity(p_input->>'quantity',1,false);
  passed boolean := (p_input->>'disposition')='accepted';
  now_at timestamptz := clock_timestamp();
BEGIN
  IF p_order.status NOT IN ('sent','partially_received','fully_received')
    OR coalesce(p_input->>'disposition','') NOT IN ('accepted','rejected')
    OR p_input->>'quantity' !~ '^[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  SELECT * INTO line FROM public.goods_receipt_items WHERE (organization_id,order_id,id)
    =(p_order.organization_id,p_order.id,(p_input->>'receiptItemId')::uuid) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF amount>line.original_held-line.inspection_accepted-line.inspection_rejected THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  PERFORM 1 FROM public.purchase_order_items WHERE (organization_id,order_id,id)=(line.organization_id,line.order_id,line.item_id) FOR UPDATE;
  lot := public.f07_live_lot(line.organization_id,line.held_lot);
  IF amount>lot.unusable THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  SELECT * INTO batch FROM public.stock_batch_codes WHERE (organization_id,warehouse_id,variant_id,code)
    =(lot.organization_id,lot.warehouse_id,lot.variant_id,lot.batch_code);
  IF passed AND NOT public.f07_eligible(batch.expires_on,batch.expiry_timezone,0,now_at,lot.on_hold)
    THEN RAISE EXCEPTION USING ERRCODE='SG410'; END IF;
  UPDATE public.goods_receipt_items SET inspection_accepted=inspection_accepted+CASE WHEN passed THEN amount ELSE 0 END,
    inspection_rejected=inspection_rejected+CASE WHEN passed THEN 0 ELSE amount END
    WHERE (organization_id,order_id,id)=(line.organization_id,line.order_id,line.id);
  UPDATE public.purchase_order_items SET pending=pending-amount,accepted=accepted+CASE WHEN passed THEN amount ELSE 0 END,
    rejected=rejected+CASE WHEN passed THEN 0 ELSE amount END
    WHERE (organization_id,order_id,id)=(line.organization_id,line.order_id,line.item_id);
  IF passed THEN
    PERFORM public.f07_move(p_cmd,lot,'RESTORE','goods_receipt',line.receipt_id,0,0,-amount,'Purchase inspection accepted stock',now_at);
  END IF;
  RETURN line.receipt_id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_return_stock(p_line public.goods_receipt_items,p_lot public.stock_batches,p_amount bigint,p_condition text,p_disposition text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  batch public.stock_batch_codes;
  protected numeric := 0;
BEGIN
  IF p_lot.id=p_line.held_lot AND p_disposition='accepted' THEN
    SELECT p_line.original_held-p_line.inspection_accepted-coalesce(sum(i.quantity),0) INTO protected
      FROM public.purchase_return_items i JOIN public.purchase_returns r
        ON (r.organization_id,r.order_id,r.id)=(i.organization_id,i.order_id,i.return_id)
      WHERE (i.organization_id,i.order_id,i.receipt_item_id,i.lot_id,r.status,i.disposition)
        =(p_line.organization_id,p_line.order_id,p_line.id,p_lot.id,'executed','rejected');
  END IF;
  IF p_condition='unusable' THEN
    IF p_amount>p_lot.unusable-protected THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  ELSE
    SELECT * INTO batch FROM public.stock_batch_codes WHERE (organization_id,warehouse_id,variant_id,code)
      =(p_lot.organization_id,p_lot.warehouse_id,p_lot.variant_id,p_lot.batch_code);
    IF p_amount>p_lot.physical-p_lot.reserved-p_lot.unusable OR
      NOT public.f07_eligible(batch.expires_on,batch.expiry_timezone,0,clock_timestamp(),p_lot.on_hold)
      THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_return_exposure(p_return public.purchase_returns,p_currency text)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT sum(div(i.unit_price*r.quantity*power(10::numeric,public.f09_digits(p_currency))+i.base_per_unit-0.0001,i.base_per_unit)
    *power(10::numeric,-public.f09_digits(p_currency)))
  FROM public.purchase_return_items r JOIN public.goods_receipt_items g
    ON (g.organization_id,g.order_id,g.id)=(r.organization_id,r.order_id,r.receipt_item_id)
  JOIN public.purchase_order_items i ON (i.organization_id,i.order_id,i.id)=(g.organization_id,g.order_id,g.item_id)
  WHERE (r.organization_id,r.order_id,r.return_id)=(p_return.organization_id,p_return.order_id,p_return.id)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_request_return_items(p_return public.purchase_returns,p_lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  input jsonb;
  line public.goods_receipt_items;
  lot public.stock_batches;
  target_lot uuid;
  amount bigint;
  source_limit bigint;
  committed numeric;
  condition_key text;
  disposition_key text;
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 125
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  FOR input IN SELECT value FROM jsonb_array_elements(p_lines) request
    LEFT JOIN public.goods_receipt_items g ON
      (g.organization_id,g.order_id,g.id)=(p_return.organization_id,p_return.order_id,(value->>'receiptItemId')::uuid)
    ORDER BY g.variant_id,(value->>'lotId')::uuid
  LOOP
    target_lot := (input->>'lotId')::uuid;
    disposition_key := input->>'disposition';
    condition_key := input->>'condition';
    IF coalesce(input->>'quantity','') !~ '^[1-9][0-9]{0,18}$' OR coalesce(condition_key,'') NOT IN ('available','unusable')
      OR coalesce(disposition_key,'') NOT IN ('accepted','rejected') OR (disposition_key='rejected' AND condition_key<>'unusable')
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    amount := public.f07_quantity(input->>'quantity',1,false);
    SELECT * INTO line FROM public.goods_receipt_items WHERE (organization_id,order_id,id)
      =(p_return.organization_id,p_return.order_id,(input->>'receiptItemId')::uuid) FOR UPDATE;
    IF NOT FOUND OR target_lot IS NULL OR (target_lot IS DISTINCT FROM line.accepted_lot AND target_lot IS DISTINCT FROM line.held_lot)
      THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    PERFORM 1 FROM public.purchase_order_items WHERE (organization_id,order_id,id)=(line.organization_id,line.order_id,line.item_id) FOR UPDATE;
    source_limit := CASE WHEN target_lot=line.accepted_lot AND disposition_key='accepted' THEN line.original_accepted
      WHEN target_lot=line.held_lot AND disposition_key='accepted' THEN line.inspection_accepted
      WHEN target_lot=line.held_lot AND disposition_key='rejected' THEN line.inspection_rejected ELSE 0 END;
    SELECT coalesce(sum(i.quantity),0) INTO committed FROM public.purchase_return_items i
      JOIN public.purchase_returns r ON (r.organization_id,r.order_id,r.id)=(i.organization_id,i.order_id,i.return_id)
      WHERE (i.organization_id,i.order_id,i.receipt_item_id,i.lot_id,i.disposition)
        =(line.organization_id,line.order_id,line.id,target_lot,disposition_key) AND r.status<>'rejected';
    IF committed+amount>source_limit THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    lot := public.f07_live_lot(line.organization_id,target_lot);
    PERFORM public.f09_return_stock(line,lot,amount,condition_key,disposition_key);
    INSERT INTO public.purchase_return_items(organization_id,order_id,return_id,receipt_item_id,lot_id,warehouse_id,variant_id,
      quantity,disposition,condition)
    VALUES(line.organization_id,line.order_id,p_return.id,line.id,target_lot,line.warehouse_id,line.variant_id,amount,disposition_key,condition_key);
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_return(p_cmd public.inventory_commands,p_order public.purchase_orders,p_action text,p_input jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  line public.goods_receipt_items;
  return_doc public.purchase_returns;
  return_item public.purchase_return_items;
  lot public.stock_batches;
  exposure numeric;
  cap numeric;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF p_order.issued_at IS NULL OR p_order.status IN ('cancelled','approved','amendment_pending')
    THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF p_action='return-request' THEN
    INSERT INTO public.purchase_returns(organization_id,order_id,warehouse_id,number,requester,supplier_reference)
    VALUES(p_order.organization_id,p_order.id,p_order.warehouse_id,public.f09_number(p_order.organization_id,'PR'),
      p_cmd.actor_id,upper(nullif(btrim(p_input->>'supplierReference'),'') COLLATE "C")) RETURNING * INTO return_doc;
    PERFORM public.f09_request_return_items(return_doc,p_input->'lines');
    RETURN return_doc.id;
  END IF;
  SELECT * INTO return_doc FROM public.purchase_returns WHERE (organization_id,order_id,id)
    =(p_order.organization_id,p_order.id,(p_input->>'returnId')::uuid) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  exposure := public.f09_return_exposure(return_doc,p_order.currency);
  CASE p_action
    WHEN 'return-approve','return-reject' THEN
      IF return_doc.status<>'requested' AND NOT (return_doc.status='approved' AND p_action='return-reject')
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      cap := public.f09_grant(p_order.organization_id,p_cmd.actor_id,p_order.warehouse_id);
      IF return_doc.requester=p_cmd.actor_id OR cap IS NULL OR (p_action='return-approve' AND (cap>=exposure) IS DISTINCT FROM true)
        THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      UPDATE public.purchase_returns SET approver=p_cmd.actor_id,status=CASE WHEN p_action='return-approve' THEN 'approved' ELSE 'rejected' END,
        updated_at=now_at WHERE (organization_id,id)=(return_doc.organization_id,return_doc.id);
    WHEN 'return-execute' THEN
      IF return_doc.status<>'approved' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF (public.f09_grant(p_order.organization_id,return_doc.approver,p_order.warehouse_id)>=exposure) IS DISTINCT FROM true
        THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      UPDATE public.purchase_returns SET status='executed',operation_id=p_cmd.id,updated_at=now_at
        WHERE (organization_id,id)=(return_doc.organization_id,return_doc.id);
      FOR return_item IN SELECT * FROM public.purchase_return_items r
        WHERE (r.organization_id,r.order_id,r.return_id)=(return_doc.organization_id,return_doc.order_id,return_doc.id)
        ORDER BY r.variant_id,r.lot_id,r.id
      LOOP
        SELECT * INTO line FROM public.goods_receipt_items WHERE (organization_id,order_id,id)
          =(return_item.organization_id,return_item.order_id,return_item.receipt_item_id) FOR UPDATE;
        PERFORM 1 FROM public.purchase_order_items WHERE (organization_id,order_id,id)=(line.organization_id,line.order_id,line.item_id) FOR UPDATE;
        lot := public.f07_live_lot(line.organization_id,return_item.lot_id);
        PERFORM public.f09_return_stock(line,lot,return_item.quantity,return_item.condition,return_item.disposition);
        PERFORM public.f07_move(p_cmd,lot,'PURCHASE_RETURN','purchase_return',return_doc.id,-return_item.quantity,0,
          CASE WHEN return_item.condition='unusable' THEN -return_item.quantity ELSE 0 END,'Returned against purchase receipt',now_at);
        IF return_item.disposition='accepted' THEN
          UPDATE public.purchase_order_items SET accepted=accepted-return_item.quantity
            WHERE (organization_id,order_id,id)=(line.organization_id,line.order_id,line.item_id);
        END IF;
      END LOOP;
    ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END CASE;
  RETURN return_doc.id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_write(p_org uuid,p_session text,p_action text,p_id uuid,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  o public.purchase_orders;
  cmd public.inventory_commands;
  location uuid;
  output_id uuid;
  capability text;
  note text := nullif(btrim(p_input->>'reason'),'');
  prior_proposal jsonb;
  snapshot jsonb;
BEGIN
  capability := CASE p_action
    WHEN 'create' THEN 'purchase:create' WHEN 'edit' THEN 'purchase:create' WHEN 'revise' THEN 'purchase:create'
    WHEN 'submit' THEN 'purchase:submit' WHEN 'amend' THEN 'purchase:submit'
    WHEN 'approve' THEN 'purchase:approve' WHEN 'reject' THEN 'purchase:approve'
    WHEN 'send' THEN 'purchase:issue' WHEN 'close' THEN 'purchase:issue' WHEN 'cancel' THEN 'purchase:issue' WHEN 'delegate' THEN 'purchase:issue'
    WHEN 'receive' THEN 'purchase:receive' WHEN 'inspect' THEN 'purchase:receive'
    WHEN 'return-request' THEN 'purchase:create' WHEN 'return-approve' THEN 'purchase:approve'
    WHEN 'return-reject' THEN 'purchase:approve' WHEN 'return-execute' THEN 'purchase:receive' END;
  IF capability IS NULL OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF NOT public.f09_has(p_org,actor,capability) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF note IS NOT NULL AND (length(note)>400 OR note ~ '[[:cntrl:]]') OR
    (p_action IN ('approve','reject','amend','inspect','cancel','close','return-request','return-approve','return-reject','return-execute') AND note IS NULL)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_input->>'notes' ~ '[[:cntrl:]]' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_action IN ('create','delegate') THEN
    location := (p_input->>'warehouseId')::uuid;
  ELSE
    SELECT warehouse_id INTO location FROM public.purchase_orders WHERE (organization_id,id)=(p_org,p_id);
  END IF;
  IF public.f07_allowed(p_org,actor,capability,ARRAY[location]) IS DISTINCT FROM true OR NOT EXISTS (
    SELECT FROM public.warehouses WHERE (organization_id,id,status)=(p_org,location,'active')
  ) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action IN ('create','edit','revise','submit','amend','return-request') AND
    public.f07_allowed(p_org,actor,'purchase:cost:read',ARRAY[location]) IS DISTINCT FROM true
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF p_action='delegate' AND NOT EXISTS (SELECT FROM public.organizations WHERE (id,owner_membership_id)=(p_org,actor))
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  cmd := public.f07_begin_command(p_org,actor,'purchase-'||p_action,p_key,p_input||jsonb_build_object('orderId',p_id),ARRAY[location]);
  IF cmd.result<>'{}'::jsonb THEN RETURN jsonb_build_object('id',cmd.result->'id'); END IF;
  IF p_action='delegate' THEN RETURN public.f09_delegate(cmd,p_input,p_request); END IF;
  IF p_action='create' THEN
    INSERT INTO public.purchase_orders(organization_id,supplier_id,warehouse_id,number,creator_id,currency,expected_on,notes)
    SELECT p_org,s.id,location,public.f09_number(p_org,'PO'),actor,o_org.currency,(p_input->>'expectedOn')::date,nullif(btrim(p_input->>'notes'),'')
      FROM public.suppliers s JOIN public.organizations o_org ON o_org.id=s.organization_id
      WHERE (s.organization_id,s.id,s.active)=(p_org,(p_input->>'supplierId')::uuid,true)
    RETURNING * INTO o;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    PERFORM public.f09_draft_lines(o,p_input->'lines');
    SELECT subtotal,discount,tax,total INTO o.subtotal,o.discount,o.tax,o.total FROM public.f09_amounts(o);
  ELSE
    SELECT * INTO o FROM public.purchase_orders WHERE (organization_id,id)=(p_org,p_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF p_action='receive' AND EXISTS (SELECT FROM public.goods_receipts WHERE
      (organization_id,supplier_id,supplier_document)=(p_org,o.supplier_id,upper(btrim(p_input->>'supplierDocument') COLLATE "C")))
      THEN RAISE EXCEPTION USING ERRCODE='SG431'; END IF;
    IF o.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
    prior_proposal := o.amendment;
    CASE
      WHEN p_action='receive' THEN
        output_id := public.f09_receive(cmd,o,p_input);
        o.status := public.f09_status(o);
      WHEN p_action='inspect' THEN
        output_id := public.f09_inspect(cmd,o,p_input);
        o.status := public.f09_status(o);
      WHEN left(p_action,7)='return-' THEN
        output_id := public.f09_return(cmd,o,p_action,p_input);
        IF p_action='return-execute' AND o.status<>'closed' THEN o.status := public.f09_status(o); END IF;
      ELSE o := public.f09_order_lifecycle(cmd,o,p_action,p_input);
    END CASE;
    o.version := o.version+1;
  END IF;
  UPDATE public.purchase_orders SET status=o.status,requester_id=o.requester_id,version=o.version,revision=o.revision,
    expected_on=o.expected_on,notes=o.notes,subtotal=o.subtotal,tax=o.tax,discount=o.discount,total=o.total,
    issued_at=o.issued_at,amendment=o.amendment,prior_status=o.prior_status,updated_at=clock_timestamp()
    WHERE (organization_id,id)=(p_org,o.id);
  IF p_action IN ('submit','approve','reject','amend') THEN
    SELECT jsonb_build_object('items',jsonb_agg(jsonb_build_object('id',id,'mappingId',mapping_id,'mappingVersion',mapping_version,
      'quantity',ordered::text,'unitPrice',unit_price::text,'basePerUnit',base_per_unit::text,'taxBps',tax_bps,'discountBps',discount_bps)
      ORDER BY id),'proposed',coalesce(o.amendment,prior_proposal),
      'currency',o.currency,'total',o.total::text) INTO snapshot
    FROM public.purchase_order_items WHERE (organization_id,order_id)=(p_org,o.id);
  END IF;
  INSERT INTO public.purchase_approvals(organization_id,order_id,actor_id,operation_id,revision,version,action,status,associated_id,reason,decision_snapshot)
  VALUES(p_org,o.id,actor,cmd.id,o.revision,o.version,p_action,o.status,output_id,note,snapshot);
  INSERT INTO public.outbox_events(organization_id,operation_id,aggregate_type,aggregate_id,aggregate_version,event_type,payload,occurred_at)
  VALUES(p_org,cmd.id,'purchase_order',o.id,o.version,'procurement.purchase.changed.v1',
    jsonb_build_object('orderId',o.id,'status',o.status,'action',p_action,'referenceId',output_id),clock_timestamp());
  output_id := coalesce(output_id,o.id);
  PERFORM public.f07_finish_command(cmd,output_id,1,p_request,
    jsonb_build_object('orderId',o.id,'status',o.status,'version',o.version,'referenceId',output_id));
  RETURN jsonb_build_object('id',output_id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_can_read(p_order public.purchase_orders,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f07_allowed(p_order.organization_id,p_actor,'purchase:read',ARRAY[p_order.warehouse_id])
    OR (p_order.issued_at IS NOT NULL AND public.f07_allowed(p_order.organization_id,p_actor,'purchase:receive',ARRAY[p_order.warehouse_id]))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_order_projection(o public.purchase_orders,p_actor uuid,p_details boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  finance boolean := public.f07_allowed(o.organization_id,p_actor,'purchase:cost:read',ARRAY[o.warehouse_id]);
  answer jsonb;
  rows_data jsonb;
  cap numeric := public.f09_grant(o.organization_id,p_actor,o.warehouse_id);
  exposure numeric;
BEGIN
  SELECT jsonb_build_object('id',o.id,'number',o.number,'status',o.status,'version',o.version,'revision',o.revision,
    'supplierId',s.id,'supplierName',s.name,'warehouseId',w.id,'warehouseName',w.name,'issuedAt',o.issued_at,
    'expectedOn',o.expected_on,'createdAt',o.created_at) INTO answer
  FROM public.suppliers s JOIN public.warehouses w ON w.organization_id=s.organization_id
  WHERE (s.organization_id,s.id,w.id)=(o.organization_id,o.supplier_id,o.warehouse_id);
  IF finance THEN
    answer := answer||jsonb_build_object('currency',o.currency,'subtotal',trim_scale(o.subtotal)::text,'discount',trim_scale(o.discount)::text,
      'tax',trim_scale(o.tax)::text,'total',trim_scale(o.total)::text,'notes',o.notes);
  END IF;
  IF o.status IN ('pending_approval','amendment_pending') AND (finance OR cap IS NOT NULL) THEN
    SELECT total INTO exposure FROM public.f09_amounts(o,o.amendment->'quantities');
    answer := answer||jsonb_build_object('approvalCurrency',o.currency,'approvalAmount',trim_scale(exposure)::text,
      'canApprove',cap IS NOT NULL AND cap>=exposure AND p_actor NOT IN (o.creator_id,o.requester_id),
      'canReject',cap IS NOT NULL AND p_actor NOT IN (o.creator_id,o.requester_id),
      'proposedExpectedOn',o.amendment->>'expectedOn');
  END IF;
  IF NOT p_details THEN RETURN answer; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',i.id,'mappingId',i.mapping_id,'variantId',i.variant_id,'sku',i.sku,'name',i.name,
    'supplierSku',i.supplier_sku,'ordered',i.ordered::text,'accepted',i.accepted::text,'pending',i.pending::text,'rejected',i.rejected::text,
    'outstanding',(i.ordered-i.accepted)::text,'receivable',(i.ordered-i.accepted-i.pending)::text,
    'batchTracking',p.batch_tracking,'expiryTracking',p.expiry_tracking)
    || CASE WHEN cap IS NOT NULL OR finance THEN jsonb_build_object('proposedQuantity',o.amendment->'quantities'->>i.id::text) ELSE '{}'::jsonb END
    || CASE WHEN finance THEN jsonb_build_object('unitPrice',trim_scale(i.unit_price)::text,'basePerUnit',i.base_per_unit::text,
      'taxBps',i.tax_bps,'discountBps',i.discount_bps) ELSE '{}'::jsonb END ORDER BY i.sku,i.id) INTO rows_data
  FROM public.purchase_order_items i JOIN public.product_variants v ON (v.organization_id,v.id)=(i.organization_id,i.variant_id)
    JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
  WHERE (i.organization_id,i.order_id)=(o.organization_id,o.id);
  RETURN answer||jsonb_build_object('items',coalesce(rows_data,'[]'::jsonb));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_receipt_projection(g public.goods_receipts,p_details boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  result jsonb;
  rows_data jsonb;
BEGIN
  SELECT jsonb_build_object('id',g.id,'orderId',g.order_id,'orderNumber',o.number,'number',g.number,
    'supplierDocument',g.supplier_document,'receivedAt',g.received_at) INTO result
  FROM public.purchase_orders o WHERE (o.organization_id,o.id)=(g.organization_id,g.order_id);
  IF NOT p_details THEN RETURN result; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',i.id,'itemId',i.item_id,'sku',l.sku,'accepted',i.original_accepted::text,
    'quarantined',i.original_held::text,'rejected',i.original_rejected::text,'pending',(i.original_held-i.inspection_accepted-i.inspection_rejected)::text,
    'inspectionAccepted',i.inspection_accepted::text,'inspectionRejected',i.inspection_rejected::text,'acceptedLot',i.accepted_lot,
    'heldLot',i.held_lot,'batchCode',i.batch_code,'manufacturedOn',i.manufactured_on,'expiresOn',i.expires_on)
    ORDER BY l.sku,i.id) INTO rows_data
  FROM public.goods_receipt_items i JOIN public.purchase_order_items l ON (l.organization_id,l.order_id,l.id)=(i.organization_id,i.order_id,i.item_id)
  WHERE (i.organization_id,i.order_id,i.receipt_id)=(g.organization_id,g.order_id,g.id);
  RETURN result||jsonb_build_object('items',coalesce(rows_data,'[]'::jsonb));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_return_projection(r public.purchase_returns,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  result jsonb;
  lines jsonb;
  cap numeric := public.f09_grant(r.organization_id,p_actor,r.warehouse_id);
  order_row public.purchase_orders;
  exposure numeric;
BEGIN
  SELECT * INTO order_row FROM public.purchase_orders WHERE (organization_id,id)=(r.organization_id,r.order_id);
  SELECT jsonb_agg(jsonb_build_object('id',li.id,'receiptId',g.receipt_id,'receiptItemId',g.id,
    'lotId',li.lot_id,'sku',i.sku,'quantity',li.quantity::text,'condition',li.condition,'disposition',li.disposition) ORDER BY i.sku,li.id) INTO lines
  FROM public.purchase_return_items li
    JOIN public.goods_receipt_items g ON (g.organization_id,g.order_id,g.id)=(li.organization_id,li.order_id,li.receipt_item_id)
    JOIN public.purchase_order_items i ON (i.organization_id,i.order_id,i.id)=(g.organization_id,g.order_id,g.item_id)
  WHERE (li.organization_id,li.order_id,li.return_id)=(r.organization_id,r.order_id,r.id);
  result := jsonb_build_object('id',r.id,'number',r.number,'orderId',r.order_id,'orderNumber',order_row.number,
    'status',r.status,'supplierReference',r.supplier_reference,'operationId',r.operation_id,'createdAt',r.created_at,'items',lines);
  IF cap IS NOT NULL AND r.status IN ('requested','approved') THEN
    exposure := public.f09_return_exposure(r,order_row.currency);
    result := result||jsonb_build_object('canApprove',cap>=exposure AND p_actor<>r.requester,'canReject',p_actor<>r.requester,
      'approvalAmount',trim_scale(exposure)::text,'approvalCurrency',order_row.currency);
  END IF;
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_read(p_org uuid,p_session text,p_view text,p_id uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  o public.purchase_orders;
  receipt_record public.goods_receipts;
  answer jsonb;
  cursor_id uuid := (p_input->>'after')::uuid;
  query_term text := lower(p_input->>'search');
  warehouse_filter uuid := (p_input->>'warehouseId')::uuid;
  supplier_filter uuid := (p_input->>'supplierId')::uuid;
  state_filter text := p_input->>'status';
  finance boolean;
BEGIN
  IF p_view='grants' THEN
    IF NOT EXISTS (SELECT FROM public.organizations WHERE (id,owner_membership_id)=(p_org,actor))
      THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    SELECT jsonb_agg(jsonb_build_object('id',g.member_id,'warehouseId',g.warehouse_id,'currency',g.currency,
      'maximum',trim_scale(g.maximum)::text) ORDER BY g.member_id) INTO answer
    FROM (SELECT g.* FROM public.purchase_approval_grants g WHERE (g.organization_id,g.warehouse_id)=(p_org,warehouse_filter)
      AND (cursor_id IS NULL OR g.member_id>cursor_id) AND public.f09_grant(p_org,g.member_id,g.warehouse_id) IS NOT NULL
      ORDER BY g.member_id LIMIT 51) g;
  ELSE
    IF NOT (public.f09_has(p_org,actor,'purchase:read') OR public.f09_has(p_org,actor,'purchase:receive'))
      THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    IF p_view='receipt' THEN
      SELECT gr.* INTO receipt_record FROM public.goods_receipts gr JOIN public.purchase_orders po ON (po.organization_id,po.id)=(gr.organization_id,gr.order_id)
      WHERE (gr.organization_id,gr.id)=(p_org,p_id) AND public.f09_can_read(po,actor);
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
      RETURN public.f09_receipt_projection(receipt_record,true);
    END IF;
    IF p_id IS NOT NULL THEN
      SELECT * INTO o FROM public.purchase_orders po WHERE (po.organization_id,po.id)=(p_org,p_id) AND public.f09_can_read(po,actor);
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    END IF;
    CASE p_view
      WHEN 'detail' THEN
        IF o.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
        RETURN public.f09_order_projection(o,actor,true);
      WHEN 'orders','approvals' THEN
        IF p_view='approvals' AND NOT public.f09_has(p_org,actor,'purchase:approve') THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
        SELECT jsonb_agg(public.f09_order_projection(page,actor,false) ORDER BY page.id) INTO answer FROM (
          SELECT po.* FROM public.purchase_orders po JOIN public.suppliers s ON (s.organization_id,s.id)=(po.organization_id,po.supplier_id)
          WHERE po.organization_id=p_org AND (cursor_id IS NULL OR po.id>cursor_id) AND public.f09_can_read(po,actor)
            AND (state_filter IS NULL OR po.status=state_filter) AND (supplier_filter IS NULL OR po.supplier_id=supplier_filter)
            AND (warehouse_filter IS NULL OR po.warehouse_id=warehouse_filter)
            AND (query_term IS NULL OR strpos(lower(concat_ws(' ',po.number,s.name)),query_term)>0)
            AND (p_view='orders' OR (po.status IN ('pending_approval','amendment_pending') AND public.f09_grant(p_org,actor,po.warehouse_id) IS NOT NULL))
          ORDER BY po.id LIMIT 51
        ) page;
      WHEN 'receipts' THEN
        SELECT jsonb_agg(public.f09_receipt_projection(page,false) ORDER BY page.id) INTO answer FROM (
          SELECT gr.* FROM public.goods_receipts gr JOIN public.purchase_orders po ON (po.organization_id,po.id)=(gr.organization_id,gr.order_id)
          WHERE gr.organization_id=p_org AND (p_id IS NULL OR gr.order_id=p_id) AND (cursor_id IS NULL OR gr.id>cursor_id)
            AND (warehouse_filter IS NULL OR po.warehouse_id=warehouse_filter) AND public.f09_can_read(po,actor)
            AND (query_term IS NULL OR strpos(lower(concat_ws(' ',gr.number,gr.supplier_document,po.number)),query_term)>0)
          ORDER BY gr.id LIMIT 51
        ) page;
      WHEN 'returns' THEN
        SELECT jsonb_agg(public.f09_return_projection(page,actor) ORDER BY page.id) INTO answer FROM (
          SELECT r.* FROM public.purchase_returns r JOIN public.purchase_orders po ON (po.organization_id,po.id)=(r.organization_id,r.order_id)
          WHERE r.organization_id=p_org AND (p_id IS NULL OR r.order_id=p_id) AND (cursor_id IS NULL OR r.id>cursor_id)
            AND (warehouse_filter IS NULL OR po.warehouse_id=warehouse_filter) AND public.f09_can_read(po,actor)
            AND (state_filter IS NULL OR r.status=state_filter) AND (query_term IS NULL OR strpos(lower(concat_ws(' ',r.number,po.number)),query_term)>0)
          ORDER BY r.id LIMIT 51
        ) page;
      WHEN 'timeline' THEN
        IF o.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
        finance := public.f07_allowed(p_org,actor,'purchase:cost:read',ARRAY[o.warehouse_id]);
        SELECT jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'status',e.status,'actorId',e.actor_id,'version',e.version,
          'revision',e.revision,'associatedId',e.associated_id,'createdAt',e.created_at)
          || CASE WHEN finance OR e.actor_id=actor THEN jsonb_build_object('reason',e.reason) ELSE '{}'::jsonb END
          ORDER BY e.version DESC) INTO answer
        FROM (SELECT e.* FROM public.purchase_approvals e WHERE (e.organization_id,e.order_id)=(p_org,o.id)
          AND (cursor_id IS NULL OR e.version<(SELECT k.version FROM public.purchase_approvals k
            WHERE (k.organization_id,k.order_id,k.id)=(p_org,o.id,cursor_id)))
          ORDER BY e.version DESC LIMIT 51) e;
      ELSE RAISE EXCEPTION USING ERRCODE='SG422';
    END CASE;
  END IF;
  answer := coalesce(answer,'[]'::jsonb);
  RETURN jsonb_build_object('items',answer-50,'nextCursor',CASE WHEN jsonb_array_length(answer)>50 THEN answer->49->>'id' END);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_archive_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'suppliers' THEN
      IF OLD.active AND NOT NEW.active AND EXISTS (SELECT FROM public.purchase_orders o
        WHERE (o.organization_id,o.supplier_id)=(OLD.organization_id,OLD.id) AND o.status NOT IN ('closed','cancelled'))
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    WHEN 'warehouses' THEN
      IF OLD.status='active' AND NEW.status='archived' AND (
        EXISTS (SELECT FROM public.purchase_orders o WHERE (o.organization_id,o.warehouse_id)=(OLD.organization_id,OLD.id)
          AND o.status NOT IN ('closed','cancelled')) OR
        EXISTS (SELECT FROM public.purchase_returns r WHERE (r.organization_id,r.warehouse_id)=(OLD.organization_id,OLD.id)
          AND r.status IN ('requested','approved'))
      ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    WHEN 'products' THEN
      IF ((NEW.archived AND NOT OLD.archived) OR (NEW.batch_tracking,NEW.expiry_tracking) IS DISTINCT FROM (OLD.batch_tracking,OLD.expiry_tracking))
        AND EXISTS (SELECT FROM public.product_variants v JOIN public.purchase_order_items i ON (i.organization_id,i.variant_id)=(v.organization_id,v.id)
          JOIN public.purchase_orders o ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
          WHERE (v.organization_id,v.product_id)=(OLD.organization_id,OLD.id) AND o.status NOT IN ('closed','cancelled'))
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    WHEN 'product_variants' THEN
      IF NEW.archived AND NOT OLD.archived AND EXISTS (
        SELECT FROM public.purchase_order_items i JOIN public.purchase_orders o ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
          WHERE (i.organization_id,i.variant_id)=(OLD.organization_id,OLD.id) AND o.status NOT IN ('closed','cancelled'))
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  END CASE;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f09_held_stock_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE protected numeric;
BEGIN
  SELECT g.original_held-g.inspection_accepted-coalesce((
    SELECT sum(i.quantity) FROM public.purchase_return_items i JOIN public.purchase_returns r
      ON (r.organization_id,r.order_id,r.id)=(i.organization_id,i.order_id,i.return_id)
      WHERE (i.organization_id,i.order_id,i.receipt_item_id,i.lot_id,r.status,i.disposition)=(g.organization_id,g.order_id,g.id,OLD.id,'executed','rejected')
  ),0) INTO protected FROM public.goods_receipt_items g WHERE (g.organization_id,g.held_lot)=(OLD.organization_id,OLD.id);
  IF protected IS NOT NULL AND (NEW.unusable<protected OR (NEW.inspected>OLD.inspected AND NEW.inspected>NEW.unusable-protected))
    THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  def record;
BEGIN
  FOR def IN SELECT p.proname,p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND left(p.proname,4)='f09_'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',def.signature);
    IF def.proname IN ('f09_read','f09_write') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',def.signature,runtime);
    ELSIF def.proname IN ('f09_archive_guard','f09_held_stock_guard') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',def.signature,session_user);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f09_supplier_archive BEFORE UPDATE OF active ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.f09_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f09_warehouse_archive BEFORE UPDATE OF status ON public.warehouses FOR EACH ROW EXECUTE FUNCTION public.f09_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f09_product_archive BEFORE UPDATE OF archived,batch_tracking,expiry_tracking ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.f09_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f09_variant_archive BEFORE UPDATE OF archived ON public.product_variants FOR EACH ROW EXECUTE FUNCTION public.f09_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f09_held_stock BEFORE UPDATE OF unusable,inspected ON public.stock_batches FOR EACH ROW EXECUTE FUNCTION public.f09_held_stock_guard();
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f09_archive_guard(),public.f09_held_stock_guard() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
