CREATE TABLE "warehouse_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warehouse_members_location_role" UNIQUE("organization_id","warehouse_id","membership_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "warehouses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"locality" text NOT NULL,
	"region" text,
	"country" text NOT NULL,
	"postal_code" text,
	"phone" text,
	"timezone" text NOT NULL,
	"latitude" numeric,
	"longitude" numeric,
	"capacity_dimension" text,
	"capacity_unit" text,
	"capacity_value" numeric,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"creation_actor" uuid NOT NULL,
	"creation_key" text NOT NULL,
	"creation_hash" text NOT NULL,
	CONSTRAINT "warehouses_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "warehouses_tenant_code" UNIQUE("organization_id","code"),
	CONSTRAINT "warehouses_creation_key" UNIQUE("organization_id","creation_actor","creation_key"),
	CONSTRAINT "warehouses_identity" CHECK ("warehouses"."code" COLLATE pg_catalog."C" ~ '^[A-Z0-9][A-Z0-9-]{0,30}[A-Z0-9]$'
    AND char_length("warehouses"."name") BETWEEN 1 AND 120 AND "warehouses"."name" = btrim("warehouses"."name")
    AND "warehouses"."creation_key" COLLATE pg_catalog."C" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
    AND "warehouses"."creation_hash" COLLATE pg_catalog."C" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "warehouses_address" CHECK (char_length("warehouses"."line1") BETWEEN 1 AND 160 AND char_length("warehouses"."locality") BETWEEN 1 AND 100
    AND "warehouses"."country" COLLATE pg_catalog."C" ~ '^[A-Z]{2}$'
    AND ("warehouses"."line2" IS NULL OR char_length("warehouses"."line2") BETWEEN 1 AND 160)
    AND ("warehouses"."region" IS NULL OR char_length("warehouses"."region") BETWEEN 1 AND 100)
    AND ("warehouses"."postal_code" IS NULL OR char_length("warehouses"."postal_code") BETWEEN 1 AND 24)
    AND ("warehouses"."phone" IS NULL OR "warehouses"."phone" COLLATE pg_catalog."C" ~ '^[+0-9][0-9 .()/-]{3,31}$')
    AND char_length("warehouses"."timezone") BETWEEN 1 AND 64),
	CONSTRAINT "warehouses_coordinates" CHECK (("warehouses"."latitude" IS NULL AND "warehouses"."longitude" IS NULL)
    OR ("warehouses"."latitude" IS NOT NULL AND "warehouses"."longitude" IS NOT NULL AND "warehouses"."latitude" BETWEEN -90 AND 90
      AND "warehouses"."longitude" BETWEEN -180 AND 180 AND scale("warehouses"."latitude") <= 6 AND scale("warehouses"."longitude") <= 6)),
	CONSTRAINT "warehouses_capacity" CHECK (("warehouses"."capacity_dimension" IS NULL AND "warehouses"."capacity_unit" IS NULL AND "warehouses"."capacity_value" IS NULL)
    OR ("warehouses"."capacity_dimension" IS NOT NULL AND "warehouses"."capacity_unit" IS NOT NULL AND "warehouses"."capacity_value" IS NOT NULL
      AND "warehouses"."capacity_value" > 0 AND "warehouses"."capacity_value" < 1000000000000 AND scale("warehouses"."capacity_value") <= 3
      AND (("warehouses"."capacity_dimension" = 'count' AND "warehouses"."capacity_unit" = 'pallet' AND scale("warehouses"."capacity_value") = 0)
       OR ("warehouses"."capacity_dimension" = 'mass' AND "warehouses"."capacity_unit" = 'kg')
       OR ("warehouses"."capacity_dimension" = 'volume' AND "warehouses"."capacity_unit" = 'L')))),
	CONSTRAINT "warehouses_lifecycle" CHECK ("warehouses"."version" > 0 AND
    (("warehouses"."status" = 'active' AND "warehouses"."archived_at" IS NULL) OR ("warehouses"."status" = 'archived' AND "warehouses"."archived_at" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "warehouse_members" ADD CONSTRAINT "warehouse_members_location_fk" FOREIGN KEY ("organization_id","warehouse_id") REFERENCES "public"."warehouses"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouse_members" ADD CONSTRAINT "warehouse_members_role_fk" FOREIGN KEY ("organization_id","membership_id","role_id") REFERENCES "public"."membership_roles"("organization_id","membership_id","role_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_creation_actor_fk" FOREIGN KEY ("organization_id","creation_actor") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "warehouse_members_member_idx" ON "warehouse_members" USING btree ("organization_id","membership_id","role_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "warehouses_tenant_status_code_idx" ON "warehouses" USING btree ("organization_id","status","code");
--> statement-breakpoint
DO $$
DECLARE
  helper name;
  relation name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected warehouse migration database';
  END CASE;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('GRANT UPDATE (warehouse_completed_at) ON public.organizations TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.warehouses TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.warehouse_members TO %I', helper);
  FOREACH relation IN ARRAY ARRAY['warehouses','warehouse_members'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format($policy$
      CREATE POLICY f06_tenant ON public.%I TO %I
      USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
      WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
    $policy$, relation, helper);
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I', helper);
END
$$;
--> statement-breakpoint
INSERT INTO public.permissions (key, active) VALUES
  ('warehouse:read',true), ('warehouse:write',true), ('warehouse:archive',true), ('warehouse:staff:manage',true);
--> statement-breakpoint
CREATE FUNCTION public.f06_default_permissions(p_role text)
RETURNS SETOF text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT unnest(CASE p_role
    WHEN 'owner' THEN ARRAY['warehouse:read','warehouse:write','warehouse:archive','warehouse:staff:manage']
    WHEN 'operations_manager' THEN ARRAY['warehouse:read']
    WHEN 'warehouse_manager' THEN ARRAY['warehouse:read']
    WHEN 'procurement_manager' THEN ARRAY['warehouse:read']
    WHEN 'sales_employee' THEN ARRAY['warehouse:read']
    WHEN 'inventory_staff' THEN ARRAY['warehouse:read']
    ELSE ARRAY[]::text[] END)
$$;
--> statement-breakpoint
INSERT INTO public.role_permissions (organization_id, role_id, role_key, permission_key)
SELECT r.organization_id, r.id, r.key, p.key
FROM public.roles r CROSS JOIN LATERAL public.f06_default_permissions(r.key) p(key)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION public.f06_seed_role()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.role_permissions (organization_id, role_id, role_key, permission_key)
  SELECT NEW.organization_id, NEW.id, NEW.key, p.key FROM public.f06_default_permissions(NEW.key) p(key)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_warehouse_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'active' OR
      (NEW.id, NEW.organization_id, NEW.code, NEW.created_at, NEW.creation_actor, NEW.creation_key, NEW.creation_hash)
      IS DISTINCT FROM
      (OLD.id, OLD.organization_id, OLD.code, OLD.created_at, OLD.creation_actor, OLD.creation_key, OLD.creation_hash)
      OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'SG409';
    END IF;
  ELSIF NEW.status <> 'active' OR NEW.version <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'SG409';
  END IF;
  IF NEW.timezone !~ '^(UTC|[A-Za-z_]+/([A-Za-z0-9_+-]+/)*[A-Za-z0-9_+-]+)$'
    OR NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.timezone AND name NOT LIKE 'posix/%' AND name NOT LIKE 'right/%') THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_member_eligibility()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.warehouses w
    WHERE (w.organization_id,w.id) = (NEW.organization_id,NEW.warehouse_id) AND w.status = 'active')
    OR NOT EXISTS (SELECT FROM public.memberships m
    WHERE (m.organization_id,m.id) = (NEW.organization_id,NEW.membership_id) AND m.status = 'active')
    OR NOT EXISTS (SELECT FROM public.f04_grants(NEW.organization_id,NEW.membership_id) g
      WHERE g.role_id = NEW.role_id AND g.permission_key = 'warehouse:read'
        AND g.role_key IN ('warehouse_manager','procurement_manager','sales_employee','inventory_staff')) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_scope(p_org uuid, p_actor uuid, p_permission text)
RETURNS TABLE(role_id uuid, all_locations boolean, warehouse_ids uuid[])
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.role_id, g.role_key IN ('owner','operations_manager'),
    ARRAY(SELECT wm.warehouse_id FROM public.warehouse_members wm
      JOIN public.warehouses w ON (w.organization_id,w.id) = (wm.organization_id,wm.warehouse_id)
      WHERE wm.organization_id = p_org AND wm.membership_id = p_actor AND wm.role_id = g.role_id AND w.status = 'active'
      ORDER BY wm.warehouse_id)
  FROM public.f04_grants(p_org,p_actor) g
  WHERE g.permission_key = p_permission
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_grant_scope(p_org uuid, p_session text, p_permission text, p_locations uuid[])
RETURNS TABLE(role_id uuid, all_locations boolean, warehouse_ids uuid[])
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid;
BEGIN
  IF p_locations IS NULL OR cardinality(p_locations) NOT BETWEEN 1 AND 50 OR array_position(p_locations,NULL::uuid) IS NOT NULL
    THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  SELECT member_id INTO actor FROM public.f03_lock(p_org,p_session,false);
  IF actor IS NULL THEN RETURN; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF EXISTS (SELECT FROM unnest(p_locations) location(id) WHERE NOT EXISTS (
    SELECT FROM public.warehouses w WHERE w.organization_id = p_org AND w.id = location.id AND w.status = 'active'
  )) THEN RETURN; END IF;
  RETURN QUERY SELECT s.role_id,s.all_locations,s.warehouse_ids FROM public.f06_scope(p_org,actor,p_permission) s
    WHERE s.all_locations OR p_locations <@ s.warehouse_ids;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_summary(w public.warehouses)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id',w.id,'code',w.code,'name',w.name,'locality',w.locality,'country',w.country,
    'timezone',w.timezone,'status',w.status,'version',w.version)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_detail(w public.warehouses)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.f06_summary(w) || jsonb_build_object(
    'address',jsonb_build_object('line1',w.line1,'line2',w.line2,'locality',w.locality,'region',w.region,
      'country',w.country,'postalCode',w.postal_code),
    'phone',w.phone,'archivedAt',w.archived_at,
    'coordinates',CASE WHEN w.latitude IS NOT NULL THEN
      jsonb_build_object('latitude',w.latitude::text,'longitude',w.longitude::text) END,
    'capacity',CASE WHEN w.capacity_value IS NOT NULL THEN
      jsonb_build_object('dimension',w.capacity_dimension,'unit',w.capacity_unit,'value',w.capacity_value::text) END)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_read_warehouse(p_org uuid,p_session text,p_id uuid,p_status text,p_search text,
  p_after text,p_order text,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org,p_session,'warehouse:read');
  needle text := normalize(casefold(coalesce(p_search,'') COLLATE pg_catalog."pg_unicode_fast"),NFC);
  result jsonb;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('active','archived','all') OR p_order IS NULL OR p_order NOT IN ('asc','desc')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR char_length(needle) > 240
    THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_id IS NOT NULL THEN
    SELECT public.f06_detail(w) INTO result FROM public.warehouses w
    WHERE w.organization_id = p_org AND w.id = p_id AND EXISTS (
      SELECT FROM public.f06_scope(p_org,actor,'warehouse:read') s
      WHERE s.all_locations OR (w.status = 'active' AND w.id = ANY(s.warehouse_ids))
    );
    IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
    RETURN result;
  END IF;
  WITH scope AS MATERIALIZED (SELECT * FROM public.f06_scope(p_org,actor,'warehouse:read')),
    matches AS MATERIALIZED (
      SELECT w FROM public.warehouses w WHERE w.organization_id = p_org
      AND (p_status = 'all' OR p_status = w.status)
      AND EXISTS (SELECT FROM scope s WHERE s.all_locations OR (w.status = 'active' AND w.id = ANY(s.warehouse_ids)))
      AND (needle = '' OR strpos(lower(w.code COLLATE pg_catalog."C"),needle) > 0
        OR strpos(normalize(casefold(w.name COLLATE pg_catalog."pg_unicode_fast"),NFC),needle) > 0)
    ), page AS (
      SELECT w,(w).code COLLATE pg_catalog."C" AS code FROM matches
      WHERE p_after IS NULL OR (p_order = 'asc' AND (w).code COLLATE pg_catalog."C" > p_after COLLATE pg_catalog."C")
        OR (p_order = 'desc' AND (w).code COLLATE pg_catalog."C" < p_after COLLATE pg_catalog."C")
      ORDER BY CASE WHEN p_order = 'asc' THEN (w).code COLLATE pg_catalog."C" END,
        CASE WHEN p_order = 'desc' THEN (w).code COLLATE pg_catalog."C" END DESC LIMIT p_limit + 1
    )
  SELECT jsonb_build_object('items',coalesce((
    SELECT jsonb_agg(public.f06_summary(w) ORDER BY CASE WHEN p_order = 'asc' THEN code END,
      CASE WHEN p_order = 'desc' THEN code END DESC) FROM page), '[]'::jsonb),
    'total',(SELECT count(*) FROM matches)) INTO result;
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_write_warehouse(p_org uuid,p_session text,p_command text,p_id uuid,p_version integer,
  p_payload jsonb,p_key text,p_request text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  permission text := CASE WHEN p_command = 'archive' THEN 'warehouse:archive' ELSE 'warehouse:write' END;
  actor uuid := public.f04_owner(p_org,p_session,permission);
  previous public.warehouses%ROWTYPE;
  result public.warehouses%ROWTYPE;
  input public.warehouses%ROWTYPE;
  fingerprint text;
  retired integer;
BEGIN
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_command = 'create' THEN
    IF p_key IS NULL OR p_key COLLATE pg_catalog."C" !~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
      OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
    fingerprint := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
    SELECT w.* INTO result FROM public.warehouses w WHERE w.organization_id = p_org AND w.creation_actor = actor AND w.creation_key = p_key;
    IF FOUND THEN
      IF result.creation_hash IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION USING ERRCODE = 'SG004'; END IF;
      RETURN jsonb_build_object('id',result.id);
    END IF;
    IF p_payload->'onboarding' = 'true'::jsonb AND EXISTS (
      SELECT FROM public.organizations WHERE id=p_org AND warehouse_completed_at IS NOT NULL
    ) THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  ELSIF p_command IN ('edit','archive') THEN
    SELECT w.* INTO previous FROM public.warehouses w WHERE w.organization_id = p_org AND w.id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
    IF previous.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION USING ERRCODE = 'SG412'; END IF;
    IF previous.status <> 'active' THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  ELSE RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  IF p_command IN ('create','edit') THEN
    IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
    SELECT * INTO input FROM jsonb_populate_record(NULL::public.warehouses,p_payload);
  END IF;
  IF p_command = 'create' THEN
    INSERT INTO public.warehouses (organization_id,code,name,line1,line2,locality,region,country,postal_code,phone,timezone,
      latitude,longitude,capacity_dimension,capacity_unit,capacity_value,creation_actor,creation_key,creation_hash)
    SELECT p_org,input.code,input.name,input.line1,input.line2,input.locality,input.region,input.country,input.postal_code,input.phone,
      coalesce(input.timezone,o.timezone),input.latitude,input.longitude,input.capacity_dimension,input.capacity_unit,input.capacity_value,
      actor,p_key,fingerprint FROM public.organizations o WHERE o.id = p_org RETURNING * INTO result;
    UPDATE public.organizations SET warehouse_completed_at = clock_timestamp(),updated_at = clock_timestamp()
      WHERE id = p_org AND warehouse_completed_at IS NULL;
  ELSIF p_command = 'edit' THEN
    UPDATE public.warehouses SET name=input.name,line1=input.line1,line2=input.line2,locality=input.locality,region=input.region,
      country=input.country,postal_code=input.postal_code,phone=input.phone,timezone=input.timezone,
      latitude=input.latitude,longitude=input.longitude,capacity_dimension=input.capacity_dimension,
      capacity_unit=input.capacity_unit,capacity_value=input.capacity_value,version=previous.version+1,updated_at=clock_timestamp()
      WHERE organization_id=p_org AND id=p_id RETURNING * INTO result;
  ELSE
    -- F07, F09, F10 and F11 add their obligation checks here under the same organization write lock.
    DELETE FROM public.warehouse_members WHERE organization_id=p_org AND warehouse_id=p_id;
    GET DIAGNOSTICS retired = ROW_COUNT;
    UPDATE public.warehouses SET status='archived',archived_at=clock_timestamp(),updated_at=clock_timestamp(),version=previous.version+1
      WHERE organization_id=p_org AND id=p_id RETURNING * INTO result;
  END IF;
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,before,after,request_id)
  VALUES (p_org,actor,'warehouse.' || p_command,'warehouse',result.id,
    CASE WHEN previous.id IS NOT NULL THEN jsonb_build_object('version',previous.version,'status',previous.status) END,
    jsonb_strip_nulls(jsonb_build_object('version',result.version,'status',result.status,'retiredAssignments',retired)),p_request);
  RETURN CASE WHEN p_command='create' THEN jsonb_build_object('id',result.id) ELSE public.f06_detail(result) END;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_eligible_roles(p_org uuid,p_member uuid)
RETURNS TABLE(role_id uuid, created_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.role_id,mr.created_at FROM public.f04_grants(p_org,p_member) g
  JOIN public.membership_roles mr ON (mr.organization_id,mr.membership_id,mr.role_id) = (p_org,p_member,g.role_id)
  JOIN public.memberships m ON (m.organization_id,m.id) = (p_org,p_member)
  WHERE m.status = 'active' AND g.permission_key = 'warehouse:read'
    AND g.role_key IN ('warehouse_manager','procurement_manager','sales_employee','inventory_staff')
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_staff(p_org uuid,p_session text,p_warehouse uuid,p_after uuid,p_search text,p_assigned boolean,p_limit integer)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org,p_session,'warehouse:staff:manage');
  needle text := normalize(casefold(coalesce(p_search,'') COLLATE pg_catalog."pg_unicode_fast"),NFC);
BEGIN
  IF NOT EXISTS (SELECT FROM public.organizations WHERE id=p_org AND owner_membership_id=actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR char_length(needle) > 240 THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  IF NOT EXISTS (SELECT FROM public.warehouses WHERE organization_id=p_org AND id=p_warehouse AND status='active') THEN
    RAISE EXCEPTION USING ERRCODE = 'SG404';
  END IF;
  RETURN QUERY
    SELECT jsonb_build_object('id',m.id,'name',u.name,'assigned',a.assigned)
    FROM public.memberships m JOIN public.users u ON u.id=m.user_id
    CROSS JOIN LATERAL (SELECT EXISTS (SELECT FROM public.warehouse_members wm
      WHERE wm.organization_id=p_org AND wm.membership_id=m.id AND wm.warehouse_id=p_warehouse) AS assigned) a
    WHERE m.organization_id=p_org AND m.id<>actor AND m.status='active'
      AND (p_after IS NULL OR m.id>p_after)
      AND (p_assigned IS DISTINCT FROM true OR a.assigned)
      AND (needle='' OR strpos(normalize(casefold(u.name COLLATE pg_catalog."pg_unicode_fast"),NFC),needle)>0)
      AND EXISTS (SELECT FROM public.f06_eligible_roles(p_org,m.id))
    ORDER BY m.id LIMIT p_limit+1;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_member_state(p_org uuid,p_member uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH roles AS MATERIALIZED (SELECT * FROM public.f06_eligible_roles(p_org,p_member)),
  edges AS MATERIALIZED (
    SELECT wm.id,wm.warehouse_id FROM public.warehouse_members wm JOIN roles r ON r.role_id=wm.role_id
    WHERE wm.organization_id=p_org AND wm.membership_id=p_member
  )
  SELECT jsonb_build_object('warehouseIds',ARRAY(SELECT DISTINCT warehouse_id FROM edges ORDER BY warehouse_id),
    'revision',encode(sha256(convert_to(jsonb_build_array(
      ARRAY(SELECT jsonb_build_array(role_id,extract(epoch FROM created_at)) FROM roles ORDER BY role_id),
      ARRAY(SELECT id FROM edges ORDER BY id))::text,'UTF8')),'hex'))
  WHERE EXISTS (SELECT FROM roles)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_member_locations(p_org uuid,p_session text,p_member uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org,p_session,'warehouse:staff:manage');
  result jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM public.organizations WHERE id=p_org AND owner_membership_id=actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  IF actor = p_member THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  result := public.f06_member_state(p_org,p_member);
  IF result IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  RETURN result;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f06_replace_locations(p_org uuid,p_session text,p_member uuid,p_locations uuid[],
  p_revision text,p_request text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_owner(p_org,p_session,'warehouse:staff:manage');
  previous jsonb;
  result jsonb;
  removed integer;
  added integer;
BEGIN
  IF actor = p_member THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  IF p_locations IS NULL OR cardinality(p_locations)>50 OR array_position(p_locations,NULL::uuid) IS NOT NULL OR
    (SELECT count(DISTINCT id) FROM unnest(p_locations) location(id)) <> cardinality(p_locations)
    THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  previous := public.f06_member_state(p_org,p_member);
  IF previous IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF previous->>'revision' IS DISTINCT FROM p_revision THEN RAISE EXCEPTION USING ERRCODE = 'SG412'; END IF;
  IF (SELECT count(*) FROM public.warehouses w WHERE w.organization_id=p_org AND w.id=ANY(p_locations) AND w.status='active')
    <> cardinality(p_locations) THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  DELETE FROM public.warehouse_members wm WHERE wm.organization_id=p_org AND wm.membership_id=p_member
    AND NOT (wm.warehouse_id=ANY(p_locations));
  GET DIAGNOSTICS removed = ROW_COUNT;
  INSERT INTO public.warehouse_members(organization_id,warehouse_id,membership_id,role_id)
    SELECT p_org,w.id,p_member,r.role_id FROM unnest(p_locations) w(id) CROSS JOIN public.f06_eligible_roles(p_org,p_member) r
    ON CONFLICT (organization_id,warehouse_id,membership_id,role_id) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  result := public.f06_member_state(p_org,p_member);
  IF added>0 OR removed>0 THEN
    INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,before,after,request_id)
    VALUES(p_org,actor,'warehouse.assignments_replaced','member',p_member,
      jsonb_build_object('warehouseIds',previous->'warehouseIds'),
      jsonb_build_object('warehouseIds',result->'warehouseIds','edgesAdded',added,'edgesRemoved',removed),p_request);
  END IF;
  RETURN result;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  proc record;
  runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
BEGIN
  FOR proc IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND left(p.proname,4)='f06_'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',proc.signature);
    IF proc.proname IN ('f06_read_warehouse','f06_write_warehouse','f06_grant_scope',
      'f06_staff','f06_member_locations','f06_replace_locations') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,runtime);
    ELSIF proc.proname IN ('f06_seed_role','f06_warehouse_identity','f06_member_eligibility') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',proc.signature,session_user);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f06_seed_role AFTER INSERT ON public.roles
  FOR EACH ROW EXECUTE FUNCTION public.f06_seed_role();
--> statement-breakpoint
CREATE TRIGGER f06_warehouse_identity BEFORE INSERT OR UPDATE ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.f06_warehouse_identity();
--> statement-breakpoint
CREATE TRIGGER f06_member_eligibility BEFORE INSERT ON public.warehouse_members
  FOR EACH ROW EXECUTE FUNCTION public.f06_member_eligibility();
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
DO $$
BEGIN
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f06_seed_role(),public.f06_warehouse_identity(),public.f06_member_eligibility() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
