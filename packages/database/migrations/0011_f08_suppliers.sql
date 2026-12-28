CREATE TABLE "supplier_price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"mapping_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"effective_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unit_price" numeric NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "supplier_price_version_key" UNIQUE("organization_id","mapping_id","version"),
	CONSTRAINT "supplier_price_terms" CHECK ("supplier_price_history"."version">0 AND "supplier_price_history"."unit_price">=0 AND "supplier_price_history"."unit_price"<100000000000000
    AND scale("supplier_price_history"."unit_price")<=4 AND "supplier_price_history"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "supplier_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"supplier_sku" text NOT NULL,
	"unit_price" numeric NOT NULL,
	"currency" text NOT NULL,
	"minimum" bigint NOT NULL,
	"multiple" bigint NOT NULL,
	"lead_days" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_product_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "supplier_product_variant_key" UNIQUE("organization_id","supplier_id","variant_id"),
	CONSTRAINT "supplier_product_sku_key" UNIQUE("organization_id","supplier_id","supplier_sku"),
	CONSTRAINT "supplier_product_terms" CHECK ("supplier_products"."supplier_sku" ~ '^[A-Z0-9][A-Z0-9._/-]{0,63}$'
    AND "supplier_products"."unit_price">=0 AND "supplier_products"."unit_price"<100000000000000 AND scale("supplier_products"."unit_price")<=4
    AND "supplier_products"."currency" ~ '^[A-Z]{3}$' AND "supplier_products"."minimum">0 AND "supplier_products"."multiple">0
    AND "supplier_products"."lead_days" BETWEEN 0 AND 3650 AND "supplier_products"."version">0)
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"email" text,
	"phone" text,
	"address" text,
	"gstin" text,
	"payment_terms" text,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "supplier_fields" CHECK ("suppliers"."version">0 AND char_length("suppliers"."name") BETWEEN 1 AND 120
    AND "suppliers"."name"=btrim("suppliers"."name") AND char_length("suppliers"."contact_name") BETWEEN 1 AND 120 IS NOT FALSE
    AND ("suppliers"."email" IS NULL OR (char_length("suppliers"."email")<=254 AND "suppliers"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
    AND ("suppliers"."phone" IS NULL OR "suppliers"."phone" ~ '^[+0-9][0-9 .()/-]{3,31}$')
    AND ("suppliers"."address" IS NULL OR char_length("suppliers"."address") BETWEEN 1 AND 400)
    AND ("suppliers"."gstin" IS NULL OR "suppliers"."gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
    AND ("suppliers"."payment_terms" IS NULL OR char_length("suppliers"."payment_terms") BETWEEN 1 AND 240))
);
--> statement-breakpoint
ALTER TABLE "supplier_price_history" ADD CONSTRAINT "supplier_price_mapping_fk" FOREIGN KEY ("organization_id","mapping_id") REFERENCES "public"."supplier_products"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_product_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_products" ADD CONSTRAINT "supplier_product_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_product_variant_idx" ON "supplier_products" USING btree ("organization_id","variant_id");--> statement-breakpoint
CREATE INDEX "supplier_directory_idx" ON "suppliers" USING btree ("organization_id","active","id");
--> statement-breakpoint
DO $$
DECLARE
  helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
  relation text;
BEGIN
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I',helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I',helper);
  FOREACH relation IN ARRAY ARRAY['suppliers','supplier_products','supplier_price_history'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY f08_tenant ON public.%I TO %I USING
      (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)
      WITH CHECK (organization_id=nullif(current_setting(''app.organization_id'',true),'''')::uuid)',relation,helper);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I',relation,helper);
    IF relation <> 'supplier_price_history' THEN
      EXECUTE format('GRANT UPDATE ON public.%I TO %I',relation,helper);
    END IF;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I',helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active=true WHERE key IN ('supplier:read','supplier:write','purchase:cost:read');
--> statement-breakpoint
CREATE FUNCTION public.f08_profile(s public.suppliers,p_finance boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('id',s.id,'name',s.name,'contactName',s.contact_name,'email',s.email,
    'phone',s.phone,'address',s.address,'gstin',s.gstin,'active',s.active,'version',s.version)
    || CASE WHEN p_finance THEN jsonb_build_object('paymentTerms',s.payment_terms) ELSE '{}'::jsonb END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f08_read(p_org uuid,p_session text,p_action text,p_supplier uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,false);
  finance boolean;
  s public.suppliers;
  result jsonb;
  cursor_id uuid := (p_input->>'after')::uuid;
  page_size integer := 50;
BEGIN
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) g WHERE g.permission_key='supplier:read')
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  finance := EXISTS (SELECT FROM public.f04_grants(p_org,actor) g WHERE g.permission_key='purchase:cost:read');
  IF p_action='list' THEN
    SELECT jsonb_agg(public.f08_profile(items,finance) ORDER BY items.id) INTO result
    FROM (SELECT supplier.* FROM public.suppliers supplier WHERE supplier.organization_id=p_org
      AND (cursor_id IS NULL OR supplier.id>cursor_id)
      AND (coalesce(p_input->>'status','active')='all' OR supplier.active=(coalesce(p_input->>'status','active')='active'))
      AND (p_input->>'search' IS NULL OR strpos(lower(concat_ws(' ',supplier.name,supplier.contact_name,supplier.email)),lower(p_input->>'search'))>0)
      ORDER BY supplier.id LIMIT page_size+1) items;
  ELSE
    SELECT * INTO s FROM public.suppliers WHERE (organization_id,id)=(p_org,p_supplier);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    CASE p_action
      WHEN 'detail' THEN RETURN public.f08_profile(s,finance);
      WHEN 'products' THEN
        SELECT jsonb_agg(row_data ORDER BY id) INTO result FROM (
          SELECT m.id,jsonb_build_object('id',m.id,'variantId',m.variant_id,'sku',v.sku,'name',p.name,
            'supplierSku',m.supplier_sku,'minimum',m.minimum::text,'multiple',m.multiple::text,'leadDays',m.lead_days,
            'active',m.active,'eligible',s.active AND m.active AND NOT v.archived AND NOT p.archived,'version',m.version)
            || CASE WHEN finance THEN jsonb_build_object('unitPrice',trim_scale(m.unit_price)::text,'currency',m.currency,
              'basePerUnit',v.base_per_unit::text) ELSE '{}'::jsonb END AS row_data
          FROM public.supplier_products m JOIN public.product_variants v ON (v.organization_id,v.id)=(m.organization_id,m.variant_id)
          JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
          WHERE (m.organization_id,m.supplier_id)=(p_org,p_supplier) AND (cursor_id IS NULL OR m.id>cursor_id)
          ORDER BY m.id LIMIT page_size+1
        ) page;
      WHEN 'prices' THEN
        IF NOT finance THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
        SELECT jsonb_agg(row_data ORDER BY id) INTO result FROM (
          SELECT h.id,jsonb_build_object('id',h.id,'mappingId',h.mapping_id,'supplierSku',m.supplier_sku,
            'version',h.version,'unitPrice',trim_scale(h.unit_price)::text,'currency',h.currency,'effectiveAt',h.effective_at) AS row_data
          FROM public.supplier_price_history h JOIN public.supplier_products m ON (m.organization_id,m.id)=(h.organization_id,h.mapping_id)
          WHERE (h.organization_id,m.supplier_id)=(p_org,p_supplier) AND (cursor_id IS NULL OR h.id>cursor_id)
          ORDER BY h.id LIMIT page_size+1
        ) page;
      ELSE RAISE EXCEPTION USING ERRCODE='SG422';
    END CASE;
  END IF;
  result := coalesce(result,'[]'::jsonb);
  RETURN jsonb_build_object('items',result-page_size,'nextCursor',
    CASE WHEN jsonb_array_length(result)>page_size THEN result->(page_size-1)->>'id' END);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f08_write(p_org uuid,p_session text,p_action text,p_id uuid,p_input jsonb,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid := public.f07_actor(p_org,p_session,true);
  finance boolean;
  s public.suppliers;
  mapping public.supplier_products;
  amount numeric;
  denomination text := p_input->>'currency';
  scope_id uuid := p_id;
  resource text := 'supplier';
  record_price boolean := false;
BEGIN
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org,actor) g WHERE g.permission_key='supplier:write')
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  finance := EXISTS (SELECT FROM public.f04_grants(p_org,actor) g WHERE g.permission_key='purchase:cost:read');
  IF (p_action IN ('map','terms') OR p_input->>'paymentTerms' IS NOT NULL) AND NOT finance
    THEN RAISE EXCEPTION USING ERRCODE='SG403'; END IF;
  IF p_action='terms' THEN
    SELECT * INTO mapping FROM public.supplier_products WHERE (organization_id,id)=(p_org,p_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF mapping.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
    scope_id := mapping.supplier_id;
  END IF;
  IF p_action<>'create' THEN
    SELECT * INTO s FROM public.suppliers WHERE (organization_id,id)=(p_org,scope_id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
    IF NOT s.active THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
    IF p_action IN ('edit','archive') AND s.version IS DISTINCT FROM (p_input->>'version')::integer
      THEN RAISE EXCEPTION USING ERRCODE='SG412'; END IF;
  END IF;
  CASE p_action
    WHEN 'create' THEN
      INSERT INTO public.suppliers(organization_id,name,contact_name,email,phone,address,gstin,payment_terms)
      VALUES(p_org,p_input->>'name',p_input->>'contactName',p_input->>'email',p_input->>'phone',
        p_input->>'address',p_input->>'gstin',p_input->>'paymentTerms') RETURNING * INTO s;
    WHEN 'edit' THEN
      UPDATE public.suppliers SET name=p_input->>'name',contact_name=p_input->>'contactName',email=p_input->>'email',
        phone=p_input->>'phone',address=p_input->>'address',gstin=p_input->>'gstin',
        payment_terms=CASE WHEN finance THEN p_input->>'paymentTerms' ELSE payment_terms END,
        version=version+1,updated_at=clock_timestamp()
      WHERE (organization_id,id)=(p_org,p_id) RETURNING * INTO s;
    WHEN 'archive' THEN
      UPDATE public.suppliers SET active=false,version=version+1,updated_at=clock_timestamp()
      WHERE (organization_id,id)=(p_org,p_id) RETURNING * INTO s;
    WHEN 'map','terms' THEN
      resource := 'supplier_product';
      IF p_input->>'unitPrice' IS NULL OR p_input->>'unitPrice' !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,4})?$'
        OR denomination IS DISTINCT FROM (SELECT currency FROM public.organizations WHERE id=p_org)
        OR p_input->>'minimum' !~ '^[1-9][0-9]{0,18}$' OR p_input->>'multiple' !~ '^[1-9][0-9]{0,18}$'
        THEN RAISE EXCEPTION USING ERRCODE='SG422'; END IF;
      amount := (p_input->>'unitPrice')::numeric;
      IF (p_action='map' OR (p_input->>'active')::boolean) AND NOT EXISTS (
        SELECT FROM public.product_variants v JOIN public.products p ON (p.organization_id,p.id)=(v.organization_id,v.product_id)
        JOIN public.units_of_measure u ON (u.organization_id,u.id)=(v.organization_id,v.unit_id)
        WHERE (v.organization_id,v.id)=(p_org,coalesce(mapping.variant_id,(p_input->>'variantId')::uuid)) AND NOT (p.archived OR v.archived))
        THEN RAISE EXCEPTION USING ERRCODE='SG404'; END IF;
      IF p_action='map' THEN
        INSERT INTO public.supplier_products(organization_id,supplier_id,variant_id,supplier_sku,unit_price,currency,minimum,multiple,lead_days,active)
        VALUES(p_org,s.id,(p_input->>'variantId')::uuid,p_input->>'supplierSku',amount,denomination,
          (p_input->>'minimum')::bigint,(p_input->>'multiple')::bigint,(p_input->>'leadDays')::integer,(p_input->>'active')::boolean)
        RETURNING * INTO mapping;
        record_price := true;
      ELSE
        record_price := (mapping.unit_price,mapping.currency) IS DISTINCT FROM (amount,denomination);
        UPDATE public.supplier_products SET supplier_sku=p_input->>'supplierSku',unit_price=amount,currency=denomination,
          minimum=(p_input->>'minimum')::bigint,multiple=(p_input->>'multiple')::bigint,lead_days=(p_input->>'leadDays')::integer,
          active=(p_input->>'active')::boolean,version=version+1,updated_at=clock_timestamp()
        WHERE (organization_id,id)=(p_org,p_id) RETURNING * INTO mapping;
      END IF;
      IF record_price THEN
        INSERT INTO public.supplier_price_history(organization_id,mapping_id,version,effective_at,unit_price,currency)
        VALUES(p_org,mapping.id,mapping.version,clock_timestamp(),amount,denomination);
      END IF;
      UPDATE public.organizations SET catalog_currency_locked=true WHERE id=p_org AND NOT catalog_currency_locked;
    ELSE RAISE EXCEPTION USING ERRCODE='SG422';
  END CASE;
  scope_id := coalesce(mapping.id,s.id);
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_org,actor,'supplier.'||p_action,resource,scope_id,
    jsonb_build_object('supplierId',s.id,'version',coalesce(mapping.version,s.version)),p_request);
  RETURN jsonb_build_object('id',scope_id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f08_catalog_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='products' THEN
    IF NEW.archived AND NOT OLD.archived AND EXISTS (
      SELECT FROM public.supplier_products m JOIN public.suppliers s ON (s.organization_id,s.id)=(m.organization_id,m.supplier_id)
      JOIN public.product_variants v ON (v.organization_id,v.id)=(m.organization_id,m.variant_id)
      WHERE (v.organization_id,v.product_id)=(OLD.organization_id,OLD.id) AND m.active AND s.active
    ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  ELSIF EXISTS (
    SELECT FROM public.supplier_products m JOIN public.suppliers s ON (s.organization_id,s.id)=(m.organization_id,m.supplier_id)
    WHERE (m.organization_id,m.variant_id)=(OLD.organization_id,OLD.id)
      AND (((NEW.unit_id,NEW.base_per_unit) IS DISTINCT FROM (OLD.unit_id,OLD.base_per_unit))
        OR (NEW.archived AND NOT OLD.archived AND m.active AND s.active))
  ) THEN RAISE EXCEPTION USING ERRCODE='SG409'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  runtime name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_runtime' ELSE 'supplygrid_app' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f08_profile(public.suppliers,boolean),public.f08_read(uuid,text,text,uuid,jsonb),
    public.f08_write(uuid,text,text,uuid,jsonb,text),public.f08_catalog_guard() FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f08_read(uuid,text,text,uuid,jsonb),
    public.f08_write(uuid,text,text,uuid,jsonb,text) TO %I',runtime);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f08_catalog_guard() TO %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f08_product_archive BEFORE UPDATE OF archived ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.f08_catalog_guard();
--> statement-breakpoint
CREATE TRIGGER f08_variant_archive BEFORE UPDATE OF archived,unit_id,base_per_unit ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION public.f08_catalog_guard();
--> statement-breakpoint
DO $$
DECLARE helper name := CASE current_database() WHEN 'supplygrid_test' THEN 'supplygrid_test_tenant_bootstrap' ELSE 'supplygrid_tenant_bootstrap' END;
BEGIN
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('SET LOCAL ROLE %I',helper);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION public.f08_catalog_guard() FROM %I',session_user);
END
$$;
--> statement-breakpoint
RESET ROLE;
