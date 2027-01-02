CREATE TABLE "recommendation_actions" (
	"organization_id" uuid NOT NULL,
	"recommendation_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"prior_state" text NOT NULL,
	"reason" text NOT NULL,
	"quantity" bigint,
	"snoozed_until" timestamp with time zone,
	"request_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "recommendation_action_version" PRIMARY KEY("organization_id","recommendation_id","version"),
	CONSTRAINT "recommendation_action_fields" CHECK ("recommendation_actions"."version">1 AND "recommendation_actions"."action" IN ('approve','reject','modify','snooze','execute')
    AND "recommendation_actions"."prior_state" IN ('pending','approved','snoozed')
    AND ("recommendation_actions"."action"='modify')=("recommendation_actions"."quantity" IS NOT NULL) AND ("recommendation_actions"."quantity" IS NULL OR "recommendation_actions"."quantity">0)
    AND ("recommendation_actions"."action"='snooze')=("recommendation_actions"."snoozed_until" IS NOT NULL) AND length("recommendation_actions"."reason") BETWEEN 1 AND 400
    AND length("recommendation_actions"."request_id") BETWEEN 1 AND 128)
);
--> statement-breakpoint
CREATE TABLE "recommendation_outcomes" (
	"organization_id" uuid NOT NULL,
	"recommendation_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"purchase_order_id" uuid,
	"transfer_id" uuid,
	"quantity" bigint NOT NULL,
	"linked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "recommendation_outcome_key" PRIMARY KEY("organization_id","recommendation_id"),
	CONSTRAINT "recommendation_outcome_purchase_key" UNIQUE("organization_id","purchase_order_id"),
	CONSTRAINT "recommendation_outcome_transfer_key" UNIQUE("organization_id","transfer_id"),
	CONSTRAINT "recommendation_outcome_fields" CHECK (num_nonnulls("recommendation_outcomes"."purchase_order_id","recommendation_outcomes"."transfer_id")=1 AND "recommendation_outcomes"."quantity">0)
);
--> statement-breakpoint
ALTER TABLE "recommendations" ADD COLUMN "review_state" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "recommendations" ADD COLUMN "review_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "recommendations" ADD COLUMN "quantity_override" bigint;--> statement-breakpoint
ALTER TABLE "recommendations" ADD COLUMN "snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recommendation_actions" ADD CONSTRAINT "recommendation_action_recommendation_fk" FOREIGN KEY ("organization_id","recommendation_id") REFERENCES "public"."recommendations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_actions" ADD CONSTRAINT "recommendation_action_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_outcomes" ADD CONSTRAINT "recommendation_outcome_action_fk" FOREIGN KEY ("organization_id","recommendation_id","version") REFERENCES "public"."recommendation_actions"("organization_id","recommendation_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_outcomes" ADD CONSTRAINT "recommendation_outcome_purchase_fk" FOREIGN KEY ("organization_id","purchase_order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_outcomes" ADD CONSTRAINT "recommendation_outcome_transfer_fk" FOREIGN KEY ("organization_id","transfer_id") REFERENCES "public"."stock_transfers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recommendation_center_listing" ON "recommendations" USING btree ("organization_id","warehouse_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendation_review_fields" CHECK ("recommendations"."review_version" > 0
    AND "recommendations"."review_state" IN ('pending','approved','rejected','snoozed','executed')
    AND ("recommendations"."review_state" = 'snoozed') = ("recommendations"."snoozed_until" IS NOT NULL)
    AND ("recommendations"."snoozed_until" IS NULL OR "recommendations"."snoozed_until" < "recommendations"."expires_at")
    AND ("recommendations"."quantity_override" IS NULL OR ("recommendations"."quantity_override" > 0 AND "recommendations"."kind" IN ('replenishment','redistribution'))));
--> statement-breakpoint
ALTER TABLE public.recommendation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_actions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendation_outcomes FORCE ROW LEVEL SECURITY;
CREATE POLICY f16_tenant ON public.recommendation_actions TO CURRENT_USER
  USING (organization_id=nullif(current_setting('app.organization_id',true),'')::uuid);
CREATE POLICY f16_tenant ON public.recommendation_outcomes TO CURRENT_USER
  USING (organization_id=nullif(current_setting('app.organization_id',true),'')::uuid);
--> statement-breakpoint
CREATE FUNCTION public.f16_current_input(p_org uuid,p_location uuid,p_variant uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f15_input(p_org,p_location,p_variant)
  WHERE p_org=nullif(current_setting('app.organization_id',true),'')::uuid
$$;
--> statement-breakpoint
CREATE FUNCTION public.f16_state(r public.recommendations,p_now timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN r.review_state IN ('executed','rejected') THEN r.review_state
    WHEN r.superseded_at<r.expires_at THEN 'superseded'
    WHEN r.expires_at<=p_now THEN 'expired'
    WHEN r.review_state='snoozed' AND r.snoozed_until<=p_now THEN 'pending'
    ELSE r.review_state END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f16_actor(p_org uuid,p_session text,p_write boolean) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,p_write);
  IF actor IS NULL OR NOT EXISTS (SELECT FROM public.f12_live_grants(p_org,actor) WHERE permission_key='recommendation:read')
  THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  RETURN actor;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f16_visible(r public.recommendations,p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(r.organization_id,r.warehouse_id,'active'))
    AND public.f07_allowed(r.organization_id,p_actor,'recommendation:read',ARRAY[r.warehouse_id])
    AND (rights->>'visible')::boolean
    AND (r.kind<>'supplier-comparison' OR ((rights->>'money')::boolean AND (rights->>'supplier')::boolean))
  FROM public.f15_visibility(r.organization_id,p_actor,r.warehouse_id,r.source_warehouse_id) AS rights
$$;
--> statement-breakpoint
CREATE FUNCTION public.f16_center(p_org uuid,p_session text,p_filter jsonb,p_summary boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f16_actor(p_org,p_session,false);
  location uuid:=(p_filter->>'warehouseId')::uuid;
  cursor_id uuid:=(p_filter->>'after')::uuid;
  page_size int:=least(50,greatest(1,coalesce((p_filter->>'limit')::int,25)));
  needle text:=lower(p_filter->>'search');
  result jsonb;
BEGIN
  IF location IS NOT NULL AND NOT public.f07_allowed(p_org,actor,'recommendation:read',ARRAY[location])
  THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF length(needle)>100 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  WITH matches AS (
    SELECT r.id,r.priority,r.created_at,r.expires_at,r.kind,r.warehouse_id,r.source_warehouse_id,r.variant_id,
      r.data->>'explanation' AS explanation,public.f16_state(r,statement_timestamp()) AS state,
      v.sku,p.name AS product,w.name AS warehouse
    FROM public.recommendations r
    JOIN public.product_variants v ON (v.organization_id,v.id)=(r.organization_id,r.variant_id)
    JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
    JOIN public.warehouses w ON (w.organization_id,w.id)=(r.organization_id,r.warehouse_id)
    WHERE r.organization_id=p_org AND (location IS NULL OR r.warehouse_id=location)
      AND (p_filter->>'kind' IS NULL OR r.kind=p_filter->>'kind')
      AND (p_filter->>'priority' IS NULL OR r.priority=(p_filter->>'priority')::int)
      AND (needle IS NULL OR strpos(lower(v.sku||' '||p.name||' '||r.kind||' '||w.name),needle)>0)
      AND public.f16_visible(r,actor)
  ), filtered AS (
    SELECT * FROM matches WHERE p_filter->>'status' IS NULL OR state=p_filter->>'status'
  ), page AS (
    SELECT f.* FROM filtered f WHERE cursor_id IS NULL OR
      (f.priority,f.created_at,f.id)>(SELECT c.priority,c.created_at,c.id FROM filtered c WHERE c.id=cursor_id)
    ORDER BY priority,created_at,id LIMIT page_size+1
  )
  SELECT CASE WHEN p_summary THEN
    coalesce((SELECT jsonb_object_agg(state,total::text) FROM (SELECT state,count(*) AS total FROM filtered GROUP BY state) counts),'{}'::jsonb)
  ELSE jsonb_build_object('items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'priority',priority,
      'createdAt',created_at,'expiresAt',expires_at,'explanation',explanation,'status',state,'sku',sku,'product',product,
      'warehouse',warehouse,'warehouseId',warehouse_id,'sourceWarehouseId',source_warehouse_id,'variantId',variant_id)
      ORDER BY priority,created_at,id) FROM (SELECT * FROM page ORDER BY priority,created_at,id LIMIT page_size) rows),'[]'::jsonb),
    'nextCursor',CASE WHEN (SELECT count(*) FROM page)>page_size THEN
      (SELECT id FROM page ORDER BY priority,created_at,id OFFSET page_size-1 LIMIT 1) END) END INTO result;
  RETURN result;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f16_outcome(r public.recommendations,p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('kind',CASE WHEN x.purchase_order_id IS NOT NULL THEN 'purchase' ELSE 'transfer' END,
    'id',coalesce(x.purchase_order_id,x.transfer_id),'status',coalesce(po.status,t.status),
    'quantity',x.quantity::text,'linkedAt',x.linked_at,'observedAt',statement_timestamp(),
    'fulfilled',CASE WHEN x.purchase_order_id IS NOT NULL THEN coalesce((SELECT sum(i.accepted) FROM public.purchase_order_items i
      WHERE (i.organization_id,i.order_id,i.variant_id)=(r.organization_id,x.purchase_order_id,r.variant_id)),0)::text
    ELSE coalesce((SELECT sum(i.accepted) FROM public.transfer_lots i
      WHERE (i.organization_id,i.transfer_id,i.variant_id)=(r.organization_id,x.transfer_id,r.variant_id)),0)::text END)
  FROM public.recommendation_outcomes x
  LEFT JOIN public.purchase_orders po ON (po.organization_id,po.id)=(x.organization_id,x.purchase_order_id)
  LEFT JOIN public.stock_transfers t ON (t.organization_id,t.id)=(x.organization_id,x.transfer_id)
  WHERE (x.organization_id,x.recommendation_id)=(r.organization_id,r.id)
    AND CASE WHEN x.purchase_order_id IS NOT NULL THEN public.f07_allowed(r.organization_id,p_actor,'purchase:read',ARRAY[r.warehouse_id])
      ELSE public.f07_allowed(r.organization_id,p_actor,'transfer:read',ARRAY[r.source_warehouse_id,r.warehouse_id]) END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f16_execute_allowed(r public.recommendations,p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce(public.f07_allowed(r.organization_id,p_actor,'recommendation:draft',locations),false)
    AND CASE r.kind WHEN 'replenishment' THEN
      public.f07_allowed(r.organization_id,p_actor,'purchase:create',locations)
      AND public.f07_allowed(r.organization_id,p_actor,'purchase:read',locations)
      AND public.f07_allowed(r.organization_id,p_actor,'purchase:cost:read',locations)
      AND EXISTS (SELECT FROM public.f12_live_grants(r.organization_id,p_actor) WHERE permission_key='supplier:read')
    WHEN 'redistribution' THEN public.f07_allowed(r.organization_id,p_actor,'transfer:create',locations)
      AND public.f07_allowed(r.organization_id,p_actor,'transfer:read',locations)
    ELSE false END
  FROM array_remove(ARRAY[r.warehouse_id,r.source_warehouse_id],NULL::uuid) AS locations
$$;
--> statement-breakpoint
CREATE FUNCTION public.f16_detail(p_org uuid,p_session text,p_id uuid,p_outcome boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f16_actor(p_org,p_session,false);
  r public.recommendations; d public.decision_runs; projection jsonb; history jsonb; action_state text; outcome jsonb;
  can_review boolean; money boolean;
BEGIN
  SELECT * INTO r FROM public.recommendations WHERE (organization_id,id)=(p_org,p_id);
  IF r.id IS NULL OR NOT public.f16_visible(r,actor) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  outcome:=public.f16_outcome(r,actor);
  IF p_outcome THEN RETURN coalesce(outcome,'null'::jsonb); END IF;
  SELECT * INTO STRICT d FROM public.decision_runs WHERE (organization_id,id)=(p_org,r.run_id);
  projection:=public.f15_read(p_org,p_session,r.warehouse_id,r.variant_id,r.id,true)#>'{items,0}';
  can_review:=public.f07_allowed(p_org,actor,'recommendation:approve',array_remove(ARRAY[r.warehouse_id,r.source_warehouse_id],NULL::uuid));
  money:=public.f07_allowed(p_org,actor,'purchase:cost:read',array_remove(ARRAY[r.warehouse_id,r.source_warehouse_id],NULL::uuid));
  action_state:=public.f16_state(r,statement_timestamp());
  SELECT coalesce(jsonb_agg(jsonb_build_object('action',a.action,'version',a.version,'priorStatus',a.prior_state,
    'actorId',a.actor_id,'at',a.created_at,'reason',CASE WHEN a.actor_id=actor OR (can_review AND money) THEN a.reason END,'quantity',a.quantity::text,
    'snoozedUntil',a.snoozed_until) ORDER BY a.version), '[]'::jsonb) INTO history
    FROM (SELECT * FROM public.recommendation_actions WHERE (organization_id,recommendation_id)=(p_org,p_id)
      ORDER BY version DESC LIMIT 100) a;
  RETURN jsonb_build_object('item',projection,'status',action_state,'version',r.review_version,'warehouseId',r.warehouse_id,
    'variantId',r.variant_id,'runId',d.id,'algorithmVersion',d.algorithm_version,'businessDate',d.business_date,
    'quantity',coalesce(r.quantity_override::text,r.data#>>'{action,quantity}'),'snoozedUntil',r.snoozed_until,
    'statusAt',CASE action_state WHEN 'superseded' THEN r.superseded_at WHEN 'expired' THEN r.expires_at END,
    'canReview',can_review,'canExecute',public.f16_execute_allowed(r,actor),'history',history,'outcome',outcome);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f16_create_draft(r public.recommendations,p_session text,p_qty bigint,p_request text) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE d public.decision_runs; snapshot jsonb; supplier jsonb; payload jsonb; result jsonb;
  key text:=gen_random_uuid()::text;
BEGIN
  SELECT * INTO STRICT d FROM public.decision_runs WHERE (organization_id,id)=(r.organization_id,r.run_id);
  snapshot:=public.f16_current_input(r.organization_id,r.warehouse_id,r.variant_id);
  IF d.forecast_id IS NULL OR d.inputs IS DISTINCT FROM snapshot OR d.expires_at<=clock_timestamp()
    OR p_qty<=0 OR (snapshot#>>'{destination,capacity}')::numeric IS NULL
    OR p_qty>(snapshot#>>'{destination,capacity}')::numeric
  THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;

  -- F15 counts approved inbound commitments. Hold competing proposals while a linked draft is awaiting approval.
  IF EXISTS (
    SELECT FROM public.recommendation_outcomes x JOIN public.recommendations prior
      ON (prior.organization_id,prior.id)=(x.organization_id,x.recommendation_id)
    LEFT JOIN public.purchase_orders o ON (o.organization_id,o.id)=(x.organization_id,x.purchase_order_id)
    LEFT JOIN public.stock_transfers t ON (t.organization_id,t.id)=(x.organization_id,x.transfer_id)
    WHERE x.organization_id=r.organization_id AND (o.status IN ('draft','pending_approval') OR t.status='requested')
      AND (prior.warehouse_id=r.warehouse_id OR (prior.source_warehouse_id=r.source_warehouse_id AND prior.variant_id=r.variant_id))
  ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;

  IF r.kind='replenishment' THEN
    SELECT value INTO supplier FROM jsonb_array_elements(snapshot->'suppliers')
      WHERE value->>'id'=r.financial->>'supplierId' AND (value->>'active')::boolean;
    IF supplier IS NULL OR supplier->>'currency' IS DISTINCT FROM snapshot->>'currency'
      OR p_qty<(supplier->>'minimum')::numeric OR mod(p_qty,(r.data#>>'{evidence,packMultiple}')::numeric)<>0
      OR snapshot->>'budget' IS NULL OR round((supplier->>'cost')::numeric*p_qty/(snapshot->>'basePerUnit')::numeric,
        (snapshot->>'currencyDigits')::int)+(snapshot#>>'{destination,budgetCommitted}')::numeric>(snapshot->>'budget')::numeric
    THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    payload:=jsonb_build_object('warehouseId',r.warehouse_id,'supplierId',supplier->>'id',
      'expectedOn',d.business_date+(supplier->>'leadDays')::int+1,'notes','Draft from Action Center',
      'lines',jsonb_build_array(jsonb_build_object('mappingId',supplier->>'mappingId','quantity',p_qty::text,'taxBps',0,'discountBps',0)));
    result:=public.f09_write(r.organization_id,p_session,'create',NULL,payload,key,p_request);
  ELSIF r.kind='redistribution' THEN
    payload:=jsonb_build_object('sourceWarehouseId',r.source_warehouse_id,'destinationWarehouseId',r.warehouse_id,
      'reason','Request from Action Center','lines',jsonb_build_array(jsonb_build_object('variantId',r.variant_id,'quantity',p_qty::text)));
    result:=public.f11_create(r.organization_id,p_session,payload,key,p_request);
  ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  RETURN (result->>'id')::uuid;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f16_command(p_org uuid,p_session text,p_id uuid,p_action text,p_input jsonb,p_request text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f16_actor(p_org,p_session,true);
  r public.recommendations; locations uuid[]; prior text; next_state text;
  expected int:=(p_input->>'version')::int; note text:=nullif(btrim(p_input->>'reason'),'');
  now_at timestamptz; until_at timestamptz; qty bigint; linked_id uuid; outcome jsonb;
  allowed_keys text[]:=ARRAY['version','reason'];
BEGIN
  IF p_action='modify' THEN allowed_keys:=allowed_keys||'quantity'::text;
  ELSIF p_action='snooze' THEN allowed_keys:=allowed_keys||'until'::text;
  END IF;
  IF p_action NOT IN ('approve','reject','modify','snooze','execute') OR expected IS NULL OR expected<1
    OR note IS NULL OR length(note)>400 OR note ~ '[[:cntrl:]]'
    OR jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR p_input-allowed_keys<>'{}'::jsonb
    OR length(p_request) NOT BETWEEN 1 AND 128
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;

  -- Workspace first, recommendation next, then the business command's normal resource locks.
  SELECT * INTO r FROM public.recommendations WHERE (organization_id,id)=(p_org,p_id) FOR UPDATE;
  IF r.id IS NULL OR NOT public.f16_visible(r,actor) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  locations:=array_remove(ARRAY[r.warehouse_id,r.source_warehouse_id],NULL::uuid);
  IF p_action='execute' THEN
    IF r.kind NOT IN ('replenishment','redistribution') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
    IF NOT public.f16_execute_allowed(r,actor) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    IF r.review_state='executed' THEN
      outcome:=public.f16_outcome(r,actor);
      RETURN jsonb_build_object('status','executed','version',r.review_version,'outcome',outcome);
    END IF;
  ELSIF NOT public.f07_allowed(p_org,actor,'recommendation:approve',locations) THEN
    RAISE EXCEPTION USING ERRCODE='SG403';
  END IF;
  now_at:=clock_timestamp();
  prior:=public.f16_state(r,now_at);
  IF r.review_version<>expected OR prior NOT IN ('pending','approved','snoozed')
    OR (p_action='approve' AND prior<>'pending') OR (p_action='execute' AND prior<>'approved')
  THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;

  CASE p_action
    WHEN 'approve' THEN
      IF NOT EXISTS (SELECT FROM public.decision_runs d WHERE (d.organization_id,d.id)=(p_org,r.run_id)
        AND d.inputs=public.f16_current_input(p_org,r.warehouse_id,r.variant_id)) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      next_state:='approved';
    WHEN 'reject' THEN next_state:='rejected';
    WHEN 'modify' THEN
      IF r.kind NOT IN ('replenishment','redistribution') OR p_input->>'quantity' IS NULL
        OR p_input->>'quantity' !~ '^[1-9][0-9]{0,18}$' OR (p_input->>'quantity')::numeric>9223372036854775807
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      qty:=(p_input->>'quantity')::bigint;
      IF qty>(r.data#>>'{action,quantity}')::numeric OR (r.kind='replenishment'
        AND (qty<(r.data#>>'{evidence,minOrder}')::numeric OR mod(qty,(r.data#>>'{evidence,packMultiple}')::numeric)<>0))
      THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      next_state:='pending';
    WHEN 'snooze' THEN
      until_at:=(p_input->>'until')::timestamptz;
      IF until_at IS NULL OR until_at<=now_at OR until_at>=r.expires_at THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      next_state:='snoozed';
    WHEN 'execute' THEN
      PERFORM id FROM public.warehouses WHERE organization_id=p_org AND id=ANY(locations) ORDER BY id FOR SHARE;
      PERFORM id FROM public.product_variants WHERE (organization_id,id)=(p_org,r.variant_id) FOR SHARE;
      IF public.f16_actor(p_org,p_session,true) IS DISTINCT FROM actor OR NOT public.f16_visible(r,actor)
        OR NOT public.f16_execute_allowed(r,actor) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
      qty:=coalesce(r.quantity_override,(r.data#>>'{action,quantity}')::bigint);
      linked_id:=public.f16_create_draft(r,p_session,qty,p_request);
      next_state:='executed';
  END CASE;

  UPDATE public.recommendations SET review_state=next_state,review_version=expected+1,
    quantity_override=CASE WHEN p_action='modify' THEN qty ELSE r.quantity_override END,snoozed_until=until_at
    WHERE (organization_id,id)=(p_org,p_id);
  INSERT INTO public.recommendation_actions(organization_id,recommendation_id,version,actor_id,action,prior_state,
    reason,quantity,snoozed_until,request_id,created_at)
    VALUES(p_org,p_id,expected+1,actor,p_action,prior,note,CASE WHEN p_action='modify' THEN qty END,until_at,p_request,now_at);
  IF p_action='execute' THEN
    INSERT INTO public.recommendation_outcomes(organization_id,recommendation_id,version,purchase_order_id,transfer_id,quantity,linked_at)
    VALUES(p_org,p_id,expected+1,CASE WHEN r.kind='replenishment' THEN linked_id END,
      CASE WHEN r.kind='redistribution' THEN linked_id END,qty,now_at);
    outcome:=public.f16_outcome(r,actor);
  END IF;
  RETURN jsonb_build_object('status',next_state,'version',expected+1,'outcome',outcome);
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  api text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  migrator text:=current_user;
  proc record;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT SELECT ON public.recommendations,public.decision_runs,public.recommendation_actions,public.recommendation_outcomes TO %I',helper);
  EXECUTE format('GRANT INSERT ON public.recommendation_actions,public.recommendation_outcomes TO %I',helper);
  EXECUTE format('GRANT UPDATE (review_state,review_version,quantity_override,snoozed_until) ON public.recommendations TO %I',helper);
  EXECUTE format('ALTER POLICY f15_tenant ON public.recommendations TO %I,%I',migrator,helper);
  EXECUTE format('ALTER POLICY f15_tenant ON public.decision_runs TO %I,%I',migrator,helper);
  EXECUTE format('ALTER POLICY f16_tenant ON public.recommendation_actions TO %I,%I',migrator,helper);
  EXECUTE format('ALTER POLICY f16_tenant ON public.recommendation_outcomes TO %I,%I',migrator,helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f15_read(uuid,text,uuid,uuid,uuid,boolean) TO %I',helper);
  FOR proc IN SELECT p.oid::regprocedure::text AS signature,p.proname FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND starts_with(p.proname,'f16_')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',proc.signature);
    IF proc.proname='f16_current_input' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,helper);
    ELSE
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I',proc.signature,helper);
      IF proc.proname IN ('f16_center','f16_detail','f16_command') THEN
        EXECUTE format('SET LOCAL ROLE %I',helper);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,api);
        RESET ROLE;
      END IF;
    END IF;
  END LOOP;
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
END $$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('recommendation:approve','recommendation:draft');
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
