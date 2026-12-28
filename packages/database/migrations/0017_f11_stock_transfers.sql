CREATE TABLE "stock_transfer_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"source_warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"requested" bigint NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "transfer_item_reservation_scope" UNIQUE("organization_id","source_warehouse_id","variant_id","id"),
	CONSTRAINT "transfer_item_lot_scope" UNIQUE("organization_id","transfer_id","source_warehouse_id","variant_id","id"),
	CONSTRAINT "transfer_item_quantity" CHECK ("stock_transfer_items"."requested" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"number" bigint NOT NULL,
	"source_warehouse_id" uuid NOT NULL,
	"destination_warehouse_id" uuid NOT NULL,
	"requester" uuid NOT NULL,
	"approver" uuid,
	"grant_id" uuid,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"dispatch_reference" text,
	"dispatched_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfer_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_transfer_number" UNIQUE("organization_id","number"),
	CONSTRAINT "stock_transfer_source_scope" UNIQUE("organization_id","source_warehouse_id","id"),
	CONSTRAINT "stock_transfer_destination_scope" UNIQUE("organization_id","destination_warehouse_id","id"),
	CONSTRAINT "stock_transfer_fields" CHECK ("stock_transfers"."source_warehouse_id" <> "stock_transfers"."destination_warehouse_id" AND "stock_transfers"."number" > 0 AND "stock_transfers"."version" > 0
    AND char_length("stock_transfers"."reason") BETWEEN 1 AND 400 AND "stock_transfers"."reason" !~ '[[:cntrl:]]'
    AND "stock_transfers"."status" IN ('requested','rejected','reserved','cancelled','in_transit','partially_received','received','reconciled','closed')
    AND ("stock_transfers"."approver" IS NULL) = ("stock_transfers"."grant_id" IS NULL) AND ("stock_transfers"."approver" IS NULL OR "stock_transfers"."approver" <> "stock_transfers"."requester")
    AND ("stock_transfers"."status" NOT IN ('reserved','in_transit','partially_received','received','reconciled','closed') OR "stock_transfers"."approver" IS NOT NULL)
    AND ("stock_transfers"."dispatch_reference" IS NOT NULL) = ("stock_transfers"."status" IN ('in_transit','partially_received','received','reconciled','closed'))
    AND ("stock_transfers"."dispatched_at" IS NULL) = ("stock_transfers"."dispatch_reference" IS NULL) AND ("stock_transfers"."due_at" IS NULL) = ("stock_transfers"."dispatched_at" IS NULL)
    AND ("stock_transfers"."due_at" IS NULL OR "stock_transfers"."due_at" > "stock_transfers"."dispatched_at") AND ("stock_transfers"."closed_at" IS NOT NULL) = ("stock_transfers"."status" = 'closed'))
);
--> statement-breakpoint
CREATE TABLE "transfer_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "transfer_event_version" UNIQUE("organization_id","transfer_id","version"),
	CONSTRAINT "transfer_event_fields" CHECK ("transfer_events"."version" > 0 AND char_length("transfer_events"."reason") BETWEEN 1 AND 400 AND "transfer_events"."reason" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
CREATE TABLE "transfer_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"source_warehouse_id" uuid NOT NULL,
	"destination_warehouse_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"role_key" text DEFAULT 'operations_manager' NOT NULL,
	"role_generation" timestamp with time zone NOT NULL,
	"delegated_by" uuid NOT NULL,
	"delegation_generation" timestamp with time zone NOT NULL,
	"action" text NOT NULL,
	"currency" text NOT NULL,
	"maximum" numeric NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "transfer_grant_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "transfer_grant_fields" CHECK ("transfer_grants"."source_warehouse_id" <> "transfer_grants"."destination_warehouse_id" AND "transfer_grants"."member_id" <> "transfer_grants"."delegated_by"
    AND "transfer_grants"."role_key" = 'operations_manager' AND "transfer_grants"."action" IN ('approve','loss') AND "transfer_grants"."currency" ~ '^[A-Z]{3}$'
    AND "transfer_grants"."maximum" >= 0 AND "transfer_grants"."maximum" < 100000000000000 AND scale("transfer_grants"."maximum") <= 4)
);
--> statement-breakpoint
CREATE TABLE "transfer_losses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"quantity" bigint NOT NULL,
	"reference" text NOT NULL,
	"reason" text NOT NULL,
	"evidence" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"grant_id" uuid,
	"status" text DEFAULT 'requested' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "transfer_loss_reference" UNIQUE("organization_id","transfer_id","reference"),
	CONSTRAINT "transfer_loss_fields" CHECK ("transfer_losses"."quantity" > 0 AND "transfer_losses"."reference" ~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$'
    AND char_length("transfer_losses"."reason") BETWEEN 1 AND 400 AND "transfer_losses"."reason" !~ '[[:cntrl:]]'
    AND char_length("transfer_losses"."evidence") BETWEEN 1 AND 500 AND "transfer_losses"."evidence" !~ '[[:cntrl:]]' AND "transfer_losses"."status" IN ('requested','confirmed','rejected')
    AND ("transfer_losses"."decided_by" IS NOT NULL) = ("transfer_losses"."status" <> 'requested') AND ("transfer_losses"."decided_at" IS NULL) = ("transfer_losses"."decided_by" IS NULL)
    AND ("transfer_losses"."grant_id" IS NULL) = ("transfer_losses"."decided_by" IS NULL) AND ("transfer_losses"."decided_by" IS NULL OR "transfer_losses"."decided_by" <> "transfer_losses"."requested_by"))
);
--> statement-breakpoint
CREATE TABLE "transfer_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"source_warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"source_batch_id" uuid NOT NULL,
	"batch_code" text,
	"manufactured_on" date,
	"expires_on" date,
	"expiry_timezone" text,
	"unit_cost" numeric,
	"currency" text,
	"base_per_unit" bigint NOT NULL,
	"quantity" bigint NOT NULL,
	"accepted" bigint DEFAULT 0 NOT NULL,
	"quarantined" bigint DEFAULT 0 NOT NULL,
	"lost" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "transfer_lot_tenant_transfer_id" UNIQUE("organization_id","transfer_id","id"),
	CONSTRAINT "transfer_lot_original_allocation" UNIQUE("organization_id","reservation_id","source_batch_id"),
	CONSTRAINT "transfer_lot_fields" CHECK ("transfer_lots"."quantity" > 0 AND "transfer_lots"."base_per_unit" > 0 AND "transfer_lots"."accepted" >= 0 AND "transfer_lots"."quarantined" >= 0 AND "transfer_lots"."lost" >= 0
    AND "transfer_lots"."accepted" <= "transfer_lots"."quantity" - "transfer_lots"."quarantined" - "transfer_lots"."lost" AND ("transfer_lots"."unit_cost" IS NULL) = ("transfer_lots"."currency" IS NULL)
    AND ("transfer_lots"."expires_on" IS NULL) = ("transfer_lots"."expiry_timezone" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "transfer_receipt_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"destination_warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"accepted_lot_id" uuid,
	"held_lot_id" uuid,
	"accepted" bigint NOT NULL,
	"quarantined" bigint NOT NULL,
	CONSTRAINT "transfer_receipt_item_lot_key" UNIQUE("organization_id","receipt_id","lot_id"),
	CONSTRAINT "transfer_receipt_item_quantities" CHECK ("transfer_receipt_items"."accepted" >= 0 AND "transfer_receipt_items"."quarantined" >= 0 AND ("transfer_receipt_items"."accepted" > 0 OR "transfer_receipt_items"."quarantined" > 0)
    AND ("transfer_receipt_items"."accepted_lot_id" IS NOT NULL) = ("transfer_receipt_items"."accepted" > 0) AND ("transfer_receipt_items"."held_lot_id" IS NOT NULL) = ("transfer_receipt_items"."quarantined" > 0))
);
--> statement-breakpoint
CREATE TABLE "transfer_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"destination_warehouse_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"receiver" uuid NOT NULL,
	"reference" text NOT NULL,
	"reason" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "transfer_receipt_scope" UNIQUE("organization_id","transfer_id","id"),
	CONSTRAINT "transfer_receipt_reference" UNIQUE("organization_id","transfer_id","reference"),
	CONSTRAINT "transfer_receipt_operation" UNIQUE("organization_id","operation_id"),
	CONSTRAINT "transfer_receipt_fields" CHECK ("transfer_receipts"."reference" ~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$'
    AND char_length("transfer_receipts"."reason") BETWEEN 1 AND 400 AND "transfer_receipts"."reason" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
ALTER TABLE "stock_reservations" DROP CONSTRAINT "stock_reservation_exactly_one_owner";--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD COLUMN "transfer_item_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "transfer_item_transfer_fk" FOREIGN KEY ("organization_id","source_warehouse_id","transfer_id") REFERENCES "public"."stock_transfers"("organization_id","source_warehouse_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "transfer_item_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfer_source_fk" FOREIGN KEY ("organization_id","source_warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfer_destination_fk" FOREIGN KEY ("organization_id","destination_warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfer_requester_fk" FOREIGN KEY ("organization_id","requester") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfer_approver_fk" FOREIGN KEY ("organization_id","approver") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfer_approval_fk" FOREIGN KEY ("organization_id","grant_id") REFERENCES "public"."transfer_grants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_events" ADD CONSTRAINT "transfer_event_transfer_fk" FOREIGN KEY ("organization_id","transfer_id") REFERENCES "public"."stock_transfers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_events" ADD CONSTRAINT "transfer_event_operation_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_events" ADD CONSTRAINT "transfer_event_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_grants" ADD CONSTRAINT "transfer_grant_source_fk" FOREIGN KEY ("organization_id","source_warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_grants" ADD CONSTRAINT "transfer_grant_destination_fk" FOREIGN KEY ("organization_id","destination_warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_grants" ADD CONSTRAINT "transfer_grant_member_fk" FOREIGN KEY ("organization_id","member_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_grants" ADD CONSTRAINT "transfer_grant_delegator_fk" FOREIGN KEY ("organization_id","delegated_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_grants" ADD CONSTRAINT "transfer_grant_role_fk" FOREIGN KEY ("organization_id","role_id","role_key") REFERENCES "public"."roles"("organization_id","id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_losses" ADD CONSTRAINT "transfer_loss_lot_fk" FOREIGN KEY ("organization_id","transfer_id","lot_id") REFERENCES "public"."transfer_lots"("organization_id","transfer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_losses" ADD CONSTRAINT "transfer_loss_requester_fk" FOREIGN KEY ("organization_id","requested_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_losses" ADD CONSTRAINT "transfer_loss_approver_fk" FOREIGN KEY ("organization_id","decided_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_losses" ADD CONSTRAINT "transfer_loss_grant_fk" FOREIGN KEY ("organization_id","grant_id") REFERENCES "public"."transfer_grants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_lots" ADD CONSTRAINT "transfer_lot_item_fk" FOREIGN KEY ("organization_id","transfer_id","source_warehouse_id","variant_id","item_id") REFERENCES "public"."stock_transfer_items"("organization_id","transfer_id","source_warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_lots" ADD CONSTRAINT "transfer_lot_allocation_fk" FOREIGN KEY ("organization_id","reservation_id","source_batch_id") REFERENCES "public"."reservation_allocations"("organization_id","reservation_id","batch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_lots" ADD CONSTRAINT "transfer_lot_source_fk" FOREIGN KEY ("organization_id","source_warehouse_id","variant_id","source_batch_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipt_items" ADD CONSTRAINT "transfer_receipt_item_parent_fk" FOREIGN KEY ("organization_id","transfer_id","receipt_id") REFERENCES "public"."transfer_receipts"("organization_id","transfer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipt_items" ADD CONSTRAINT "transfer_receipt_item_lot_fk" FOREIGN KEY ("organization_id","transfer_id","lot_id") REFERENCES "public"."transfer_lots"("organization_id","transfer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipt_items" ADD CONSTRAINT "transfer_receipt_item_accepted_fk" FOREIGN KEY ("organization_id","destination_warehouse_id","variant_id","accepted_lot_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipt_items" ADD CONSTRAINT "transfer_receipt_item_held_fk" FOREIGN KEY ("organization_id","destination_warehouse_id","variant_id","held_lot_id") REFERENCES "public"."stock_batches"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipts" ADD CONSTRAINT "transfer_receipt_transfer_fk" FOREIGN KEY ("organization_id","destination_warehouse_id","transfer_id") REFERENCES "public"."stock_transfers"("organization_id","destination_warehouse_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipts" ADD CONSTRAINT "transfer_receipt_command_fk" FOREIGN KEY ("organization_id","operation_id") REFERENCES "public"."inventory_commands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_receipts" ADD CONSTRAINT "transfer_receipt_receiver_fk" FOREIGN KEY ("organization_id","receiver") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transfer_item_transfer_variant" ON "stock_transfer_items" USING btree ("organization_id","transfer_id","variant_id");--> statement-breakpoint
CREATE INDEX "transfer_item_variant" ON "stock_transfer_items" USING btree ("organization_id","variant_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_source_status" ON "stock_transfers" USING btree ("organization_id","source_warehouse_id","status");--> statement-breakpoint
CREATE INDEX "stock_transfer_destination_status" ON "stock_transfers" USING btree ("organization_id","destination_warehouse_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_live_grant" ON "transfer_grants" USING btree ("organization_id","source_warehouse_id","destination_warehouse_id","member_id","action") WHERE "transfer_grants"."active";--> statement-breakpoint
CREATE INDEX "transfer_loss_pending" ON "transfer_losses" USING btree ("organization_id","transfer_id","status");--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservation_transfer_item_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","transfer_item_id") REFERENCES "public"."stock_transfer_items"("organization_id","source_warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_reservation_active_transfer_item" ON "stock_reservations" USING btree ("organization_id","transfer_item_id") WHERE "stock_reservations"."status" = 'active';--> statement-breakpoint
ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservation_exactly_one_owner" CHECK (num_nonnulls("stock_reservations"."fixture_owner_id","stock_reservations"."sales_item_id","stock_reservations"."transfer_item_id") = 1);
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOREACH relation IN ARRAY ARRAY['stock_transfers','stock_transfer_items','transfer_lots','transfer_receipts',
    'transfer_receipt_items','transfer_losses','transfer_events','transfer_grants'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f11_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,helper);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I',relation,helper);
    IF relation IN ('stock_transfers','transfer_lots','transfer_losses','transfer_grants') THEN
      EXECUTE format('GRANT UPDATE ON public.%I TO %I',relation,helper);
    END IF;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('transfer:read','transfer:create','transfer:approve','transfer:dispatch','transfer:receive');
--> statement-breakpoint
CREATE FUNCTION public.f11_reference(p_value text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE reference text := upper(btrim(p_value) COLLATE "C");
BEGIN
  IF reference IS NULL OR reference !~ '^[A-Z0-9][A-Z0-9._/-]{0,79}$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  RETURN reference;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_live_grant(p_org uuid,p_member uuid,p_source uuid,p_destination uuid,p_action text)
RETURNS public.transfer_grants LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT g FROM public.transfer_grants g
    JOIN public.organizations o ON (o.id,o.owner_membership_id,o.currency)=(g.organization_id,g.delegated_by,g.currency)
    JOIN public.membership_roles r ON (r.organization_id,r.membership_id,r.role_id,r.created_at,r.role_key)
      =(g.organization_id,g.member_id,g.role_id,g.role_generation,g.role_key)
    JOIN public.membership_roles d ON (d.organization_id,d.membership_id,d.created_at,d.role_key)
      =(g.organization_id,g.delegated_by,g.delegation_generation,'owner')
    JOIN public.f06_scope(p_org,p_member,'transfer:approve') scope ON scope.role_id=g.role_id
  WHERE (g.organization_id,g.member_id,g.source_warehouse_id,g.destination_warehouse_id,g.action)=(p_org,p_member,p_source,p_destination,p_action)
    AND g.active AND (scope.all_locations OR ARRAY[p_source,p_destination] <@ scope.warehouse_ids)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_delegate(p_org uuid,p_session text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  source uuid := (p_input->>'sourceWarehouseId')::uuid;
  destination uuid := (p_input->>'destinationWarehouseId')::uuid;
  target uuid := (p_input->>'membershipId')::uuid;
  purpose text := p_input->>'action';
  cap text := p_input->>'maximum';
  denomination text;
  generation timestamptz;
  assignment public.membership_roles;
  command public.inventory_commands;
BEGIN
  SELECT o.currency,r.created_at INTO denomination,generation FROM public.organizations o JOIN public.membership_roles r
    ON (r.organization_id,r.membership_id,r.role_key)=(o.id,o.owner_membership_id,'owner') WHERE (o.id,o.owner_membership_id)=(p_org,actor);
  IF NOT FOUND OR target IS NULL OR target=actor THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF source IS NULL OR destination IS NULL OR source=destination OR purpose IS NULL OR purpose NOT IN ('approve','loss')
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF (SELECT count(*) FROM public.warehouses WHERE organization_id=p_org AND id IN (source,destination) AND status='active')<>2
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  command := public.f07_begin_command(p_org,actor,'transfer.delegate',p_key,p_input,ARRAY[source,destination]);
  IF command.result<>'{}'::jsonb THEN RETURN command.result; END IF;
  UPDATE public.transfer_grants SET active=false WHERE (organization_id,source_warehouse_id,destination_warehouse_id,member_id,action)
    =(p_org,source,destination,target,purpose) AND active;
  IF cap IS NOT NULL THEN
    IF cap !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$' OR scale(trim_scale(cap::numeric))>public.f09_digits(denomination)
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    SELECT r.* INTO assignment FROM public.membership_roles r JOIN public.f06_scope(p_org,target,'transfer:approve') scope ON scope.role_id=r.role_id
      WHERE (r.organization_id,r.membership_id,r.role_key)=(p_org,target,'operations_manager')
        AND (scope.all_locations OR ARRAY[source,destination] <@ scope.warehouse_ids);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    INSERT INTO public.transfer_grants(organization_id,source_warehouse_id,destination_warehouse_id,member_id,role_id,role_generation,
      delegated_by,delegation_generation,action,currency,maximum)
    VALUES(p_org,source,destination,target,assignment.role_id,assignment.created_at,actor,generation,purpose,denomination,trim_scale(cap::numeric));
  END IF;
  PERFORM public.f07_finish_command(command,command.id,1,p_request,jsonb_build_object('sourceWarehouseId',source,
    'destinationWarehouseId',destination,'membershipId',target,'action',purpose,'revoked',cap IS NULL));
  UPDATE public.inventory_commands SET result=jsonb_build_object('id',command.id) WHERE (organization_id,id)=(p_org,command.id);
  RETURN jsonb_build_object('id',command.id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_emit(c public.inventory_commands,t public.stock_transfers,p_action text,p_reason text,p_request text,p_time timestamptz,p_result uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE response jsonb := jsonb_build_object('id',coalesce(p_result,t.id));
BEGIN
  IF p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.transfer_events(organization_id,transfer_id,operation_id,actor_id,version,action,reason,occurred_at)
  VALUES(t.organization_id,t.id,c.id,c.actor_id,t.version,p_action,p_reason,p_time);
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(t.organization_id,c.actor_id,'transfer.'||p_action,'stock_transfer',t.id,jsonb_build_object('version',t.version,'status',t.status),p_request);
  INSERT INTO public.outbox_events(organization_id,operation_id,aggregate_type,aggregate_id,aggregate_version,event_type,payload,occurred_at)
  VALUES(t.organization_id,c.id,'stock_transfer',t.id,t.version,'transfer.changed.v1',jsonb_build_object('status',t.status,'action',p_action,
    'sourceWarehouseId',t.source_warehouse_id,'destinationWarehouseId',t.destination_warehouse_id),p_time);
  UPDATE public.inventory_commands SET result=response WHERE (organization_id,id)=(t.organization_id,c.id);
  RETURN response;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_create(p_org uuid,p_session text,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  source uuid := (p_input->>'sourceWarehouseId')::uuid;
  destination uuid := (p_input->>'destinationWarehouseId')::uuid;
  reason text := nullif(btrim(p_input->>'reason'),'');
  lines jsonb := p_input->'lines';
  command public.inventory_commands;
  transfer public.stock_transfers;
  item jsonb;
  sku_record record;
  now_at timestamptz;
BEGIN
  IF source IS NULL OR destination IS NULL OR source=destination OR reason IS NULL OR char_length(reason)>400 OR reason ~ '[[:cntrl:]]'
    OR jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines) NOT BETWEEN 1 AND 50
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF public.f07_allowed(p_org,actor,'transfer:create',ARRAY[source,destination]) IS DISTINCT FROM true
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  command := public.f07_begin_command(p_org,actor,'transfer.create',p_key,p_input,ARRAY[source,destination]);
  IF command.result<>'{}'::jsonb THEN RETURN command.result; END IF;
  IF (SELECT count(*) FROM public.warehouses WHERE organization_id=p_org AND id IN (source,destination) AND status='active')<>2
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  now_at := clock_timestamp();
  INSERT INTO public.stock_transfers(organization_id,number,source_warehouse_id,destination_warehouse_id,requester,reason,created_at,updated_at)
  VALUES(p_org,(SELECT coalesce(max(number),0)+1 FROM public.stock_transfers WHERE organization_id=p_org),source,destination,actor,reason,now_at,now_at)
  RETURNING * INTO transfer;
  FOR item IN SELECT value FROM jsonb_array_elements(lines) ORDER BY (value->>'variantId')::uuid LOOP
    IF item->>'quantity' IS NULL OR item->>'quantity' !~ '^[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    SELECT v.id,v.sku,p.name INTO sku_record FROM public.product_variants v JOIN public.products p
      ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
      WHERE (v.organization_id,v.id)=(p_org,(item->>'variantId')::uuid) AND NOT(v.archived OR p.archived);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    INSERT INTO public.stock_transfer_items(organization_id,transfer_id,source_warehouse_id,variant_id,sku,name,requested)
    VALUES(p_org,transfer.id,source,sku_record.id,sku_record.sku,sku_record.name,public.f07_quantity(item->>'quantity',1,false));
  END LOOP;
  RETURN public.f11_emit(command,transfer,'request',reason,p_request,now_at,NULL);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_capacity(t public.stock_transfers,p_inbound jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  w public.warehouses;
  measured numeric;
BEGIN
  SELECT * INTO w FROM public.warehouses WHERE (organization_id,id)=(t.organization_id,t.destination_warehouse_id);
  IF w.capacity_dimension IS NULL OR w.capacity_dimension='count' THEN RETURN; END IF;
  WITH quantities AS (
    SELECT variant_id,physical::numeric AS units FROM public.inventory_balances b
      WHERE (b.organization_id,b.warehouse_id)=(t.organization_id,t.destination_warehouse_id) AND b.physical>0
    UNION ALL
    SELECT (line->>'variantId')::uuid,(line->>'quantity')::numeric FROM jsonb_array_elements(p_inbound) line
  ), totals AS (SELECT variant_id,sum(units) AS units FROM quantities GROUP BY variant_id)
  SELECT coalesce(sum(CASE WHEN unit.dimension=w.capacity_dimension THEN n.units
    WHEN w.capacity_dimension='mass' AND v.weight_mg IS NOT NULL THEN div(n.units*v.weight_mg+v.base_per_unit-1,v.base_per_unit)
    ELSE 0 END),0) INTO measured
  FROM totals n JOIN public.product_variants v ON (v.organization_id,v.id)=(t.organization_id,n.variant_id)
    JOIN public.units_of_measure unit ON (unit.organization_id,unit.id)=(v.organization_id,v.unit_id);
  IF measured>w.capacity_value*1000000 THEN RAISE EXCEPTION USING ERRCODE='SG415'; END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f07_reserve_for_owner(p_cmd public.inventory_commands,p_input jsonb,p_now timestamptz,p_expiry timestamptz,p_note text,p_owner_kind text)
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
  ELSIF p_owner_kind='transfer' THEN
    IF p_expiry IS NULL OR NOT EXISTS (SELECT FROM public.stock_transfer_items i JOIN public.stock_transfers t
      ON (t.organization_id,t.id)=(i.organization_id,i.transfer_id)
      WHERE (i.organization_id,i.source_warehouse_id,i.variant_id,i.id)=(p_cmd.organization_id,warehouse,variant,owner_id)
        AND i.requested=(p_input->>'quantity')::bigint AND p_input->>'basis'='base' AND t.status='requested')
      THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  IF EXISTS (SELECT FROM public.stock_reservations r
    WHERE (r.organization_id,r.warehouse_id,r.variant_id,r.status)=(p_cmd.organization_id,warehouse,variant,'active')
      AND ((p_owner_kind='fixture' AND r.fixture_owner_id=owner_id) OR (p_owner_kind='sales' AND r.sales_item_id=owner_id)
        OR (p_owner_kind='transfer' AND r.transfer_item_id=owner_id)))
    THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF minimum NOT BETWEEN 0 AND 3650 OR coalesce((p_input->>'minShelfLife')::integer,0)<0
    OR (p_input->>'basis'='base' AND p_input->>'quantity' LIKE '%.%') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  quantity_left := public.f07_quantity(p_input->>'quantity',base_factor,false);
  PERFORM 1 FROM public.inventory_balances b WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
    AND b.physical-b.reserved-b.unusable>=quantity_left FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_cmd.organization_id,warehouse,variant)
    ORDER BY b.id FOR UPDATE;
  INSERT INTO public.stock_reservations(organization_id,warehouse_id,variant_id,fixture_owner_id,sales_item_id,transfer_item_id,original,min_shelf_life,expires_at,created_at,updated_at)
  VALUES(p_cmd.organization_id,warehouse,variant,CASE WHEN p_owner_kind='fixture' THEN owner_id END,
    CASE WHEN p_owner_kind='sales' THEN owner_id END,CASE WHEN p_owner_kind='transfer' THEN owner_id END,quantity_left,minimum,p_expiry,p_now,p_now) RETURNING id INTO header_id;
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
    PERFORM public.f07_move(p_cmd,lot,CASE WHEN p_owner_kind='transfer' THEN 'TRANSFER_RESERVATION' ELSE 'SALES_RESERVATION' END,'stock_reservation',header_id,0,portion,0,p_note,p_now);
    quantity_left := quantity_left-portion;
    EXIT WHEN quantity_left=0;
  END LOOP;
  IF quantity_left<>0 THEN RAISE EXCEPTION USING ERRCODE='SG411'; END IF;
  RETURN header_id;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f07_settle_reservation(p_cmd public.inventory_commands,p_header public.stock_reservations,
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
    PERFORM public.f07_move(p_cmd,lot,CASE WHEN p_action<>'consume' THEN 'RESERVATION_RELEASE'
        WHEN header.transfer_item_id IS NOT NULL THEN 'TRANSFER_OUT' ELSE 'SALES_DISPATCH' END,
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
CREATE FUNCTION public.f11_state(t public.stock_transfers)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN coalesce(bool_and(quantity=accepted+quarantined+lost),false)
    THEN CASE WHEN bool_or(lost>0) THEN 'reconciled' ELSE 'received' END
    WHEN bool_or(accepted>0 OR quarantined>0) THEN 'partially_received' ELSE 'in_transit' END
  FROM public.transfer_lots WHERE (organization_id,transfer_id)=(t.organization_id,t.id)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_source_allocations(t public.stock_transfers,p_time timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('itemId',i.id,'reservationId',r.id,'batchId',b.id,'batchCode',b.batch_code,
    'quantity',(a.original-a.released-a.consumed)::text,'expiresOn',meta.expires_on,'reservationExpiresAt',r.expires_at,
    'eligible',r.expires_at>p_time AND public.f07_eligible(meta.expires_on,meta.expiry_timezone,
      greatest(r.min_shelf_life,coalesce(policy.min_shelf_life,0)),p_time,b.on_hold)) ORDER BY i.id,a.sequence),'[]'::jsonb)
  FROM public.stock_transfer_items i JOIN public.stock_reservations r
    ON (r.organization_id,r.warehouse_id,r.variant_id,r.transfer_item_id)=(i.organization_id,i.source_warehouse_id,i.variant_id,i.id)
  JOIN public.reservation_allocations a ON (a.organization_id,a.reservation_id)=(r.organization_id,r.id)
  JOIN public.stock_batches b ON (b.organization_id,b.warehouse_id,b.variant_id,b.id)=(a.organization_id,a.warehouse_id,a.variant_id,a.batch_id)
  LEFT JOIN public.stock_batch_codes meta ON (meta.organization_id,meta.warehouse_id,meta.variant_id,meta.code)
    =(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
  LEFT JOIN public.inventory_policies policy ON (policy.organization_id,policy.warehouse_id,policy.variant_id)=(b.organization_id,b.warehouse_id,b.variant_id)
  WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id) AND r.status='active' AND a.original>a.released+a.consumed
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_source_exposure(t public.stock_transfers,p_currency text)
RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN bool_or(b.unit_cost IS NULL OR b.currency IS DISTINCT FROM p_currency) THEN NULL ELSE
    sum(div(b.unit_cost*10000*(a.original-a.released-a.consumed)*power(10::numeric,public.f09_digits(p_currency))
      +10000*v.base_per_unit::numeric-1,10000*v.base_per_unit::numeric)*power(10::numeric,-public.f09_digits(p_currency))) END
  FROM public.stock_transfer_items i JOIN public.stock_reservations r
    ON (r.organization_id,r.warehouse_id,r.variant_id,r.transfer_item_id)=(i.organization_id,i.source_warehouse_id,i.variant_id,i.id)
  JOIN public.reservation_allocations a ON (a.organization_id,a.reservation_id)=(r.organization_id,r.id)
  JOIN public.stock_batches b ON (b.organization_id,b.id)=(a.organization_id,a.batch_id)
  JOIN public.product_variants v ON (v.organization_id,v.id)=(i.organization_id,i.variant_id)
  WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id) AND r.status='active' AND a.original>a.released+a.consumed
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_settle_source(c public.inventory_commands,t public.stock_transfers,p_action text,p_time timestamptz,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  reservation public.stock_reservations;
  input jsonb;
BEGIN
  FOR reservation IN SELECT r.* FROM public.stock_reservations r JOIN public.stock_transfer_items i
    ON (r.organization_id,r.warehouse_id,r.variant_id,r.transfer_item_id)=(i.organization_id,i.source_warehouse_id,i.variant_id,i.id)
    WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id) AND r.status='active' ORDER BY r.warehouse_id,r.variant_id,r.id LOOP
    input := jsonb_build_object('version',reservation.version);
    IF p_action='consume' THEN
      input := input || jsonb_build_object('allocations',(SELECT jsonb_agg(jsonb_build_object('batchId',a.batch_id,
        'quantity',(a.original-a.released-a.consumed)::text)) FROM public.reservation_allocations a
        WHERE (a.organization_id,a.reservation_id)=(reservation.organization_id,reservation.id) AND a.original>a.released+a.consumed));
    END IF;
    PERFORM public.f07_settle_reservation(c,reservation,input,p_action,p_time,p_reason);
  END LOOP;
  IF p_action='consume' THEN
    INSERT INTO public.transfer_lots(organization_id,transfer_id,item_id,source_warehouse_id,variant_id,reservation_id,source_batch_id,
      batch_code,manufactured_on,expires_on,expiry_timezone,unit_cost,currency,base_per_unit,quantity)
    SELECT i.organization_id,t.id,i.id,i.source_warehouse_id,i.variant_id,r.id,a.batch_id,b.batch_code,meta.manufactured_on,
      meta.expires_on,meta.expiry_timezone,b.unit_cost,b.currency,v.base_per_unit,a.consumed
    FROM public.stock_transfer_items i JOIN public.stock_reservations r
      ON (r.organization_id,r.warehouse_id,r.variant_id,r.transfer_item_id)=(i.organization_id,i.source_warehouse_id,i.variant_id,i.id)
    JOIN public.reservation_allocations a ON (a.organization_id,a.reservation_id)=(r.organization_id,r.id)
    JOIN public.product_variants v ON (v.organization_id,v.id)=(i.organization_id,i.variant_id)
    JOIN public.stock_batches b ON (b.organization_id,b.id)=(a.organization_id,a.batch_id)
    LEFT JOIN public.stock_batch_codes meta ON (meta.organization_id,meta.warehouse_id,meta.variant_id,meta.code)
      =(b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)
    WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id) AND a.consumed>0;
    IF EXISTS (SELECT FROM public.stock_transfer_items i WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id)
      AND i.requested IS DISTINCT FROM (SELECT sum(l.quantity) FROM public.transfer_lots l WHERE (l.organization_id,l.item_id)=(i.organization_id,i.id)))
      THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_receive(c public.inventory_commands,t public.stock_transfers,p_input jsonb,p_reason text,p_time timestamptz)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  receipt public.transfer_receipts;
  lot public.transfer_lots;
  current_code public.stock_batch_codes;
  line jsonb;
  normalized jsonb;
  entries jsonb := p_input->'items';
  receipt_lines jsonb := '[]'::jsonb;
  capacity_lines jsonb := '[]'::jsonb;
  items jsonb := '[]'::jsonb;
  accepted bigint;
  quarantined bigint;
  accepted_ordinal integer;
  held_ordinal integer;
  destination_code text;
  destination_zone text;
BEGIN
  IF jsonb_typeof(entries) IS DISTINCT FROM 'array' OR jsonb_array_length(entries) NOT BETWEEN 1 AND 50
    OR EXISTS (SELECT FROM jsonb_array_elements(entries) i GROUP BY (i->>'lotId')::uuid HAVING count(*)>1)
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT timezone INTO destination_zone FROM public.warehouses WHERE (organization_id,id)=(t.organization_id,t.destination_warehouse_id);
  INSERT INTO public.transfer_receipts(organization_id,transfer_id,destination_warehouse_id,operation_id,receiver,reference,reason,received_at)
  VALUES(t.organization_id,t.id,t.destination_warehouse_id,c.id,c.actor_id,public.f11_reference(p_input->>'reference'),p_reason,p_time) RETURNING * INTO receipt;
  FOR line IN SELECT value FROM jsonb_array_elements(entries) ORDER BY (value->>'lotId')::uuid LOOP
    IF line->>'accepted' IS NULL OR line->>'quarantined' IS NULL OR line->>'accepted' !~ '^(0|[1-9][0-9]{0,18})$'
      OR line->>'quarantined' !~ '^(0|[1-9][0-9]{0,18})$' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    accepted := public.f07_quantity(line->>'accepted',1,true);
    quarantined := public.f07_quantity(line->>'quarantined',1,true);
    SELECT * INTO lot FROM public.transfer_lots WHERE (organization_id,transfer_id,id)=(t.organization_id,t.id,(line->>'lotId')::uuid) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF accepted::numeric+quarantined NOT BETWEEN 1 AND lot.quantity-lot.accepted-lot.quarantined-lot.lost
      THEN RAISE EXCEPTION USING ERRCODE='SG416'; END IF;
    IF accepted>0 AND (NOT public.f07_eligible(lot.expires_on,lot.expiry_timezone,0,p_time,false)
      OR NOT public.f07_eligible(lot.expires_on,destination_zone,0,p_time,false)) THEN RAISE EXCEPTION USING ERRCODE='SG410'; END IF;
    destination_code := lot.batch_code;
    IF destination_code IS NOT NULL THEN
      SELECT * INTO current_code FROM public.stock_batch_codes b
        WHERE (b.organization_id,b.warehouse_id,b.variant_id,b.code)=(t.organization_id,t.destination_warehouse_id,lot.variant_id,destination_code);
      IF FOUND AND (current_code.manufactured_on,current_code.expires_on,current_code.expiry_timezone)
        IS DISTINCT FROM (lot.manufactured_on,lot.expires_on,lot.expiry_timezone) THEN
        destination_code := 'TRANSFER-'||replace(lot.id::text,'-','');
      END IF;
    END IF;
    normalized := jsonb_build_object('warehouseId',t.destination_warehouse_id,'variantId',lot.variant_id,'batchCode',destination_code,
      'manufacturedOn',lot.manufactured_on,'expiresOn',lot.expires_on,'expiryTimezone',lot.expiry_timezone,'unitCost',lot.unit_cost,'currency',lot.currency);
    accepted_ordinal := NULL;
    held_ordinal := NULL;
    IF accepted>0 THEN
      receipt_lines := receipt_lines || jsonb_build_array(normalized||jsonb_build_object('accepted',accepted::text,'quarantined','0'));
      accepted_ordinal := jsonb_array_length(receipt_lines);
    END IF;
    IF quarantined>0 THEN
      receipt_lines := receipt_lines || jsonb_build_array(normalized||jsonb_build_object('accepted','0','quarantined',quarantined::text));
      held_ordinal := jsonb_array_length(receipt_lines);
    END IF;
    items := items || jsonb_build_array(jsonb_build_object('lotId',lot.id,'variantId',lot.variant_id,'accepted',accepted,'quarantined',quarantined,
      'acceptedOrdinal',accepted_ordinal,'heldOrdinal',held_ordinal));
    capacity_lines := capacity_lines || jsonb_build_array(jsonb_build_object('variantId',lot.variant_id,'quantity',accepted::numeric+quarantined));
    UPDATE public.transfer_lots SET accepted=transfer_lots.accepted+(line->>'accepted')::bigint,
      quarantined=transfer_lots.quarantined+(line->>'quarantined')::bigint WHERE (organization_id,id)=(t.organization_id,lot.id);
  END LOOP;
  PERFORM public.f11_capacity(t,capacity_lines);
  PERFORM public.f07_receive(c,receipt_lines,'TRANSFER_IN','transfer_receipt',receipt.id,p_reason,p_time);
  INSERT INTO public.transfer_receipt_items(organization_id,transfer_id,receipt_id,lot_id,destination_warehouse_id,variant_id,
    accepted,quarantined,accepted_lot_id,held_lot_id)
  SELECT t.organization_id,t.id,receipt.id,(i->>'lotId')::uuid,t.destination_warehouse_id,(i->>'variantId')::uuid,
    (i->>'accepted')::bigint,(i->>'quarantined')::bigint,b.id,h.id FROM jsonb_array_elements(items) i
  LEFT JOIN public.stock_batches b ON (b.organization_id,b.receipt_id,b.receipt_line)=(t.organization_id,c.id,(i->>'acceptedOrdinal')::integer)
  LEFT JOIN public.stock_batches h ON (h.organization_id,h.receipt_id,h.receipt_line)=(t.organization_id,c.id,(i->>'heldOrdinal')::integer);
  RETURN receipt.id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_reconcile(c public.inventory_commands,t public.stock_transfers,p_input jsonb,p_reason text,p_time timestamptz)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  decision text := p_input->>'decision';
  lot public.transfer_lots;
  loss public.transfer_losses;
  grant_row public.transfer_grants;
  amount bigint;
  exposure numeric;
  evidence text := nullif(btrim(p_input->>'evidence'),'');
BEGIN
  CASE decision
    WHEN 'request-loss' THEN
      IF p_input->>'quantity' IS NULL OR p_input->>'quantity' !~ '^[1-9][0-9]{0,18}$' OR evidence IS NULL
        OR char_length(evidence)>500 OR evidence ~ '[[:cntrl:]]' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      amount := public.f07_quantity(p_input->>'quantity',1,false);
      SELECT * INTO lot FROM public.transfer_lots WHERE (organization_id,transfer_id,id)=(t.organization_id,t.id,(p_input->>'lotId')::uuid) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
      IF amount+(SELECT coalesce(sum(l.quantity),0) FROM public.transfer_losses l
        WHERE (l.organization_id,l.transfer_id,l.lot_id,l.status)=(t.organization_id,t.id,lot.id,'requested'))
        >lot.quantity-lot.accepted-lot.quarantined-lot.lost THEN RAISE EXCEPTION USING ERRCODE='SG416'; END IF;
      INSERT INTO public.transfer_losses(organization_id,transfer_id,lot_id,quantity,reference,reason,evidence,requested_by,created_at)
      VALUES(t.organization_id,t.id,lot.id,amount,public.f11_reference(p_input->>'reference'),p_reason,evidence,c.actor_id,p_time) RETURNING * INTO loss;
    WHEN 'confirm-loss','reject-loss' THEN
      SELECT * INTO loss FROM public.transfer_losses WHERE (organization_id,transfer_id,id)=(t.organization_id,t.id,(p_input->>'lossId')::uuid) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
      IF loss.status<>'requested' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      grant_row := public.f11_live_grant(t.organization_id,c.actor_id,t.source_warehouse_id,t.destination_warehouse_id,'loss');
      IF grant_row.id IS NULL OR c.actor_id IN (loss.requested_by,t.requester) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      IF decision='confirm-loss' THEN
        SELECT * INTO lot FROM public.transfer_lots WHERE (organization_id,transfer_id,id)=(t.organization_id,t.id,loss.lot_id) FOR UPDATE;
        IF lot.unit_cost IS NULL OR lot.currency IS DISTINCT FROM grant_row.currency THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
        exposure := div(lot.unit_cost*10000*loss.quantity*power(10::numeric,public.f09_digits(lot.currency))
          +10000*lot.base_per_unit::numeric-1,10000*lot.base_per_unit::numeric)*power(10::numeric,-public.f09_digits(lot.currency));
        IF exposure>grant_row.maximum THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
        IF loss.quantity>lot.quantity-lot.accepted-lot.quarantined-lot.lost THEN RAISE EXCEPTION USING ERRCODE='SG416'; END IF;
        UPDATE public.transfer_lots SET lost=lost+loss.quantity WHERE (organization_id,id)=(t.organization_id,lot.id);
      END IF;
      UPDATE public.transfer_losses SET status=CASE WHEN decision='confirm-loss' THEN 'confirmed' ELSE 'rejected' END,
        decided_by=c.actor_id,grant_id=grant_row.id,decided_at=p_time WHERE (organization_id,id)=(t.organization_id,loss.id) RETURNING * INTO loss;
    ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END CASE;
  RETURN loss.id;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_work(p_org uuid,p_session text,p_action text,p_id uuid,p_input jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  t public.stock_transfers;
  locations uuid[];
  permission_key text;
  operation_locations uuid[];
  command public.inventory_commands;
  grant_row public.transfer_grants;
  item public.stock_transfer_items;
  reason text := nullif(btrim(p_input->>'reason'),'');
  now_at timestamptz;
  allocations jsonb;
  exposure numeric;
  next_status text;
  reference text;
  result_id uuid;
  event_action text := p_action;
  reconcile_action text := p_input->>'decision';
BEGIN
  IF reason IS NULL OR char_length(reason)>400 OR reason ~ '[[:cntrl:]]' OR jsonb_typeof(p_input) IS DISTINCT FROM 'object'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT * INTO t FROM public.stock_transfers WHERE (organization_id,id)=(p_org,p_id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  locations := ARRAY[t.source_warehouse_id,t.destination_warehouse_id];
  operation_locations := locations;
  permission_key := CASE WHEN p_action IN ('cancel','recover') THEN 'transfer:create'
    WHEN p_action IN ('approve','reject','close') THEN 'transfer:approve'
    WHEN p_action='dispatch' THEN 'transfer:dispatch'
    WHEN p_action='receipts' OR (p_action='reconcile' AND reconcile_action='request-loss') THEN 'transfer:receive'
    WHEN p_action='reconcile' AND reconcile_action IN ('confirm-loss','reject-loss') THEN 'transfer:approve' END;
  IF permission_key IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF permission_key='transfer:dispatch' THEN operation_locations := ARRAY[t.source_warehouse_id]; END IF;
  IF permission_key='transfer:receive' THEN operation_locations := ARRAY[t.destination_warehouse_id]; END IF;
  actor := public.f07_actor(p_org,p_session,true);
  IF public.f07_allowed(p_org,actor,permission_key,operation_locations) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action IN ('approve','reject') THEN
    grant_row := public.f11_live_grant(p_org,actor,t.source_warehouse_id,t.destination_warehouse_id,'approve');
    IF actor=t.requester OR grant_row.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  ELSIF p_action='reconcile' AND reconcile_action IN ('confirm-loss','reject-loss') THEN
    grant_row := public.f11_live_grant(p_org,actor,t.source_warehouse_id,t.destination_warehouse_id,'loss');
    IF grant_row.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  END IF;
  command := public.f07_begin_command(p_org,actor,'transfer.'||p_action,p_key,p_input||jsonb_build_object('transferId',t.id),locations);
  IF command.result<>'{}'::jsonb THEN RETURN command.result; END IF;
  IF t.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  IF (SELECT count(*) FROM public.warehouses WHERE organization_id=p_org AND id=ANY(locations) AND status='active')<>2
    THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_action IN ('approve','dispatch','recover') OR (p_action='cancel' AND t.status='reserved') OR p_action='receipts' THEN
    PERFORM 1 FROM public.inventory_balances b WHERE b.organization_id=p_org
      AND b.warehouse_id=CASE WHEN p_action='receipts' THEN t.destination_warehouse_id ELSE t.source_warehouse_id END
      AND EXISTS (SELECT FROM public.stock_transfer_items i WHERE (i.organization_id,i.transfer_id,i.variant_id)=(p_org,p_id,b.variant_id))
      ORDER BY b.warehouse_id,b.variant_id FOR UPDATE;
    IF p_action<>'receipts' THEN
      PERFORM 1 FROM public.stock_batches b WHERE (b.organization_id,b.warehouse_id)=(p_org,t.source_warehouse_id)
        AND EXISTS (SELECT FROM public.stock_transfer_items i WHERE (i.organization_id,i.transfer_id,i.variant_id)=(p_org,p_id,b.variant_id))
        ORDER BY b.warehouse_id,b.variant_id,b.id FOR UPDATE;
    END IF;
  END IF;
  PERFORM public.f07_actor(p_org,p_session,true);
  now_at := clock_timestamp();
  CASE p_action
    WHEN 'approve' THEN
      IF t.status<>'requested' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      PERFORM public.f11_capacity(t,(SELECT jsonb_agg(jsonb_build_object('variantId',i.variant_id,'quantity',i.requested))
        FROM public.stock_transfer_items i WHERE (i.organization_id,i.transfer_id)=(p_org,p_id)));
      FOR item IN SELECT * FROM public.stock_transfer_items i WHERE (i.organization_id,i.transfer_id)=(p_org,p_id) ORDER BY i.variant_id,i.id LOOP
        PERFORM public.f07_reserve_for_owner(command,jsonb_build_object('warehouseId',t.source_warehouse_id,'variantId',item.variant_id,
          'ownerId',item.id,'basis','base','quantity',item.requested::text),now_at,now_at+interval '24 hours',reason,'transfer');
      END LOOP;
      exposure := public.f11_source_exposure(t,grant_row.currency);
      IF exposure IS NULL OR exposure>grant_row.maximum THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      t.approver := actor;
      t.grant_id := grant_row.id;
      next_status := 'reserved';
    WHEN 'reject' THEN
      IF t.status<>'requested' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      next_status := 'rejected';
    WHEN 'cancel','recover' THEN
      IF (p_action='cancel' AND t.status NOT IN ('requested','reserved')) OR (p_action='recover' AND t.status<>'reserved')
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF p_action='recover' THEN
        allocations := public.f11_source_allocations(t,now_at);
        grant_row := public.f11_live_grant(p_org,t.approver,t.source_warehouse_id,t.destination_warehouse_id,'approve');
        IF grant_row.id=t.grant_id AND NOT EXISTS (SELECT FROM jsonb_array_elements(allocations) a
          WHERE (a->>'eligible')::boolean IS DISTINCT FROM true) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      END IF;
      IF t.status='reserved' THEN PERFORM public.f11_settle_source(command,t,'release',now_at,reason); END IF;
      IF p_action='recover' THEN t.approver := NULL; t.grant_id := NULL; END IF;
      next_status := CASE WHEN p_action='recover' THEN 'requested' ELSE 'cancelled' END;
    WHEN 'dispatch' THEN
      IF t.status<>'reserved' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      reference := public.f11_reference(p_input->>'reference');
      grant_row := public.f11_live_grant(p_org,t.approver,t.source_warehouse_id,t.destination_warehouse_id,'approve');
      IF grant_row.id IS DISTINCT FROM t.grant_id THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      PERFORM public.f11_settle_source(command,t,'consume',now_at,reason);
      t.dispatch_reference := reference;
      t.dispatched_at := now_at;
      t.due_at := now_at+interval '72 hours';
      next_status := 'in_transit';
    WHEN 'receipts' THEN
      IF t.status NOT IN ('in_transit','partially_received') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      result_id := public.f11_receive(command,t,p_input,reason,now_at);
      next_status := public.f11_state(t);
      event_action := 'receipt';
    WHEN 'reconcile' THEN
      IF t.status NOT IN ('in_transit','partially_received','received','reconciled') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      IF t.status IN ('received','reconciled') AND reconcile_action<>'reject-loss' THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      result_id := public.f11_reconcile(command,t,p_input,reason,now_at);
      next_status := public.f11_state(t);
      event_action := reconcile_action;
    WHEN 'close' THEN
      IF t.status NOT IN ('received','reconciled') OR public.f11_state(t) NOT IN ('received','reconciled') OR EXISTS (
        SELECT FROM public.transfer_losses WHERE (organization_id,transfer_id,status)=(p_org,p_id,'requested'))
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      t.closed_at := now_at;
      next_status := 'closed';
  END CASE;
  UPDATE public.stock_transfers SET status=next_status,approver=t.approver,grant_id=t.grant_id,dispatch_reference=t.dispatch_reference,
    dispatched_at=t.dispatched_at,due_at=t.due_at,closed_at=t.closed_at,version=version+1,updated_at=now_at
    WHERE (organization_id,id)=(p_org,p_id) RETURNING * INTO t;
  RETURN public.f11_emit(command,t,event_action,reason,p_request,now_at,result_id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_can_read(t public.stock_transfers,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f07_allowed(t.organization_id,p_actor,'transfer:read',ARRAY[t.source_warehouse_id])
    OR public.f07_allowed(t.organization_id,p_actor,'transfer:read',ARRAY[t.destination_warehouse_id])
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_projection(t public.stock_transfers,p_actor uuid,p_details boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  result jsonb;
  allocated jsonb := '[]'::jsonb;
  can_source boolean := public.f07_allowed(t.organization_id,p_actor,'transfer:read',ARRAY[t.source_warehouse_id]);
  can_pair boolean := public.f07_allowed(t.organization_id,p_actor,'transfer:create',ARRAY[t.source_warehouse_id,t.destination_warehouse_id]);
  can_receive boolean := public.f07_allowed(t.organization_id,p_actor,'transfer:receive',ARRAY[t.destination_warehouse_id]);
  can_close boolean := public.f07_allowed(t.organization_id,p_actor,'transfer:approve',ARRAY[t.source_warehouse_id,t.destination_warehouse_id]);
  approver uuid := (public.f11_live_grant(t.organization_id,p_actor,t.source_warehouse_id,t.destination_warehouse_id,'approve')).id;
  live_approval uuid := (public.f11_live_grant(t.organization_id,t.approver,t.source_warehouse_id,t.destination_warehouse_id,'approve')).id;
  loss_grant uuid := (public.f11_live_grant(t.organization_id,p_actor,t.source_warehouse_id,t.destination_warehouse_id,'loss')).id;
  stock_ok boolean;
  owner boolean := EXISTS (SELECT FROM public.organizations WHERE id=t.organization_id AND owner_membership_id=p_actor);
BEGIN
  SELECT jsonb_build_object('id',t.id,'number','TR-'||lpad(t.number::text,greatest(8,length(t.number::text)),'0'),
    'sourceWarehouseId',s.id,'sourceWarehouseName',s.name,'destinationWarehouseId',d.id,'destinationWarehouseName',d.name,
    'status',t.status,'version',t.version,'createdAt',t.created_at,'updatedAt',t.updated_at,'dispatchedAt',t.dispatched_at,'dueAt',t.due_at,
    'overdue',coalesce(t.due_at<statement_timestamp() AND t.status IN ('in_transit','partially_received'),false),
    'requested',(SELECT coalesce(sum(i.requested),0)::text FROM public.stock_transfer_items i WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id)))
  INTO result FROM public.warehouses s JOIN public.warehouses d ON d.organization_id=s.organization_id
  WHERE (s.organization_id,s.id,d.id)=(t.organization_id,t.source_warehouse_id,t.destination_warehouse_id);
  IF NOT p_details THEN RETURN result; END IF;
  IF can_source AND t.status='reserved' THEN allocated := public.f11_source_allocations(t,statement_timestamp()); END IF;
  stock_ok := jsonb_array_length(allocated)>0 AND NOT EXISTS (SELECT FROM jsonb_array_elements(allocated) a WHERE (a->>'eligible')::boolean IS DISTINCT FROM true);
  RETURN result || jsonb_build_object('reason',t.reason,'dispatchReference',t.dispatch_reference,'closedAt',t.closed_at,'allocations',allocated,
    'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'variantId',i.variant_id,'sku',i.sku,'name',i.name,'requested',i.requested::text,
      'dispatched',coalesce(progress.dispatched,0)::text,'received',coalesce(progress.received,0)::text,
      'quarantined',coalesce(progress.quarantined,0)::text,'lost',coalesce(progress.lost,0)::text,
      'outstanding',coalesce(progress.outstanding,0)::text) ORDER BY i.sku,i.id),'[]'::jsonb)
      FROM public.stock_transfer_items i LEFT JOIN LATERAL (
        SELECT sum(l.quantity) AS dispatched,sum(l.accepted+l.quarantined) AS received,sum(l.quarantined) AS quarantined,
          sum(l.lost) AS lost,sum(l.quantity-l.accepted-l.quarantined-l.lost) AS outstanding
        FROM public.transfer_lots l WHERE (l.organization_id,l.item_id)=(i.organization_id,i.id)
      ) progress ON true WHERE (i.organization_id,i.transfer_id)=(t.organization_id,t.id)),
    'lots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'itemId',l.item_id,'sourceBatchId',l.source_batch_id,'batchCode',l.batch_code,
      'expiresOn',l.expires_on,'quantity',l.quantity::text,'accepted',l.accepted::text,'quarantined',l.quarantined::text,
      'lost',l.lost::text,'outstanding',(l.quantity-l.accepted-l.quarantined-l.lost)::text)
      || CASE WHEN owner THEN jsonb_build_object('unitCost',trim_scale(l.unit_cost)::text,'currency',l.currency,'expiryTimezone',l.expiry_timezone)
        ELSE '{}'::jsonb END ORDER BY l.id),'[]'::jsonb) FROM public.transfer_lots l WHERE (l.organization_id,l.transfer_id)=(t.organization_id,t.id)),
    'losses',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'lotId',l.lot_id,'reference',l.reference,'quantity',l.quantity::text,'status',l.status,
      'canDecide',l.status='requested' AND loss_grant IS NOT NULL AND p_actor NOT IN (t.requester,l.requested_by))
      || CASE WHEN owner OR can_receive OR loss_grant IS NOT NULL THEN jsonb_build_object('reason',l.reason,'evidence',l.evidence) ELSE '{}'::jsonb END
      ORDER BY l.created_at,l.id),'[]'::jsonb) FROM public.transfer_losses l WHERE (l.organization_id,l.transfer_id)=(t.organization_id,t.id)),
    'actions',to_jsonb(array_remove(ARRAY[
      CASE WHEN t.status='requested' AND approver IS NOT NULL AND p_actor<>t.requester THEN 'approve' END,
      CASE WHEN t.status='requested' AND approver IS NOT NULL AND p_actor<>t.requester THEN 'reject' END,
      CASE WHEN t.status IN ('requested','reserved') AND can_pair THEN 'cancel' END,
      CASE WHEN t.status='reserved' AND can_pair AND (NOT stock_ok OR live_approval IS DISTINCT FROM t.grant_id) THEN 'recover' END,
      CASE WHEN t.status='reserved' AND stock_ok AND live_approval=t.grant_id
        AND public.f07_allowed(t.organization_id,p_actor,'transfer:dispatch',ARRAY[t.source_warehouse_id]) THEN 'dispatch' END,
      CASE WHEN t.status IN ('in_transit','partially_received') AND can_receive THEN 'receipts' END,
      CASE WHEN t.status IN ('in_transit','partially_received') AND can_receive THEN 'request-loss' END,
      CASE WHEN t.status IN ('received','reconciled') AND can_close AND NOT EXISTS (SELECT FROM public.transfer_losses l
        WHERE (l.organization_id,l.transfer_id,l.status)=(t.organization_id,t.id,'requested')) THEN 'close' END
    ],NULL)));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_read(p_org uuid,p_session text,p_view text,p_id uuid,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  cursor_id uuid := (p_filter->>'after')::uuid;
  t public.stock_transfers;
  result jsonb;
BEGIN
  IF p_view='list' THEN
    IF NOT public.f09_has(p_org,actor,'transfer:read') THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    SELECT coalesce(jsonb_agg(public.f11_projection(page.doc,actor,false) ORDER BY page.id),'[]'::jsonb) INTO result
    FROM (SELECT moves AS doc,moves.id FROM public.stock_transfers moves WHERE moves.organization_id=p_org
      AND (cursor_id IS NULL OR moves.id>cursor_id) AND public.f11_can_read(moves,actor)
      AND (p_filter->>'sourceWarehouseId' IS NULL OR moves.source_warehouse_id=(p_filter->>'sourceWarehouseId')::uuid)
      AND (p_filter->>'destinationWarehouseId' IS NULL OR moves.destination_warehouse_id=(p_filter->>'destinationWarehouseId')::uuid)
      AND (p_filter->>'status' IS NULL OR moves.status=p_filter->>'status')
      AND (p_filter->>'from' IS NULL OR moves.created_at>=(p_filter->>'from')::date::timestamp AT TIME ZONE 'UTC')
      AND (p_filter->>'through' IS NULL OR moves.created_at<((p_filter->>'through')::date+1)::timestamp AT TIME ZONE 'UTC')
      ORDER BY moves.id LIMIT 51) page;
  ELSIF p_view='grants' THEN
    IF NOT EXISTS (SELECT FROM public.organizations WHERE id=p_org AND owner_membership_id=actor) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.id,'sourceWarehouseId',g.source_warehouse_id,'destinationWarehouseId',g.destination_warehouse_id,
      'membershipId',g.member_id,'action',g.action,'maximum',trim_scale(g.maximum)::text,'currency',g.currency) ORDER BY g.id),'[]'::jsonb) INTO result
    FROM (SELECT * FROM public.transfer_grants WHERE organization_id=p_org AND active AND (cursor_id IS NULL OR id>cursor_id) ORDER BY id LIMIT 51) g;
  ELSE
    SELECT * INTO t FROM public.stock_transfers WHERE (organization_id,id)=(p_org,p_id);
    IF NOT FOUND OR public.f11_can_read(t,actor) IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF p_view='detail' THEN RETURN public.f11_projection(t,actor,true); END IF;
    IF p_view='timeline' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'version',e.version,'occurredAt',e.occurred_at)
        ORDER BY e.version),'[]'::jsonb) INTO result FROM public.transfer_events e WHERE (e.organization_id,e.transfer_id)=(p_org,p_id);
      RETURN result;
    END IF;
    IF p_view<>'receipts' THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'reference',r.reference,'receivedAt',r.received_at,'items',(
      SELECT jsonb_agg(jsonb_build_object('id',i.id,'lotId',i.lot_id,'accepted',i.accepted::text,'quarantined',i.quarantined::text,
        'acceptedLotId',i.accepted_lot_id,'heldLotId',i.held_lot_id) ORDER BY i.id) FROM public.transfer_receipt_items i
      WHERE (i.organization_id,i.receipt_id)=(r.organization_id,r.id))) ORDER BY r.id),'[]'::jsonb) INTO result
    FROM (SELECT * FROM public.transfer_receipts WHERE (organization_id,transfer_id)=(p_org,p_id) AND (cursor_id IS NULL OR id>cursor_id)
      ORDER BY id LIMIT 51) r;
  END IF;
  RETURN jsonb_build_object('items',result-50,'nextCursor',CASE WHEN jsonb_array_length(result)=51 THEN result->49->>'id' END);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f11_archive_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE blocked boolean := false;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'warehouses' THEN
      IF OLD.status='active' AND NEW.status='archived' THEN
        SELECT EXISTS (SELECT FROM public.stock_transfers t WHERE t.organization_id=OLD.organization_id
          AND OLD.id IN (t.source_warehouse_id,t.destination_warehouse_id) AND t.status NOT IN ('rejected','cancelled','closed')) INTO blocked;
      END IF;
    WHEN 'products' THEN
      SELECT EXISTS (SELECT FROM public.stock_transfer_items i JOIN public.product_variants v
        ON (v.organization_id,v.id)=(i.organization_id,i.variant_id) JOIN public.stock_transfers t
        ON (t.organization_id,t.id)=(i.organization_id,i.transfer_id) WHERE (v.organization_id,v.product_id)=(OLD.organization_id,OLD.id)
        AND ((OLD.batch_tracking,OLD.expiry_tracking) IS DISTINCT FROM (NEW.batch_tracking,NEW.expiry_tracking)
          OR (NOT OLD.archived AND NEW.archived AND t.status NOT IN ('rejected','cancelled','closed')))) INTO blocked;
    WHEN 'product_variants' THEN
      SELECT EXISTS (SELECT FROM public.stock_transfer_items i JOIN public.stock_transfers t
        ON (t.organization_id,t.id)=(i.organization_id,i.transfer_id) WHERE (i.organization_id,i.variant_id)=(OLD.organization_id,OLD.id)
        AND ((OLD.unit_id,OLD.base_per_unit,OLD.base_per_pack,OLD.pack_multiple) IS DISTINCT FROM (NEW.unit_id,NEW.base_per_unit,NEW.base_per_pack,NEW.pack_multiple)
          OR (NOT OLD.archived AND NEW.archived AND t.status NOT IN ('rejected','cancelled','closed')))) INTO blocked;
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
    WHERE n.nspname='public' AND starts_with(proname,'f11_') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine.signature);
    IF routine.proname IN ('f11_create','f11_read','f11_work','f11_delegate') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,runtime);
    ELSIF routine.proname='f11_archive_guard' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,session_user);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f11_warehouse_archive BEFORE UPDATE OF status ON public.warehouses FOR EACH ROW EXECUTE FUNCTION public.f11_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f11_product_archive BEFORE UPDATE OF archived,batch_tracking,expiry_tracking ON public.products FOR EACH ROW EXECUTE FUNCTION public.f11_archive_guard();
--> statement-breakpoint
CREATE TRIGGER f11_variant_archive BEFORE UPDATE OF archived,unit_id,base_per_unit,base_per_pack,pack_multiple ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.f11_archive_guard();
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f11_archive_guard() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
