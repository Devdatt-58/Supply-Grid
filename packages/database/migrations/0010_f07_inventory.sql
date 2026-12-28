CREATE TABLE "inventory_approval_grants" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"role_generation" timestamp with time zone NOT NULL,
	"warehouse_assignment_id" uuid,
	"delegated_by" uuid NOT NULL,
	"delegation_generation" timestamp with time zone NOT NULL,
	"currency" text NOT NULL,
	"maximum" numeric NOT NULL,
	CONSTRAINT "inventory_approval_grant_key" PRIMARY KEY("organization_id","warehouse_id","membership_id","role_id"),
	CONSTRAINT "inventory_approval_grant_fields" CHECK ("inventory_approval_grants"."membership_id" <> "inventory_approval_grants"."delegated_by" AND "inventory_approval_grants"."currency" ~ '^[A-Z]{3}$'
    AND "inventory_approval_grants"."maximum" >= 0 AND "inventory_approval_grants"."maximum" < 100000000000000 AND scale("inventory_approval_grants"."maximum") <= 4)
);
--> statement-breakpoint
CREATE TABLE "inventory_balances" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"physical" bigint DEFAULT 0 NOT NULL,
	"reserved" bigint DEFAULT 0 NOT NULL,
	"unusable" bigint DEFAULT 0 NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "inventory_balance_key" UNIQUE("organization_id","warehouse_id","variant_id"),
	CONSTRAINT "inventory_balance_stock" CHECK ("inventory_balances"."physical" >= 0 AND "inventory_balances"."reserved" >= 0 AND "inventory_balances"."unusable" >= 0 AND "inventory_balances"."reserved" <= "inventory_balances"."physical" - "inventory_balances"."unusable"),
	CONSTRAINT "inventory_balance_version" CHECK ("inventory_balances"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"warehouse_ids" uuid[] NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_command_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "inventory_command_actor_key" UNIQUE("organization_id","actor_id","kind","key"),
	CONSTRAINT "inventory_command_fields" CHECK ("inventory_commands"."key" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
    AND "inventory_commands"."fingerprint" ~ '^[a-f0-9]{64}$' AND cardinality("inventory_commands"."warehouse_ids") BETWEEN 1 AND 50
    AND array_position("inventory_commands"."warehouse_ids", NULL::uuid) IS NULL AND jsonb_typeof("inventory_commands"."result") = 'object')
);
--> statement-breakpoint
CREATE TABLE "inventory_opening_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"payload" jsonb,
	"warehouse_ids" uuid[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "inventory_preview_bounds" CHECK (cardinality("inventory_opening_previews"."warehouse_ids") BETWEEN 1 AND 50 AND
    (("inventory_opening_previews"."payload" IS NULL AND "inventory_opening_previews"."confirmed_at" IS NOT NULL) OR
      ("inventory_opening_previews"."payload" IS NOT NULL AND "inventory_opening_previews"."confirmed_at" IS NULL AND jsonb_typeof("inventory_opening_previews"."payload") = 'array'
        AND jsonb_array_length("inventory_opening_previews"."payload") BETWEEN 1 AND 250 AND octet_length("inventory_opening_previews"."payload"::text) <= 262144)))
);
--> statement-breakpoint
CREATE TABLE "inventory_policies" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"reorder_point" bigint,
	"min_shelf_life" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "inventory_policy_key" PRIMARY KEY("organization_id","warehouse_id","variant_id"),
	CONSTRAINT "inventory_policy_bounds" CHECK (("inventory_policies"."reorder_point" IS NULL OR "inventory_policies"."reorder_point" >= 0) AND "inventory_policies"."min_shelf_life" BETWEEN 0 AND 3650)
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"event_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"aggregate_version" integer NOT NULL,
	"event_type" text NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "inventory_outbox_fields" CHECK ("outbox_events"."event_type" ~ '^[a-z][a-z.]+[.]v[1-9][0-9]*$' AND "outbox_events"."schema_version" > 0
    AND "outbox_events"."aggregate_version" > 0 AND jsonb_typeof("outbox_events"."payload") = 'object' AND octet_length("outbox_events"."payload"::text) <= 4096)
);
--> statement-breakpoint
CREATE TABLE "reservation_allocations" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"original" bigint NOT NULL,
	"released" bigint DEFAULT 0 NOT NULL,
	"consumed" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "reservation_allocation_key" PRIMARY KEY("organization_id","reservation_id","batch_id"),
	CONSTRAINT "reservation_allocation_order" UNIQUE("organization_id","reservation_id","sequence"),
	CONSTRAINT "reservation_allocation_quantities" CHECK ("reservation_allocations"."original" > 0 AND "reservation_allocations"."released" >= 0 AND "reservation_allocations"."consumed" >= 0
    AND "reservation_allocations"."released" <= "reservation_allocations"."original" - "reservation_allocations"."consumed" AND "reservation_allocations"."sequence" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_adjustments" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"batch_version" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"quantity" bigint NOT NULL,
	"expected" bigint NOT NULL,
	"reason" text NOT NULL,
	"evidence" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_adjustment_fields" CHECK ("stock_adjustments"."kind" IN ('count','damage','quarantine','inspect','restore','write-off')
    AND "stock_adjustments"."quantity" >= 0 AND ("stock_adjustments"."kind" = 'count' OR "stock_adjustments"."quantity" > 0) AND "stock_adjustments"."expected" >= 0 AND "stock_adjustments"."batch_version" > 0
    AND char_length("stock_adjustments"."reason") BETWEEN 1 AND 400 AND char_length("stock_adjustments"."evidence") BETWEEN 1 AND 500),
	CONSTRAINT "inventory_adjustment_lifecycle" CHECK (("stock_adjustments"."status" = 'requested' AND "stock_adjustments"."version" = 1 AND "stock_adjustments"."decided_by" IS NULL
      AND "stock_adjustments"."decision_reason" IS NULL AND "stock_adjustments"."decided_at" IS NULL)
    OR ("stock_adjustments"."status" IN ('applied','rejected') AND "stock_adjustments"."version" = 2 AND "stock_adjustments"."decided_by" IS NOT NULL
      AND "stock_adjustments"."decided_by" <> "stock_adjustments"."requested_by" AND "stock_adjustments"."decided_at" IS NOT NULL
      AND "stock_adjustments"."decision_reason" IS NOT NULL AND char_length("stock_adjustments"."decision_reason") BETWEEN 1 AND 400))
);
--> statement-breakpoint
CREATE TABLE "stock_batch_codes" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"manufactured_on" date,
	"expires_on" date,
	"expiry_timezone" text,
	CONSTRAINT "stock_batch_code_key" PRIMARY KEY("organization_id","warehouse_id","variant_id","code"),
	CONSTRAINT "stock_batch_code_metadata" CHECK ("stock_batch_codes"."code" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$'
    AND ("stock_batch_codes"."manufactured_on" IS NULL OR "stock_batch_codes"."expires_on" IS NULL OR "stock_batch_codes"."manufactured_on" < "stock_batch_codes"."expires_on")
    AND ("stock_batch_codes"."expires_on" IS NULL) = ("stock_batch_codes"."expiry_timezone" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "stock_batches" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"physical" bigint DEFAULT 0 NOT NULL,
	"reserved" bigint DEFAULT 0 NOT NULL,
	"unusable" bigint DEFAULT 0 NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_code" text,
	"received_at" timestamp with time zone NOT NULL,
	"receipt_id" uuid NOT NULL,
	"receipt_line" integer NOT NULL,
	"unit_cost" numeric,
	"currency" text,
	"version" integer DEFAULT 1 NOT NULL,
	"on_hold" boolean DEFAULT false NOT NULL,
	"inspected" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "stock_batch_identity" UNIQUE("organization_id","warehouse_id","variant_id","id"),
	CONSTRAINT "stock_batch_receipt_line" UNIQUE("organization_id","receipt_id","receipt_line"),
	CONSTRAINT "stock_batch_stock" CHECK ("stock_batches"."physical" >= 0 AND "stock_batches"."reserved" >= 0 AND "stock_batches"."unusable" >= 0 AND "stock_batches"."reserved" <= "stock_batches"."physical" - "stock_batches"."unusable"),
	CONSTRAINT "stock_batch_state" CHECK ("stock_batches"."version" > 0 AND "stock_batches"."receipt_line" BETWEEN 1 AND 250 AND "stock_batches"."inspected" BETWEEN 0 AND "stock_batches"."unusable"
    AND (("stock_batches"."unit_cost" IS NULL AND "stock_batches"."currency" IS NULL) OR
      ("stock_batches"."unit_cost" IS NOT NULL AND "stock_batches"."unit_cost" >= 0 AND "stock_batches"."unit_cost" < 100000000000000 AND scale("stock_batches"."unit_cost") <= 4
        AND "stock_batches"."currency" IS NOT NULL AND "stock_batches"."currency" ~ '^[A-Z]{3}$')))
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sequence" bigserial NOT NULL,
	"batch_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reference_type" text NOT NULL,
	"reference_id" uuid NOT NULL,
	"physical_delta" bigint NOT NULL,
	"reserved_delta" bigint NOT NULL,
	"unusable_delta" bigint NOT NULL,
	"reason" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "stock_movement_sequence" UNIQUE("sequence"),
	CONSTRAINT "stock_movement_fields" CHECK ("stock_movements"."kind" IN ('OPENING_STOCK','PURCHASE_RECEIPT','SALES_RESERVATION','RESERVATION_RELEASE',
    'SALES_DISPATCH','CUSTOMER_RETURN','PURCHASE_RETURN','TRANSFER_RESERVATION','TRANSFER_OUT','TRANSFER_IN','QUARANTINE',
    'RESTORE','EXPIRY','WRITE_OFF','ADJUSTMENT') AND ("stock_movements"."physical_delta","stock_movements"."reserved_delta","stock_movements"."unusable_delta") <> (0,0,0)
    AND char_length("stock_movements"."reason") BETWEEN 1 AND 400)
);
--> statement-breakpoint
CREATE TABLE "stock_reservations" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"fixture_owner_id" uuid NOT NULL,
	"original" bigint NOT NULL,
	"released" bigint DEFAULT 0 NOT NULL,
	"consumed" bigint DEFAULT 0 NOT NULL,
	"min_shelf_life" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_reservation_scope" UNIQUE("organization_id","warehouse_id","variant_id","id"),
	CONSTRAINT "stock_reservation_quantities" CHECK ("stock_reservations"."original" > 0 AND "stock_reservations"."released" >= 0 AND "stock_reservations"."consumed" >= 0
    AND "stock_reservations"."released" <= "stock_reservations"."original" - "stock_reservations"."consumed" AND "stock_reservations"."version" > 0),
	CONSTRAINT "stock_reservation_shelf_life" CHECK ("stock_reservations"."min_shelf_life" BETWEEN 0 AND 3650),
	CONSTRAINT "stock_reservation_lifecycle" CHECK (("stock_reservations"."expires_at" IS NULL OR "stock_reservations"."expires_at" > "stock_reservations"."created_at")
    AND (("stock_reservations"."status" = 'active' AND "stock_reservations"."released" < "stock_reservations"."original" - "stock_reservations"."consumed") OR
      ("stock_reservations"."status" IN ('closed','expired') AND "stock_reservations"."released" = "stock_reservations"."original" - "stock_reservations"."consumed")))
);
--> statement-breakpoint
ALTER TABLE "inventory_approval_grants" ADD CONSTRAINT "inventory_grant_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_approval_grants" ADD CONSTRAINT "inventory_grant_delegate_fk" FOREIGN KEY ("organization_id","delegated_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_approval_grants" ADD CONSTRAINT "inventory_grant_target_fk" FOREIGN KEY ("organization_id","membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balance_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balance_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_commands" ADD CONSTRAINT "inventory_command_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_opening_previews" ADD CONSTRAINT "inventory_preview_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_policies" ADD CONSTRAINT "inventory_policy_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_policies" ADD CONSTRAINT "inventory_policy_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_inventory_operation_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_allocations" ADD CONSTRAINT "reservation_allocation_header_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","reservation_id") REFERENCES "public"."stock_reservations"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_allocations" ADD CONSTRAINT "reservation_allocation_batch_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","batch_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "inventory_adjustment_batch_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","batch_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "inventory_adjustment_requester_fk" FOREIGN KEY ("organization_id","requested_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "inventory_adjustment_approver_fk" FOREIGN KEY ("organization_id","decided_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batch_codes" ADD CONSTRAINT "stock_batch_code_balance_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id") REFERENCES "public"."inventory_balances"("organization_id","warehouse_id","variant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batch_balance_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id") REFERENCES "public"."inventory_balances"("organization_id","warehouse_id","variant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batch_code_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","batch_code") REFERENCES "public"."stock_batch_codes"("organization_id","warehouse_id","variant_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batch_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movement_batch_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","batch_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movement_operation_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movement_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservation_balance_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id") REFERENCES "public"."inventory_balances"("organization_id","warehouse_id","variant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_variant_locations" ON "inventory_balances" USING btree ("organization_id","variant_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "inventory_preview_expiry" ON "inventory_opening_previews" USING btree ("organization_id","expires_at");--> statement-breakpoint
CREATE INDEX "outbox_pending" ON "outbox_events" USING btree ("occurred_at","event_id") WHERE "outbox_events"."published_at" IS NULL;--> statement-breakpoint
CREATE INDEX "reservation_allocation_batch" ON "reservation_allocations" USING btree ("organization_id","batch_id","reservation_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustment_stock" ON "stock_adjustments" USING btree ("organization_id","warehouse_id","variant_id","id");--> statement-breakpoint
CREATE INDEX "stock_batch_allocation" ON "stock_batches" USING btree ("organization_id","warehouse_id","variant_id","received_at","id");--> statement-breakpoint
CREATE INDEX "stock_movement_history" ON "stock_movements" USING btree ("organization_id","warehouse_id","variant_id","sequence");--> statement-breakpoint
CREATE INDEX "stock_reservation_owner" ON "stock_reservations" USING btree ("organization_id","fixture_owner_id");--> statement-breakpoint
CREATE INDEX "stock_reservation_expiry" ON "stock_reservations" USING btree ("organization_id","status","expires_at","id");
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap'
    WHEN 'supplygrid_dev' THEN 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  IF helper IS NULL THEN RAISE EXCEPTION 'Unexpected inventory migration database'; END IF;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  EXECUTE format('GRANT UPDATE (opening_stock_completed_at) ON public.organizations TO %I', helper);
  EXECUTE format('GRANT UPDATE (updated_at) ON public.sessions TO %I', helper);
  EXECUTE format('GRANT USAGE ON SEQUENCE public.stock_movements_sequence_seq TO %I', helper);
  FOREACH relation IN ARRAY ARRAY['inventory_approval_grants','inventory_balances','inventory_commands',
    'inventory_opening_previews','inventory_policies','outbox_events','reservation_allocations',
    'stock_adjustments','stock_batch_codes','stock_batches','stock_movements','stock_reservations']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY f07_tenant ON public.%I TO %I
      USING (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)', relation, helper);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I', relation, helper);
    IF relation NOT IN ('outbox_events','stock_batch_codes','stock_movements') THEN
      EXECUTE format('GRANT UPDATE ON public.%I TO %I', relation, helper);
    END IF;
    IF relation IN ('inventory_opening_previews','inventory_approval_grants') THEN
      EXECUTE format('GRANT DELETE ON public.%I TO %I', relation, helper);
    END IF;
  END LOOP;
  IF current_database()='supplygrid_test' THEN
    CREATE TABLE public.inventory_test_owners (
      organization_id uuid NOT NULL, warehouse_id uuid NOT NULL, variant_id uuid NOT NULL, id uuid NOT NULL,
      PRIMARY KEY (organization_id, warehouse_id, variant_id, id),
      CONSTRAINT inventory_test_owner_balance_fk FOREIGN KEY (organization_id,warehouse_id,variant_id)
        REFERENCES public.inventory_balances (organization_id,warehouse_id,variant_id)
    );
    ALTER TABLE public.inventory_test_owners ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.inventory_test_owners FORCE ROW LEVEL SECURITY;
    CREATE POLICY f07_fixture_read ON public.inventory_test_owners FOR SELECT TO supplygrid_test_tenant_bootstrap
      USING (organization_id = nullif(current_setting('app.organization_id',true),'')::uuid);
    CREATE POLICY f07_fixture_seed ON public.inventory_test_owners TO supplygrid_test_migrator
      USING (organization_id = nullif(current_setting('app.organization_id',true),'')::uuid)
      WITH CHECK (organization_id = nullif(current_setting('app.organization_id',true),'')::uuid);
    GRANT SELECT ON public.inventory_test_owners TO supplygrid_test_tenant_bootstrap;
    ALTER TABLE public.stock_reservations ADD CONSTRAINT stock_reservations_fixture_fk
      FOREIGN KEY (organization_id,warehouse_id,variant_id,fixture_owner_id)
      REFERENCES public.inventory_test_owners (organization_id,warehouse_id,variant_id,id);
  ELSE
    ALTER TABLE public.stock_reservations ADD CONSTRAINT stock_reservations_inactive CHECK (false);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I', helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('inventory:read','inventory:availability:read','inventory:adjust',
  'inventory:adjust:request','inventory:adjust:approve','inventory:count');
--> statement-breakpoint
CREATE FUNCTION public.f07_actor(p_org uuid,p_session text,p_write boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f03_lock(p_org,p_session,p_write);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_write THEN
    PERFORM 1 FROM public.sessions s JOIN public.memberships m ON m.user_id=s.user_id
      WHERE s.id=p_session AND (m.organization_id,m.id)=(p_org,actor)
        AND s.expires_at > clock_timestamp() AT TIME ZONE 'UTC' FOR SHARE OF s;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  RETURN actor;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_allowed(p_org uuid,p_actor uuid,p_perm text,p_locations uuid[])
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT cardinality(p_locations) BETWEEN 1 AND 50 AND array_position(p_locations,NULL::uuid) IS NULL
    AND EXISTS (SELECT FROM public.f06_scope(p_org,p_actor,p_perm) scope
      WHERE scope.all_locations OR p_locations <@ scope.warehouse_ids)
    AND NOT EXISTS (SELECT FROM unnest(p_locations) l(id) WHERE NOT EXISTS
      (SELECT FROM public.warehouses w WHERE (w.organization_id,w.id)=(p_org,l.id)))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_quantity(p_amount text,p_factor bigint,p_allow_zero boolean)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE result numeric;
BEGIN
  IF p_amount IS NULL OR p_amount !~ '^(0|[1-9][0-9]{0,18})([.][0-9]{1,9})?$'
    OR p_factor IS NULL OR p_factor <= 0 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  result := p_amount::numeric * p_factor;
  IF result <> trunc(result) OR result > 9223372036854775807 OR (result=0 AND NOT p_allow_zero)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  RETURN result::bigint;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_eligible(p_expiry date,p_zone text,p_min integer,p_now timestamptz,p_hold boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT NOT p_hold AND (p_expiry IS NULL OR
    p_expiry - (p_now AT TIME ZONE p_zone)::date >= greatest(1,p_min))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_begin_command(p_org uuid,p_actor uuid,p_kind text,p_key text,p_input jsonb,p_locations uuid[])
RETURNS public.inventory_commands LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE cmd public.inventory_commands; hash text;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
    OR p_input IS NULL OR octet_length(p_input::text)>262144 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  hash := encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
  SELECT * INTO cmd FROM public.inventory_commands
    WHERE (organization_id,actor_id,kind,key)=(p_org,p_actor,p_kind,p_key);
  IF FOUND THEN
    IF cmd.fingerprint <> hash THEN RAISE EXCEPTION USING ERRCODE='SG004'; END IF;
    RETURN cmd;
  END IF;
  INSERT INTO public.inventory_commands(organization_id,actor_id,kind,key,fingerprint,warehouse_ids,result)
  VALUES(p_org,p_actor,p_kind,p_key,hash,p_locations,'{}') RETURNING * INTO cmd;
  RETURN cmd;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_finish_command(p_cmd public.inventory_commands,p_id uuid,p_count integer,p_request text,p_audit jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb := jsonb_build_object('id',p_id,'count',p_count);
BEGIN
  IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_cmd.organization_id,p_cmd.actor_id,'inventory.'||p_cmd.kind,'inventory_operation',p_cmd.id,p_audit,p_request);
  UPDATE public.inventory_commands SET result=jsonb_build_object('id',p_id,'count',p_count)
    WHERE (organization_id,id)=(p_cmd.organization_id,p_cmd.id);
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_move(p_cmd public.inventory_commands,p_lot public.stock_batches,p_kind text,
  p_reference_type text,p_reference uuid,p_physical bigint,p_reserved bigint,p_unusable bigint,p_reason text,p_now timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE balance public.inventory_balances;
BEGIN
  UPDATE public.inventory_balances b
  SET physical=b.physical+p_physical, reserved=b.reserved+p_reserved, unusable=b.unusable+p_unusable, version=b.version+1
  WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_lot.organization_id,p_lot.warehouse_id,p_lot.variant_id)
    AND b.physical::numeric+p_physical BETWEEN 0 AND 9223372036854775807
    AND b.reserved::numeric+p_reserved >= 0 AND b.unusable::numeric+p_unusable >= 0
    AND b.reserved::numeric+p_reserved+b.unusable+p_unusable <= b.physical::numeric+p_physical
  RETURNING * INTO balance;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  UPDATE public.stock_batches b
  SET physical=b.physical+p_physical, reserved=b.reserved+p_reserved, unusable=b.unusable+p_unusable,
    inspected=least(b.inspected,b.unusable+p_unusable), version=b.version+1
  WHERE (b.organization_id,b.id)=(p_lot.organization_id,p_lot.id)
    AND b.physical::numeric+p_physical BETWEEN 0 AND 9223372036854775807
    AND b.reserved::numeric+p_reserved >= 0 AND b.unusable::numeric+p_unusable >= 0
    AND b.reserved::numeric+p_reserved+b.unusable+p_unusable <= b.physical::numeric+p_physical;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  INSERT INTO public.stock_movements(organization_id,warehouse_id,variant_id,batch_id,operation_id,actor_id,kind,
    reference_type,reference_id,physical_delta,reserved_delta,unusable_delta,reason,occurred_at)
  VALUES(p_lot.organization_id,p_lot.warehouse_id,p_lot.variant_id,p_lot.id,p_cmd.id,p_cmd.actor_id,p_kind,
    p_reference_type,p_reference,p_physical,p_reserved,p_unusable,p_reason,p_now);
  INSERT INTO public.outbox_events(organization_id,operation_id,aggregate_type,aggregate_id,aggregate_version,event_type,payload,occurred_at)
  VALUES(p_lot.organization_id,p_cmd.id,'inventory_balance',balance.id,balance.version,'inventory.stock.changed.v1',
    jsonb_build_object('warehouseId',p_lot.warehouse_id,'variantId',p_lot.variant_id,'batchId',p_lot.id,'movementType',p_kind),p_now);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_receipt_line(p_org uuid,p_input jsonb,p_now timestamptz,p_opening boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  warehouse uuid := (p_input->>'warehouseId')::uuid;
  variant uuid := nullif(p_input->>'variantId','')::uuid;
  external_code text := upper(btrim(p_input->>'batchCode') COLLATE "C");
  mfg date := (p_input->>'manufacturedOn')::date;
  expires date := (p_input->>'expiresOn')::date;
  cost text := p_input->>'unitCost';
  denomination text := p_input->>'currency';
  factor bigint;
  accepted bigint;
  quarantined bigint;
  rejected bigint;
  details record;
  zone text;
BEGIN
  SELECT w.timezone INTO zone FROM public.warehouses w WHERE (w.organization_id,w.id)=(p_org,warehouse) AND w.status='active';
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT v.id,v.sku,v.base_per_unit,v.base_per_pack,p.batch_tracking,p.expiry_tracking,o.currency
  INTO details FROM public.product_variants v JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
    JOIN public.organizations o ON o.id=v.organization_id
  WHERE v.organization_id=p_org AND NOT (p.archived OR v.archived)
    AND CASE WHEN variant IS NOT NULL THEN v.id=variant ELSE v.sku=upper(btrim(p_input->>'sku') COLLATE "C") END;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  variant := details.id;
  factor := CASE p_input->>'basis' WHEN 'unit' THEN details.base_per_unit WHEN 'pack' THEN details.base_per_pack WHEN 'base' THEN 1 END;
  IF p_input->>'basis'='base' AND (p_input->>'accepted' LIKE '%.%' OR p_input->>'quarantined' LIKE '%.%' OR p_input->>'rejected' LIKE '%.%')
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  accepted := public.f07_quantity(p_input->>'accepted',factor,true);
  quarantined := public.f07_quantity(p_input->>'quarantined',factor,true);
  rejected := public.f07_quantity(coalesce(p_input->>'rejected','0'),factor,true);
  IF accepted::numeric+quarantined+rejected NOT BETWEEN 1 AND 9223372036854775807
    OR (p_opening AND (rejected<>0 OR accepted::numeric+quarantined<=0))
    OR details.batch_tracking <> (external_code IS NOT NULL)
    OR (external_code IS NOT NULL AND external_code !~ '^[A-Z0-9][A-Z0-9._-]{0,63}$')
    OR (NOT details.batch_tracking AND mfg IS NOT NULL)
    OR details.expiry_tracking <> (expires IS NOT NULL)
    OR (mfg IS NOT NULL AND (mfg > (p_now AT TIME ZONE zone)::date OR mfg >= expires))
    OR (cost IS NULL) <> (denomination IS NULL)
    OR (cost IS NOT NULL AND (cost !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$' OR denomination IS DISTINCT FROM details.currency))
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF expires IS NOT NULL THEN
    SELECT coalesce((SELECT expiry_timezone FROM public.stock_batch_codes
      WHERE (organization_id,warehouse_id,variant_id,stock_batch_codes.code)=(p_org,warehouse,variant,external_code)),zone) INTO zone;
    IF accepted > 0 AND NOT public.f07_eligible(expires,zone,0,p_now,false) THEN
      RAISE EXCEPTION USING ERRCODE='SG410';
    END IF;
  ELSE
    zone := NULL;
  END IF;
  IF p_opening AND EXISTS (SELECT FROM public.inventory_balances b
    WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_org,warehouse,variant))
  THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN jsonb_build_object('warehouseId',warehouse,'variantId',variant,'sku',details.sku,
    'accepted',accepted::text,'quarantined',quarantined::text,'rejected',rejected::text,
    'batchCode',external_code,'manufacturedOn',mfg,'expiresOn',expires,'expiryTimezone',zone,'unitCost',cost,'currency',denomination);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_receive(p_cmd public.inventory_commands,p_lines jsonb,p_kind text,
  p_reference_type text,p_reference uuid,p_reason text,p_now timestamptz)
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  item record;
  line jsonb;
  lot public.stock_batches;
  batch_identity public.stock_batch_codes;
  external_code text;
  held bigint;
  accepted bigint;
  inserted integer := 0;
BEGIN
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 400 OR p_reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  FOR item IN SELECT data,ordinality FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS l(data,ordinality)
    ORDER BY (data->>'warehouseId')::uuid,(data->>'variantId')::uuid,ordinality
  LOOP
    line := item.data;
    accepted := (line->>'accepted')::bigint;
    held := (line->>'quarantined')::bigint;
    IF accepted+held=0 THEN CONTINUE; END IF;
    INSERT INTO public.inventory_balances (organization_id,warehouse_id,variant_id)
      VALUES(p_cmd.organization_id,(line->>'warehouseId')::uuid,(line->>'variantId')::uuid) ON CONFLICT DO NOTHING;
    external_code := line->>'batchCode';
    IF external_code IS NOT NULL THEN
      INSERT INTO public.stock_batch_codes(organization_id,warehouse_id,variant_id,code,manufactured_on,expires_on,expiry_timezone)
      VALUES(p_cmd.organization_id,(line->>'warehouseId')::uuid,(line->>'variantId')::uuid,external_code,
        (line->>'manufacturedOn')::date,(line->>'expiresOn')::date,line->>'expiryTimezone') ON CONFLICT DO NOTHING;
      SELECT * INTO batch_identity FROM public.stock_batch_codes b WHERE
        (b.organization_id,b.warehouse_id,b.variant_id,b.code)=
        (p_cmd.organization_id,(line->>'warehouseId')::uuid,(line->>'variantId')::uuid,external_code);
      IF (batch_identity.manufactured_on,batch_identity.expires_on,batch_identity.expiry_timezone)
        IS DISTINCT FROM ((line->>'manufacturedOn')::date,(line->>'expiresOn')::date,line->>'expiryTimezone')
        THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    END IF;
    INSERT INTO public.stock_batches(organization_id,warehouse_id,variant_id,batch_code,received_at,receipt_id,receipt_line,unit_cost,currency)
    VALUES(p_cmd.organization_id,(line->>'warehouseId')::uuid,(line->>'variantId')::uuid,external_code,p_now,p_cmd.id,
      item.ordinality::integer,(line->>'unitCost')::numeric,line->>'currency') RETURNING * INTO lot;
    PERFORM public.f07_move(p_cmd,lot,p_kind,p_reference_type,p_reference,accepted+held,0,held,p_reason,p_now);
    inserted := inserted+1;
  END LOOP;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_lines) line_data WHERE line_data->>'unitCost' IS NOT NULL) THEN
    UPDATE public.organizations SET catalog_currency_locked=true WHERE id=p_cmd.organization_id AND NOT catalog_currency_locked;
  END IF;
  RETURN inserted;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_opening(p_org uuid,p_actor uuid,p_action text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  preview public.inventory_opening_previews;
  cmd public.inventory_commands;
  location_ids uuid[];
  raw_lines jsonb;
  lines jsonb;
  now_at timestamptz := clock_timestamp();
  count_rows integer;
  source text := p_input->>'source';
  note text := p_input->>'reason';
BEGIN
  IF p_action='confirm' THEN
    SELECT * INTO preview FROM public.inventory_opening_previews p
      WHERE (p.organization_id,p.actor_id,p.id)=(p_org,p_actor,(p_input->>'previewId')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    location_ids := preview.warehouse_ids;
    SELECT jsonb_agg(value->'line' ORDER BY ordinality) INTO raw_lines
    FROM jsonb_array_elements(preview.payload) WITH ORDINALITY;
  ELSE
    SELECT jsonb_agg(x.value || jsonb_build_object('source',source,'reason',note)) INTO raw_lines
    FROM jsonb_array_elements(p_input->'lines') x;
    SELECT array_agg(DISTINCT (x.value->>'warehouseId')::uuid ORDER BY (x.value->>'warehouseId')::uuid) INTO location_ids
    FROM jsonb_array_elements(raw_lines) x;
  END IF;
  IF source IS NULL AND raw_lines IS NOT NULL THEN
    source := raw_lines->0->>'source';
    note := raw_lines->0->>'reason';
  END IF;
  IF public.f07_allowed(p_org,p_actor,'inventory:adjust',location_ids) IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  IF p_action<>'preview' THEN
    IF p_input->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    cmd := public.f07_begin_command(p_org,p_actor,'opening-'||p_action,p_key,p_input,location_ids);
    IF cmd.result <> '{}'::jsonb THEN RETURN cmd.result; END IF;
  END IF;
  IF p_action='confirm' AND (preview.confirmed_at IS NOT NULL OR preview.expires_at<=now_at) THEN
    RAISE EXCEPTION USING ERRCODE='SG413';
  END IF;
  IF source IS NULL OR note IS NULL OR char_length(btrim(source)) NOT BETWEEN 1 AND 120 OR
    char_length(btrim(note)) NOT BETWEEN 1 AND 400 OR source ~ '[[:cntrl:]]' OR note ~ '[[:cntrl:]]'
    OR raw_lines IS NULL OR jsonb_array_length(raw_lines) NOT BETWEEN 1 AND 250
    OR octet_length(raw_lines::text)>262144 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT jsonb_agg(public.f07_receipt_line(p_org,value,now_at,true) ORDER BY ordinality) INTO lines
    FROM jsonb_array_elements(raw_lines) WITH ORDINALITY;
  IF p_action='confirm' AND lines IS DISTINCT FROM (
    SELECT jsonb_agg(value->'expected' ORDER BY ordinality) FROM jsonb_array_elements(preview.payload) WITH ORDINALITY
  ) THEN RAISE EXCEPTION USING ERRCODE='SG413'; END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(lines) value GROUP BY value->>'warehouseId',value->>'variantId',value->>'batchCode' HAVING count(*)>1)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_action='preview' THEN
    DELETE FROM public.inventory_opening_previews p WHERE p.organization_id=p_org AND p.expires_at<=now_at AND p.confirmed_at IS NULL;
    IF (SELECT count(*) FROM public.inventory_opening_previews p WHERE p.organization_id=p_org AND p.confirmed_at IS NULL)>=20
      OR (SELECT count(*) FROM public.inventory_opening_previews p WHERE (p.organization_id,p.actor_id)=(p_org,p_actor) AND p.confirmed_at IS NULL)>=4
      THEN RAISE EXCEPTION USING ERRCODE='SG429'; END IF;
    INSERT INTO public.inventory_opening_previews(organization_id,actor_id,payload,warehouse_ids,expires_at)
    SELECT p_org,p_actor,jsonb_agg(jsonb_build_object('line',value,'expected',lines->(ordinality::integer-1)) ORDER BY ordinality),
      location_ids,now_at+interval '30 minutes'
    FROM jsonb_array_elements(raw_lines) WITH ORDINALITY RETURNING * INTO preview;
    RETURN jsonb_build_object('id',preview.id,'count',jsonb_array_length(lines),'expiresAt',preview.expires_at,'items',
      (SELECT jsonb_agg(jsonb_build_object('sku',value->>'sku','accepted',value->>'accepted','quarantined',
        value->>'quarantined','batchCode',value->>'batchCode') ORDER BY ordinality)
        FROM jsonb_array_elements(lines) WITH ORDINALITY WHERE ordinality<=10));
  END IF;
  count_rows := public.f07_receive(cmd,lines,'OPENING_STOCK','opening_stock',cmd.id,note,now_at);
  UPDATE public.organizations SET opening_stock_completed_at=now_at WHERE id=p_org AND opening_stock_completed_at IS NULL;
  IF p_action='confirm' THEN
    UPDATE public.inventory_opening_previews SET payload=NULL, confirmed_at=now_at WHERE (organization_id,id)=(p_org,preview.id);
  END IF;
  RETURN public.f07_finish_command(cmd,cmd.id,count_rows,p_request,
    jsonb_build_object('source',source,'count',count_rows,'batchCount',count_rows));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_live_lot(p_org uuid,p_lot uuid)
RETURNS public.stock_batches LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE lot public.stock_batches;
BEGIN
  SELECT l.* INTO lot FROM public.stock_batches l
  JOIN public.warehouses w ON (w.organization_id,w.id)=(l.organization_id,l.warehouse_id)
  JOIN public.product_variants v ON (v.organization_id,v.id)=(l.organization_id,l.variant_id)
  JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
  WHERE (l.organization_id,l.id)=(p_org,p_lot) AND w.status='active' AND NOT (v.archived OR p.archived);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  PERFORM 1 FROM public.inventory_balances WHERE (organization_id,warehouse_id,variant_id)
    =(p_org,lot.warehouse_id,lot.variant_id) FOR UPDATE;
  SELECT * INTO lot FROM public.stock_batches WHERE (organization_id,id)=(p_org,p_lot) FOR UPDATE;
  RETURN lot;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_set_control(p_org uuid,p_actor uuid,p_kind text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  location uuid := (p_input->>'warehouseId')::uuid;
  variant uuid := (p_input->>'variantId')::uuid;
  target uuid := (p_input->>'membershipId')::uuid;
  target_role uuid;
  cap text := p_input->>'maximum';
  denomination text := p_input->>'currency';
  cmd public.inventory_commands;
  assignment public.membership_roles;
  location_assignment uuid;
  delegate_generation timestamptz;
BEGIN
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(p_org,location,'active'))
    OR public.f07_allowed(p_org,p_actor,'inventory:adjust',ARRAY[location]) IS DISTINCT FROM true
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  cmd := public.f07_begin_command(p_org,p_actor,p_kind,p_key,p_input,ARRAY[location]);
  IF cmd.result <> '{}'::jsonb THEN RETURN cmd.result; END IF;
  IF p_kind='policy' THEN
    IF NOT EXISTS (SELECT FROM public.product_variants v JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
      WHERE (v.organization_id,v.id)=(p_org,variant) AND NOT (v.archived OR p.archived))
      THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    INSERT INTO public.inventory_policies AS target_policy(organization_id,warehouse_id,variant_id,reorder_point,min_shelf_life)
    VALUES(p_org,location,variant,CASE WHEN p_input->>'reorderPoint' IS NOT NULL
      THEN public.f07_quantity(p_input->>'reorderPoint',1,true) END,(p_input->>'minShelfLife')::integer)
    ON CONFLICT ON CONSTRAINT inventory_policy_key DO UPDATE SET reorder_point=excluded.reorder_point,min_shelf_life=excluded.min_shelf_life;
  ELSE
    SELECT mr.created_at INTO delegate_generation FROM public.membership_roles mr JOIN public.organizations o
      ON (o.id,o.owner_membership_id)=(mr.organization_id,mr.membership_id)
    WHERE (mr.organization_id,mr.membership_id,mr.role_key)=(p_org,p_actor,'owner');
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    SELECT mr.* INTO assignment FROM public.membership_roles mr
    JOIN public.f06_scope(p_org,target,'inventory:adjust:approve') s ON s.role_id=mr.role_id
    WHERE (mr.organization_id,mr.membership_id,mr.role_key)=(p_org,target,p_input->>'role')
      AND (s.all_locations OR location=ANY(s.warehouse_ids));
    IF NOT FOUND OR target=p_actor OR denomination IS DISTINCT FROM (SELECT currency FROM public.organizations WHERE id=p_org)
      THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    target_role := assignment.role_id;
    IF assignment.role_key='warehouse_manager' THEN
      SELECT id INTO location_assignment FROM public.warehouse_members wm
        WHERE (wm.organization_id,wm.warehouse_id,wm.membership_id,wm.role_id)=(p_org,location,target,target_role);
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    END IF;
    IF cap IS NULL THEN
      DELETE FROM public.inventory_approval_grants g WHERE
        (g.organization_id,g.warehouse_id,g.membership_id,g.role_id)=(p_org,location,target,target_role);
    ELSE
      IF cap !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      INSERT INTO public.inventory_approval_grants(organization_id,warehouse_id,membership_id,role_id,role_generation,
        warehouse_assignment_id,delegated_by,delegation_generation,currency,maximum)
      VALUES(p_org,location,target,target_role,assignment.created_at,location_assignment,p_actor,delegate_generation,denomination,cap::numeric)
      ON CONFLICT ON CONSTRAINT inventory_approval_grant_key DO UPDATE SET role_generation=excluded.role_generation,
        warehouse_assignment_id=excluded.warehouse_assignment_id,delegated_by=excluded.delegated_by,
        delegation_generation=excluded.delegation_generation,currency=excluded.currency,maximum=excluded.maximum;
    END IF;
  END IF;
  RETURN public.f07_finish_command(cmd,cmd.id,1,p_request,jsonb_build_object('warehouseId',location,'variantId',variant,
    'membershipId',target,'roleId',target_role,'revoked',p_kind='delegate' AND cap IS NULL));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_can_decide(p_org uuid,p_actor uuid,p_lot public.stock_batches,p_exposure bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT count(*)=1 FROM public.inventory_approval_grants g
    JOIN public.membership_roles mr ON (mr.organization_id,mr.membership_id,mr.role_id,mr.created_at)
      =(g.organization_id,g.membership_id,g.role_id,g.role_generation)
    JOIN public.organizations o ON o.id=g.organization_id AND o.owner_membership_id=g.delegated_by
    JOIN public.membership_roles delegator ON (delegator.organization_id,delegator.membership_id,delegator.role_key,delegator.created_at)
      =(g.organization_id,g.delegated_by,'owner',g.delegation_generation)
    JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,p_lot.variant_id)
    JOIN public.f06_scope(p_org,p_actor,'inventory:adjust:approve') s ON s.role_id=g.role_id
    WHERE (g.organization_id,g.warehouse_id,g.membership_id)=(p_org,p_lot.warehouse_id,p_actor)
      AND (s.all_locations OR (p_lot.warehouse_id=ANY(s.warehouse_ids) AND EXISTS (SELECT FROM public.warehouse_members wm
        WHERE (wm.organization_id,wm.warehouse_id,wm.membership_id,wm.role_id,wm.id)
          =(p_org,p_lot.warehouse_id,p_actor,g.role_id,g.warehouse_assignment_id))))
      AND g.currency=o.currency AND (p_exposure IS NULL OR
        (p_lot.unit_cost IS NOT NULL AND p_lot.currency=g.currency AND p_lot.unit_cost*p_exposure <= g.maximum*v.base_per_unit))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_adjust(p_org uuid,p_actor uuid,p_action text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  cmd public.inventory_commands;
  lot public.stock_batches;
  adjustment public.stock_adjustments;
  code public.stock_batch_codes;
  location uuid;
  target_batch uuid := (p_input->>'batchId')::uuid;
  change_id uuid := (p_input->>'adjustmentId')::uuid;
  q bigint;
  physical_delta bigint := 0;
  unusable_delta bigint := 0;
  now_at timestamptz := clock_timestamp();
  event_kind text;
  action_kind text := p_input->>'kind';
  decision_note text := p_input->>'reason';
BEGIN
  IF p_action='request' THEN
    SELECT warehouse_id INTO location FROM public.stock_batches WHERE (organization_id,id)=(p_org,target_batch);
  ELSE
    SELECT * INTO adjustment FROM public.stock_adjustments WHERE (organization_id,id)=(p_org,change_id);
    location := adjustment.warehouse_id;
    target_batch := adjustment.batch_id;
  END IF;
  IF public.f07_allowed(p_org,p_actor,CASE WHEN p_action<>'request' THEN 'inventory:adjust:approve'
    WHEN action_kind='count' THEN 'inventory:count' ELSE 'inventory:adjust:request' END,ARRAY[location]) IS DISTINCT FROM true
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action<>'request' AND adjustment.requested_by=p_actor THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF decision_note IS NULL OR char_length(btrim(decision_note)) NOT BETWEEN 1 AND 400 OR decision_note ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_action='approve' THEN
    q := CASE adjustment.kind WHEN 'count' THEN abs(adjustment.quantity-adjustment.expected) ELSE adjustment.quantity END;
  END IF;
  IF p_action<>'request' THEN
    SELECT * INTO lot FROM public.stock_batches WHERE (organization_id,id)=(p_org,target_batch);
    IF NOT public.f07_can_decide(p_org,p_actor,lot,q) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  END IF;
  cmd := public.f07_begin_command(p_org,p_actor,'adjust-'||p_action,p_key,p_input,ARRAY[location]);
  IF cmd.result <> '{}'::jsonb THEN RETURN cmd.result; END IF;
  lot := public.f07_live_lot(p_org,target_batch);
  IF p_action='request' THEN
    IF (p_input->>'version')::integer IS DISTINCT FROM lot.version THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
    IF action_kind IS NULL OR action_kind NOT IN ('count','damage','quarantine','inspect','restore','write-off')
      OR p_input->>'evidence' IS NULL OR char_length(btrim(p_input->>'evidence')) NOT BETWEEN 1 AND 500
      OR p_input->>'evidence' ~ '[[:cntrl:]]' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    q := public.f07_quantity(p_input->>'quantity',1,action_kind='count');
    IF action_kind='damage' THEN
      UPDATE public.stock_batches SET on_hold=true, version=version+1
        WHERE (organization_id,id)=(p_org,target_batch) RETURNING * INTO lot;
    END IF;
    INSERT INTO public.stock_adjustments(organization_id,warehouse_id,variant_id,batch_id,batch_version,kind,
      quantity,expected,reason,evidence,requested_by)
    VALUES(p_org,location,lot.variant_id,lot.id,lot.version,action_kind,q,lot.physical,decision_note,p_input->>'evidence',p_actor)
    RETURNING id INTO change_id;
  ELSE
    IF adjustment.status<>'requested' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    IF adjustment.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
    IF p_action='approve' THEN
      SELECT * INTO code FROM public.stock_batch_codes c WHERE
        (c.organization_id,c.warehouse_id,c.variant_id,c.code)=(p_org,location,lot.variant_id,lot.batch_code);
      IF (lot.version<>adjustment.batch_version AND adjustment.kind<>'damage') OR lot.physical<>adjustment.expected
        THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
      CASE adjustment.kind
        WHEN 'count' THEN
          physical_delta := adjustment.quantity-adjustment.expected;
          event_kind := 'ADJUSTMENT';
          IF physical_delta<0 AND -physical_delta>lot.physical-lot.reserved-lot.unusable THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
          IF physical_delta>0 AND NOT public.f07_eligible(code.expires_on,code.expiry_timezone,0,now_at,lot.on_hold) THEN
            unusable_delta := physical_delta;
          END IF;
        WHEN 'damage', 'quarantine' THEN
          unusable_delta := q;
          event_kind := 'QUARANTINE';
          IF adjustment.kind='damage' AND lot.reserved>0 THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
        WHEN 'inspect' THEN
          IF q>lot.unusable-lot.inspected THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
          UPDATE public.stock_batches SET inspected=inspected+q, version=version+1 WHERE (organization_id,id)=(p_org,target_batch);
        WHEN 'restore' THEN
          IF q>lot.inspected OR NOT public.f07_eligible(code.expires_on,code.expiry_timezone,0,now_at,lot.on_hold)
            THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
          UPDATE public.stock_batches SET inspected=inspected-q WHERE (organization_id,id)=(p_org,target_batch);
          unusable_delta := -q;
          event_kind := 'RESTORE';
        WHEN 'write-off' THEN
          physical_delta := -q;
          unusable_delta := -q;
          event_kind := 'WRITE_OFF';
      END CASE;
      IF (physical_delta,unusable_delta)<>(0,0) THEN
        PERFORM public.f07_move(cmd,lot,event_kind,'stock_adjustment',change_id,physical_delta,0,unusable_delta,adjustment.reason,now_at);
      END IF;
    END IF;
    UPDATE public.stock_adjustments SET status=CASE p_action WHEN 'approve' THEN 'applied' ELSE 'rejected' END,
      version=2,decided_by=p_actor,decided_at=now_at,decision_reason=decision_note WHERE (organization_id,id)=(p_org,change_id);
    IF adjustment.kind='damage' AND NOT EXISTS (SELECT FROM public.stock_adjustments a
      WHERE (a.organization_id,a.batch_id,a.kind,a.status)=(p_org,target_batch,'damage','requested')) THEN
      UPDATE public.stock_batches SET on_hold=false,version=version+1 WHERE (organization_id,id)=(p_org,target_batch);
    END IF;
  END IF;
  RETURN public.f07_finish_command(cmd,change_id,1,p_request,jsonb_build_object('adjustmentId',change_id,'warehouseId',location));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_reserve_line(p_cmd public.inventory_commands,p_input jsonb,p_now timestamptz,p_expiry timestamptz,p_note text)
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
  IF NOT EXISTS (SELECT FROM public.inventory_test_owners o
    WHERE (o.organization_id,o.warehouse_id,o.variant_id,o.id)=(p_cmd.organization_id,warehouse,variant,owner_id))
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF EXISTS (SELECT FROM public.stock_reservations r
    WHERE (r.organization_id,r.warehouse_id,r.variant_id,r.fixture_owner_id,r.status)
      =(p_cmd.organization_id,warehouse,variant,owner_id,'active')) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF minimum NOT BETWEEN 0 AND 3650 OR coalesce((p_input->>'minShelfLife')::integer,0)<0
    OR (p_input->>'basis'='base' AND p_input->>'quantity' LIKE '%.%') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  quantity_left := public.f07_quantity(p_input->>'quantity',base_factor,false);
  PERFORM 1 FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
    AND b.physical-b.reserved-b.unusable>=quantity_left FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
    ORDER BY b.id FOR UPDATE;
  INSERT INTO public.stock_reservations(organization_id,warehouse_id,variant_id,fixture_owner_id,original,min_shelf_life,expires_at,created_at,updated_at)
  VALUES(p_cmd.organization_id,warehouse,variant,owner_id,quantity_left,minimum,p_expiry,p_now,p_now) RETURNING id INTO header_id;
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
CREATE FUNCTION public.f07_settle_reservation(p_cmd public.inventory_commands,p_header public.stock_reservations,
  p_input jsonb,p_action text,p_now timestamptz,p_note text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  lot public.stock_batches;
  header public.stock_reservations := p_header;
  allocation public.reservation_allocations;
  metadata public.stock_batch_codes;
  q bigint;
  total bigint := 0;
  amount bigint;
  minimum integer;
  allocation_input record;
BEGIN
  PERFORM 1 FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id,b.variant_id)
    =(header.organization_id,header.warehouse_id,header.variant_id) FOR UPDATE;
  PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id,b.variant_id)
    =(header.organization_id,header.warehouse_id,header.variant_id) ORDER BY b.id FOR UPDATE;
  SELECT * INTO header FROM public.stock_reservations WHERE (organization_id,id)=(p_header.organization_id,p_header.id) FOR UPDATE;
  IF header.status<>'active' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF (p_action='consume' AND header.expires_at IS NOT NULL AND p_now>=header.expires_at) OR
     (p_action='expire' AND (header.expires_at IS NULL OR p_now<header.expires_at))
    THEN RAISE EXCEPTION USING ERRCODE='SG414'; END IF;
  IF p_action<>'expire' AND (p_input->>'version')::integer IS DISTINCT FROM header.version THEN
    RAISE EXCEPTION USING ERRCODE='SG412';
  END IF;
  IF p_action='expire' OR (p_action='release' AND p_input->'allocations' IS NULL) THEN
    SELECT jsonb_build_object('allocations',jsonb_agg(jsonb_build_object('batchId',a.batch_id,
      'quantity',(a.original-a.released-a.consumed)::text))) INTO p_input FROM public.reservation_allocations a
    WHERE (a.organization_id,a.reservation_id)=(header.organization_id,header.id) AND a.original>a.released+a.consumed;
  END IF;
  IF jsonb_typeof(p_input->'allocations') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'allocations')<1
    OR EXISTS (SELECT FROM jsonb_array_elements(p_input->'allocations') i GROUP BY (i->>'batchId')::uuid HAVING count(*)>1)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT coalesce((SELECT min_shelf_life FROM public.inventory_policies p
    WHERE (p.organization_id,p.warehouse_id,p.variant_id)=(header.organization_id,header.warehouse_id,header.variant_id)),0)
    INTO minimum;
  FOR allocation_input IN SELECT data FROM jsonb_array_elements(p_input->'allocations') AS i(data) ORDER BY (data->>'batchId')::uuid
  LOOP
    IF allocation_input.data->>'quantity' LIKE '%.%' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    q := public.f07_quantity(allocation_input.data->>'quantity',1,false);
    SELECT * INTO allocation FROM public.reservation_allocations a
      WHERE (a.organization_id,a.reservation_id,a.batch_id)=(header.organization_id,header.id,(allocation_input.data->>'batchId')::uuid)
      FOR UPDATE;
    IF NOT FOUND OR q>allocation.original-allocation.released-allocation.consumed THEN
      RAISE EXCEPTION USING ERRCODE='SG409';
    END IF;
    SELECT * INTO lot FROM public.stock_batches b WHERE (b.organization_id,b.id)=(header.organization_id,allocation.batch_id);
    IF p_action='consume' THEN
      SELECT * INTO metadata FROM public.stock_batch_codes c WHERE
        (c.organization_id,c.warehouse_id,c.variant_id,c.code)=(lot.organization_id,lot.warehouse_id,lot.variant_id,lot.batch_code);
      IF NOT public.f07_eligible(metadata.expires_on,metadata.expiry_timezone,greatest(minimum,header.min_shelf_life),p_now,lot.on_hold)
        THEN RAISE EXCEPTION USING ERRCODE='SG410'; END IF;
    END IF;
    amount := CASE WHEN p_action='consume' THEN q ELSE 0 END;
    UPDATE public.reservation_allocations SET consumed=consumed+amount,released=released+q-amount
      WHERE (organization_id,reservation_id,batch_id)=(header.organization_id,header.id,allocation.batch_id);
    PERFORM public.f07_move(p_cmd,lot,CASE WHEN p_action='consume' THEN 'SALES_DISPATCH' ELSE 'RESERVATION_RELEASE' END,
      'stock_reservation',header.id,-amount,-q,0,p_note,p_now);
    total := total+q;
  END LOOP;
  UPDATE public.stock_reservations SET consumed=consumed+CASE WHEN p_action='consume' THEN total ELSE 0 END,
    released=released+CASE WHEN p_action='consume' THEN 0 ELSE total END, version=version+1, updated_at=p_now,
    status=CASE WHEN p_action='expire' THEN 'expired' WHEN original-released-consumed=total THEN 'closed' ELSE 'active' END
    WHERE (organization_id,id)=(header.organization_id,header.id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_reservation(p_org uuid,p_actor uuid,p_action text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  now_at timestamptz := clock_timestamp();
  expiry timestamptz := (p_input->>'expiresAt')::timestamptz;
  reason text := p_input->>'reason';
  reservation_id uuid := (p_input->>'reservationId')::uuid;
  header public.stock_reservations;
  command public.inventory_commands;
  line record;
  locations uuid[];
  total integer := 0;
BEGIN
  IF current_database()<>'supplygrid_test' OR session_user<>'supplygrid_test_runtime' OR NOT EXISTS (
    SELECT FROM pg_database d WHERE datname=current_database() AND shobj_description(d.oid,'pg_database')='supplygrid:F01.08:local:test'
  ) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF reason IS NULL OR char_length(btrim(reason)) NOT BETWEEN 1 AND 400 OR reason ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_action='reserve' THEN
    IF jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'lines') NOT BETWEEN 1 AND 50
      OR EXISTS (SELECT FROM jsonb_array_elements(p_input->'lines') i
        GROUP BY (i->>'warehouseId')::uuid,(i->>'variantId')::uuid,(i->>'ownerId')::uuid HAVING count(*)>1)
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    SELECT array_agg(DISTINCT (value->>'warehouseId')::uuid ORDER BY (value->>'warehouseId')::uuid) INTO locations
      FROM jsonb_array_elements(p_input->'lines');
  ELSE
    SELECT * INTO header FROM public.stock_reservations r WHERE (r.organization_id,r.id,r.fixture_owner_id)
      =(p_org,reservation_id,(p_input->>'ownerId')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    locations := ARRAY[header.warehouse_id];
  END IF;
  IF public.f07_allowed(p_org,p_actor,'inventory:adjust',locations) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  command := public.f07_begin_command(p_org,p_actor,p_action,p_key,p_input,locations);
  IF command.result <> '{}'::jsonb THEN RETURN command.result; END IF;
  IF p_action='reserve' THEN
    IF expiry IS NOT NULL AND (expiry<=now_at OR NOT isfinite(expiry)) THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    FOR line IN SELECT value FROM jsonb_array_elements(p_input->'lines')
      ORDER BY (value->>'warehouseId')::uuid,(value->>'variantId')::uuid,(value->>'ownerId')::uuid
    LOOP
      reservation_id := public.f07_reserve_line(command,line.value,now_at,expiry,reason);
      total := total+1;
    END LOOP;
  ELSE
    PERFORM public.f07_settle_reservation(command,header,p_input,p_action,now_at,reason);
    total := 1;
  END IF;
  RETURN public.f07_finish_command(command,CASE WHEN total=1 THEN reservation_id ELSE command.id END,total,p_request,
    jsonb_build_object('count',total,'reservationId',CASE WHEN total=1 THEN reservation_id END));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_lot_eligible(lot public.stock_batches,p_min integer,p_at timestamptz)
RETURNS bigint LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN public.f07_eligible(c.expires_on,c.expiry_timezone,p_min,p_at,lot.on_hold)
    THEN lot.physical-lot.reserved-lot.unusable ELSE 0 END
  FROM (SELECT 1) seed LEFT JOIN public.stock_batch_codes c ON (c.organization_id,c.warehouse_id,c.variant_id,c.code)
    =(lot.organization_id,lot.warehouse_id,lot.variant_id,lot.batch_code)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_reconciliation(b public.inventory_balances,p_sku text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('id',b.id,'warehouseId',b.warehouse_id,'variantId',b.variant_id,'sku',p_sku,
    'lotsMatch',(b.physical,b.reserved,b.unusable)=(coalesce(sum(l.physical),0),coalesce(sum(l.reserved),0),coalesce(sum(l.unusable),0)),
    'ledgerMatches',coalesce(bool_and((l.physical,l.reserved,l.unusable)=(m.physical,m.reserved,m.unusable)),true)
      AND (b.physical,b.reserved,b.unusable)=(coalesce(sum(m.physical),0),coalesce(sum(m.reserved),0),coalesce(sum(m.unusable),0)),
    'reservationsMatch',coalesce(bool_and(l.reserved=a.reserved),true) AND b.reserved=coalesce(sum(a.reserved),0)
      AND NOT EXISTS (SELECT FROM public.stock_reservations r
        CROSS JOIN LATERAL (SELECT coalesce(sum(x.original),0),coalesce(sum(x.released),0),coalesce(sum(x.consumed),0)
          FROM public.reservation_allocations x WHERE (x.organization_id,x.reservation_id)=(r.organization_id,r.id)) totals(original,released,consumed)
        WHERE (r.organization_id,r.warehouse_id,r.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
          AND (r.original,r.released,r.consumed)<>(totals.original,totals.released,totals.consumed)))
  FROM public.stock_batches l
  CROSS JOIN LATERAL (SELECT coalesce(sum(s.physical_delta),0),coalesce(sum(s.reserved_delta),0),coalesce(sum(s.unusable_delta),0)
    FROM public.stock_movements s WHERE (s.organization_id,s.warehouse_id,s.variant_id,s.batch_id)
      =(l.organization_id,l.warehouse_id,l.variant_id,l.id)) m(physical,reserved,unusable)
  CROSS JOIN LATERAL (SELECT coalesce(sum(x.original-x.released-x.consumed),0)
    FROM public.reservation_allocations x WHERE (x.organization_id,x.batch_id)=(l.organization_id,l.id)) a(reserved)
  WHERE (l.organization_id,l.warehouse_id,l.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_read(p_org uuid,p_session text,p_view text,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  p_warehouse uuid := (p_filter->>'warehouseId')::uuid;
  p_variant uuid := (p_filter->>'variantId')::uuid;
  p_batch uuid := (p_filter->>'batchId')::uuid;
  p_after uuid := (p_filter->>'after')::uuid;
  p_limit integer := coalesce((p_filter->>'limit')::integer,25);
  p_search text := coalesce(p_filter->>'search','');
  now_at timestamptz := statement_timestamp();
  result jsonb;
  scope_permission text := CASE WHEN p_view IN ('balances','low-stock') THEN 'inventory:availability:read' END;
BEGIN
  IF p_limit NOT BETWEEN 1 AND 50 OR length(p_search)>100 OR p_view IS NULL OR p_view NOT IN
    ('balances','low-stock','batches','expiring','movements','reservations','adjustments','reconciliation')
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) g
    WHERE g.permission_key='inventory:read' OR g.permission_key=scope_permission)
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF p_warehouse IS NOT NULL
    AND NOT public.f07_allowed(p_org,actor,'inventory:read',ARRAY[p_warehouse])
    AND (scope_permission IS NULL OR NOT public.f07_allowed(p_org,actor,scope_permission,ARRAY[p_warehouse]))
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;

  WITH allowed AS MATERIALIZED (
    SELECT w.id,w.name,public.f07_allowed(p_org,actor,'inventory:read',ARRAY[w.id]) AS full_stock
    FROM public.warehouses w
    WHERE w.organization_id=p_org AND (p_warehouse IS NULL OR w.id=p_warehouse)
      AND (public.f07_allowed(p_org,actor,'inventory:read',ARRAY[w.id])
        OR (scope_permission IS NOT NULL AND public.f07_allowed(p_org,actor,scope_permission,ARRAY[w.id])))
  ), candidates AS MATERIALIZED (
    SELECT b AS balance,a.name AS warehouse_name,a.full_stock,v.sku,v.id AS variant_id,p.name AS product_name,
      u.dimension,ip.reorder_point,coalesce(ip.min_shelf_life,0) AS minimum
    FROM public.inventory_balances b
    JOIN allowed a ON a.id=b.warehouse_id
    JOIN public.product_variants v ON (v.organization_id,v.id)=(b.organization_id,b.variant_id)
    JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
    JOIN public.units_of_measure u ON (u.organization_id,u.id)=(v.organization_id,v.unit_id)
    LEFT JOIN public.inventory_policies ip ON (ip.organization_id,ip.warehouse_id,ip.variant_id)
      =(b.organization_id,b.warehouse_id,b.variant_id)
    WHERE b.organization_id=p_org AND (p_variant IS NULL OR v.id=p_variant)
      AND (a.full_stock OR NOT (p.archived OR v.archived)) AND
      (p_search='' OR strpos(lower(v.sku),lower(p_search))>0 OR strpos(lower(p.name),lower(p_search))>0)
  ), data AS (
    SELECT (c.balance).id AS id,0::bigint AS sort,
      jsonb_build_object('id',(c.balance).id,'warehouseId',(c.balance).warehouse_id,'warehouseName',c.warehouse_name,
        'variantId',c.variant_id,'sku',c.sku,'productName',c.product_name,'dimension',c.dimension,
        'available',((c.balance).physical-(c.balance).reserved-(c.balance).unusable)::text,
        'eligible',s.eligible::text,'reorderPoint',c.reorder_point::text,'minShelfLife',c.minimum)
      || CASE WHEN c.full_stock THEN jsonb_build_object('physical',(c.balance).physical::text,'reserved',(c.balance).reserved::text,
        'unusable',(c.balance).unusable::text,'version',(c.balance).version) ELSE '{}'::jsonb END AS item
    FROM candidates c CROSS JOIN LATERAL (SELECT coalesce(sum(public.f07_lot_eligible(b,c.minimum,now_at)),0)
      FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id,b.variant_id)
        =(p_org,(c.balance).warehouse_id,c.variant_id)) s(eligible)
    WHERE p_view='balances' OR (p_view='low-stock' AND s.eligible<=c.reorder_point)
    UNION ALL
    SELECT b.id,0,jsonb_build_object('id',b.id,'warehouseId',b.warehouse_id,'variantId',b.variant_id,'sku',c.sku,
      'batchCode',b.batch_code,'manufacturedOn',bc.manufactured_on,'expiresOn',bc.expires_on,'expiryTimezone',bc.expiry_timezone,
      'available',(b.physical-b.reserved-b.unusable)::text,'physical',b.physical::text,'reserved',b.reserved::text,'unusable',b.unusable::text,
      'eligible',public.f07_lot_eligible(b,c.minimum,now_at)::text,'receivedAt',b.received_at,'version',b.version,'onHold',b.on_hold)
      || CASE WHEN public.f05_has(p_org,actor,'product:purchase-price:read') THEN
        jsonb_build_object('unitCost',b.unit_cost::text,'currency',b.currency) ELSE '{}'::jsonb END
    FROM candidates c JOIN public.stock_batches b ON (b.organization_id,b.warehouse_id,b.variant_id)
      =(p_org,(c.balance).warehouse_id,c.variant_id)
    LEFT JOIN public.stock_batch_codes bc ON (bc.organization_id,bc.warehouse_id,bc.variant_id,bc.code)
      =(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
    WHERE c.full_stock AND (p_batch IS NULL OR b.id=p_batch) AND (p_view='batches' OR (p_view='expiring' AND b.physical>0
      AND bc.expires_on <= (now_at AT TIME ZONE bc.expiry_timezone)::date + 30))
    UNION ALL
    SELECT m.id,-m.sequence,jsonb_build_object('id',m.id,'warehouseId',m.warehouse_id,'variantId',m.variant_id,'batchId',m.batch_id,
      'kind',m.kind,'physicalDelta',m.physical_delta::text,'reservedDelta',m.reserved_delta::text,'unusableDelta',m.unusable_delta::text,
      'referenceId',m.reference_id,'referenceType',m.reference_type,'actorId',m.actor_id,'reason',m.reason,'occurredAt',m.occurred_at)
    FROM candidates c JOIN public.stock_movements m ON (m.organization_id,m.warehouse_id,m.variant_id)
      =(p_org,(c.balance).warehouse_id,c.variant_id)
    WHERE c.full_stock AND p_view='movements' AND (p_batch IS NULL OR m.batch_id=p_batch)
    UNION ALL
    SELECT r.id,0,jsonb_build_object('id',r.id,'warehouseId',r.warehouse_id,'variantId',r.variant_id,'original',r.original::text,
      'released',r.released::text,'consumed',r.consumed::text,'remaining',(r.original-r.released-r.consumed)::text,
      'expiresAt',r.expires_at,'status',r.status,'version',r.version)
    FROM candidates c JOIN public.stock_reservations r ON (r.organization_id,r.warehouse_id,r.variant_id)
      =(p_org,(c.balance).warehouse_id,c.variant_id)
    WHERE c.full_stock AND p_view='reservations'
    UNION ALL
    SELECT a.id,0,jsonb_build_object('id',a.id,'warehouseId',a.warehouse_id,'variantId',a.variant_id,'batchId',a.batch_id,
      'version',a.version,'kind',a.kind,'status',a.status,'quantity',a.quantity::text,'expected',a.expected::text,
      'requestedBy',a.requested_by,'reason',a.reason,'evidence',a.evidence,'decidedBy',a.decided_by,
      'decisionReason',a.decision_reason,'createdAt',a.created_at,
      'canApprove',a.status='requested' AND a.requested_by<>actor AND public.f07_can_decide(p_org,actor,lot,
        CASE a.kind WHEN 'count' THEN abs(a.quantity-a.expected) ELSE a.quantity END),
      'canReject',a.status='requested' AND a.requested_by<>actor AND public.f07_can_decide(p_org,actor,lot,NULL))
    FROM candidates c JOIN public.stock_adjustments a ON (a.organization_id,a.warehouse_id,a.variant_id)
      =(p_org,(c.balance).warehouse_id,c.variant_id)
    JOIN public.stock_batches lot ON (lot.organization_id,lot.id)=(a.organization_id,a.batch_id)
    WHERE c.full_stock AND p_view='adjustments' AND (p_batch IS NULL OR a.batch_id=p_batch)
    UNION ALL
    SELECT (c.balance).id,0,public.f07_reconciliation(c.balance,c.sku) FROM candidates c
    WHERE c.full_stock AND p_view='reconciliation'
  ), cursor_key AS (
    SELECT id,sort FROM data WHERE id=p_after
  ), page AS (
    SELECT id,sort,item FROM data
    WHERE p_after IS NULL OR (sort,id)>(SELECT sort,id FROM cursor_key)
    ORDER BY sort,id LIMIT p_limit+1
  ), numbered AS (
    SELECT row_number() OVER (ORDER BY sort,id) AS position,id,item FROM page
  )
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY position) FILTER (WHERE position<=p_limit),'[]'),
    'nextCursor',CASE WHEN count(*)>p_limit THEN (array_agg(id ORDER BY position))[p_limit] END)
  INTO result FROM numbered;
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_write(p_org uuid,p_session text,p_command text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid := public.f07_actor(p_org,p_session,true);
BEGIN
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>262144
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  CASE
    WHEN p_command IN ('opening','preview','confirm') THEN RETURN public.f07_opening(p_org,actor,p_command,p_input,p_key,p_request);
    WHEN p_command IN ('request','approve','reject') THEN RETURN public.f07_adjust(p_org,actor,p_command,p_input,p_key,p_request);
    WHEN p_command IN ('policy','delegate') THEN RETURN public.f07_set_control(p_org,actor,p_command,p_input,p_key,p_request);
    WHEN p_command IN ('reserve','release','consume','expire') THEN RETURN public.f07_reservation(p_org,actor,p_command,p_input,p_key,p_request);
    ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END CASE;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f07_archive_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='warehouses' THEN
    IF NEW.status='archived' AND OLD.status='active' AND EXISTS (
      SELECT FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id)=(OLD.organization_id,OLD.id)
        AND (b.physical>0 OR b.reserved>0 OR b.unusable>0)
    ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  ELSIF TG_TABLE_NAME='products' THEN
    IF EXISTS (SELECT FROM public.inventory_balances b JOIN public.product_variants v
      ON (v.organization_id,v.id)=(b.organization_id,b.variant_id)
      WHERE (v.organization_id,v.product_id)=(OLD.organization_id,OLD.id) AND (
        ((NEW.batch_tracking,NEW.expiry_tracking) IS DISTINCT FROM (OLD.batch_tracking,OLD.expiry_tracking))
        OR (NEW.archived AND NOT OLD.archived AND (b.physical>0 OR b.reserved>0 OR b.unusable>0))
      )) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  ELSE
    IF EXISTS (SELECT FROM public.inventory_balances b WHERE (b.organization_id,b.variant_id)=(OLD.organization_id,OLD.id)
      AND (((NEW.unit_id,NEW.pack_multiple,NEW.base_per_unit,NEW.base_per_pack)
        IS DISTINCT FROM (OLD.unit_id,OLD.pack_multiple,OLD.base_per_unit,OLD.base_per_pack))
        OR (NEW.archived AND NOT OLD.archived AND (b.physical>0 OR b.reserved>0 OR b.unusable>0))))
      THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  def record;
  runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
BEGIN
  FOR def IN SELECT p.proname,p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND left(p.proname,4)='f07_'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',def.signature);
    IF def.proname IN ('f07_read','f07_write') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',def.signature,runtime);
    ELSIF def.proname='f07_archive_guard' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',def.signature,session_user);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f07_warehouse_archive BEFORE UPDATE OF status ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.f07_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f07_product_archive BEFORE UPDATE OF archived,batch_tracking,expiry_tracking ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.f07_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f07_variant_archive BEFORE UPDATE OF archived,unit_id,pack_multiple,base_per_unit,base_per_pack ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.f07_archive_guard();
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap'
  ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f07_archive_guard() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
