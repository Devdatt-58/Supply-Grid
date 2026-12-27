CREATE TABLE "catalog_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"payload" jsonb,
	"sample" jsonb,
	"row_count" integer NOT NULL,
	"size_bytes" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "catalog_imports_state" CHECK ("catalog_imports"."row_count" BETWEEN 1 AND 1000 AND (
    ("catalog_imports"."confirmed_at" IS NULL AND "catalog_imports"."payload" IS NOT NULL AND "catalog_imports"."sample" IS NOT NULL
      AND jsonb_typeof("catalog_imports"."payload") = 'array' AND jsonb_array_length("catalog_imports"."payload") = "catalog_imports"."row_count" AND jsonb_typeof("catalog_imports"."sample") = 'array'
      AND "catalog_imports"."size_bytes" BETWEEN 1 AND 4194304 AND "catalog_imports"."size_bytes" = octet_length("catalog_imports"."payload"::text) + octet_length("catalog_imports"."sample"::text))
    OR ("catalog_imports"."confirmed_at" IS NOT NULL AND "catalog_imports"."payload" IS NULL AND "catalog_imports"."sample" IS NULL AND "catalog_imports"."size_bytes" = 0)))
);
--> statement-breakpoint
CREATE TABLE "product_barcodes" (
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"variant_id" uuid NOT NULL,
	CONSTRAINT "product_barcodes_pkey" PRIMARY KEY("organization_id","code"),
	CONSTRAINT "product_barcodes_owner" UNIQUE("organization_id","code","variant_id"),
	CONSTRAINT "product_barcodes_format" CHECK ("product_barcodes"."code" ~ '^([0-9]{14}|[A-Z0-9][A-Z0-9._-]{0,63})$')
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"barcode" text,
	"unit_id" uuid NOT NULL,
	"pack_multiple" bigint NOT NULL,
	"base_per_unit" bigint NOT NULL,
	"base_per_pack" bigint NOT NULL,
	"weight_mg" bigint,
	"attributes" jsonb NOT NULL,
	"purchase_price" numeric,
	"selling_price" numeric,
	"currency" text,
	"archived" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "product_variants_product_id" UNIQUE("organization_id","product_id","id"),
	CONSTRAINT "product_variants_sku" UNIQUE("organization_id","sku"),
	CONSTRAINT "variants_fields" CHECK ("product_variants"."sku" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND "product_variants"."version" > 0
    AND "product_variants"."pack_multiple" BETWEEN 1 AND 1000000 AND "product_variants"."base_per_unit" > 0
    AND "product_variants"."base_per_pack"::numeric = "product_variants"."base_per_unit"::numeric * "product_variants"."pack_multiple" AND ("product_variants"."weight_mg" IS NULL OR "product_variants"."weight_mg" > 0)
    AND jsonb_typeof("product_variants"."attributes") = 'object' AND octet_length("product_variants"."attributes"::text) <= 8000),
	CONSTRAINT "variants_prices" CHECK (("product_variants"."purchase_price" IS NULL OR ("product_variants"."purchase_price" >= 0 AND "product_variants"."purchase_price" < 100000000000000 AND scale("product_variants"."purchase_price") <= 4))
    AND ("product_variants"."selling_price" IS NULL OR ("product_variants"."selling_price" >= 0 AND "product_variants"."selling_price" < 100000000000000 AND scale("product_variants"."selling_price") <= 4))
    AND (((("product_variants"."purchase_price" IS NOT NULL OR "product_variants"."selling_price" IS NOT NULL)) AND "product_variants"."currency" IS NOT NULL AND "product_variants"."currency" ~ '^[A-Z]{3}$')
      OR ("product_variants"."purchase_price" IS NULL AND "product_variants"."selling_price" IS NULL AND "product_variants"."currency" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"category_id" uuid,
	"brand_id" uuid,
	"hsn" text,
	"batch_tracking" boolean NOT NULL,
	"expiry_tracking" boolean NOT NULL,
	"default_variant_id" uuid NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"creation_actor" uuid NOT NULL,
	"creation_key" text NOT NULL,
	"creation_hash" text NOT NULL,
	"creation_variant_id" uuid NOT NULL,
	CONSTRAINT "products_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "products_creation_key" UNIQUE("organization_id","creation_actor","creation_key"),
	CONSTRAINT "products_fields" CHECK (char_length("products"."name") BETWEEN 1 AND 120 AND char_length("products"."description") <= 1000
    AND ("products"."hsn" IS NULL OR "products"."hsn" ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$')
    AND (NOT "products"."expiry_tracking" OR "products"."batch_tracking") AND "products"."version" > 0
    AND "products"."creation_key" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$' AND "products"."creation_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "catalog_currency_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_imports" ADD CONSTRAINT "catalog_imports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_imports" ADD CONSTRAINT "catalog_imports_actor_fk" FOREIGN KEY ("organization_id","actor_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_barcodes" ADD CONSTRAINT "barcodes_tenant_variant_fk" FOREIGN KEY ("organization_id","variant_id") REFERENCES "public"."product_variants"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "variants_tenant_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."products"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "variants_tenant_unit_fk" FOREIGN KEY ("organization_id","unit_id") REFERENCES "public"."units_of_measure"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "variants_current_barcode_fk" FOREIGN KEY ("organization_id","barcode","id") REFERENCES "public"."product_barcodes"("organization_id","code","variant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_category_fk" FOREIGN KEY ("organization_id","category_id") REFERENCES "public"."categories"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_brand_fk" FOREIGN KEY ("organization_id","brand_id") REFERENCES "public"."brands"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_creation_actor_fk" FOREIGN KEY ("organization_id","creation_actor") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_default_variant_fk" FOREIGN KEY ("organization_id","id","default_variant_id") REFERENCES "public"."product_variants"("organization_id","product_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
CREATE INDEX "catalog_imports_expiry_idx" ON "catalog_imports" USING btree ("organization_id","expires_at","id");--> statement-breakpoint
CREATE INDEX "product_variants_unit_idx" ON "product_variants" USING btree ("organization_id","unit_id");--> statement-breakpoint
CREATE INDEX "products_active_category_idx" ON "products" USING btree ("organization_id","category_id") WHERE NOT "products"."archived";--> statement-breakpoint
CREATE INDEX "products_active_brand_idx" ON "products" USING btree ("organization_id","brand_id") WHERE NOT "products"."archived";
--> statement-breakpoint
DO $$
DECLARE
  helper name;
  relation name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected product migration database';
  END CASE;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I', helper);
  EXECUTE format('GRANT UPDATE (catalog_currency_locked, catalog_completed_at) ON public.organizations TO %I', helper);
  EXECUTE format('GRANT TRIGGER ON public.units_of_measure,public.categories,public.brands,public.organizations TO %I', helper);
  FOREACH relation IN ARRAY ARRAY['products','product_variants','product_barcodes','catalog_imports'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO %I', relation, helper);
    IF relation <> 'product_barcodes' THEN EXECUTE format('GRANT UPDATE ON public.%I TO %I', relation, helper); END IF;
    IF relation = 'catalog_imports' THEN EXECUTE format('GRANT DELETE ON public.%I TO %I', relation, helper); END IF;
    EXECUTE format($policy$
      CREATE POLICY f05_catalog_tenant ON public.%I TO %I
      USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
      WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
    $policy$, relation, helper);
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I', helper);
END
$$;
--> statement-breakpoint
UPDATE public.permissions SET active = true WHERE key = 'product:sell-price:read';
--> statement-breakpoint
INSERT INTO public.permissions(key, active) VALUES
  ('product:purchase-price:read', true), ('product:import', true), ('product:export', true);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f04_seed(p_org uuid)
RETURNS void LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.roles(organization_id, key, name, status) VALUES
    (p_org, 'operations_manager', 'Operations manager', 'active'),
    (p_org, 'warehouse_manager', 'Warehouse manager', 'active'),
    (p_org, 'procurement_manager', 'Procurement manager', 'active'),
    (p_org, 'sales_employee', 'Sales employee', 'active'),
    (p_org, 'inventory_staff', 'Inventory staff', 'active'),
    (p_org, 'delivery_personnel', 'Delivery personnel', 'inactive')
  ON CONFLICT (organization_id, key) DO NOTHING;
  INSERT INTO public.role_permissions(organization_id, role_id, role_key, permission_key)
  SELECT p_org, r.id, r.key, g.permission_key
  FROM public.roles r JOIN (
    SELECT * FROM public.f04_defaults()
    UNION ALL VALUES ('owner','product:purchase-price:read'), ('owner','product:import'), ('owner','product:export')
  ) g ON g.role_key = r.key WHERE r.organization_id = p_org
  ON CONFLICT DO NOTHING;
$$;
--> statement-breakpoint
INSERT INTO public.role_permissions(organization_id, role_id, role_key, permission_key)
SELECT r.organization_id, r.id, r.key, p.key FROM public.roles r
CROSS JOIN (VALUES ('product:purchase-price:read'), ('product:import'), ('product:export')) p(key)
WHERE r.key = 'owner' ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION public.f05_protect_master() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'units_of_measure' THEN
    IF (OLD.dimension, OLD.numerator, OLD.denominator, OLD.code) IS DISTINCT FROM
       (NEW.dimension, NEW.numerator, NEW.denominator, NEW.code) AND EXISTS (
      SELECT FROM public.product_variants v WHERE v.organization_id = OLD.organization_id AND v.unit_id = OLD.id
    ) THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  ELSIF NEW.archived AND NOT OLD.archived AND EXISTS (
    SELECT FROM public.products p WHERE p.organization_id = OLD.organization_id AND NOT p.archived
      AND (CASE TG_TABLE_NAME WHEN 'categories' THEN p.category_id ELSE p.brand_id END) = OLD.id
  ) THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_protect_currency() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.catalog_currency_locked AND (NEW.currency IS DISTINCT FROM OLD.currency OR NOT NEW.catalog_currency_locked) THEN
    RAISE EXCEPTION USING ERRCODE = 'SGC01';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_has(p_org uuid, p_actor uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT FROM public.f04_grants(p_org, p_actor) g WHERE g.permission_key = p_permission)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_gtin(p_code text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_code ~ '^[0-9]{14}$' AND p_code <> repeat('0',14) THEN (
    SELECT sum(substr(p_code, i, 1)::integer * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END) % 10 = 0
    FROM generate_series(1,14) i
  ) ELSE false END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_product_refs(p_org uuid, p_input jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (p_input->>'categoryId' IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.categories WHERE organization_id = p_org AND id = (p_input->>'categoryId')::uuid AND NOT archived
  )) OR (p_input->>'brandId' IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.brands WHERE organization_id = p_org AND id = (p_input->>'brandId')::uuid AND NOT archived
  )) THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_put_variant(p_org uuid, p_actor uuid, p_product uuid, p_id uuid,
  p_input jsonb, p_insert boolean, p_request text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  unit public.units_of_measure%ROWTYPE;
  multiple bigint := (p_input->>'packMultiple')::bigint;
  base numeric;
  desired_barcode text := p_input->>'barcode';
  old_code text;
  workspace_currency text;
  currency_locked boolean;
  priced boolean := p_input->>'purchasePrice' IS NOT NULL OR p_input->>'sellingPrice' IS NOT NULL;
BEGIN
  SELECT * INTO unit FROM public.units_of_measure WHERE organization_id = p_org AND id = (p_input->>'unitId')::uuid;
  IF NOT FOUND OR unit.denominator <> 1 OR multiple IS NULL OR multiple NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  base := unit.numerator::numeric * multiple;
  IF base > 9223372036854775807 THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  IF desired_barcode IS NOT NULL AND NOT (public.f05_gtin(desired_barcode) OR (desired_barcode ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND desired_barcode ~ '[A-Z]')) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  IF (NOT p_insert OR p_input->>'purchasePrice' IS NOT NULL) AND NOT public.f05_has(p_org,p_actor,'product:purchase-price:read')
    OR (NOT p_insert OR p_input->>'sellingPrice' IS NOT NULL) AND NOT public.f05_has(p_org,p_actor,'product:sell-price:read') THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  IF priced THEN
    SELECT currency, catalog_currency_locked INTO workspace_currency, currency_locked FROM public.organizations WHERE id = p_org;
    IF workspace_currency IS DISTINCT FROM p_input->>'currency' THEN RAISE EXCEPTION USING ERRCODE = 'SGC01'; END IF;
    IF NOT currency_locked THEN UPDATE public.organizations SET catalog_currency_locked = true WHERE id = p_org; END IF;
  END IF;
  IF p_insert THEN
    INSERT INTO public.product_variants(id, organization_id, product_id, sku, unit_id, pack_multiple, base_per_unit,
      base_per_pack, weight_mg, attributes, purchase_price, selling_price, currency)
    VALUES (p_id,p_org,p_product,p_input->>'sku',unit.id,multiple,unit.numerator,base::bigint,
      (p_input->>'weightMg')::bigint,p_input->'attributes',(p_input->>'purchasePrice')::numeric,(p_input->>'sellingPrice')::numeric,workspace_currency);
  ELSE
    SELECT barcode INTO old_code FROM public.product_variants WHERE organization_id = p_org AND id = p_id;
    UPDATE public.product_variants v SET unit_id = unit.id, pack_multiple = multiple, base_per_unit = unit.numerator,
      base_per_pack = base::bigint, weight_mg = (p_input->>'weightMg')::bigint, attributes = p_input->'attributes',
      purchase_price = (p_input->>'purchasePrice')::numeric, selling_price = (p_input->>'sellingPrice')::numeric,
      currency = workspace_currency, updated_at = clock_timestamp(), version = v.version + 1
    WHERE v.organization_id = p_org AND v.id = p_id;
  END IF;
  IF desired_barcode IS DISTINCT FROM old_code THEN
    IF desired_barcode IS NOT NULL THEN
      INSERT INTO public.product_barcodes(organization_id,code,variant_id) VALUES(p_org,desired_barcode,p_id)
      ON CONFLICT (organization_id,code) DO NOTHING;
      IF NOT EXISTS (SELECT FROM public.product_barcodes b WHERE b.organization_id = p_org AND b.code = desired_barcode AND b.variant_id = p_id) THEN
        RAISE EXCEPTION USING ERRCODE = 'SGC02';
      END IF;
    END IF;
    UPDATE public.product_variants SET barcode = desired_barcode WHERE organization_id = p_org AND id = p_id;
    IF NOT p_insert THEN
      INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,before,after,request_id)
      VALUES(p_org,p_actor,'catalog.barcode_corrected','variant',p_id,jsonb_build_object('barcode',old_code),jsonb_build_object('barcode',desired_barcode),p_request);
    END IF;
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_create_pair(p_org uuid, p_actor uuid, p_key text, p_input jsonb, p_request text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  item jsonb := p_input->'product';
  input_hash text := encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
  existing public.products%ROWTYPE;
  target uuid := gen_random_uuid();
  first_variant uuid := gen_random_uuid();
BEGIN
  SELECT * INTO existing FROM public.products WHERE organization_id = p_org AND creation_actor = p_actor AND creation_key = p_key;
  IF FOUND THEN
    IF existing.creation_hash <> input_hash THEN RAISE EXCEPTION USING ERRCODE = 'SGC03'; END IF;
    RETURN jsonb_build_object('id',existing.id,'variantId',existing.creation_variant_id);
  END IF;
  PERFORM public.f05_product_refs(p_org,item);
  INSERT INTO public.products(id,organization_id,name,description,category_id,brand_id,hsn,batch_tracking,expiry_tracking,
    default_variant_id,creation_actor,creation_key,creation_hash,creation_variant_id)
  VALUES(target,p_org,item->>'name',item->>'description',(item->>'categoryId')::uuid,(item->>'brandId')::uuid,item->>'hsn',
    (item->>'batchTracking')::boolean,(item->>'expiryTracking')::boolean,first_variant,p_actor,p_key,input_hash,first_variant);
  PERFORM public.f05_put_variant(p_org,p_actor,target,first_variant,p_input->'variant',true,p_request);
  UPDATE public.organizations SET catalog_completed_at = clock_timestamp() WHERE id = p_org AND catalog_completed_at IS NULL;
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_org,p_actor,'catalog.product_created','product',target,jsonb_build_object('variantId',first_variant),p_request);
  RETURN jsonb_build_object('id',target,'variantId',first_variant);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_product_command(p_org uuid,p_session text,p_action text,p_id uuid,p_input jsonb,p_request text,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org,p_session,'product:write',true);
  item public.products%ROWTYPE;
  variant public.product_variants%ROWTYPE;
  target uuid;
  replacement uuid;
  metadata jsonb := p_input->'product';
  event text;
BEGIN
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_action = 'create' THEN RETURN public.f05_create_pair(p_org,actor,p_key,p_input,p_request); END IF;
  IF p_action = 'variant-change' THEN
    SELECT * INTO variant FROM public.product_variants WHERE organization_id = p_org AND id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
    SELECT * INTO item FROM public.products WHERE organization_id = p_org AND id = variant.product_id;
  ELSE
    SELECT * INTO item FROM public.products WHERE organization_id = p_org AND id = p_id;
  END IF;
  IF item.id IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF item.version IS DISTINCT FROM (CASE WHEN p_action IN ('variant-add','variant-change')
    THEN p_input->>'productVersion' ELSE p_input->>'version' END)::integer THEN RAISE EXCEPTION USING ERRCODE = 'SG412'; END IF;
  IF item.archived THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  CASE p_action
    WHEN 'edit' THEN
      PERFORM public.f05_product_refs(p_org,metadata);
      UPDATE public.products SET name = metadata->>'name',description = metadata->>'description',
        category_id = (metadata->>'categoryId')::uuid,brand_id = (metadata->>'brandId')::uuid,hsn = metadata->>'hsn',
        batch_tracking = (metadata->>'batchTracking')::boolean,expiry_tracking = (metadata->>'expiryTracking')::boolean
      WHERE organization_id = p_org AND id = item.id;
      event := 'catalog.product_updated';
    WHEN 'archive' THEN
      UPDATE public.product_variants SET archived = true, version = version + 1, updated_at = clock_timestamp()
        WHERE organization_id = p_org AND product_id = item.id AND NOT archived;
      UPDATE public.products SET archived = true WHERE organization_id = p_org AND id = item.id;
      event := 'catalog.product_archived';
    WHEN 'variant-add' THEN
      target := gen_random_uuid();
      PERFORM public.f05_put_variant(p_org,actor,item.id,target,p_input->'variant',true,p_request);
      event := 'catalog.variant_created';
    WHEN 'variant-change' THEN
      IF variant.version IS DISTINCT FROM (p_input->>'version')::integer THEN RAISE EXCEPTION USING ERRCODE = 'SG412'; END IF;
      IF variant.archived THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
      target := variant.id;
      IF p_input->>'action' = 'edit' THEN
        PERFORM public.f05_put_variant(p_org,actor,item.id,target,p_input->'variant',false,p_request);
        event := 'catalog.variant_updated';
      ELSIF p_input->>'action' = 'archive' THEN
        replacement := (p_input->>'replaceDefaultWith')::uuid;
        IF item.default_variant_id = variant.id THEN
          IF replacement IS NULL OR replacement = variant.id OR NOT EXISTS (
            SELECT FROM public.product_variants v WHERE v.organization_id = p_org AND v.product_id = item.id AND v.id = replacement AND NOT v.archived
          ) THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
          UPDATE public.products SET default_variant_id = replacement WHERE organization_id = p_org AND id = item.id;
        ELSIF replacement IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
        UPDATE public.product_variants SET archived = true,version = version + 1,updated_at = clock_timestamp()
          WHERE organization_id = p_org AND id = variant.id;
        event := 'catalog.variant_archived';
      ELSE RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
    ELSE RAISE EXCEPTION USING ERRCODE = 'SG422';
  END CASE;
  UPDATE public.products SET version = version + 1,updated_at = clock_timestamp() WHERE organization_id = p_org AND id = item.id;
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_org,actor,event,CASE WHEN target IS NULL THEN 'product' ELSE 'variant' END,coalesce(target,item.id),
    jsonb_strip_nulls(jsonb_build_object('version',item.version + 1,'reason',p_input->>'reason')),p_request);
  RETURN jsonb_build_object('id',item.id,'variantId',coalesce(target,item.default_variant_id));
END
$$;

--> statement-breakpoint
CREATE FUNCTION public.f05_variant_view(v public.product_variants, unit_name text, unit_code text, can_sell boolean, can_cost boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id',v.id,'productId',v.product_id,'sku',v.sku,'barcode',v.barcode,
    'unitId',v.unit_id,'unitName',unit_name,'unitCode',unit_code,'packMultiple',v.pack_multiple::text,
    'weightMg',v.weight_mg::text,'attributes',v.attributes,'archived',v.archived,'version',v.version)
    || CASE WHEN can_sell THEN jsonb_build_object('sellingPrice',v.selling_price::text) ELSE '{}'::jsonb END
    || CASE WHEN can_cost THEN jsonb_build_object('purchasePrice',v.purchase_price::text) ELSE '{}'::jsonb END
    || CASE WHEN can_sell AND v.selling_price IS NOT NULL OR can_cost AND v.purchase_price IS NOT NULL
       THEN jsonb_build_object('currency',v.currency) ELSE '{}'::jsonb END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_list_products(p_org uuid,p_session text,p_filters jsonb,p_cursor jsonb,p_export boolean,p_include_cost boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org,p_session,'product:read');
  can_write boolean := public.f05_has(p_org,actor,'product:write');
  can_sell boolean := public.f05_has(p_org,actor,'product:sell-price:read');
  can_cost boolean := public.f05_has(p_org,actor,'product:purchase-price:read');
  descending boolean := p_filters->>'direction' = 'desc';
  needle text := normalize(casefold(coalesce(p_filters->>'search','') COLLATE pg_catalog."pg_unicode_fast"),NFC);
  output jsonb;
BEGIN
  IF p_export AND (NOT public.f05_has(p_org,actor,'product:export') OR (p_include_cost AND NOT can_cost)) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  can_cost := can_cost AND (NOT p_export OR p_include_cost);
  PERFORM set_config('app.organization_id',p_org::text,true);
  WITH matches AS NOT MATERIALIZED (
    SELECT v.id, v.product_id, p.name, v.sku, v.barcode, v.archived,
      CASE p_filters->>'sort' WHEN 'sku' THEN v.sku WHEN 'updated' THEN
        to_char(greatest(v.updated_at,p.updated_at) AT TIME ZONE 'UTC','YYYYMMDDHH24MISSUS')
        ELSE normalize(casefold(p.name COLLATE pg_catalog."pg_unicode_fast"),NFC) END COLLATE "C" AS sort_key
    FROM public.product_variants v JOIN public.products p ON (p.organization_id,p.id) = (v.organization_id,v.product_id)
    WHERE v.organization_id = p_org AND
      CASE p_filters->>'status' WHEN 'archived' THEN can_write AND v.archived WHEN 'all' THEN can_write OR NOT v.archived ELSE NOT v.archived END
      AND (p_filters->>'categoryId' IS NULL OR p.category_id = (p_filters->>'categoryId')::uuid)
      AND (p_filters->>'brandId' IS NULL OR p.brand_id = (p_filters->>'brandId')::uuid)
      AND (needle = '' OR strpos(normalize(casefold(p.name COLLATE pg_catalog."pg_unicode_fast"),NFC),needle) > 0
        OR strpos(lower(v.sku COLLATE "C"),needle) > 0 OR v.barcode = p_filters->>'barcodeSearch'
        OR strpos(lower(coalesce(v.barcode,'') COLLATE "C"),needle) > 0)
  ), selected AS (
    SELECT * FROM matches m WHERE p_cursor IS NULL OR p_export OR CASE WHEN descending
      THEN (m.sort_key,m.id) < ((p_cursor->>'key') COLLATE "C",(p_cursor->>'id')::uuid)
      ELSE (m.sort_key,m.id) > ((p_cursor->>'key') COLLATE "C",(p_cursor->>'id')::uuid) END
    ORDER BY CASE WHEN descending THEN m.sort_key END DESC, CASE WHEN descending THEN m.id END DESC,
      CASE WHEN NOT descending THEN m.sort_key END, m.id
    LIMIT CASE WHEN p_export THEN 10001 ELSE 51 END
  ), projection AS (
    SELECT s.sort_key,s.id,
      jsonb_build_object('id',s.id,'productId',s.product_id,'name',s.name,'sku',s.sku,'barcode',s.barcode,
        'archived',s.archived,'categoryName',c.name,'brandName',b.name,'unitName',u.name)
      || CASE WHEN can_sell THEN jsonb_build_object('sellingPrice',v.selling_price::text) ELSE '{}'::jsonb END
      || CASE WHEN can_cost THEN jsonb_build_object('purchasePrice',v.purchase_price::text) ELSE '{}'::jsonb END
      || CASE WHEN can_sell AND v.selling_price IS NOT NULL OR can_cost AND v.purchase_price IS NOT NULL
         THEN jsonb_build_object('currency',v.currency) ELSE '{}'::jsonb END AS data_row
    FROM selected s JOIN public.product_variants v ON v.organization_id = p_org AND v.id = s.id
    JOIN public.products p ON p.organization_id = p_org AND p.id = s.product_id
    JOIN public.units_of_measure u ON u.organization_id = p_org AND u.id = v.unit_id
    LEFT JOIN public.categories c ON c.organization_id = p_org AND c.id = p.category_id
    LEFT JOIN public.brands b ON b.organization_id = p_org AND b.id = p.brand_id
  )
  SELECT jsonb_build_object(
    'rows',coalesce((SELECT jsonb_agg(data_row || jsonb_build_object('sortKey',sort_key) ORDER BY
      CASE WHEN descending THEN sort_key END DESC,CASE WHEN descending THEN id END DESC,
      CASE WHEN NOT descending THEN sort_key END,id) FROM projection),'[]'::jsonb),
    'skuCount',CASE WHEN p_export THEN 0 ELSE (SELECT count(*) FROM matches) END,
    'productCount',CASE WHEN p_export THEN 0 ELSE (SELECT count(DISTINCT product_id) FROM matches) END,
    'canSell',can_sell,'canCost',can_cost) INTO output;
  RETURN output;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_read_product(p_org uuid,p_session text,p_kind text,p_id uuid,p_after uuid,p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org,p_session,'product:read');
  can_write boolean := public.f05_has(p_org,actor,'product:write');
  can_sell boolean := public.f05_has(p_org,actor,'product:sell-price:read');
  can_cost boolean := public.f05_has(p_org,actor,'product:purchase-price:read');
  output jsonb;
BEGIN
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_kind = 'barcode' THEN
    BEGIN
      SELECT jsonb_build_object('id',p.id,'variantId',v.id,'sku',v.sku,'name',p.name,'archived',v.archived)
      INTO STRICT output FROM public.product_barcodes b JOIN public.product_variants v
        ON (v.organization_id,v.id,v.barcode) = (b.organization_id,b.variant_id,b.code)
      JOIN public.products p ON (p.organization_id,p.id) = (v.organization_id,v.product_id)
      WHERE b.organization_id = p_org AND b.code = p_code AND (can_write OR NOT v.archived);
    EXCEPTION WHEN no_data_found THEN RAISE EXCEPTION USING ERRCODE = 'SG404';
      WHEN too_many_rows THEN RAISE EXCEPTION USING ERRCODE = 'SG409';
    END;
  ELSIF p_kind = 'variant' THEN
    SELECT public.f05_variant_view(v,u.name,u.code,can_sell,can_cost) INTO output
    FROM public.product_variants v JOIN public.units_of_measure u ON (u.organization_id,u.id) = (v.organization_id,v.unit_id)
    WHERE v.organization_id = p_org AND v.id = p_id AND (can_write OR NOT v.archived);
  ELSIF p_kind = 'product' THEN
    SELECT jsonb_build_object('product',jsonb_build_object('id',p.id,'name',p.name,'description',p.description,
      'categoryId',p.category_id,'categoryName',c.name,'brandId',p.brand_id,'brandName',b.name,'hsn',p.hsn,
      'batchTracking',p.batch_tracking,'expiryTracking',p.expiry_tracking,'archived',p.archived,'version',p.version,
      'defaultVariantId',p.default_variant_id),'variants', rows.items,'nextVariant',rows.next_id)
    INTO output FROM public.products p
    LEFT JOIN public.categories c ON c.organization_id = p_org AND c.id = p.category_id
    LEFT JOIN public.brands b ON b.organization_id = p_org AND b.id = p.brand_id
    CROSS JOIN LATERAL (
      SELECT coalesce(jsonb_agg(sub.item ORDER BY sub.id) FILTER (WHERE sub.position <= 50),'[]'::jsonb) AS items,
        CASE WHEN count(*) > 50 THEN (array_agg(sub.id ORDER BY sub.id))[50] END AS next_id
      FROM (
        SELECT row_number() OVER (ORDER BY v.id) AS position,v.id,public.f05_variant_view(v,u.name,u.code,can_sell,can_cost) AS item
        FROM public.product_variants v JOIN public.units_of_measure u ON u.organization_id = p_org AND u.id = v.unit_id
        WHERE v.organization_id = p_org AND v.product_id = p.id AND (can_write OR NOT v.archived)
          AND (p_after IS NULL OR v.id > p_after) ORDER BY v.id LIMIT 51
      ) sub
    ) rows
    WHERE p.organization_id = p_org AND p.id = p_id AND (can_write OR NOT p.archived);
  ELSE RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  IF output IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  RETURN output;
END
$$;

--> statement-breakpoint
CREATE FUNCTION public.f05_prepare_import(p_org uuid,p_rows jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH supplied AS (
    SELECT r, r->'input'->'variant'->>'sku' AS sku, r->'input'->'variant'->>'barcode' AS barcode
    FROM jsonb_array_elements(p_rows) AS r
  ), counted AS (
    SELECT *,count(*) OVER (PARTITION BY sku) AS same_sku,count(*) OVER (PARTITION BY barcode) AS same_barcode FROM supplied
  ), resolved AS (
    SELECT (r->>'record')::integer AS record,
      jsonb_build_object('product',r->'input'->'product' || jsonb_build_object('categoryId',c.id,'brandId',b.id),
        'variant',r->'input'->'variant' || jsonb_build_object('unitId',u.id,'currency',CASE
          WHEN r->'input'->'variant'->>'purchasePrice' IS NOT NULL OR r->'input'->'variant'->>'sellingPrice' IS NOT NULL THEN o.currency END)) AS input,
      jsonb_build_object('unit',u.version,'category',c.version,'brand',b.version,'currency',o.currency) AS stamp,
      CASE
        WHEN s.same_sku > 1 OR v.id IS NOT NULL THEN 'sku'
        WHEN s.barcode IS NOT NULL AND (s.same_barcode > 1 OR codes.code IS NOT NULL) THEN 'barcode'
        WHEN u.id IS NULL OR u.denominator <> 1 OR u.numerator::numeric * (r->'input'->'variant'->>'packMultiple')::numeric > 9223372036854775807 THEN 'unitCode'
        WHEN r->>'categoryCode' IS NOT NULL AND c.id IS NULL THEN 'categoryCode'
        WHEN r->>'brandCode' IS NOT NULL AND b.id IS NULL THEN 'brandCode'
      END AS issue
    FROM counted s CROSS JOIN public.organizations o
    LEFT JOIN public.units_of_measure u ON u.organization_id = p_org AND u.code = s.r->>'unitCode'
    LEFT JOIN public.categories c ON c.organization_id = p_org AND c.code = s.r->>'categoryCode' AND NOT c.archived
    LEFT JOIN public.brands b ON b.organization_id = p_org AND b.code = s.r->>'brandCode' AND NOT b.archived
    LEFT JOIN public.product_variants v ON v.organization_id = p_org AND v.sku = s.sku
    LEFT JOIN public.product_barcodes codes ON codes.organization_id = p_org AND codes.code = s.barcode
    WHERE o.id = p_org
  )
  SELECT jsonb_build_object('errors',coalesce(jsonb_agg(jsonb_build_object('record',record,'field',issue,'issue',
    CASE issue WHEN 'sku' THEN 'SKU is duplicated or already reserved.' WHEN 'barcode' THEN 'Barcode is duplicated or already reserved.'
    WHEN 'unitCode' THEN 'Unit is unavailable or cannot represent this pack exactly.'
    ELSE 'Choose an active catalog code in this workspace.' END) ORDER BY record) FILTER (WHERE issue IS NOT NULL),'[]'::jsonb),
    'payload',coalesce(jsonb_agg(jsonb_build_object('record',record,'input',input,'stamp',stamp) ORDER BY record) FILTER (WHERE issue IS NULL),'[]'::jsonb))
  FROM resolved
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_import(p_org uuid,p_session text,p_action text,p_id uuid,p_rows jsonb,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid;
  preview public.catalog_imports%ROWTYPE;
  prepared jsonb;
  payload jsonb;
  sample jsonb;
  total integer;
  bytes integer;
  row_data jsonb;
  new_id uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('preview','status','confirm') THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  actor := public.f04_require(p_org,p_session,'product:import',p_action <> 'status');
  IF NOT public.f05_has(p_org,actor,'product:write') OR NOT public.f05_has(p_org,actor,'product:read') THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  PERFORM set_config('app.organization_id',p_org::text,true);
  IF p_action = 'preview' THEN
    IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR octet_length(p_rows::text) > 4194304 THEN
      RAISE EXCEPTION USING ERRCODE = 'SG422';
    END IF;
    total := jsonb_array_length(p_rows);
    IF total NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
    DELETE FROM public.catalog_imports i WHERE i.organization_id = p_org AND i.id IN (
      SELECT x.id FROM public.catalog_imports x WHERE x.organization_id = p_org AND x.expires_at <= clock_timestamp()
      ORDER BY (x.confirmed_at IS NOT NULL),x.expires_at,x.id LIMIT 32
    );
    prepared := public.f05_prepare_import(p_org,p_rows);
    IF jsonb_array_length(prepared->'errors') > 0 THEN
      RETURN jsonb_build_object('id',NULL,'records',total,'errors',prepared->'errors','sample','[]'::jsonb);
    END IF;
    payload := prepared->'payload';
    SELECT coalesce(jsonb_agg(jsonb_build_object('record',r->'record','name',r->'input'->'product'->'name','sku',r->'input'->'variant'->'sku')
      ORDER BY (r->>'record')::integer),'[]'::jsonb) INTO sample
    FROM (SELECT value AS r FROM jsonb_array_elements(payload) LIMIT 30) subset;
    bytes := octet_length(payload::text) + octet_length(sample::text);
    IF bytes > 4194304 THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
    IF EXISTS (
      SELECT FROM public.catalog_imports i WHERE i.organization_id = p_org HAVING count(*) >= 256
        OR count(*) FILTER (WHERE i.confirmed_at IS NULL) >= 12
        OR count(*) FILTER (WHERE i.actor_id = actor AND i.confirmed_at IS NULL) >= 3
        OR coalesce(sum(i.size_bytes),0) + bytes > 25165824
        OR coalesce(sum(i.size_bytes) FILTER (WHERE i.actor_id = actor),0) + bytes > 6291456
    ) THEN RAISE EXCEPTION USING ERRCODE = 'SGC05'; END IF;
    INSERT INTO public.catalog_imports(organization_id,actor_id,payload,sample,row_count,size_bytes,expires_at)
    VALUES(p_org,actor,payload,sample,total,bytes,clock_timestamp()+interval '30 minutes') RETURNING id INTO new_id;
    RETURN jsonb_build_object('id',new_id,'records',total,'errors','[]'::jsonb,'sample',sample);
  END IF;

  SELECT * INTO preview FROM public.catalog_imports i WHERE i.organization_id = p_org AND i.actor_id = actor
    AND i.id = p_id AND i.expires_at > clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF preview.confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('id',preview.id,'imported',preview.row_count); END IF;
  IF p_action = 'status' THEN RETURN jsonb_build_object('id',preview.id,'records',preview.row_count,'errors','[]'::jsonb,'sample',preview.sample); END IF;

  IF EXISTS (
    SELECT FROM jsonb_array_elements(preview.payload) AS data_row
    CROSS JOIN public.organizations o
    LEFT JOIN public.units_of_measure u ON u.organization_id = p_org AND u.id = (data_row->'input'->'variant'->>'unitId')::uuid
    LEFT JOIN public.categories c ON c.organization_id = p_org AND c.id = (data_row->'input'->'product'->>'categoryId')::uuid AND NOT c.archived
    LEFT JOIN public.brands b ON b.organization_id = p_org AND b.id = (data_row->'input'->'product'->>'brandId')::uuid AND NOT b.archived
    LEFT JOIN public.product_variants v ON v.organization_id = p_org AND v.sku = data_row->'input'->'variant'->>'sku'
    LEFT JOIN public.product_barcodes barcode ON barcode.organization_id = p_org AND barcode.code = data_row->'input'->'variant'->>'barcode'
    WHERE o.id = p_org AND (
      data_row->'stamp' IS DISTINCT FROM jsonb_build_object('unit',u.version,'category',c.version,'brand',b.version,'currency',o.currency)
      OR v.id IS NOT NULL OR barcode.code IS NOT NULL
    )
  ) THEN RAISE EXCEPTION USING ERRCODE = 'SGC04'; END IF;

  FOR row_data IN SELECT value FROM jsonb_array_elements(preview.payload) LOOP
    PERFORM public.f05_create_pair(p_org,actor,'csv_' || gen_random_uuid()::text,row_data->'input',p_request);
  END LOOP;
  UPDATE public.catalog_imports SET payload = NULL,sample = NULL,size_bytes = 0,
    confirmed_at = clock_timestamp(),expires_at = clock_timestamp()+interval '24 hours'
  WHERE organization_id = p_org AND id = p_id;
  INSERT INTO public.audit_logs(organization_id,actor_membership_id,action,resource_type,resource_id,after,request_id)
  VALUES(p_org,actor,'catalog.import_confirmed','catalog_import',p_id,jsonb_build_object('imported',preview.row_count),p_request);
  RETURN jsonb_build_object('id',preview.id,'imported',preview.row_count);
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  helper name := current_user;
  runtime name := CASE current_database() WHEN 'supplygrid_dev' THEN 'supplygrid_app' ELSE 'supplygrid_test_runtime' END;
  routine record;
BEGIN
  FOR routine IN SELECT p.proname,p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'f05\_%' AND p.proname NOT IN ('f05_list_masters','f05_write_master')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine.signature);
    IF routine.proname IN ('f05_product_command','f05_list_products','f05_read_product','f05_import') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine.signature,runtime);
    END IF;
  END LOOP;
  CREATE TRIGGER f05_units_referenced BEFORE UPDATE ON public.units_of_measure FOR EACH ROW EXECUTE FUNCTION public.f05_protect_master();
  CREATE TRIGGER f05_categories_referenced BEFORE UPDATE OF archived ON public.categories FOR EACH ROW EXECUTE FUNCTION public.f05_protect_master();
  CREATE TRIGGER f05_brands_referenced BEFORE UPDATE OF archived ON public.brands FOR EACH ROW EXECUTE FUNCTION public.f05_protect_master();
  CREATE TRIGGER f05_currency_lock BEFORE UPDATE OF currency,catalog_currency_locked ON public.organizations
    FOR EACH ROW EXECUTE FUNCTION public.f05_protect_currency();
  RESET ROLE;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I',helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I',helper);
  EXECUTE format('REVOKE TRIGGER ON public.units_of_measure,public.categories,public.brands,public.organizations FROM %I',helper);
END
$$;

