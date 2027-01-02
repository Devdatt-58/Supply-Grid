ALTER TABLE "file_assets" ADD COLUMN "report_content" text;--> statement-breakpoint
ALTER TABLE "file_assets" ADD COLUMN "report_metadata" jsonb;--> statement-breakpoint
ALTER TABLE "file_assets" ADD CONSTRAINT "file_asset_report_snapshot" CHECK (("file_assets"."report_content" IS NULL OR ("file_assets"."purpose"='analytics-export' AND octet_length("file_assets"."report_content")="file_assets"."bytes"))
    AND ("file_assets"."report_metadata" IS NULL OR ("file_assets"."purpose"='analytics-export' AND jsonb_typeof("file_assets"."report_metadata")='object'
      AND octet_length("file_assets"."report_metadata"::text)<=2048)));
--> statement-breakpoint
CREATE FUNCTION public.f17_scope_hash(p_org uuid,p_actor uuid,p_report text,p_warehouse uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH eligible AS (SELECT * FROM public.f17_sites(p_org,p_actor,p_report,p_warehouse)),
    grants AS (SELECT coalesce(jsonb_agg(jsonb_build_array(k.permission_key,s.role_id,s.all_locations,s.warehouse_ids)
      ORDER BY k.permission_key,s.role_id),'[]'::jsonb) AS keys
      FROM (SELECT DISTINCT g.permission_key FROM public.f12_live_grants(p_org,p_actor) g) k
      CROSS JOIN LATERAL public.f06_scope(p_org,p_actor,k.permission_key) s),
    scopes AS (
      SELECT coalesce(jsonb_agg(jsonb_build_array(w.id,public.f07_allowed(p_org,p_actor,'purchase:cost:read',ARRAY[w.id]),
        public.f07_allowed(p_org,p_actor,'transfer:read',ARRAY[w.id]),public.f07_allowed(p_org,p_actor,'purchase:read',ARRAY[w.id]),
        public.f07_allowed(p_org,p_actor,'recommendation:read',ARRAY[w.id])) ORDER BY w.id),'[]'::jsonb) AS rights
      FROM public.warehouses w WHERE w.organization_id=p_org AND w.status='active'
    )
  SELECT CASE WHEN EXISTS (SELECT FROM eligible) THEN encode(sha256(convert_to(jsonb_build_array(p_report,p_warehouse,
    (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM eligible e),grants.keys,scopes.rights)::text,'UTF8')),'hex') END
  FROM grants CROSS JOIN scopes WHERE p_org=nullif(current_setting('app.organization_id',true),'')::uuid
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_export_view(p_org uuid,p_actor uuid,p_report text,p_filters jsonb,p_limit int) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f17_report(p_org,p_actor,p_report,p_filters,1,p_limit,false)
  WHERE p_org=nullif(current_setting('app.organization_id',true),'')::uuid
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_export_timezone(p_org uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT timezone FROM public.organizations WHERE id=p_org AND status='active'
    AND p_org=nullif(current_setting('app.organization_id',true),'')::uuid
$$;
--> statement-breakpoint
CREATE FUNCTION public.f17_export_actor(p_org uuid,p_session text,p_write boolean) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,p_write);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  RETURN actor;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_scope_valid(job public.job_execution_records,p_actor uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM set_config('app.organization_id',job.organization_id::text,true);
  RETURN coalesce((job.payload->>'scope')=public.f17_scope_hash(job.organization_id,p_actor,job.payload->>'report',
    (job.payload#>>'{filters,warehouseId}')::uuid),false);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_submit(p_org uuid,p_session text,p_input jsonb,p_key text,p_request text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f17_export_actor(p_org,p_session,true); operation text; job public.job_execution_records;
  report text:=p_input->>'report'; filters jsonb:=p_input->'filters'; scope_hash text; zone text; today date; day_from date; day_to date; payload jsonb;
BEGIN
  IF report IS NULL OR report NOT IN ('inventory','sales','procurement','suppliers','warehouses','stockouts','expiry','turnover','forecast-accuracy','recommendations')
    OR jsonb_typeof(filters) IS DISTINCT FROM 'object' OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$'
    OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
  THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  scope_hash:=public.f17_scope_hash(p_org,actor,report,(filters->>'warehouseId')::uuid);
  IF scope_hash IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  operation:=actor::text||'/'||p_key;
  SELECT * INTO job FROM public.job_execution_records WHERE (organization_id,type,operation_key)=(p_org,'report.export',operation);
  IF FOUND THEN
    IF (job.payload->'input') IS DISTINCT FROM p_input OR NOT public.f17_scope_valid(job,actor) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    RETURN public.f12_job_projection(job);
  END IF;
  zone:=public.f17_export_timezone(p_org);
  IF zone IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  today:=(statement_timestamp() AT TIME ZONE zone)::date;
  day_to:=coalesce((filters->>'to')::date,today);
  day_from:=coalesce((filters->>'from')::date,day_to-29);
  IF day_to<day_from OR day_to-day_from>365 OR day_to>today THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  payload:=jsonb_build_object('input',p_input,'scope',scope_hash,'report',report,'filters',filters||jsonb_build_object('from',day_from,'to',day_to));
  IF (SELECT count(*) FROM (SELECT FROM public.job_execution_records WHERE organization_id=p_org AND actor_id IS NOT NULL
    AND state IN ('pending','running') LIMIT 64) active)>=64
    OR (SELECT count(*) FROM (SELECT FROM public.file_assets WHERE (organization_id,owner_id,purpose)=(p_org,actor,'analytics-export')
      AND expires_at>clock_timestamp() LIMIT 20) assets)>=20 THEN RAISE EXCEPTION USING ERRCODE='SG429'; END IF;
  INSERT INTO public.job_execution_records(organization_id,actor_id,actor_session,type,operation_key,request_id,payload)
    VALUES(p_org,actor,p_session,'report.export',operation,p_request,payload) RETURNING * INTO job;
  RETURN public.f12_job_projection(job);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_worker_context(p_job uuid,p_token uuid) RETURNS public.job_execution_records
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records; actor uuid;
BEGIN
  SELECT * INTO job FROM public.job_execution_records WHERE (id,execution_token,type,state,payload_version)=(p_job,p_token,'report.export','running',1)
    AND execution_until>clock_timestamp();
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  actor:=public.f17_export_actor(job.organization_id,job.actor_session,false);
  IF actor IS DISTINCT FROM job.actor_id OR NOT public.f17_scope_valid(job,actor) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF NOT public.f12_job_lock(p_job,p_token) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN job;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_export_input(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f17_worker_context(p_job,p_token); asset public.file_assets;
BEGIN
  SELECT * INTO asset FROM public.file_assets WHERE (organization_id,job_id,purpose)=(job.organization_id,job.id,'analytics-export');
  IF FOUND THEN
    IF asset.report_content IS NULL OR asset.state<>'pending' OR asset.expires_at<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    RETURN jsonb_build_object('asset',public.f12_file_data(asset),'content',asset.report_content);
  END IF;
  RETURN jsonb_build_object('report',public.f17_export_view(job.organization_id,job.actor_id,job.payload->>'report',job.payload->'filters',10000));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_stage_file(p_job uuid,p_token uuid,p_content text,p_meta jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f17_worker_context(p_job,p_token); asset public.file_assets;
  asset_id uuid:=gen_random_uuid(); bytes integer:=octet_length(p_content);
BEGIN
  IF bytes IS NULL OR bytes NOT BETWEEN 1 AND 8388608 OR jsonb_typeof(p_meta) IS DISTINCT FROM 'object'
    OR octet_length(p_meta::text)>2048 THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  INSERT INTO public.file_assets(id,organization_id,owner_id,job_id,key,name,purpose,bytes,sha256,expires_at,report_content,report_metadata)
    VALUES(asset_id,job.organization_id,job.actor_id,job.id,job.organization_id||'/'||asset_id,(job.payload->>'report')||'.csv',
      'analytics-export',bytes,encode(sha256(convert_to(p_content,'UTF8')),'hex'),clock_timestamp()+interval '24 hours',p_content,p_meta)
    ON CONFLICT ON CONSTRAINT file_asset_job_purpose DO NOTHING;
  SELECT * INTO STRICT asset FROM public.file_assets WHERE (organization_id,job_id,purpose)=(job.organization_id,job.id,'analytics-export');
  IF asset.report_content IS NULL OR asset.state<>'pending' OR asset.expires_at<=clock_timestamp() THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN jsonb_build_object('asset',public.f12_file_data(asset),'content',asset.report_content);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_finish_file(p_job uuid,p_token uuid,p_file uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f17_worker_context(p_job,p_token); asset public.file_assets;
BEGIN
  UPDATE public.file_assets SET state='ready',report_content=NULL WHERE (organization_id,id,job_id,purpose,state)=
    (job.organization_id,p_file,job.id,'analytics-export','pending') AND expires_at>clock_timestamp() RETURNING * INTO asset;
  IF asset.id IS NULL OR NOT public.f12_job_finish(p_job,p_token,asset.report_metadata||jsonb_build_object('fileId',p_file),NULL,false)
  THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN true;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f17_clear_expired_report() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  NEW.report_content:=NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER f17_clear_expired_report BEFORE UPDATE OF state ON public.file_assets FOR EACH ROW
  WHEN (NEW.state='expired' AND OLD.report_content IS NOT NULL) EXECUTE FUNCTION public.f17_clear_expired_report();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_file_access(p_org uuid,p_session text,p_file uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; asset public.file_assets; report_job public.job_execution_records;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,p_action='complete');
  IF actor IS NULL OR p_action NOT IN ('put','complete','download','preview') OR p_action IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO asset FROM public.file_assets WHERE (organization_id,owner_id,id)=(p_org,actor,p_file)
    AND expires_at>clock_timestamp()+interval '1 minute';
  IF NOT FOUND OR (p_action<>'download' AND asset.purpose<>'catalog-import') OR
    (p_action IN ('download','preview') AND asset.state<>'ready') OR asset.state='expired' THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  IF asset.purpose='analytics-export' THEN
    SELECT * INTO report_job FROM public.job_execution_records WHERE (organization_id,id,actor_id,state,type)=
      (p_org,asset.job_id,actor,'succeeded','report.export');
    IF report_job.id IS NULL OR NOT public.f17_scope_valid(report_job,actor) THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    RETURN public.f12_file_data(asset);
  END IF;
  IF NOT EXISTS (SELECT FROM public.f12_live_grants(p_org,actor) WHERE permission_key=
    CASE WHEN asset.purpose='catalog-export' THEN 'product:export' ELSE 'product:import' END)
    OR (asset.sensitive_cost AND NOT EXISTS (SELECT FROM public.f12_live_grants(p_org,actor) WHERE permission_key='product:purchase-price:read'))
    OR (asset.sensitive_price AND NOT EXISTS (SELECT FROM public.f12_live_grants(p_org,actor) WHERE permission_key='product:sell-price:read')) THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  IF p_action='complete' AND asset.state='pending' THEN
    UPDATE public.file_assets SET state='ready' WHERE (organization_id,id)=(p_org,p_file) AND state='pending' RETURNING * INTO asset;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  END IF;
  RETURN public.f12_file_data(asset);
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
    AND CASE WHEN j.type='report.export' THEN public.f17_scope_valid(j,actor) ELSE public.f14_can_job(j,actor) END
    ORDER BY j.id LIMIT 51;
END $$;
--> statement-breakpoint
DO $$
DECLARE helper text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  api text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  worker text:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  migrator text:=current_user; proc record;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  FOR proc IN SELECT p.oid::regprocedure::text AS signature,p.proname FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND p.proname IN ('f17_scope_hash','f17_export_view','f17_export_timezone','f17_export_actor','f17_scope_valid',
      'f17_submit','f17_worker_context','f17_export_input','f17_stage_file','f17_finish_file','f17_clear_expired_report')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',proc.signature);
    IF proc.proname IN ('f17_scope_hash','f17_export_view','f17_export_timezone') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I',proc.signature,helper);
      EXECUTE format('SET LOCAL ROLE %I',helper);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,migrator);
      RESET ROLE;
    ELSIF proc.proname='f17_submit' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,api);
    ELSIF proc.proname IN ('f17_export_input','f17_stage_file','f17_finish_file') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,worker);
    END IF;
  END LOOP;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
