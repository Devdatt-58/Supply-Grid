CREATE TABLE "event_aggregate_versions" (
	"consumer_name" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"event_id" uuid NOT NULL,
	CONSTRAINT "event_aggregate_versions_pkey" PRIMARY KEY("consumer_name","organization_id","aggregate_type","aggregate_id"),
	CONSTRAINT "event_aggregate_version" CHECK ("event_aggregate_versions"."version">0)
);
--> statement-breakpoint
CREATE TABLE "processed_events" (
	"consumer_name" text NOT NULL,
	"event_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"disposition" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_events_pkey" PRIMARY KEY("consumer_name","event_id"),
	CONSTRAINT "processed_event_contract" CHECK ("processed_events"."consumer_name" ~ '^[a-z]+([.][a-z]+)+$' AND "processed_events"."disposition" IN ('applied','stale'))
);
--> statement-breakpoint
ALTER TABLE "event_aggregate_versions" ADD CONSTRAINT "event_aggregate_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_aggregate_versions" ADD CONSTRAINT "event_aggregate_source_fk" FOREIGN KEY ("organization_id","event_id") REFERENCES "public"."outbox_events"("organization_id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processed_events" ADD CONSTRAINT "processed_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processed_events" ADD CONSTRAINT "processed_event_source_fk" FOREIGN KEY ("organization_id","event_id") REFERENCES "public"."outbox_events"("organization_id","event_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['processed_events','event_aggregate_versions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY event_consumer_definer ON public.%I TO %I USING (true) WITH CHECK (true)',relation,current_user);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_event_read(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('eventId',e.event_id,'eventType',e.event_type,'organizationId',e.organization_id,
    'aggregateType',e.aggregate_type,'aggregateId',e.aggregate_id,'aggregateVersion',e.aggregate_version,
    'version',e.schema_version,'occurredAt',e.occurred_at,'payload',e.payload)
  FROM public.job_execution_records j JOIN public.outbox_events e
    ON (e.organization_id,e.event_id)=(j.organization_id,(j.payload->>'eventId')::uuid)
  WHERE j.id=p_job AND j.execution_token=p_token AND j.execution_until>clock_timestamp()
    AND j.type IN ('event.dispatch','event.audit','event.notice') AND j.actor_id IS NULL AND j.payload_version=1
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_event_routes(p_type text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN p_type IN ('inventory.stock.changed.v1','procurement.purchase.changed.v1','sales.order.changed.v1',
    'sales.return.changed.v1','transfer.changed.v1') THEN ARRAY['event.audit']::text[] ELSE ARRAY[]::text[] END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_event_fanout(p_job uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; source public.outbox_events; routes text[];
BEGIN
  IF NOT public.f12_job_lock(p_job,p_token) THEN RETURN false; END IF;
  SELECT * INTO STRICT job FROM public.job_execution_records WHERE id=p_job AND type='event.dispatch' AND actor_id IS NULL;
  SELECT * INTO STRICT source FROM public.outbox_events WHERE (organization_id,event_id)=(job.organization_id,(job.payload->>'eventId')::uuid);
  IF source.schema_version<>1 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  routes:=public.f12_event_routes(source.event_type);
  IF cardinality(routes)=0 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.job_execution_records(organization_id,type,operation_key,request_id,payload)
    SELECT source.organization_id,type,source.event_id::text,job.request_id,job.payload FROM unnest(routes) type
    ON CONFLICT ON CONSTRAINT job_execution_operation DO NOTHING;
  RETURN public.f12_job_finish(p_job,p_token,jsonb_build_object('consumers',cardinality(routes)),NULL,false);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_event_record(p_consumer text,p_event public.outbox_events) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE disposition text;
BEGIN
  IF EXISTS (SELECT FROM public.processed_events WHERE (consumer_name,event_id)=(p_consumer,p_event.event_id)) THEN
    RETURN 'duplicate';
  END IF;
  INSERT INTO public.event_aggregate_versions AS v(consumer_name,organization_id,aggregate_type,aggregate_id,version,event_id)
    VALUES(p_consumer,p_event.organization_id,p_event.aggregate_type,p_event.aggregate_id,p_event.aggregate_version,p_event.event_id)
    ON CONFLICT ON CONSTRAINT event_aggregate_versions_pkey DO UPDATE SET version=excluded.version,event_id=excluded.event_id
      WHERE v.version<excluded.version;
  disposition:=CASE WHEN FOUND THEN 'applied' ELSE 'stale' END;
  INSERT INTO public.processed_events(consumer_name,event_id,organization_id,disposition)
    VALUES(p_consumer,p_event.event_id,p_event.organization_id,disposition) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  RETURN disposition;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_event_observe(p_job uuid,p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; source public.outbox_events; outcome text;
BEGIN
  IF NOT public.f12_job_lock(p_job,p_token) THEN RETURN false; END IF;
  SELECT * INTO STRICT job FROM public.job_execution_records WHERE id=p_job AND type='event.audit' AND actor_id IS NULL;
  SELECT * INTO STRICT source FROM public.outbox_events WHERE (organization_id,event_id)=(job.organization_id,(job.payload->>'eventId')::uuid);
  IF source.schema_version<>1 OR NOT ('event.audit'=ANY(public.f12_event_routes(source.event_type))) THEN
    RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  outcome:=public.f12_event_record(job.type,source);
  RETURN public.f12_job_finish(p_job,p_token,jsonb_build_object('disposition',outcome),NULL,false);
END $$;
--> statement-breakpoint
DO $$
DECLARE worker text := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f12_event_read(uuid,uuid),public.f12_event_fanout(uuid,uuid),public.f12_event_observe(uuid,uuid),
    public.f12_event_record(text,public.outbox_events),public.f12_event_routes(text) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_event_read(uuid,uuid),public.f12_event_fanout(uuid,uuid),public.f12_event_observe(uuid,uuid) TO %I',worker);
END $$;
