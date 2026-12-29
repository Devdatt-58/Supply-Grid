CREATE TABLE "job_execution_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_session" text,
	"type" text NOT NULL,
	"operation_key" text NOT NULL,
	"request_id" text NOT NULL,
	"payload_version" integer DEFAULT 1 NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone,
	"publish_token" uuid,
	"publish_until" timestamp with time zone,
	"execution_token" uuid,
	"execution_until" timestamp with time zone,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_execution_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "job_execution_operation" UNIQUE NULLS NOT DISTINCT("organization_id","type","operation_key"),
	CONSTRAINT "job_execution_contract" CHECK ("job_execution_records"."type" ~ '^[a-z]+([.][a-z]+)+$' AND "job_execution_records"."payload_version" BETWEEN 1 AND 32767
    AND "job_execution_records"."generation" BETWEEN 1 AND 32767 AND "job_execution_records"."attempts" BETWEEN 0 AND 5 AND "job_execution_records"."progress" BETWEEN 0 AND 100
    AND length("job_execution_records"."operation_key") BETWEEN 1 AND 140 AND length("job_execution_records"."request_id") BETWEEN 1 AND 64
    AND jsonb_typeof("job_execution_records"."payload") = 'object' AND octet_length("job_execution_records"."payload"::text) <= 16384
    AND ("job_execution_records"."result" IS NULL OR (jsonb_typeof("job_execution_records"."result") = 'object' AND octet_length("job_execution_records"."result"::text) <= 16384))),
	CONSTRAINT "job_execution_state" CHECK ("job_execution_records"."state" IN ('pending','running','succeeded','failed')
    AND ("job_execution_records"."state" = 'running') = ("job_execution_records"."execution_token" IS NOT NULL AND "job_execution_records"."execution_until" IS NOT NULL)
    AND ("job_execution_records"."execution_token" IS NULL) = ("job_execution_records"."execution_until" IS NULL)
    AND ("job_execution_records"."publish_token" IS NULL) = ("job_execution_records"."publish_until" IS NULL)
    AND ("job_execution_records"."actor_id" IS NULL) = ("job_execution_records"."actor_session" IS NULL)
    AND ("job_execution_records"."state" = 'succeeded') = ("job_execution_records"."result" IS NOT NULL)
    AND ("job_execution_records"."state" = 'failed') = ("job_execution_records"."error" IS NOT NULL)
    AND ("job_execution_records"."error" IS NULL OR "job_execution_records"."error" IN ('authority_lost','invalid_input','resource_unavailable','retry_exhausted')))
);
--> statement-breakpoint
ALTER TABLE "job_execution_records" ADD CONSTRAINT "job_execution_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_execution_records" ADD CONSTRAINT "job_execution_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_execution_pending" ON "job_execution_records" USING btree ("available_at","id") WHERE "job_execution_records"."state" IN ('pending','running');--> statement-breakpoint
CREATE INDEX "job_execution_actor_history" ON "job_execution_records" USING btree ("organization_id","actor_id","id");
--> statement-breakpoint
ALTER TABLE public.job_execution_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_execution_records FORCE ROW LEVEL SECURITY;
CREATE POLICY job_execution_definer ON public.job_execution_records
  USING (current_user IN ('supplygrid_migrator','supplygrid_test_migrator'))
  WITH CHECK (current_user IN ('supplygrid_migrator','supplygrid_test_migrator'));
--> statement-breakpoint
CREATE FUNCTION public.f12_job_projection(p_job public.job_execution_records) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('id',p_job.id,'type',p_job.type,'state',p_job.state,'progress',p_job.progress,
    'generation',p_job.generation,'attempts',p_job.attempts,'createdAt',p_job.created_at,'updatedAt',p_job.updated_at,
    'result',p_job.result,'error',p_job.error)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_submit(p_org uuid,p_session text,p_type text,p_key text,p_request text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; operation text; job public.job_execution_records;
BEGIN
  IF p_type NOT IN ('catalog.preview','catalog.import','catalog.export') OR p_type IS NULL
    OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$' OR p_request IS NULL
    OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>16384 THEN
    RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  actor:=public.f04_require(p_org,p_session,CASE WHEN p_type='catalog.export' THEN 'product:export' ELSE 'product:import' END,true);
  operation:=actor::text||'/'||p_key;
  SELECT * INTO job FROM public.job_execution_records j
    WHERE (j.organization_id,j.type,j.operation_key)=(p_org,p_type,operation);
  IF FOUND THEN
    IF job.payload IS DISTINCT FROM p_payload THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    RETURN public.f12_job_projection(job);
  END IF;
  IF (SELECT count(*) FROM (SELECT FROM public.job_execution_records j
    WHERE j.organization_id=p_org AND j.actor_id IS NOT NULL AND j.state IN ('pending','running') LIMIT 64) active)>=64 THEN
    RAISE EXCEPTION USING ERRCODE='SG429';
  END IF;
  INSERT INTO public.job_execution_records(organization_id,actor_id,actor_session,type,operation_key,request_id,payload)
    VALUES(p_org,actor,p_session,p_type,operation,p_request,p_payload) RETURNING * INTO job;
  RETURN public.f12_job_projection(job);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_status(p_org uuid,p_session text,p_id uuid,p_after uuid,p_type text)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f03_lock(p_org,p_session,false);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  RETURN QUERY SELECT public.f12_job_projection(j) FROM public.job_execution_records j
    WHERE j.organization_id=p_org AND j.actor_id=actor AND (p_id IS NULL OR j.id=p_id)
      AND (p_after IS NULL OR j.id>p_after) AND (p_type IS NULL OR j.type=p_type)
      AND EXISTS (SELECT FROM public.f04_grants(p_org,actor) g
        WHERE g.permission_key=CASE WHEN j.type='catalog.export' THEN 'product:export' ELSE 'product:import' END)
    ORDER BY j.id LIMIT 51;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_replay(p_org uuid,p_session text,p_id uuid,p_generation integer,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f03_lock(p_org,p_session,true);
  IF actor IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$' THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  SELECT * INTO job FROM public.job_execution_records WHERE (organization_id,id,actor_id)=(p_org,p_id,actor) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key=
    CASE WHEN job.type='catalog.export' THEN 'product:export' ELSE 'product:import' END) THEN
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
CREATE FUNCTION public.f12_job_claim(p_limit integer)
RETURNS TABLE(id uuid,type text,generation integer,attempt integer,token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH ready AS (
    SELECT j.id FROM public.job_execution_records j
    WHERE j.state='pending' AND j.available_at<=clock_timestamp()
      AND (j.publish_until IS NULL OR j.publish_until<=clock_timestamp())
      AND (j.queued_at IS NULL OR j.queued_at<=clock_timestamp()-interval '30 seconds')
    ORDER BY j.available_at,j.id LIMIT greatest(0,least(p_limit,32)) FOR UPDATE SKIP LOCKED
  ) UPDATE public.job_execution_records j SET publish_token=gen_random_uuid(),publish_until=clock_timestamp()+interval '12 seconds'
    FROM ready WHERE ready.id=j.id RETURNING j.id,j.type,j.generation,j.attempts+1,j.publish_token
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_publish(p_id uuid,p_token uuid,p_ack boolean) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH changed AS (UPDATE public.job_execution_records SET publish_token=NULL,publish_until=NULL,
    queued_at=CASE WHEN p_ack THEN clock_timestamp() ELSE queued_at END
    WHERE id=p_id AND publish_token=p_token RETURNING 1) SELECT EXISTS(SELECT FROM changed)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_start(p_id uuid,p_generation integer,p_attempt integer) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  UPDATE public.job_execution_records j SET state='running',attempts=p_attempt,execution_token=gen_random_uuid(),
    execution_until=clock_timestamp()+interval '90 seconds',updated_at=clock_timestamp()
  WHERE j.id=p_id AND j.generation=p_generation AND j.state='pending' AND j.attempts+1=p_attempt
    AND p_attempt BETWEEN 1 AND 5 AND j.available_at<=clock_timestamp()
  RETURNING jsonb_build_object('id',j.id,'organizationId',j.organization_id,'actorId',j.actor_id,
    'sessionId',j.actor_session,'requestId',j.request_id,'payloadVersion',j.payload_version,'payload',j.payload,
    'type',j.type,'attempt',j.attempts,'token',j.execution_token)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_lock(p_id uuid,p_token uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce((SELECT execution_until>clock_timestamp() FROM public.job_execution_records
    WHERE id=p_id AND execution_token=p_token AND state='running' FOR UPDATE),false)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_progress(p_id uuid,p_token uuid,p_progress integer) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH changed AS (UPDATE public.job_execution_records SET progress=greatest(progress,least(99,p_progress)),
    updated_at=clock_timestamp() WHERE id=p_id AND execution_token=p_token AND execution_until>clock_timestamp()
    RETURNING 1) SELECT EXISTS(SELECT FROM changed)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_finish(p_id uuid,p_token uuid,p_result jsonb,p_error text,p_retry boolean)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH changed AS (UPDATE public.job_execution_records SET
    state=CASE WHEN p_result IS NOT NULL THEN 'succeeded' WHEN p_retry AND attempts<5 THEN 'pending' ELSE 'failed' END,
    result=p_result,error=CASE WHEN p_result IS NOT NULL OR (p_retry AND attempts<5) THEN NULL
      WHEN p_retry THEN 'retry_exhausted' ELSE p_error END,
    progress=CASE WHEN p_result IS NOT NULL THEN 100 ELSE progress END,
    available_at=clock_timestamp()+ (power(2,attempts-1)*5 + random()*3)*interval '1 second',
    updated_at=clock_timestamp(),execution_token=NULL,execution_until=NULL,queued_at=NULL,publish_token=NULL,publish_until=NULL
    WHERE id=p_id AND execution_token=p_token AND state='running' RETURNING 1)
  SELECT EXISTS(SELECT FROM changed)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_job_recover() RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH expired AS (SELECT j.id FROM public.job_execution_records j
    WHERE j.state='running' AND j.execution_until<=clock_timestamp() ORDER BY j.execution_until,j.id LIMIT 32 FOR UPDATE SKIP LOCKED),
  changed AS (UPDATE public.job_execution_records j SET state=CASE WHEN j.attempts<5 THEN 'pending' ELSE 'failed' END,
    error=CASE WHEN j.attempts=5 THEN 'retry_exhausted' END,available_at=clock_timestamp()+interval '5 seconds',
    updated_at=clock_timestamp(),execution_token=NULL,execution_until=NULL,queued_at=NULL,publish_token=NULL,publish_until=NULL
    FROM expired WHERE expired.id=j.id RETURNING 1) SELECT count(*)::integer FROM changed
$$;
--> statement-breakpoint
DO $$
DECLARE routine record; api text; worker text;
BEGIN
  api:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  worker:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=worker AND rolcanlogin
    AND NOT (rolsuper OR rolinherit OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication)) THEN
    RAISE EXCEPTION 'Provision the restricted worker role before F12 migration';
  END IF;
  EXECUTE format('CREATE POLICY f12_job_audit ON public.audit_logs FOR INSERT TO %I WITH CHECK
    (organization_id=NULLIF(current_setting(''app.organization_id'',true),'''')::uuid
      AND action=''job.replay'' AND resource_type=''job'')',current_user);
  FOR routine IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p
    WHERE pronamespace='public'::regnamespace AND proname LIKE 'f12_job_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine.signature);
    IF routine.proname IN ('f12_job_submit','f12_job_status','f12_job_replay') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,api);
    ELSIF routine.proname<>'f12_job_projection' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,worker);
    END IF;
  END LOOP;
END $$;
