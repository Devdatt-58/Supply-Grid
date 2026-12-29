-- Custom SQL migration file, put your code below! --
CREATE FUNCTION public.f12_live_actor(p_org uuid,p_session text,p_write boolean)
RETURNS TABLE(member_id uuid,is_owner boolean) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT * FROM public.f03_lock(p_org,p_session,p_write)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_live_grants(p_org uuid,p_member uuid)
RETURNS TABLE(permission_key text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT g.permission_key FROM public.f04_grants(p_org,p_member) g
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_live_require(p_org uuid,p_session text,p_permission text,p_write boolean) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.f04_require(p_org,p_session,p_permission,p_write)
$$;
--> statement-breakpoint
DO $$
DECLARE helper text := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  owner_name text := current_user;
BEGIN
  REVOKE ALL ON FUNCTION public.f12_live_actor(uuid,text,boolean),public.f12_live_grants(uuid,uuid),
    public.f12_live_require(uuid,text,text,boolean) FROM PUBLIC;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_live_actor(uuid,text,boolean) OWNER TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_live_grants(uuid,uuid) OWNER TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_live_require(uuid,text,text,boolean) OWNER TO %I',helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_live_actor(uuid,text,boolean),public.f12_live_grants(uuid,uuid),
    public.f12_live_require(uuid,text,text,boolean) TO %I',owner_name);
  RESET ROLE;
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_job_submit(p_org uuid,p_session text,p_type text,p_key text,p_request text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; operation text; job public.job_execution_records;
BEGIN
  IF p_type NOT IN ('catalog.preview','catalog.import','catalog.export') OR p_type IS NULL
    OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$' OR p_request IS NULL
    OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>16384 THEN
    RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  actor:=public.f12_live_require(p_org,p_session,CASE WHEN p_type='catalog.export' THEN 'product:export' ELSE 'product:import' END,true);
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
CREATE OR REPLACE FUNCTION public.f12_job_status(p_org uuid,p_session text,p_id uuid,p_after uuid,p_type text)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,false);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  RETURN QUERY SELECT public.f12_job_projection(j) FROM public.job_execution_records j
    WHERE j.organization_id=p_org AND j.actor_id=actor AND (p_id IS NULL OR j.id=p_id)
      AND (p_after IS NULL OR j.id>p_after) AND (p_type IS NULL OR j.type=p_type)
      AND EXISTS (SELECT FROM public.f12_live_grants(p_org,actor) g
        WHERE g.permission_key=CASE WHEN j.type='catalog.export' THEN 'product:export' ELSE 'product:import' END)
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
  IF NOT EXISTS (SELECT FROM public.f12_live_grants(p_org,actor) WHERE permission_key=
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
CREATE OR REPLACE FUNCTION public.f12_file_create(p_org uuid,p_session text,p_name text,p_bytes integer,p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f12_live_require(p_org,p_session,'product:import',true);
  asset public.file_assets; asset_id uuid:=gen_random_uuid();
BEGIN
  IF p_name IS NULL OR char_length(p_name) NOT BETWEEN 5 AND 120 OR p_name ~ '[[:cntrl:]/\\]' OR lower(p_name) NOT LIKE '%.csv'
    OR p_bytes IS NULL OR p_bytes NOT BETWEEN 1 AND 4194304 OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE='SG422';
  END IF;
  IF (SELECT count(*) FROM (SELECT FROM public.file_assets WHERE organization_id=p_org AND owner_id=actor
    AND purpose='catalog-import' AND expires_at>clock_timestamp() LIMIT 12) active)>=12 THEN RAISE EXCEPTION USING ERRCODE='SG429'; END IF;
  INSERT INTO public.file_assets(id,organization_id,owner_id,key,name,bytes,sha256,purpose,expires_at)
    VALUES(asset_id,p_org,actor,p_org||'/'||asset_id,p_name,p_bytes,p_sha256,'catalog-import',clock_timestamp()+interval '2 hours')
    RETURNING * INTO asset;
  RETURN public.f12_file_data(asset)-'key';
END $$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_file_access(p_org uuid,p_session text,p_file uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; asset public.file_assets;
BEGIN
  SELECT member_id INTO actor FROM public.f12_live_actor(p_org,p_session,p_action='complete');
  IF actor IS NULL OR p_action NOT IN ('put','complete','download','preview') OR p_action IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO asset FROM public.file_assets WHERE (organization_id,owner_id,id)=(p_org,actor,p_file)
    AND expires_at>clock_timestamp()+interval '1 minute';
  IF NOT FOUND OR (p_action<>'download' AND asset.purpose<>'catalog-import') OR
    (p_action IN ('download','preview') AND asset.state<>'ready') OR asset.state='expired' THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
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
CREATE OR REPLACE FUNCTION public.f12_file_result(p_job uuid,p_token uuid,p_purpose text,p_bytes integer,p_sha256 text,p_cost boolean,p_price boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records;
  asset public.file_assets; asset_id uuid:=gen_random_uuid(); actor uuid;
BEGIN
  IF p_purpose IS NULL OR p_purpose NOT IN ('catalog-export','import-report') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  job:=public.f12_file_job_context(p_job,p_token,CASE WHEN p_purpose='catalog-export' THEN 'catalog.export' ELSE 'catalog.preview' END);
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  actor:=public.f12_live_require(job.organization_id,job.actor_session,CASE WHEN p_purpose='catalog-export' THEN 'product:export' ELSE 'product:import' END,true);
  IF actor IS DISTINCT FROM job.actor_id OR (p_cost AND NOT EXISTS (SELECT FROM public.f12_live_grants(job.organization_id,actor) WHERE permission_key='product:purchase-price:read'))
    OR (p_price AND NOT EXISTS (SELECT FROM public.f12_live_grants(job.organization_id,actor) WHERE permission_key='product:sell-price:read')) THEN
    RAISE EXCEPTION USING ERRCODE='SG403';
  END IF;
  INSERT INTO public.file_assets(id,organization_id,owner_id,job_id,key,name,purpose,bytes,sha256,sensitive_cost,sensitive_price,expires_at)
    VALUES(asset_id,job.organization_id,actor,p_job,job.organization_id||'/'||asset_id,
      CASE WHEN p_purpose='catalog-export' THEN 'catalog-export.csv' ELSE 'import-errors.csv' END,p_purpose,p_bytes,p_sha256,
      p_cost,p_price,clock_timestamp()+interval '24 hours') ON CONFLICT ON CONSTRAINT file_asset_job_purpose DO NOTHING;
  SELECT * INTO STRICT asset FROM public.file_assets WHERE (organization_id,job_id,purpose)=(job.organization_id,p_job,p_purpose);
  IF asset.sha256 IS DISTINCT FROM p_sha256 OR asset.bytes IS DISTINCT FROM p_bytes OR asset.sensitive_cost IS DISTINCT FROM p_cost
    OR asset.sensitive_price IS DISTINCT FROM p_price OR asset.state='expired' OR asset.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE='SG409';
  END IF;
  RETURN public.f12_file_data(asset);
END $$;

--> statement-breakpoint
DO $$
DECLARE helper text := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f12_catalog_preview(p_job uuid,p_token uuid,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f12_file_job_context(p_job,p_token,'catalog.preview');
BEGIN
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  PERFORM public.f04_require(job.organization_id,job.actor_session,'product:import',true);
  IF EXISTS (SELECT FROM jsonb_array_elements(p_rows) r WHERE r->'input'->'variant'->>'currency' IS NOT NULL)
    AND (SELECT currency FROM public.organizations WHERE id=job.organization_id) IS DISTINCT FROM job.payload->>'currency' THEN
    RAISE EXCEPTION USING ERRCODE='SGC04';
  END IF;
  RETURN public.f05_import(job.organization_id,job.actor_session,'preview',NULL,p_rows,job.request_id);
END $$;
--> statement-breakpoint
RESET ROLE;
DO $$ BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',CASE current_database() WHEN 'supplygrid_test'
    THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END);
END $$;
