CREATE TABLE "decision_policies" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "decision_policy_key" PRIMARY KEY("organization_id","warehouse_id","variant_id"),
	CONSTRAINT "decision_policy_fields" CHECK ("decision_policies"."revision">0 AND jsonb_typeof("decision_policies"."data")='object' AND octet_length("decision_policies"."data"::text)<=16384)
);
--> statement-breakpoint
CREATE TABLE "decision_runs" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"forecast_id" uuid,
	"business_date" date NOT NULL,
	"algorithm_version" integer NOT NULL,
	"input_hash" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "decision_run_scope_id" UNIQUE("organization_id","warehouse_id","variant_id","id"),
	CONSTRAINT "decision_run_fields" CHECK ("decision_runs"."algorithm_version">0 AND "decision_runs"."input_hash" ~ '^[a-f0-9]{64}$' AND "decision_runs"."expires_at">"decision_runs"."created_at"
    AND jsonb_typeof("decision_runs"."inputs")='object' AND jsonb_typeof("decision_runs"."summary")='object')
);
--> statement-breakpoint
CREATE TABLE "recommendations" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"priority" integer NOT NULL,
	"source_warehouse_id" uuid,
	"data" jsonb NOT NULL,
	"financial" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "recommendation_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "recommendation_fields" CHECK ("recommendations"."kind" IN ('stockout','replenishment','redistribution','expiry','overstock','supplier-comparison')
    AND "recommendations"."priority" BETWEEN 1 AND 4 AND ("recommendations"."kind"='redistribution')=("recommendations"."source_warehouse_id" IS NOT NULL)
    AND "recommendations"."expires_at">"recommendations"."created_at" AND jsonb_typeof("recommendations"."data")='object'
    AND ("recommendations"."financial" IS NULL OR jsonb_typeof("recommendations"."financial")='object'))
);
--> statement-breakpoint
ALTER TABLE "decision_policies" ADD CONSTRAINT "decision_policies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_policies" ADD CONSTRAINT "decision_policy_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_policies" ADD CONSTRAINT "decision_policy_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_policies" ADD CONSTRAINT "decision_policy_actor_fk" FOREIGN KEY ("organization_id","changed_by") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_runs" ADD CONSTRAINT "decision_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_runs" ADD CONSTRAINT "decision_run_job_fk" FOREIGN KEY ("organization_id","id") REFERENCES "public"."job_execution_records"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_runs" ADD CONSTRAINT "decision_run_forecast_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","forecast_id") REFERENCES "public"."forecast_runs"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_runs" ADD CONSTRAINT "decision_run_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_runs" ADD CONSTRAINT "decision_run_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendation_run_fk" FOREIGN KEY ("organization_id","warehouse_id","variant_id","run_id") REFERENCES "public"."decision_runs"("organization_id","warehouse_id","variant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendation_source_fk" FOREIGN KEY ("organization_id","source_warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decision_run_scope_time" ON "decision_runs" USING btree ("organization_id","warehouse_id","variant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "recommendation_active_kind" ON "recommendations" USING btree ("organization_id","warehouse_id","variant_id","kind") WHERE "recommendations"."superseded_at" IS NULL;--> statement-breakpoint
CREATE INDEX "recommendation_active_allocations" ON "recommendations" USING btree ("organization_id","variant_id","source_warehouse_id","expires_at") WHERE "recommendations"."superseded_at" IS NULL AND "recommendations"."source_warehouse_id" IS NOT NULL;
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['decision_policies','decision_runs','recommendations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f15_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid) WITH CHECK
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,current_user);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_capacity(p_org uuid,p_warehouse uuid,p_variant uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH warehouse AS (
    SELECT capacity_value AS maximum,capacity_dimension AS dimension FROM public.warehouses
      WHERE (organization_id,id)=(p_org,p_warehouse)
      AND capacity_dimension IN ('mass','volume')
  ), commitments AS (
    SELECT variant_id,physical::numeric AS qty FROM public.inventory_balances WHERE (organization_id,warehouse_id)=(p_org,p_warehouse)
      AND physical>0
    UNION ALL
    SELECT i.variant_id,greatest(0,i.ordered-i.accepted)::numeric FROM public.purchase_orders o JOIN public.purchase_order_items i
      ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
      WHERE (o.organization_id,o.warehouse_id)=(p_org,p_warehouse) AND o.status IN ('approved','sent','partially_received','amendment_pending')
        AND i.ordered>i.accepted
    UNION ALL
    SELECT i.variant_id,i.requested::numeric FROM public.stock_transfers o JOIN public.stock_transfer_items i
      ON (o.organization_id,o.id)=(i.organization_id,i.transfer_id)
      WHERE (o.organization_id,o.destination_warehouse_id,o.status)=(p_org,p_warehouse,'reserved')
    UNION ALL
    SELECT t.variant_id,(t.quantity-t.accepted-t.quarantined-t.lost)::numeric FROM public.stock_transfers o JOIN public.transfer_lots t
      ON (o.organization_id,o.id)=(t.organization_id,t.transfer_id)
      WHERE (o.organization_id,o.destination_warehouse_id)=(p_org,p_warehouse) AND o.status IN ('in_transit','partially_received')
        AND t.quantity>t.accepted+t.quarantined+t.lost
  ), totals AS (
    SELECT variant_id,sum(qty) AS qty FROM commitments GROUP BY variant_id
  ), measurable AS (
    SELECT totals.variant_id, CASE WHEN u.dimension=w.dimension THEN totals.qty
      WHEN w.dimension='mass' AND v.weight_mg IS NOT NULL THEN ceil(totals.qty*v.weight_mg/v.base_per_unit) END AS used
    FROM totals CROSS JOIN warehouse w JOIN public.product_variants v ON (v.organization_id,v.id)=(p_org,totals.variant_id)
      JOIN public.units_of_measure u ON (u.organization_id,u.id)=(v.organization_id,v.unit_id)
  ), capacity AS (
    SELECT CASE WHEN EXISTS (SELECT FROM measurable WHERE used IS NULL) THEN NULL
      ELSE greatest(0,w.maximum*1000000-coalesce((SELECT sum(used) FROM measurable),0)) END AS remaining,w.dimension
    FROM warehouse w
  )
  SELECT CASE WHEN c.remaining IS NULL THEN NULL WHEN c.dimension=u.dimension THEN floor(c.remaining)
    WHEN c.dimension='mass' AND v.weight_mg IS NOT NULL THEN floor(c.remaining*v.base_per_unit/v.weight_mg) END
  FROM capacity c CROSS JOIN public.product_variants v JOIN public.units_of_measure u
    ON (u.organization_id,u.id)=(v.organization_id,v.unit_id) WHERE (v.organization_id,v.id)=(p_org,p_variant)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f15_suppliers(p_org uuid,p_warehouse uuid,p_variant uuid,p_policy jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH candidates AS MATERIALIZED (
    SELECT m.*,s.name,(m.active AND s.active) AS eligible
    FROM public.supplier_products m JOIN public.suppliers s ON (s.organization_id,s.id)=(m.organization_id,m.supplier_id)
    WHERE (m.organization_id,m.variant_id)=(p_org,p_variant) ORDER BY s.id LIMIT 51
  ), recent AS MATERIALIZED (
    SELECT o.id,o.supplier_id,o.currency,o.issued_at,o.expected_on,o.revision,i.id AS item_id,i.unit_price,w.timezone
    FROM public.purchase_orders o JOIN public.purchase_order_items i ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
    JOIN public.warehouses w ON (w.organization_id,w.id)=(o.organization_id,o.warehouse_id)
    WHERE (o.organization_id,o.warehouse_id,i.variant_id)=(p_org,p_warehouse,p_variant)
      AND o.supplier_id IN (SELECT supplier_id FROM candidates) AND o.issued_at>=statement_timestamp()-interval '365 days'
      AND o.status<>'cancelled'
  ), receipts AS (
    SELECT r.id,r.supplier_id,min(g.received_at) AS first_received,
      sum(x.original_accepted+x.original_rejected+x.inspection_accepted+x.inspection_rejected)::numeric AS inspected,
      sum(x.original_rejected+x.inspection_rejected)::numeric AS rejected,
      count(*) FILTER (WHERE x.original_accepted+x.original_rejected+x.inspection_accepted+x.inspection_rejected>0) AS inspected_receipts
    FROM recent r JOIN public.goods_receipt_items x ON (x.organization_id,x.item_id)=(p_org,r.item_id)
    JOIN public.goods_receipts g ON (g.organization_id,g.id)=(x.organization_id,x.receipt_id)
    GROUP BY r.id,r.supplier_id
  ), performance AS (
    SELECT r.supplier_id,count(*) AS samples,
      count(*) FILTER (WHERE r.expected_on IS NOT NULL AND r.revision=1) AS promised,
      count(*) FILTER (WHERE r.expected_on IS NOT NULL AND r.revision=1
        AND (x.first_received AT TIME ZONE r.timezone)::date<=r.expected_on) AS on_time,
      sum(greatest(0,(x.first_received AT TIME ZONE r.timezone)::date-(r.issued_at AT TIME ZONE r.timezone)::date)) AS lead_sum,
      sum(x.inspected) AS inspected,sum(x.rejected) AS rejected,sum(x.inspected_receipts) AS quality_receipts
    FROM recent r JOIN receipts x USING (id,supplier_id) GROUP BY r.supplier_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.supplier_id,'mappingId',s.id,'name',s.name,'active',s.eligible,
    'cost',trim_scale(s.unit_price)::text,'currency',s.currency,'minimum',s.minimum::text,'multiple',s.multiple::text,
    'leadDays',s.lead_days,'version',s.version,'shelfLife',(SELECT (term->>'days')::int
      FROM jsonb_array_elements(coalesce(p_policy->'supplierShelfLife','[]'::jsonb)) term WHERE term->>'mappingId'=s.id::text LIMIT 1),
    'lastPrice',(SELECT trim_scale(r.unit_price)::text FROM recent r JOIN receipts x USING (id,supplier_id)
      WHERE r.supplier_id=s.supplier_id AND r.currency=s.currency ORDER BY r.issued_at DESC,r.id DESC LIMIT 1),
    'samples',coalesce(p.samples,0),'promised',coalesce(p.promised,0),'onTime',coalesce(p.on_time,0),'leadSum',coalesce(p.lead_sum,0),
    'inspected',coalesce(p.inspected,0)::text,'rejected',coalesce(p.rejected,0)::text,'qualityReceipts',coalesce(p.quality_receipts,0)
    ) ORDER BY s.supplier_id),'[]'::jsonb)
  FROM candidates s LEFT JOIN performance p USING (supplier_id)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f15_inbound(p_org uuid,p_warehouse uuid,p_variant uuid,p_today date,p_timezone text,
  p_expiry boolean,p_min int,p_policy jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH shipments AS (
    SELECT o.id,i.ordered-i.accepted-i.pending AS qty,o.expected_on AS eta,o.version,'purchase'::text AS kind,
      CASE WHEN o.status NOT IN ('sent','partially_received') OR o.expected_on IS NULL OR o.expected_on=p_today THEN 'unconfirmed'
        WHEN o.expected_on<p_today THEN 'overdue'
        WHEN p_expiry AND coalesce(term.guarantee,0)<greatest(1,p_min) THEN 'unknown-shelf-life' ELSE 'confirmed' END AS state,
      CASE WHEN p_expiry AND term.guarantee IS NOT NULL THEN o.expected_on-p_today+term.guarantee-greatest(1,p_min)+1 END AS good_through
    FROM public.purchase_orders o JOIN public.purchase_order_items i ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
    LEFT JOIN LATERAL (SELECT (j->>'days')::int AS guarantee
      FROM jsonb_array_elements(coalesce(p_policy->'supplierShelfLife','[]'::jsonb)) j WHERE j->>'mappingId'=i.mapping_id::text LIMIT 1) term ON true
    WHERE (o.organization_id,o.warehouse_id,i.variant_id)=(p_org,p_warehouse,p_variant)
      AND o.status IN ('approved','sent','partially_received','amendment_pending') AND i.ordered>i.accepted+i.pending
    UNION ALL
    SELECT l.id,l.quantity-l.accepted-l.quarantined-l.lost,(t.due_at AT TIME ZONE p_timezone)::date,t.version,'transfer',
      CASE WHEN t.due_at<=statement_timestamp() THEN 'overdue'
        WHEN (t.due_at AT TIME ZONE p_timezone)::date=p_today THEN 'unconfirmed'
        WHEN p_expiry AND (l.expires_on IS NULL OR NOT public.f07_eligible(l.expires_on,l.expiry_timezone,p_min,t.due_at,false))
          THEN 'unknown-shelf-life' ELSE 'confirmed' END,
      CASE WHEN l.expires_on IS NOT NULL THEN l.expires_on-(statement_timestamp() AT TIME ZONE l.expiry_timezone)::date-greatest(1,p_min)+1 END
    FROM public.stock_transfers t JOIN public.transfer_lots l ON (t.organization_id,t.id)=(l.organization_id,l.transfer_id)
    WHERE (t.organization_id,t.destination_warehouse_id,l.variant_id)=(p_org,p_warehouse,p_variant)
      AND t.status IN ('in_transit','partially_received') AND l.quantity>l.accepted+l.quarantined+l.lost
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'date',eta,'quantity',qty::text,'state',state,'version',version,
    'usableThrough',good_through) ORDER BY eta,id),'[]'::jsonb)
  FROM (SELECT * FROM shipments ORDER BY eta,id LIMIT 501) x
$$;
--> statement-breakpoint
CREATE FUNCTION public.f15_operational(p_org uuid,p_warehouse uuid,p_variant uuid,p_policy jsonb,p_suppliers boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE site public.warehouses; v public.product_variants; today date; minimum int; denomination text; expiry boolean;
  lots jsonb; commitments numeric; observed numeric; backlog numeric;
BEGIN
  PERFORM set_config('app.organization_id',p_org::text,true);
  SELECT * INTO site FROM public.warehouses WHERE (organization_id,id,status)=(p_org,p_warehouse,'active');
  SELECT * INTO v FROM public.product_variants WHERE (organization_id,id)=(p_org,p_variant) AND NOT archived;
  IF site.id IS NULL OR v.id IS NULL THEN RETURN NULL; END IF;
  SELECT p.expiry_tracking INTO expiry FROM public.products p WHERE (p.organization_id,p.id)=(p_org,v.product_id) AND NOT p.archived;
  IF expiry IS NULL THEN RETURN NULL; END IF;
  SELECT o.currency INTO STRICT denomination FROM public.organizations o WHERE (o.id,o.status)=(p_org,'active');
  today:=(statement_timestamp() AT TIME ZONE site.timezone)::date;
  minimum:=coalesce((SELECT min_shelf_life FROM public.inventory_policies
    WHERE (organization_id,warehouse_id,variant_id)=(p_org,p_warehouse,p_variant)),0);
  SELECT coalesce(jsonb_agg(row.data ORDER BY row.id),'[]'::jsonb) INTO lots FROM (
    SELECT b.id,jsonb_build_object('id',b.id,'available',public.f07_lot_eligible(b,minimum,statement_timestamp())::text,
      'physical',b.physical::text,'unusable',b.unusable::text,'reserved',b.reserved::text,'version',b.version,
      'receivedOn',(b.received_at AT TIME ZONE site.timezone)::date,'expiresOn',c.expires_on,
      'usableDays',CASE WHEN c.expires_on IS NOT NULL THEN c.expires_on-(statement_timestamp() AT TIME ZONE c.expiry_timezone)::date-greatest(1,minimum)+1 END,
      'expired',coalesce(c.expires_on<=(statement_timestamp() AT TIME ZONE c.expiry_timezone)::date,false)) AS data
    FROM public.stock_batches b LEFT JOIN public.stock_batch_codes c
      ON (b.organization_id,b.warehouse_id,b.variant_id,b.batch_code)=(c.organization_id,c.warehouse_id,c.variant_id,c.code)
    WHERE (b.organization_id,b.warehouse_id,b.variant_id)=(p_org,p_warehouse,p_variant) AND b.physical>0
    ORDER BY b.id LIMIT 501
  ) row;
  SELECT coalesce(sum(round(i.unit_price::numeric*(i.ordered-i.accepted)/i.base_per_unit,4)),0) INTO commitments
    FROM public.purchase_orders o JOIN public.purchase_order_items i ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
    WHERE (o.organization_id,o.warehouse_id,o.currency)=(p_org,p_warehouse,denomination)
      AND o.status IN ('approved','sent','partially_received','amendment_pending');
  SELECT coalesce(sum(d.quantity),0) INTO observed FROM public.demand_history d
    WHERE (d.organization_id,d.warehouse_id,d.variant_id,d.business_date,d.kind)=(p_org,p_warehouse,p_variant,today,'ordered');
  SELECT coalesce(sum(i.ordered-i.dispatched),0) INTO backlog FROM public.sales_orders o JOIN public.sales_order_items i
    ON (o.organization_id,o.id)=(i.organization_id,i.order_id)
    WHERE (o.organization_id,o.warehouse_id,i.variant_id,o.status)=(p_org,p_warehouse,p_variant,'needs_reservation')
      AND NOT EXISTS (SELECT FROM public.stock_reservations r WHERE (r.organization_id,r.sales_item_id,r.status)=(p_org,i.id,'active'));
  RETURN jsonb_build_object('site',jsonb_build_object('id',site.id,'today',today,'version',site.version,'minShelfLife',minimum,
    'lots',lots,'inbound',public.f15_inbound(p_org,p_warehouse,p_variant,today,site.timezone,expiry,minimum,p_policy),
    'observedToday',observed::text,'backlog',backlog::text,'capacity',public.f15_capacity(p_org,p_warehouse,p_variant)::text,
    'budgetCommitted',trim_scale(commitments)::text),
    'currency',denomination,'currencyDigits',public.f09_digits(denomination),'variantVersion',v.version,'basePerUnit',v.base_per_unit::text,
    'pack',v.base_per_pack::text,'expiryTracking',expiry,
    'suppliers',CASE WHEN p_suppliers THEN public.f15_suppliers(p_org,p_warehouse,p_variant,p_policy) ELSE '[]'::jsonb END);
END $$;

--> statement-breakpoint
CREATE FUNCTION public.f15_site(p_org uuid,p_warehouse uuid,p_variant uuid,p_operational jsonb,p_policy jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE today date:=(p_operational#>>'{site,today}')::date;
  history jsonb; chosen uuid; points jsonb; observed int; demand numeric;
  dead_days int:=coalesce((p_policy#>>'{thresholds,deadStockDays}')::int,90);
BEGIN
  IF today IS NULL THEN RETURN NULL; END IF;
  history:=public.f14_history(p_org,p_warehouse,p_variant,today-1,true);
  SELECT r.id INTO chosen FROM public.forecast_runs r JOIN public.job_execution_records j
    ON (r.organization_id,r.id)=(j.organization_id,j.id)
    WHERE (r.organization_id,r.warehouse_id,r.variant_id,r.training_end,r.status)=(p_org,p_warehouse,p_variant,today-1,'succeeded')
      AND r.inputs=history
    ORDER BY r.horizon DESC,j.created_at DESC,r.id DESC LIMIT 1;
  SELECT jsonb_agg(jsonb_build_object('date',f.day,'expected',f.expected::text) ORDER BY f.day) INTO points
    FROM public.demand_forecasts f WHERE (f.organization_id,f.run_id)=(p_org,chosen);
  SELECT count(*)::int,coalesce(sum((day->>'demand')::numeric),0) INTO observed,demand FROM jsonb_array_elements(history) day
    WHERE (day->>'date')::date>=today-dead_days AND day->>'source' IN ('operational','imported') AND day->>'demand' IS NOT NULL
      AND (day->>'censored')::boolean IS FALSE;
  RETURN p_operational->'site' || jsonb_build_object('forecast',CASE WHEN chosen IS NOT NULL THEN
    jsonb_build_object('id',chosen,'points',points) END,'safety',p_policy->'safetyStock','reviewDays',coalesce((p_policy->>'reviewDays')::int,7),
    'observedDays',observed,'recordedDemand',demand::text,'thresholds',coalesce(p_policy->'thresholds',
      '{"nearExpiryDays":30,"overstockCoverageDays":60,"slowMovingAgeDays":90,"deadStockDays":90}'::jsonb));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_input(p_org uuid,p_warehouse uuid,p_variant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE policy jsonb; source_policy jsonb; operational jsonb; destination jsonb; source_data jsonb;
  route record; allocations jsonb; sources jsonb:='[]'::jsonb; source_site jsonb;
BEGIN
  SELECT d.data INTO policy FROM public.decision_policies d
    WHERE (d.organization_id,d.warehouse_id,d.variant_id)=(p_org,p_warehouse,p_variant);
  operational:=public.f15_operational(p_org,p_warehouse,p_variant,policy,true);
  destination:=public.f15_site(p_org,p_warehouse,p_variant,operational,policy);
  IF destination IS NULL THEN RETURN NULL; END IF;
  FOR route IN SELECT * FROM jsonb_to_recordset(coalesce(policy->'transferTerms','[]'::jsonb))
    x("sourceWarehouseId" uuid, days int, cost text) ORDER BY x."sourceWarehouseId"
  LOOP
    SELECT d.data INTO source_policy FROM public.decision_policies d
      WHERE (d.organization_id,d.warehouse_id,d.variant_id)=(p_org,route."sourceWarehouseId",p_variant);
    source_data:=public.f15_operational(p_org,route."sourceWarehouseId",p_variant,source_policy,false);
    source_site:=public.f15_site(p_org,route."sourceWarehouseId",p_variant,source_data,source_policy);
    IF source_site IS NULL THEN CONTINUE; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'quantity',x.qty::text) ORDER BY x.id),'[]'::jsonb) INTO allocations
    FROM (SELECT l.id,sum(l.quantity) AS qty FROM public.recommendations r
      CROSS JOIN LATERAL jsonb_to_recordset(r.data#>'{evidence,lots}') l(id uuid,quantity numeric)
      WHERE (r.organization_id,r.variant_id,r.source_warehouse_id)=(p_org,p_variant,route."sourceWarehouseId")
        AND r.warehouse_id<>p_warehouse AND r.superseded_at IS NULL AND r.expires_at>statement_timestamp()
      GROUP BY l.id ORDER BY l.id LIMIT 501) x;
    sources:=sources||jsonb_build_array(source_site||jsonb_build_object('travelDays',route.days,'travelCost',route.cost,'claimedLots',allocations));
  END LOOP;
  RETURN (operational-'site')||jsonb_build_object('destination',destination,'sources',sources,'budget',policy->'budget');
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_policy_scope(p_org uuid,p_location uuid,p_variant uuid,p_policy jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT NOT EXISTS (
    SELECT FROM jsonb_to_recordset(p_policy->'transferTerms') s("sourceWarehouseId" uuid,days int,cost text)
    WHERE s."sourceWarehouseId"=p_location OR s."sourceWarehouseId" IS NULL OR s.days IS NULL OR s.days NOT BETWEEN 1 AND 30
      OR s.cost IS NULL OR s.cost!~'^[0-9]{1,14}([.][0-9]{1,4})?$' OR NOT EXISTS (
        SELECT FROM public.warehouses w WHERE (w.organization_id,w.id,w.status)=(p_org,s."sourceWarehouseId",'active'))
  ) AND NOT EXISTS (
    SELECT FROM jsonb_to_recordset(p_policy->'supplierShelfLife') m("mappingId" uuid,days int)
    WHERE m."mappingId" IS NULL OR m.days IS NULL OR m.days NOT BETWEEN 0 AND 3650 OR NOT EXISTS (
      SELECT FROM public.supplier_products p WHERE (p.organization_id,p.id,p.variant_id)=(p_org,m."mappingId",p_variant))
  ) AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(p_policy->'transferTerms') j GROUP BY j->>'sourceWarehouseId' HAVING count(*)>1
  ) AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(p_policy->'supplierShelfLife') j GROUP BY j->>'mappingId' HAVING count(*)>1
  )
$$;
--> statement-breakpoint
CREATE FUNCTION public.f15_policy(p_org uuid,p_session text,p_warehouse uuid,p_variant uuid,p_policy jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE owner uuid; result int;
BEGIN
  SELECT member_id INTO owner FROM public.f12_live_actor(p_org,p_session,true) WHERE is_owner;
  IF owner IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF jsonb_typeof(p_policy) IS DISTINCT FROM 'object' OR octet_length(p_policy::text)>16384 OR
    jsonb_typeof(p_policy->'safetyStock') IS DISTINCT FROM 'string' OR (p_policy->>'safetyStock')!~'^[0-9]{1,30}$'
    OR coalesce((p_policy->>'reviewDays')::int,0) NOT BETWEEN 1 AND 30
    OR ((p_policy->>'budget') IS NOT NULL AND (jsonb_typeof(p_policy->'budget') IS DISTINCT FROM 'string'
      OR (p_policy->>'budget')!~'^[0-9]{1,14}([.][0-9]{1,4})?$'))
    OR (p_policy ? 'thresholds' AND (jsonb_typeof(p_policy->'thresholds') IS DISTINCT FROM 'object'
      OR coalesce((p_policy#>>'{thresholds,nearExpiryDays}')::int,0) NOT BETWEEN 1 AND 90
      OR coalesce((p_policy#>>'{thresholds,overstockCoverageDays}')::int,0) NOT BETWEEN 1 AND 365
      OR coalesce((p_policy#>>'{thresholds,slowMovingAgeDays}')::int,0) NOT BETWEEN 1 AND 365
      OR coalesce((p_policy#>>'{thresholds,deadStockDays}')::int,0) NOT BETWEEN 1 AND 365))
    OR jsonb_typeof(p_policy->'transferTerms') IS DISTINCT FROM 'array' OR jsonb_array_length(p_policy->'transferTerms')>24
    OR jsonb_typeof(p_policy->'supplierShelfLife') IS DISTINCT FROM 'array' OR jsonb_array_length(p_policy->'supplierShelfLife')>50
    OR NOT EXISTS (SELECT FROM public.f14_catalog(p_org,p_warehouse,p_variant,NULL))
    OR NOT public.f15_policy_scope(p_org,p_warehouse,p_variant,p_policy)
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_policy ? 'thresholds' THEN
    p_policy:=jsonb_set(p_policy,'{thresholds}',jsonb_build_object(
      'nearExpiryDays',(p_policy#>>'{thresholds,nearExpiryDays}')::int,
      'overstockCoverageDays',(p_policy#>>'{thresholds,overstockCoverageDays}')::int,
      'slowMovingAgeDays',(p_policy#>>'{thresholds,slowMovingAgeDays}')::int,
      'deadStockDays',(p_policy#>>'{thresholds,deadStockDays}')::int));
  END IF;
  INSERT INTO public.decision_policies AS p(organization_id,warehouse_id,variant_id,changed_by,data)
  VALUES (p_org,p_warehouse,p_variant,owner,p_policy-'warehouseId'-'variantId')
  ON CONFLICT ON CONSTRAINT decision_policy_key DO UPDATE SET data=excluded.data,changed_by=owner,
    changed_at=statement_timestamp(),revision=p.revision+1 RETURNING revision INTO result;
  RETURN jsonb_build_object('revision',result);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_job_input(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'recommendation.run');
BEGIN
  RETURN public.f15_input(job.organization_id,(job.payload->>'warehouseId')::uuid,(job.payload->>'variantId')::uuid);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_notice_scope(p_org uuid,p_recommendation uuid,p_location uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT array_remove(ARRAY[p_location,r.source_warehouse_id],NULL::uuid) FROM public.recommendations r
    WHERE (r.organization_id,r.id,r.warehouse_id)=(p_org,p_recommendation,p_location)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f15_visibility(p_org uuid,p_actor uuid,p_location uuid,p_source uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object(
    'visible',p_source IS NULL OR (EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(p_org,p_source,'active'))
      AND public.f07_allowed(p_org,p_actor,'recommendation:read',ARRAY[p_location,p_source])),
    'money', public.f07_allowed(p_org,p_actor,'purchase:cost:read',array_remove(ARRAY[p_location,p_source],NULL::uuid)),
    'supplier', EXISTS (SELECT FROM public.f12_live_grants(p_org,p_actor) WHERE permission_key='supplier:read'))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f15_publish(p_job uuid,p_token uuid,p_input jsonb,p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'recommendation.run');
  location uuid:=(job.payload->>'warehouseId')::uuid; variant uuid:=(job.payload->>'variantId')::uuid;
  digest text:=encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
  expiration timestamptz:=statement_timestamp()+interval '4 hours';
  candidate jsonb; existing uuid; recommendation uuid; processed int:=0;
BEGIN
  IF p_input IS NULL OR public.f15_input(job.organization_id,location,variant) IS DISTINCT FROM p_input
  THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  SELECT r.id INTO existing FROM public.decision_runs r
    WHERE (r.organization_id,r.warehouse_id,r.variant_id)=(job.organization_id,location,variant)
      AND r.input_hash=digest AND r.expires_at>statement_timestamp()
      AND r.id=(SELECT d.id FROM public.decision_runs d WHERE (d.organization_id,d.warehouse_id,d.variant_id)=
        (job.organization_id,location,variant) ORDER BY d.created_at DESC,d.id DESC LIMIT 1);
  IF existing IS NOT NULL THEN
    RETURN public.f12_job_finish(p_job,p_token,jsonb_build_object('runId',existing,'deduplicated',true),NULL,false);
  END IF;
  IF jsonb_typeof(p_result->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result->'items')>6
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.decision_runs(organization_id,id,warehouse_id,variant_id,forecast_id,business_date,algorithm_version,input_hash,inputs,summary,expires_at)
  VALUES(job.organization_id,p_job,location,variant,(p_input#>>'{destination,forecast,id}')::uuid,(p_input#>>'{destination,today}')::date,
    1,digest,p_input,p_result->'summary',expiration);
  UPDATE public.recommendations r SET superseded_at=statement_timestamp()
    WHERE (r.organization_id,r.warehouse_id,r.variant_id)=(job.organization_id,location,variant) AND r.superseded_at IS NULL;
  FOR candidate IN SELECT * FROM jsonb_array_elements(p_result->'items') LOOP
    INSERT INTO public.recommendations(organization_id,warehouse_id,variant_id,run_id,kind,priority,source_warehouse_id,data,financial,expires_at)
    VALUES (job.organization_id,location,variant,p_job,candidate->>'kind',(candidate->>'priority')::int,
      (candidate->>'sourceWarehouseId')::uuid,candidate-'kind'-'priority'-'financial'-'sourceWarehouseId',
      nullif(candidate->'financial','null'::jsonb),expiration) RETURNING id INTO recommendation;
    processed:=processed+1;
    IF (candidate->>'priority')::int<=2 THEN
      PERFORM public.f13_post_notice(job.organization_id,'recommendation.ready','recommendation',recommendation,location,NULL,
        location||'/'||variant||'/'||(candidate->>'kind')||'/'||(p_input#>>'{destination,today}'));
    END IF;
  END LOOP;
  RETURN public.f12_job_finish(p_job,p_token,jsonb_build_object('runId',p_job,'records',processed),NULL,false);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_read(p_org uuid,p_session text,p_warehouse uuid,p_variant uuid,p_id uuid,p_history boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f14_authorize(p_org,p_session,p_warehouse,'recommendation.run',false);
  latest public.decision_runs; job public.job_execution_records; current_input jsonb; state text; items jsonb;
BEGIN
  IF p_variant IS NULL AND p_id IS NOT NULL THEN
    SELECT r.variant_id INTO p_variant FROM public.recommendations r WHERE (r.organization_id,r.warehouse_id,r.id)=(p_org,p_warehouse,p_id);
  END IF;
  IF p_variant IS NULL OR NOT EXISTS (SELECT FROM public.f14_catalog(p_org,p_warehouse,p_variant,NULL)) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO latest FROM public.decision_runs r WHERE (r.organization_id,r.warehouse_id,r.variant_id)=(p_org,p_warehouse,p_variant)
    ORDER BY r.created_at DESC,r.id DESC LIMIT 1;
  SELECT * INTO job FROM public.job_execution_records j WHERE (j.organization_id,j.type)=(p_org,'recommendation.run')
    AND j.payload @> jsonb_build_object('warehouseId',p_warehouse,'variantId',p_variant) ORDER BY j.created_at DESC,j.id DESC LIMIT 1;
  IF latest.id IS NOT NULL THEN current_input:=public.f15_input(p_org,p_warehouse,p_variant); END IF;
  state:=CASE WHEN job.state IN ('pending','running') THEN 'running' WHEN job.state='failed' THEN 'failed'
    WHEN latest.id IS NULL THEN 'unavailable' WHEN latest.expires_at<=statement_timestamp() OR latest.inputs IS DISTINCT FROM current_input
    THEN 'stale' ELSE 'current' END;
  SELECT coalesce(jsonb_agg(r.data ORDER BY r.priority,r.created_at DESC,r.id),'[]'::jsonb) INTO items FROM (
    SELECT a.id,a.priority,a.created_at,jsonb_build_object('id',a.id,'kind',a.kind,'priority',a.priority,
      'explanation',a.data->'explanation','evidence',CASE WHEN (v.rights->>'money')::boolean THEN a.data->'evidence'
        ELSE (a.data->'evidence')-'alternative' END,'action',a.data->'action','impact',a.data->'impact',
      'assumptions',a.data->'assumptions','dataQuality',jsonb_build_object('forecastAvailable',d.forecast_id IS NOT NULL,
        'algorithmVersion',d.algorithm_version),'financial',CASE WHEN (v.rights->>'money')::boolean AND
        ((v.rights->>'supplier')::boolean OR a.kind='redistribution') THEN a.financial END,
      'sourceWarehouseId',a.source_warehouse_id,'forecastId',d.forecast_id,'createdAt',a.created_at,'expiresAt',a.expires_at,
      'state',CASE WHEN a.superseded_at IS NOT NULL THEN 'superseded' WHEN a.expires_at<=statement_timestamp() OR
        d.inputs IS DISTINCT FROM current_input THEN 'stale' ELSE 'current' END) AS data
    FROM public.recommendations a JOIN public.decision_runs d ON (a.organization_id,a.run_id)=(d.organization_id,d.id)
    CROSS JOIN LATERAL (SELECT public.f15_visibility(p_org,actor,p_warehouse,a.source_warehouse_id) AS rights) v
    WHERE (a.organization_id,a.warehouse_id,a.variant_id)=(p_org,p_warehouse,p_variant)
      AND (p_id IS NULL OR a.id=p_id) AND (p_history OR p_id IS NOT NULL OR a.run_id=latest.id) AND (v.rights->>'visible')::boolean
      AND (a.kind<>'supplier-comparison' OR ((v.rights->>'money')::boolean AND (v.rights->>'supplier')::boolean))
    ORDER BY a.created_at DESC,a.priority,a.id LIMIT 64
  ) r;
  IF p_id IS NOT NULL AND jsonb_array_length(items)=0 THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  RETURN jsonb_build_object('state',state,'computedAt',latest.created_at,'summary',latest.summary,'items',items,
    'jobId',CASE WHEN job.actor_id=actor THEN job.id END);
END $$;

--> statement-breakpoint
CREATE FUNCTION public.f15_schedule_org(p_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE affected int;
BEGIN
  PERFORM set_config('app.organization_id',p_org::text,true);
  WITH scopes AS (
    SELECT DISTINCT r.warehouse_id,r.variant_id FROM public.forecast_runs r WHERE r.organization_id=p_org
    UNION SELECT d.warehouse_id,d.variant_id FROM public.decision_policies d WHERE d.organization_id=p_org
  ), ready AS (
    SELECT s.warehouse_id,s.variant_id FROM scopes s
    CROSS JOIN LATERAL public.f14_catalog(p_org,s.warehouse_id,s.variant_id,NULL) c
    WHERE NOT EXISTS (SELECT FROM public.job_execution_records j WHERE (j.organization_id,j.type)=(p_org,'recommendation.run')
      AND j.payload @> jsonb_build_object('warehouseId',s.warehouse_id,'variantId',s.variant_id)
      AND (j.state IN ('pending','running') OR j.created_at>statement_timestamp()-interval '1 hour'))
    ORDER BY s.warehouse_id,s.variant_id LIMIT 8
  )
  INSERT INTO public.job_execution_records(organization_id,type,operation_key,request_id,payload)
  SELECT p_org,'recommendation.run',floor(extract(epoch FROM statement_timestamp())/3600)||'/'||r.warehouse_id||'/'||r.variant_id,
    'recommendation-scheduler',jsonb_build_object('warehouseId',r.warehouse_id,'variantId',r.variant_id) FROM ready r
  WHERE (SELECT count(*) FROM (SELECT FROM public.job_execution_records WHERE (organization_id,type)=(p_org,'recommendation.run')
    AND state IN ('pending','running') LIMIT 16) active)<16
  ON CONFLICT ON CONSTRAINT job_execution_operation DO NOTHING;
  GET DIAGNOSTICS affected=ROW_COUNT;
  RETURN affected;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f15_schedule(p_shard int) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE workspace uuid; result int:=0;
BEGIN
  IF p_shard IS NULL OR p_shard NOT BETWEEN 0 AND 255 THEN RETURN 0; END IF;
  IF NOT pg_try_advisory_xact_lock(71011501) THEN RETURN 0; END IF;
  FOR workspace IN SELECT id FROM public.organizations WHERE status='active'
    AND get_byte(uuid_send(id),0)=p_shard ORDER BY id LIMIT 32 FOR UPDATE SKIP LOCKED
  LOOP
    result:=result+public.f15_schedule_org(workspace);
  END LOOP;
  RETURN result;
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  api text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  worker text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  migrator text:=current_user; proc record;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f15_schedule_org(uuid),public.f15_notice_scope(uuid,uuid,uuid) TO %I',helper);
  FOR proc IN SELECT p.oid::regprocedure::text AS signature,p.proname FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND starts_with(p.proname,'f15_')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',proc.signature);
    IF proc.proname IN ('f15_capacity','f15_suppliers','f15_inbound','f15_operational','f15_policy_scope','f15_visibility','f15_schedule') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I',proc.signature,helper);
      EXECUTE format('SET LOCAL ROLE %I',helper);
      IF proc.proname IN ('f15_operational','f15_policy_scope','f15_visibility','f15_schedule') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,migrator);
      END IF;
      IF proc.proname='f15_schedule' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,worker); END IF;
      RESET ROLE;
    ELSIF proc.proname IN ('f15_read','f15_policy') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,api);
    ELSIF proc.proname IN ('f15_job_input','f15_publish') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,worker);
    END IF;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END $$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key='recommendation:read';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f13_can_access(org uuid,member uuid,kind text,resource_id uuid,location uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.organizations o JOIN public.memberships m ON m.organization_id=o.id
    WHERE (o.id,m.id,m.status,o.status)=(org,member,'active','active')) THEN RETURN false; END IF;
  PERFORM set_config('app.organization_id',org::text,true);
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(org,location,'active')) THEN RETURN false; END IF;
  IF kind LIKE 'stock.%' THEN RETURN public.f07_allowed(org,member,'inventory:read',ARRAY[location]); END IF;
  IF kind='purchase.approval' THEN RETURN EXISTS (SELECT FROM public.purchase_orders p
    WHERE (p.organization_id,p.id,p.warehouse_id)=(org,resource_id,location) AND p.status='pending_approval'
      AND member NOT IN (p.requester_id,p.creator_id) AND public.f09_grant(org,member,location)>=p.total); END IF;
  IF kind LIKE 'purchase.%' THEN RETURN EXISTS (SELECT FROM public.purchase_orders p
    WHERE (p.organization_id,p.id,p.warehouse_id)=(org,resource_id,location) AND public.f09_can_read(p,member)); END IF;
  IF kind LIKE 'sales.%' THEN RETURN EXISTS (SELECT FROM public.sales_orders s
    WHERE (s.organization_id,s.id,s.warehouse_id)=(org,resource_id,location) AND
      CASE WHEN kind IN ('sales.confirmed','sales.expired') THEN public.f07_allowed(org,member,'sales:fulfill',ARRAY[location])
        ELSE public.f07_allowed(org,member,'sales:read',ARRAY[location]) OR public.f07_allowed(org,member,'sales:dispatch',ARRAY[location]) END); END IF;
  IF kind LIKE 'transfer.%' THEN RETURN EXISTS (SELECT FROM public.stock_transfers t
    WHERE (t.organization_id,t.id)=(org,resource_id) AND location IN (t.source_warehouse_id,t.destination_warehouse_id)
      AND public.f07_allowed(org,member,'transfer:read',ARRAY[location]) AND public.f11_can_read(t,member)); END IF;
  IF kind='recommendation.ready' THEN
    RETURN coalesce(public.f07_allowed(org,member,'recommendation:read',
      public.f15_notice_scope(org,resource_id,location)),false);
  END IF;
  RETURN false;
END $$;
--> statement-breakpoint

RESET ROLE;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
