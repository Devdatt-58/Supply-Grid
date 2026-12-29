CREATE TABLE "demand_datasets" (
	"organization_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"asset_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"source" text NOT NULL,
	"sha256" text NOT NULL,
	"synthetic" text NOT NULL,
	"rows" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "demand_dataset_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "demand_dataset_content" CHECK (length("demand_datasets"."source") BETWEEN 1 AND 120 AND "demand_datasets"."sha256" ~ '^[a-f0-9]{64}$'
    AND "demand_datasets"."synthetic" IN ('real','synthetic') AND jsonb_typeof("demand_datasets"."rows")='array' AND jsonb_array_length("demand_datasets"."rows") BETWEEN 1 AND 3000)
);
--> statement-breakpoint
CREATE TABLE "demand_forecasts" (
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"day" date NOT NULL,
	"expected" numeric NOT NULL,
	"lower" numeric,
	"upper" numeric,
	CONSTRAINT "demand_forecast_key" PRIMARY KEY("organization_id","run_id","day"),
	CONSTRAINT "demand_forecast_bounds" CHECK ("demand_forecasts"."expected">=0 AND (("demand_forecasts"."lower" IS NULL AND "demand_forecasts"."upper" IS NULL)
    OR ("demand_forecasts"."lower">=0 AND "demand_forecasts"."lower" IS NOT NULL AND "demand_forecasts"."upper" IS NOT NULL AND "demand_forecasts"."lower"<="demand_forecasts"."expected" AND "demand_forecasts"."upper">="demand_forecasts"."expected")))
);
--> statement-breakpoint
CREATE TABLE "forecast_evaluations" (
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"model" text NOT NULL,
	"evaluation" jsonb NOT NULL,
	CONSTRAINT "forecast_evaluation_key" PRIMARY KEY("organization_id","run_id","model"),
	CONSTRAINT "forecast_evaluation_content" CHECK (jsonb_typeof("forecast_evaluations"."evaluation")='object')
);
--> statement-breakpoint
CREATE TABLE "forecast_runs" (
	"organization_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"horizon" integer NOT NULL,
	"training_end" date NOT NULL,
	"training_start" date,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"model" text,
	"quality" jsonb NOT NULL,
	"inputs" jsonb NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "forecast_run_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "forecast_run_scope_id" UNIQUE("organization_id","warehouse_id","variant_id","id"),
	CONSTRAINT "forecast_run_content" CHECK ("forecast_runs"."horizon" IN (7,14,30) AND "forecast_runs"."version">0 AND "forecast_runs"."status" IN ('succeeded','insufficient')
    AND ("forecast_runs"."status"='succeeded')=("forecast_runs"."model" IS NOT NULL) AND "forecast_runs"."training_start"<="forecast_runs"."training_end"
    AND jsonb_typeof("forecast_runs"."quality")='object' AND jsonb_typeof("forecast_runs"."inputs")='array')
);
--> statement-breakpoint
CREATE TABLE "imported_demand" (
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"day" date NOT NULL,
	"source_kind" text NOT NULL,
	"dataset_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	CONSTRAINT "imported_demand_key" PRIMARY KEY("organization_id","warehouse_id","variant_id","day","source_kind"),
	CONSTRAINT "imported_demand_content" CHECK ("imported_demand"."source_kind" IN ('real','synthetic') AND scale("imported_demand"."quantity")=0
    AND "imported_demand"."quantity" BETWEEN 0 AND 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "demand_datasets" ADD CONSTRAINT "demand_datasets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_datasets" ADD CONSTRAINT "demand_dataset_job_fk" FOREIGN KEY ("organization_id","id") REFERENCES "public"."job_execution_records"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_datasets" ADD CONSTRAINT "demand_dataset_file_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."file_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_datasets" ADD CONSTRAINT "demand_dataset_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_forecasts" ADD CONSTRAINT "demand_forecasts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "demand_forecasts" ADD CONSTRAINT "demand_forecast_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."forecast_runs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_evaluations" ADD CONSTRAINT "forecast_evaluations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_evaluations" ADD CONSTRAINT "forecast_evaluation_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."forecast_runs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_run_job_fk" FOREIGN KEY ("organization_id","id") REFERENCES "public"."job_execution_records"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_run_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forecast_runs" ADD CONSTRAINT "forecast_run_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_demand" ADD CONSTRAINT "imported_demand_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_demand" ADD CONSTRAINT "imported_demand_dataset_fk" FOREIGN KEY ("organization_id","dataset_id") REFERENCES "public"."demand_datasets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_demand" ADD CONSTRAINT "imported_demand_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_demand" ADD CONSTRAINT "imported_demand_warehouse_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forecast_run_scope_time" ON "forecast_runs" USING btree ("organization_id","warehouse_id","variant_id","horizon","training_end","completed_at");
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['demand_datasets','imported_demand','forecast_runs','demand_forecasts','forecast_evaluations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f14_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid) WITH CHECK
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,current_user);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_catalog(p_org uuid,p_warehouse uuid,p_variant uuid,p_skus text[])
RETURNS TABLE(warehouse_id uuid,variant_id uuid,sku text,today date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT w.id,v.id,v.sku,(statement_timestamp() AT TIME ZONE w.timezone)::date
  FROM public.warehouses w JOIN public.product_variants v ON v.organization_id=w.organization_id
  JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
  WHERE (w.organization_id,w.status)=(p_org,'active') AND NOT p.archived AND NOT v.archived
    AND (p_warehouse IS NULL OR w.id=p_warehouse) AND (p_variant IS NULL OR v.id=p_variant)
    AND (p_skus IS NULL OR v.sku=ANY(p_skus))
$$;
--> statement-breakpoint
CREATE FUNCTION public.f14_location_day(p_org uuid,p_warehouse uuid,p_system boolean) RETURNS date
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE today date;
BEGIN
  IF p_system THEN
    PERFORM id FROM public.organizations WHERE id=p_org AND status='active' FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  SELECT (statement_timestamp() AT TIME ZONE timezone)::date INTO today FROM public.warehouses
    WHERE (organization_id,id,status)=(p_org,p_warehouse,'active');
  RETURN today;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_sales_observations(p_org uuid,p_warehouse uuid,p_variant uuid,p_end date)
RETURNS TABLE(day date,ordered numeric,fulfilled numeric,unmet numeric,returned numeric,provenance jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT business_date,
    coalesce(sum(quantity) FILTER (WHERE kind='ordered'),0),
    coalesce(sum(quantity) FILTER (WHERE kind='fulfilled'),0),
    coalesce(sum(quantity) FILTER (WHERE kind='known_unmet'),0),
    coalesce(sum(quantity) FILTER (WHERE kind='returned'),0),
    jsonb_agg(jsonb_build_object('operationId',operation_id,'itemId',sale_item_id,'kind',kind,'quantity',quantity::text)
      ORDER BY operation_id,sale_item_id,kind)
  FROM public.demand_history WHERE (organization_id,warehouse_id,variant_id)=(p_org,p_warehouse,p_variant)
    AND business_date BETWEEN p_end-364 AND p_end
  GROUP BY business_date
$$;
--> statement-breakpoint
CREATE FUNCTION public.f14_authorize(p_org uuid,p_session text,p_warehouse uuid,p_type text,p_write boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; permission text;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,p_write);
  permission:=CASE WHEN p_type='recommendation.run' THEN 'recommendation:read' ELSE 'forecast:read' END;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF actor IS NULL OR NOT EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(p_org,p_warehouse,'active'))
    OR NOT public.f07_allowed(p_org,actor,permission,ARRAY[p_warehouse])
    OR (p_type IN ('demand.preview','demand.import') AND NOT EXISTS (
      SELECT FROM public.f12_live_grants(p_org,actor) WHERE permission_key='product:import'))
  THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  RETURN actor;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_history(p_org uuid,p_warehouse uuid,p_variant uuid,p_end date,p_provenance boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  WITH observations AS MATERIALIZED (
    SELECT * FROM public.f14_sales_observations(p_org,p_warehouse,p_variant,p_end)
  ), imports AS MATERIALIZED (
    SELECT DISTINCT ON (day) day,quantity,source_kind,dataset_id
    FROM public.imported_demand WHERE (organization_id,warehouse_id,variant_id)=(p_org,p_warehouse,p_variant)
      AND day BETWEEN p_end-364 AND p_end ORDER BY day,source_kind
  ), beginning AS (
    SELECT least((SELECT min(day) FROM observations),(SELECT min(day) FROM imports)) AS day
  ), buckets AS (
    SELECT (beginning.day+n.value)::date AS day FROM beginning CROSS JOIN LATERAL generate_series(0,p_end-beginning.day) n(value)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('date',b.day,
    'ordered',coalesce(o.ordered,0)::text,'fulfilled',coalesce(o.fulfilled,0)::text,
    'knownUnmet',coalesce(o.unmet,0)::text,'returned',coalesce(o.returned,0)::text,
    'censored',coalesce(o.unmet>0,false),
    'demand',CASE WHEN o.ordered>0 OR o.unmet>0 THEN nullif(o.ordered,0)::text
      WHEN i.day IS NOT NULL THEN i.quantity::text END,
    'source',CASE WHEN o.ordered>0 OR o.unmet>0 THEN 'operational' WHEN i.source_kind='real' THEN 'imported'
      WHEN i.source_kind='synthetic' THEN 'synthetic' ELSE 'missing' END,
    'datasetId',CASE WHEN coalesce(o.ordered,0)=0 AND coalesce(o.unmet,0)=0 THEN i.dataset_id END
    ) || CASE WHEN p_provenance THEN jsonb_build_object('provenance',coalesce(o.provenance,'[]'::jsonb))
      ELSE '{}'::jsonb END ORDER BY b.day),'[]'::jsonb)
  FROM buckets b LEFT JOIN observations o USING (day) LEFT JOIN imports i USING (day)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f14_submit(p_org uuid,p_session text,p_type text,p_key text,p_request text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; location uuid; variant uuid; preview public.demand_datasets; job public.job_execution_records; operation text;
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('forecast.run','demand.preview','demand.import','recommendation.run')
    OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$' OR p_request IS NULL
    OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>4096
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_type='demand.import' THEN
    SELECT * INTO preview FROM public.demand_datasets WHERE (organization_id,id)=(p_org,(p_payload->>'previewJobId')::uuid);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    location:=preview.warehouse_id;
  ELSE
    location:=(p_payload->>'warehouseId')::uuid;
  END IF;
  actor:=public.f14_authorize(p_org,p_session,location,p_type,true);
  p_payload:=p_payload||jsonb_build_object('warehouseId',location);
  IF p_type='demand.import' AND NOT EXISTS (SELECT FROM public.job_execution_records
    WHERE (organization_id,id,actor_id,state)=(p_org,preview.id,actor,'succeeded'))
  THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF p_type='demand.preview' THEN
    PERFORM public.f12_file_access(p_org,p_session,(p_payload->>'fileId')::uuid,'preview');
  END IF;
  IF p_type IN ('forecast.run','recommendation.run') THEN
    variant:=(p_payload->>'variantId')::uuid;
    IF variant IS NULL OR NOT EXISTS (SELECT FROM public.f14_catalog(p_org,location,variant,NULL)) OR
      (p_type='forecast.run' AND coalesce((p_payload->>'horizon')::int,0) NOT IN (7,14,30))
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  END IF;
  operation:=actor::text||'/'||p_key;
  SELECT * INTO job FROM public.job_execution_records WHERE (organization_id,type,operation_key)=(p_org,p_type,operation);
  IF FOUND THEN
    IF job.payload IS DISTINCT FROM p_payload THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    RETURN public.f12_job_projection(job);
  END IF;
  IF p_type IN ('forecast.run','recommendation.run') AND EXISTS (SELECT FROM public.job_execution_records
    WHERE (organization_id,type)=(p_org,p_type) AND state IN ('pending','running')
      AND payload @> p_payload) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF (SELECT count(*) FROM (SELECT FROM public.job_execution_records
    WHERE organization_id=p_org AND type IN ('forecast.run','demand.preview','demand.import','recommendation.run')
      AND actor_id IS NOT NULL AND state IN ('pending','running') LIMIT 12) active)>=12
  THEN RAISE EXCEPTION USING ERRCODE='SG429'; END IF;
  INSERT INTO public.job_execution_records(organization_id,actor_id,actor_session,type,operation_key,request_id,payload)
  VALUES(p_org,actor,p_session,p_type,operation,p_request,p_payload) RETURNING * INTO job;
  RETURN public.f12_job_projection(job);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_worker_job(p_id uuid,p_token uuid,p_type text) RETURNS public.job_execution_records
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records;
BEGIN
  SELECT * INTO job FROM public.job_execution_records WHERE (id,execution_token,type,payload_version)=(p_id,p_token,p_type,1)
    AND state='running' AND execution_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF job.actor_id IS NOT NULL THEN
    IF public.f14_authorize(job.organization_id,job.actor_session,(job.payload->>'warehouseId')::uuid,p_type,true)
      IS DISTINCT FROM job.actor_id THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  ELSE
    IF p_type NOT IN ('forecast.run','recommendation.run') OR
      public.f14_location_day(job.organization_id,(job.payload->>'warehouseId')::uuid,true) IS NULL
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
    PERFORM set_config('app.organization_id',job.organization_id::text,true);
  END IF;
  IF NOT public.f12_job_lock(p_id,p_token) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN job;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_import_asset(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'demand.preview');
BEGIN
  RETURN public.f12_file_access(job.organization_id,job.actor_session,(job.payload->>'fileId')::uuid,'preview');
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_stage_demand(p_job uuid,p_token uuid,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'demand.preview');
  location uuid:=(job.payload->>'warehouseId')::uuid; asset jsonb; today date; mapped jsonb; issues jsonb;
  label text:=CASE WHEN (job.payload->>'synthetic')::boolean THEN 'synthetic' ELSE 'real' END;
BEGIN
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 3000
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  asset:=public.f12_file_access(job.organization_id,job.actor_session,(job.payload->>'fileId')::uuid,'preview');
  today:=public.f14_location_day(job.organization_id,location,false);
  IF today IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  WITH input AS (
    SELECT x.*,count(*) OVER (PARTITION BY x.sku,x.day) AS copies
    FROM jsonb_to_recordset(p_rows) x(row integer,sku text,day date,quantity numeric)
  ), catalog AS MATERIALIZED (
    SELECT c.variant_id,c.sku FROM public.f14_catalog(job.organization_id,location,NULL,ARRAY(SELECT DISTINCT sku FROM input)) c
  ), checked AS MATERIALIZED (
    SELECT i.*,v.variant_id,
      CASE WHEN v.variant_id IS NULL THEN 'Unknown or inactive SKU'
        WHEN i.day IS NULL OR i.day>=today OR i.day<today-3650 THEN 'Use a closed warehouse business date in the last ten years'
        WHEN i.quantity IS NULL OR scale(i.quantity)<>0 OR i.quantity NOT BETWEEN 0 AND 9007199254740991 THEN 'Use a nonnegative integer base quantity'
        WHEN i.copies>1 THEN 'Duplicate SKU and business date'
        WHEN d.dataset_id IS NOT NULL AND d.quantity<>i.quantity THEN 'Conflicting previously imported quantity' END AS issue
    FROM input i LEFT JOIN catalog v USING (sku)
    LEFT JOIN public.imported_demand d ON (d.organization_id,d.warehouse_id,d.variant_id,d.day,d.source_kind)
      =(job.organization_id,location,v.variant_id,i.day,label)
  )
  SELECT jsonb_agg(jsonb_build_object('variantId',variant_id,'day',day,'quantity',quantity::text) ORDER BY row),
    (SELECT jsonb_agg(jsonb_build_object('row',bad.row,'message',bad.issue))
      FROM (SELECT row,issue FROM checked WHERE issue IS NOT NULL ORDER BY row LIMIT 40) bad)
  INTO mapped,issues FROM checked;
  IF issues IS NOT NULL THEN RETURN jsonb_build_object('ready',false,'issues',issues); END IF;
  INSERT INTO public.demand_datasets(organization_id,id,asset_id,warehouse_id,source,sha256,synthetic,rows)
  VALUES(job.organization_id,p_job,(asset->>'id')::uuid,location,job.payload->>'source',asset->>'sha256',label,mapped);
  RETURN jsonb_build_object('ready',true,'records',jsonb_array_length(mapped));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_confirm_demand(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'demand.import');
  dataset public.demand_datasets; inserted integer;
BEGIN
  SELECT d.* INTO STRICT dataset FROM public.demand_datasets d JOIN public.job_execution_records j
    ON (j.organization_id,j.id)=(d.organization_id,d.id)
    WHERE (d.organization_id,d.id,j.actor_id,j.state)=(job.organization_id,(job.payload->>'previewJobId')::uuid,job.actor_id,'succeeded');
  IF EXISTS (SELECT FROM jsonb_to_recordset(dataset.rows) x("variantId" uuid,day date,quantity numeric)
    LEFT JOIN LATERAL public.f14_catalog(job.organization_id,dataset.warehouse_id,x."variantId",NULL) v ON true
    LEFT JOIN public.imported_demand d ON (d.organization_id,d.warehouse_id,d.variant_id,d.day,d.source_kind)
      =(job.organization_id,dataset.warehouse_id,x."variantId",x.day,dataset.synthetic)
    WHERE v.variant_id IS NULL OR d.quantity<>x.quantity)
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.imported_demand(organization_id,warehouse_id,variant_id,day,source_kind,dataset_id,quantity)
  SELECT job.organization_id,dataset.warehouse_id,x."variantId",x.day,dataset.synthetic,dataset.id,x.quantity
    FROM jsonb_to_recordset(dataset.rows) x("variantId" uuid,day date,quantity numeric)
  ON CONFLICT ON CONSTRAINT imported_demand_key DO NOTHING;
  GET DIAGNOSTICS inserted=ROW_COUNT;
  UPDATE public.demand_datasets SET confirmed_at=coalesce(confirmed_at,statement_timestamp()) WHERE id=dataset.id;
  RETURN jsonb_build_object('imported',inserted,'duplicates',jsonb_array_length(dataset.rows)-inserted,'datasetId',dataset.id);
END $$;

--> statement-breakpoint
CREATE FUNCTION public.f14_training(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'forecast.run');
  location uuid:=(job.payload->>'warehouseId')::uuid; variant uuid:=(job.payload->>'variantId')::uuid; today date;
BEGIN
  SELECT c.today INTO today FROM public.f14_catalog(job.organization_id,location,variant,NULL) c;
  IF today IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  RETURN jsonb_build_object('end',today-1,'horizon',(job.payload->>'horizon')::int,
    'history',public.f14_history(job.organization_id,location,variant,today-1,true));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_publish(p_job uuid,p_token uuid,p_input jsonb,p_result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f14_worker_job(p_job,p_token,'forecast.run');
  location uuid:=(job.payload->>'warehouseId')::uuid; variant uuid:=(job.payload->>'variantId')::uuid;
  horizon int:=(job.payload->>'horizon')::int; cutoff date:=(p_input->>'end')::date;
  points jsonb:=p_result->'points'; status text:=p_result->>'status'; today date;
BEGIN
  SELECT c.today INTO today FROM public.f14_catalog(job.organization_id,location,variant,NULL) c;
  IF cutoff IS DISTINCT FROM today-1 THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  IF status='succeeded' AND (SELECT count(DISTINCT x.date) FROM jsonb_to_recordset(points) x(date date)
    WHERE x.date BETWEEN cutoff+1 AND cutoff+horizon)<>horizon THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.forecast_runs(organization_id,id,warehouse_id,variant_id,horizon,training_end,training_start,version,status,model,quality,inputs)
  VALUES(job.organization_id,p_job,location,variant,horizon,cutoff,(p_input#>>'{history,0,date}')::date,1,status,p_result->>'model',
    p_result->'quality',p_input->'history');
  INSERT INTO public.demand_forecasts(organization_id,run_id,day,expected,lower,upper)
  SELECT job.organization_id,p_job,x.date,x.expected,x.lower,x.upper
    FROM jsonb_to_recordset(points) x(date date,expected numeric,lower numeric,upper numeric);
  INSERT INTO public.forecast_evaluations(organization_id,run_id,model,evaluation)
  SELECT job.organization_id,p_job,e->>'model',e FROM jsonb_array_elements(p_result->'evaluations') e;
  RETURN public.f12_job_finish(p_job,p_token,jsonb_build_object('runId',p_job,'status',status),NULL,false);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_read(p_org uuid,p_session text,p_warehouse uuid,p_variant uuid,p_horizon int,p_run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f14_authorize(p_org,p_session,p_warehouse,'forecast.run',false);
  today date; latest public.job_execution_records; selected public.forecast_runs;
  current_history jsonb; state text;
BEGIN
  SELECT c.today INTO today FROM public.f14_catalog(p_org,p_warehouse,p_variant,NULL) c;
  IF today IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO latest FROM public.job_execution_records j WHERE (j.organization_id,j.type)=(p_org,'forecast.run')
    AND j.payload @> jsonb_build_object('warehouseId',p_warehouse,'variantId',p_variant,'horizon',p_horizon)
    ORDER BY j.created_at DESC,j.id DESC LIMIT 1;
  SELECT r.* INTO selected FROM public.forecast_runs r
    JOIN public.job_execution_records j ON (j.organization_id,j.id)=(r.organization_id,r.id)
    WHERE (r.organization_id,r.warehouse_id,r.variant_id,r.horizon)=(p_org,p_warehouse,p_variant,p_horizon)
      AND (p_run IS NULL OR r.id=p_run)
    ORDER BY (r.status='succeeded') DESC,r.training_end DESC,j.created_at DESC,r.id DESC LIMIT 1;
  IF p_run IS NOT NULL AND selected.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  current_history:=public.f14_history(p_org,p_warehouse,p_variant,today-1,true);
  state:=CASE
    WHEN p_run IS NULL AND latest.state IN ('pending','running') THEN 'running'
    WHEN p_run IS NULL AND latest.state='failed' THEN 'failed'
    WHEN p_run IS NULL AND latest.result->>'status'='insufficient' THEN 'insufficient'
    WHEN selected.id IS NULL THEN 'unavailable'
    WHEN selected.status='insufficient' THEN 'insufficient'
    WHEN selected.training_end<today-1 OR selected.inputs<>current_history THEN 'stale'
    ELSE 'fresh' END;
  RETURN jsonb_build_object('state',state,'businessDate',today,'jobId',CASE WHEN latest.actor_id=actor THEN latest.id END,
    'run',CASE WHEN selected.id IS NOT NULL THEN jsonb_build_object(
      'id',selected.id,'trainingStart',selected.training_start,'trainingEnd',selected.training_end,'horizon',selected.horizon,
      'model',selected.model,'version',selected.version,'completedAt',selected.completed_at,'quality',selected.quality) END,
    'history',CASE WHEN p_run IS NOT NULL THEN selected.inputs ELSE current_history END,
    'points',coalesce((SELECT jsonb_agg(jsonb_build_object('date',f.day,'expected',f.expected::text,'lower',f.lower::text,'upper',f.upper::text)
      ORDER BY f.day) FROM public.demand_forecasts f WHERE (f.organization_id,f.run_id)=(p_org,selected.id)),'[]'::jsonb),
    'evaluations',coalesce((SELECT jsonb_agg(e.evaluation ORDER BY e.model) FROM public.forecast_evaluations e
      WHERE (e.organization_id,e.run_id)=(p_org,selected.id)),'[]'::jsonb));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_schedule_org(p_org uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE enqueued integer;
BEGIN
  PERFORM set_config('app.organization_id',p_org::text,true);
  WITH monitored AS (
    SELECT DISTINCT r.warehouse_id,r.variant_id,r.horizon
    FROM public.forecast_runs r WHERE r.organization_id=p_org
  ), candidates AS (
    SELECT r.*,c.today,c.today||'/'||r.warehouse_id||'/'||r.variant_id||'/'||r.horizon AS operation
    FROM monitored r CROSS JOIN LATERAL public.f14_catalog(p_org,r.warehouse_id,r.variant_id,NULL) c
    WHERE NOT EXISTS (SELECT FROM public.job_execution_records j WHERE (j.organization_id,j.type)=(p_org,'forecast.run')
      AND j.payload @> jsonb_build_object('warehouseId',r.warehouse_id,'variantId',r.variant_id,'horizon',r.horizon)
      AND (j.state IN ('pending','running') OR j.created_at>statement_timestamp()-interval '12 hours'))
    ORDER BY c.today,r.warehouse_id,r.variant_id,r.horizon LIMIT 8
  )
  INSERT INTO public.job_execution_records(organization_id,type,operation_key,request_id,payload)
  SELECT p_org,'forecast.run',operation,'forecast-scheduler',
    jsonb_build_object('warehouseId',warehouse_id,'variantId',variant_id,'horizon',horizon) FROM candidates c
  ON CONFLICT ON CONSTRAINT job_execution_operation DO NOTHING;
  GET DIAGNOSTICS enqueued=ROW_COUNT;
  RETURN enqueued;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f14_schedule(p_shard integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE org uuid; total integer:=0;
BEGIN
  IF p_shard IS NULL OR p_shard NOT BETWEEN 0 AND 255 THEN RETURN 0; END IF;
  IF NOT pg_try_advisory_xact_lock(71011401) THEN RETURN 0; END IF;
  FOR org IN SELECT id FROM public.organizations WHERE status='active'
    AND get_byte(uuid_send(id),0)=p_shard ORDER BY id LIMIT 32
  LOOP
    total:=total+public.f14_schedule_org(org);
  END LOOP;
  RETURN total;
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  api text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  worker text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  migrator text:=current_user; proc record;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f14_schedule_org(uuid) TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  UPDATE public.permissions SET active=true WHERE key='forecast:read';
  RESET ROLE;
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  FOR proc IN SELECT p.oid::regprocedure::text AS signature,p.proname FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND starts_with(p.proname,'f14_')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',proc.signature);
    IF proc.proname IN ('f14_authorize','f14_catalog','f14_location_day','f14_sales_observations','f14_schedule') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I',proc.signature,helper);
      EXECUTE format('SET LOCAL ROLE %I',helper);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,migrator);
      IF proc.proname='f14_schedule' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,worker); END IF;
      RESET ROLE;
    ELSIF proc.proname IN ('f14_submit','f14_read') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,api);
    ELSIF proc.proname IN ('f14_import_asset','f14_stage_demand','f14_confirm_demand','f14_training','f14_publish') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,worker);
    END IF;
  END LOOP;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_job_status(p_org uuid,p_session text,p_id uuid,p_after uuid,p_type text)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,false);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  RETURN QUERY SELECT public.f12_job_projection(j) FROM public.job_execution_records j
    WHERE j.organization_id=p_org AND j.actor_id=actor AND (p_id IS NULL OR j.id=p_id)
      AND (p_after IS NULL OR j.id>p_after) AND (p_type IS NULL OR j.type=p_type)
      AND public.f14_can_job(j,actor)
    ORDER BY j.id LIMIT 51;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_job_replay(p_org uuid,p_session text,p_id uuid,p_generation integer,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,true);
  IF actor IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  SELECT * INTO job FROM public.job_execution_records WHERE (organization_id,id,actor_id)=(p_org,p_id,actor) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF NOT public.f14_can_job(job,actor) THEN
    RAISE EXCEPTION USING ERRCODE='SG403';
  END IF;
  IF job.generation=p_generation+1 THEN RETURN public.f12_job_projection(job); END IF;
  IF job.state<>'failed' OR job.generation IS DISTINCT FROM p_generation OR job.generation>=10
    OR job.error NOT IN ('retry_exhausted','resource_unavailable','authority_lost') THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  UPDATE public.job_execution_records SET generation=generation+1,attempts=0,progress=0,state='pending',error=NULL,
    actor_session=p_session,queued_at=NULL,available_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE id=p_id RETURNING * INTO job;
  PERFORM set_config('app.organization_id',p_org::text,true);
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,request_id,after)
    VALUES(p_org,actor,'job.replay','job',p_id,p_request,jsonb_build_object('generation',job.generation));
  RETURN public.f12_job_projection(job);
END $$;

--> statement-breakpoint

CREATE FUNCTION public.f14_can_job(job public.job_execution_records,actor uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE location uuid;
BEGIN
  IF job.type IN ('forecast.run','recommendation.run','demand.preview','demand.import') THEN
    location:=(job.payload->>'warehouseId')::uuid;
    PERFORM set_config('app.organization_id',job.organization_id::text,true);
    RETURN EXISTS (SELECT FROM public.warehouses WHERE (organization_id,id,status)=(job.organization_id,location,'active'))
      AND public.f07_allowed(job.organization_id,actor,
        CASE WHEN job.type='recommendation.run' THEN 'recommendation:read' ELSE 'forecast:read' END,ARRAY[location])
      AND (job.type NOT IN ('demand.preview','demand.import') OR EXISTS (
        SELECT FROM public.f12_live_grants(job.organization_id,actor) WHERE permission_key='product:import'));
  END IF;
  RETURN job.type IN ('catalog.preview','catalog.import','catalog.export') AND EXISTS (
    SELECT FROM public.f12_live_grants(job.organization_id,actor) WHERE permission_key=
      CASE WHEN job.type='catalog.export' THEN 'product:export' ELSE 'product:import' END);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.f14_can_job(public.job_execution_records,uuid) FROM PUBLIC;
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  migrator text:=current_user;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f14_can_job(public.job_execution_records,uuid) OWNER TO %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f14_can_job(public.job_execution_records,uuid) TO %I',migrator);
  RESET ROLE;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
