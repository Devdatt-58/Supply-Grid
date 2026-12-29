CREATE TABLE "file_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"job_id" uuid,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"purpose" text NOT NULL,
	"content_type" text DEFAULT 'text/csv' NOT NULL,
	"bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"sensitive_cost" boolean DEFAULT false NOT NULL,
	"sensitive_price" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "file_asset_storage_key" UNIQUE("key"),
	CONSTRAINT "file_asset_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "file_asset_job_purpose" UNIQUE("organization_id","job_id","purpose"),
	CONSTRAINT "file_asset_contract" CHECK ("file_assets"."purpose" IN ('catalog-import','catalog-export','import-report') AND "file_assets"."content_type"='text/csv'
    AND "file_assets"."bytes" BETWEEN 1 AND 8388608 AND "file_assets"."sha256" ~ '^[a-f0-9]{64}$' AND length("file_assets"."name") BETWEEN 1 AND 120
    AND "file_assets"."key"=concat("file_assets"."organization_id"::text,'/',"file_assets"."id"::text)
    AND ("file_assets"."purpose"='catalog-import')=("file_assets"."job_id" IS NULL) AND "file_assets"."expires_at">"file_assets"."created_at"
    AND (NOT ("file_assets"."sensitive_cost" OR "file_assets"."sensitive_price") OR "file_assets"."purpose"='catalog-export')),
	CONSTRAINT "file_asset_states" CHECK ("file_assets"."state" IN ('pending','ready','expired') AND ("file_assets"."deleted_at" IS NULL OR "file_assets"."state"='expired'))
);
--> statement-breakpoint
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_assets" ADD CONSTRAINT "file_asset_owner_fk" FOREIGN KEY ("organization_id","owner_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_assets" ADD CONSTRAINT "file_asset_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."job_execution_records"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_asset_expiry" ON "file_assets" USING btree ("expires_at","id") WHERE "file_assets"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "file_asset_owner" ON "file_assets" USING btree ("organization_id","owner_id","id");
--> statement-breakpoint
ALTER TABLE public.file_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_assets FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  EXECUTE format('CREATE POLICY file_asset_definer ON public.file_assets TO %I USING (true) WITH CHECK (true)',current_user);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_data(f public.file_assets) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('id',f.id,'name',f.name,'purpose',f.purpose,'contentType',f.content_type,'bytes',f.bytes,
    'sha256',f.sha256,'state',f.state,'expiresAt',f.expires_at,'key',f.key)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_create(p_org uuid,p_session text,p_name text,p_bytes integer,p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid:=public.f04_require(p_org,p_session,'product:import',true);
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
CREATE FUNCTION public.f12_file_access(p_org uuid,p_session text,p_file uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; asset public.file_assets;
BEGIN
  SELECT member_id INTO actor FROM public.f03_lock(p_org,p_session,p_action='complete');
  IF actor IS NULL OR p_action NOT IN ('put','complete','download','preview') OR p_action IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT * INTO asset FROM public.file_assets WHERE (organization_id,owner_id,id)=(p_org,actor,p_file)
    AND expires_at>clock_timestamp()+interval '1 minute';
  IF NOT FOUND OR (p_action<>'download' AND asset.purpose<>'catalog-import') OR
    (p_action IN ('download','preview') AND asset.state<>'ready') OR asset.state='expired' THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key=
    CASE WHEN asset.purpose='catalog-export' THEN 'product:export' ELSE 'product:import' END)
    OR (asset.sensitive_cost AND NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key='product:purchase-price:read'))
    OR (asset.sensitive_price AND NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key='product:sell-price:read')) THEN
    RAISE EXCEPTION USING ERRCODE='SG404';
  END IF;
  IF p_action='complete' AND asset.state='pending' THEN
    UPDATE public.file_assets SET state='ready' WHERE (organization_id,id)=(p_org,p_file) AND state='pending' RETURNING * INTO asset;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  END IF;
  RETURN public.f12_file_data(asset);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_job_context(p_job uuid,p_token uuid,p_type text) RETURNS public.job_execution_records
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT j FROM public.job_execution_records j WHERE j.id=p_job AND j.type=p_type AND p_type IN ('catalog.preview','catalog.import','catalog.export')
    AND j.state='running' AND j.execution_token=p_token AND j.execution_until>clock_timestamp() AND j.payload_version=1 AND j.actor_id IS NOT NULL
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_job_input(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f12_file_job_context(p_job,p_token,'catalog.preview');
BEGIN
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  RETURN public.f12_file_access(job.organization_id,job.actor_session,(job.payload->>'fileId')::uuid,'preview');
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_result(p_job uuid,p_token uuid,p_purpose text,p_bytes integer,p_sha256 text,p_cost boolean,p_price boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records;
  asset public.file_assets; asset_id uuid:=gen_random_uuid(); actor uuid;
BEGIN
  IF p_purpose IS NULL OR p_purpose NOT IN ('catalog-export','import-report') THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  job:=public.f12_file_job_context(p_job,p_token,CASE WHEN p_purpose='catalog-export' THEN 'catalog.export' ELSE 'catalog.preview' END);
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  actor:=public.f04_require(job.organization_id,job.actor_session,CASE WHEN p_purpose='catalog-export' THEN 'product:export' ELSE 'product:import' END,true);
  IF actor IS DISTINCT FROM job.actor_id OR (p_cost AND NOT EXISTS (SELECT FROM public.f04_grants(job.organization_id,actor) WHERE permission_key='product:purchase-price:read'))
    OR (p_price AND NOT EXISTS (SELECT FROM public.f04_grants(job.organization_id,actor) WHERE permission_key='product:sell-price:read')) THEN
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
CREATE FUNCTION public.f12_file_result_ready(p_job uuid,p_token uuid,p_file uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE asset public.file_assets;
BEGIN
  SELECT * INTO asset FROM public.file_assets WHERE (id,job_id)=(p_file,p_job) AND expires_at>clock_timestamp() AND state='pending';
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.f12_file_result(p_job,p_token,asset.purpose,asset.bytes,asset.sha256,asset.sensitive_cost,asset.sensitive_price);
  IF NOT public.f12_job_lock(p_job,p_token) THEN RETURN false; END IF;
  UPDATE public.file_assets SET state='ready' WHERE (organization_id,id,job_id)=(asset.organization_id,p_file,p_job) AND state='pending';
  RETURN FOUND;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_cleanup(p_limit integer) RETURNS TABLE(id uuid,key text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH expired AS (SELECT f.id FROM public.file_assets f WHERE f.deleted_at IS NULL
    AND f.expires_at<=clock_timestamp()-interval '1 minute' ORDER BY f.expires_at,f.id LIMIT greatest(0,least(p_limit,32)) FOR UPDATE SKIP LOCKED)
  UPDATE public.file_assets f SET state='expired' FROM expired WHERE expired.id=f.id RETURNING f.id,f.key
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_cleaned(p_file uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  UPDATE public.file_assets SET deleted_at=clock_timestamp() WHERE id=p_file AND state='expired' AND deleted_at IS NULL
$$;
--> statement-breakpoint
CREATE FUNCTION public.f12_file_preview_parts(p_job uuid,p_token uuid) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f12_file_job_context(p_job,p_token,'catalog.import');
  parts uuid[];
BEGIN
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(j.result->'parts')) INTO parts
    FROM public.job_execution_records j WHERE (organization_id,actor_id,id)=(job.organization_id,job.actor_id,(job.payload->>'previewJobId')::uuid)
      AND j.type='catalog.preview' AND j.state='succeeded' AND j.result->>'ready'='true';
  IF coalesce(cardinality(parts),0) NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  RETURN parts;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_catalog_preview(p_job uuid,p_token uuid,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f12_file_job_context(p_job,p_token,'catalog.preview');
BEGIN
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  RETURN public.f05_import(job.organization_id,job.actor_session,'preview',NULL,p_rows,job.request_id);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_catalog_confirm(p_job uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f12_file_job_context(p_job,p_token,'catalog.import');
  part uuid; total integer:=0; result jsonb;
BEGIN
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  FOREACH part IN ARRAY public.f12_file_preview_parts(p_job,p_token) LOOP
    result:=public.f05_import(job.organization_id,job.actor_session,'confirm',part,NULL,job.request_id);
    total:=total+(result->>'imported')::integer;
  END LOOP;
  RETURN jsonb_build_object('imported',total);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.f12_catalog_export(p_job uuid,p_token uuid,p_filters jsonb,p_include_cost boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job public.job_execution_records:=public.f12_file_job_context(p_job,p_token,'catalog.export');
BEGIN
  IF job.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
  RETURN public.f05_list_products(job.organization_id,job.actor_session,p_filters,NULL,true,p_include_cost);
END $$;
--> statement-breakpoint
DO $$
DECLARE worker text; api text; helper text;
BEGIN
  worker:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_worker' ELSE 'supplygrid_worker' END;
  api:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
  helper:=CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_file_create(uuid,text,text,integer,text),public.f12_file_access(uuid,text,uuid,text) TO %I',api);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_file_job_input(uuid,uuid),public.f12_file_result(uuid,uuid,text,integer,text,boolean,boolean),
    public.f12_file_result_ready(uuid,uuid,uuid),public.f12_file_cleanup(integer),public.f12_file_cleaned(uuid) TO %I',worker);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_file_job_context(uuid,uuid,text),public.f12_file_preview_parts(uuid,uuid) TO %I',helper);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f12_catalog_preview(uuid,uuid,jsonb),public.f12_catalog_confirm(uuid,uuid),public.f12_catalog_export(uuid,uuid,jsonb,boolean) TO %I',worker);
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_catalog_preview(uuid,uuid,jsonb) OWNER TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_catalog_confirm(uuid,uuid) OWNER TO %I',helper);
  EXECUTE format('ALTER FUNCTION public.f12_catalog_export(uuid,uuid,jsonb,boolean) OWNER TO %I',helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
END $$;
