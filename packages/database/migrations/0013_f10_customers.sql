CREATE TABLE "customer_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"label" text NOT NULL,
	"address" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "customer_address_scope" UNIQUE("organization_id","customer_id","id"),
	CONSTRAINT "customer_address_fields" CHECK ("customer_addresses"."version" > 0 AND char_length("customer_addresses"."label") BETWEEN 1 AND 80
    AND "customer_addresses"."label" = btrim("customer_addresses"."label") AND "customer_addresses"."label" !~ '[[:cntrl:]]'
    AND char_length("customer_addresses"."address") BETWEEN 1 AND 400 AND "customer_addresses"."address" = btrim("customer_addresses"."address")
    AND "customer_addresses"."address" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"email" text,
	"phone" text,
	"gstin" text,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "customer_fields" CHECK ("customers"."version" > 0 AND char_length("customers"."name") BETWEEN 1 AND 120
    AND "customers"."name" = btrim("customers"."name") AND "customers"."name" !~ '[[:cntrl:]]'
    AND ("customers"."contact_name" IS NULL OR (char_length("customers"."contact_name") BETWEEN 1 AND 120 AND "customers"."contact_name" !~ '[[:cntrl:]]'))
    AND ("customers"."email" IS NULL OR (char_length("customers"."email") <= 254 AND "customers"."email" !~ '[[:cntrl:]]'
      AND "customers"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
    AND ("customers"."phone" IS NULL OR "customers"."phone" ~ '^[+0-9][0-9 .()/-]{3,31}$')
    AND ("customers"."gstin" IS NULL OR "customers"."gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'))
);
--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_address_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_directory_idx" ON "customers" USING btree ("organization_id","active","id");
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOREACH relation IN ARRAY ARRAY['customers','customer_addresses'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f10_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,helper);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO %I',relation,helper);
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('customer:read','sales:create');
--> statement-breakpoint
CREATE FUNCTION public.f10_customer_profile(c public.customers)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('id',c.id,'name',c.name,'contactName',c.contact_name,'email',c.email,
    'phone',c.phone,'gstin',c.gstin,'active',c.active,'version',c.version)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_customer_read(p_org uuid,p_session text,p_id uuid,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  customer public.customers;
  cursor_id uuid := (p_filter->>'after')::uuid;
  status_filter text := coalesce(p_filter->>'status','active');
  search_filter text := p_filter->>'search';
  result jsonb;
BEGIN
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) g WHERE g.permission_key='customer:read')
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO customer FROM public.customers WHERE (organization_id,id)=(p_org,p_id);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',a.label,'address',a.address,'version',a.version)
      ORDER BY a.label,a.id),'[]'::jsonb) INTO result FROM public.customer_addresses a
      WHERE (a.organization_id,a.customer_id)=(p_org,p_id) AND a.active;
    RETURN public.f10_customer_profile(customer) || jsonb_build_object('addresses',result);
  END IF;
  IF status_filter NOT IN ('active','archived','all') OR char_length(search_filter)>120
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  SELECT coalesce(jsonb_agg(public.f10_customer_profile(items) ORDER BY items.id),'[]'::jsonb) INTO result
  FROM (SELECT c.* FROM public.customers c WHERE c.organization_id=p_org
    AND (cursor_id IS NULL OR c.id>cursor_id)
    AND (status_filter='all' OR c.active=(status_filter='active'))
    AND (search_filter IS NULL OR strpos(lower(concat_ws(' ',c.name,c.contact_name,c.email,c.phone)),lower(search_filter))>0)
    ORDER BY c.id LIMIT 51) items;
  RETURN jsonb_build_object('items',result-50,'nextCursor',CASE WHEN jsonb_array_length(result)=51 THEN result->49->>'id' END);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f10_customer_write(p_org uuid,p_session text,p_command text,p_id uuid,p_address uuid,p_input jsonb,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  customer public.customers;
  address_row public.customer_addresses;
  resource text := 'customer';
  resource_id uuid;
  resource_version integer;
BEGIN
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key='customer:read') OR
     NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) WHERE permission_key='sales:create')
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF p_command IN ('archive','archive-address') AND NOT EXISTS (
    SELECT FROM public.organizations WHERE id=p_org AND owner_membership_id=actor
  ) THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR octet_length(p_input::text)>4096
    OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
  IF p_command<>'create' THEN
    SELECT * INTO customer FROM public.customers WHERE (organization_id,id)=(p_org,p_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF NOT customer.active THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    IF p_command IN ('edit','archive') AND customer.version IS DISTINCT FROM (p_input->>'version')::integer
      THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  END IF;
  IF p_command IN ('edit-address','archive-address') THEN
    SELECT * INTO address_row FROM public.customer_addresses
      WHERE (organization_id,customer_id,id)=(p_org,p_id,p_address) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF NOT address_row.active THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    IF address_row.version IS DISTINCT FROM (p_input->>'version')::integer
      THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  END IF;
  CASE p_command
    WHEN 'create' THEN
      INSERT INTO public.customers(organization_id,name,contact_name,email,phone,gstin)
      VALUES(p_org,p_input->>'name',p_input->>'contactName',p_input->>'email',p_input->>'phone',p_input->>'gstin')
      RETURNING * INTO customer;
    WHEN 'edit' THEN
      UPDATE public.customers SET name=p_input->>'name',contact_name=p_input->>'contactName',email=p_input->>'email',
        phone=p_input->>'phone',gstin=p_input->>'gstin',version=version+1,updated_at=clock_timestamp()
      WHERE (organization_id,id)=(p_org,p_id) RETURNING * INTO customer;
    WHEN 'archive' THEN
      UPDATE public.customers SET active=false,version=version+1,updated_at=clock_timestamp()
      WHERE (organization_id,id)=(p_org,p_id) RETURNING * INTO customer;
    WHEN 'add-address' THEN
      IF (SELECT count(*) FROM public.customer_addresses WHERE (organization_id,customer_id)=(p_org,p_id) AND active)>=50
        THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
      INSERT INTO public.customer_addresses(organization_id,customer_id,label,address)
      VALUES(p_org,p_id,p_input->>'label',p_input->>'address') RETURNING * INTO address_row;
    WHEN 'edit-address' THEN
      UPDATE public.customer_addresses SET label=p_input->>'label',address=p_input->>'address',version=version+1
      WHERE (organization_id,customer_id,id)=(p_org,p_id,p_address) RETURNING * INTO address_row;
    WHEN 'archive-address' THEN
      UPDATE public.customer_addresses SET active=false,version=version+1
      WHERE (organization_id,customer_id,id)=(p_org,p_id,p_address) RETURNING * INTO address_row;
    ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END CASE;
  IF address_row.id IS NULL THEN
    resource_id := customer.id;
    resource_version := customer.version;
  ELSE
    resource := 'customer_address';
    resource_id := address_row.id;
    resource_version := address_row.version;
  END IF;
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_org,actor,'customers.'||p_command,resource,resource_id,jsonb_build_object('version',resource_version),p_request);
  RETURN jsonb_build_object('id',resource_id);
END
$$;
--> statement-breakpoint
DO $$
DECLARE runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f10_customer_profile(public.customers) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f10_customer_read(uuid,text,uuid,jsonb) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f10_customer_write(uuid,text,text,uuid,uuid,jsonb,text) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f10_customer_read(uuid,text,uuid,jsonb) TO %I',runtime);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f10_customer_write(uuid,text,text,uuid,uuid,jsonb,text) TO %I',runtime);
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
END
$$;
