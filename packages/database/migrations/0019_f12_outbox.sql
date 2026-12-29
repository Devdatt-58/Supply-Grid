CREATE TABLE "outbox_relay_leases" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"token" uuid,
	"available_at" timestamp with time zone NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"attempts" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "outbox_relay_state" CHECK ("outbox_relay_leases"."attempts">0 AND ("outbox_relay_leases"."acknowledged_at" IS NULL OR "outbox_relay_leases"."token" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "outbox_relay_leases" ADD CONSTRAINT "outbox_relay_leases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_event_tenant_id" UNIQUE("organization_id","event_id");--> statement-breakpoint
ALTER TABLE "outbox_relay_leases" ADD CONSTRAINT "outbox_relay_event_fk" FOREIGN KEY ("organization_id","event_id") REFERENCES "public"."outbox_events"("organization_id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_relay_leases" ADD CONSTRAINT "outbox_relay_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."job_execution_records"("organization_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE public.outbox_relay_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_relay_leases FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  EXECUTE format('CREATE POLICY outbox_relay_definer ON public.outbox_relay_leases TO %I USING (true) WITH CHECK (true)',current_user);
  EXECUTE format('CREATE POLICY f12_outbox_read ON public.outbox_events FOR SELECT TO %I USING (true)',current_user);
  EXECUTE format('CREATE POLICY f12_outbox_ack ON public.outbox_events FOR UPDATE TO %I USING (true) WITH CHECK (true)',current_user);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_outbox_claim(p_limit integer)
RETURNS TABLE(event_id uuid,job_id uuid,lease_token uuid,generation integer,attempt integer)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH candidates AS MATERIALIZED (
    SELECT e.event_id,e.organization_id FROM public.outbox_events e
    LEFT JOIN public.outbox_relay_leases l ON (l.organization_id,l.event_id)=(e.organization_id,e.event_id)
    WHERE e.published_at IS NULL AND (l.event_id IS NULL OR l.available_at<=clock_timestamp())
    ORDER BY e.occurred_at,e.event_id LIMIT greatest(0,least(p_limit,8)) FOR UPDATE OF e SKIP LOCKED
  ), jobs AS (
    INSERT INTO public.job_execution_records(organization_id,type,operation_key,request_id,payload)
    SELECT c.organization_id,'event.dispatch',c.event_id::text,'outbox_'||c.event_id,jsonb_build_object('eventId',c.event_id)
    FROM candidates c ON CONFLICT ON CONSTRAINT job_execution_operation DO UPDATE SET operation_key=excluded.operation_key
    RETURNING id,organization_id,operation_key,generation,attempts,state
  ), leases AS (
    INSERT INTO public.outbox_relay_leases AS l(event_id,organization_id,job_id,token,available_at)
    SELECT j.operation_key::uuid,j.organization_id,j.id,gen_random_uuid(),clock_timestamp()+interval '15 seconds'
    FROM jobs j ON CONFLICT ON CONSTRAINT outbox_relay_leases_pkey DO UPDATE
      SET token=excluded.token,available_at=excluded.available_at,attempts=least(l.attempts::bigint+1,2147483647)::integer
    RETURNING l.event_id,l.job_id,l.token
  ) SELECT l.event_id,l.job_id,l.token,j.generation,
    greatest(1,least(5,CASE WHEN j.state='pending' THEN j.attempts+1 ELSE j.attempts END))
    FROM leases l JOIN jobs j ON j.id=l.job_id
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_outbox_ack(p_event uuid,p_token uuid,p_ack boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE claimed_org uuid;
BEGIN
  -- Match the outbox-then-lease order used by the claimant.
  SELECT organization_id INTO claimed_org FROM public.outbox_events WHERE event_id=p_event AND published_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.outbox_relay_leases SET token=NULL,available_at=clock_timestamp()+interval '5 seconds',
    acknowledged_at=CASE WHEN p_ack THEN clock_timestamp() END
    WHERE (organization_id,event_id,token)=(claimed_org,p_event,p_token);
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_ack THEN
    UPDATE public.outbox_events SET published_at=clock_timestamp() WHERE (organization_id,event_id)=(claimed_org,p_event);
  END IF;
  RETURN true;
END $$;
--> statement-breakpoint
DO $$
DECLARE worker text := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f12_outbox_claim(integer),public.f12_outbox_ack(uuid,uuid,boolean) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_outbox_claim(integer),public.f12_outbox_ack(uuid,uuid,boolean) TO %I',worker);
END $$;
