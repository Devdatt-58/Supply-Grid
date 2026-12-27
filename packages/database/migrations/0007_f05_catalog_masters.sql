CREATE TABLE "brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"name_key" text GENERATED ALWAYS AS (normalize(casefold(name COLLATE pg_catalog."pg_unicode_fast"), NFC)) STORED,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "brands_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "brands_tenant_code" UNIQUE("organization_id","code"),
	CONSTRAINT "brands_tenant_name" UNIQUE("organization_id","name_key"),
	CONSTRAINT "brands_record" CHECK (char_length("brands"."name") BETWEEN 1 AND 120 AND char_length("brands"."description") <= 1000
    AND "brands"."code" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND "brands"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"name_key" text GENERATED ALWAYS AS (normalize(casefold(name COLLATE pg_catalog."pg_unicode_fast"), NFC)) STORED,
	"parent_id" uuid,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "categories_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "categories_tenant_code" UNIQUE("organization_id","code"),
	CONSTRAINT "categories_sibling_name" UNIQUE NULLS NOT DISTINCT("organization_id","parent_id","name_key"),
	CONSTRAINT "categories_record" CHECK (char_length("categories"."name") BETWEEN 1 AND 120 AND char_length("categories"."description") <= 1000
    AND "categories"."code" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND "categories"."version" > 0 AND "categories"."id" <> "categories"."parent_id")
);
--> statement-breakpoint
CREATE TABLE "units_of_measure" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"dimension" text NOT NULL,
	"numerator" bigint NOT NULL,
	"denominator" bigint NOT NULL,
	CONSTRAINT "units_of_measure_tenant_id" UNIQUE("organization_id","id"),
	CONSTRAINT "units_of_measure_tenant_code" UNIQUE("organization_id","code"),
	CONSTRAINT "units_of_measure_record" CHECK (char_length("units_of_measure"."name") BETWEEN 1 AND 120 AND char_length("units_of_measure"."description") <= 1000
    AND "units_of_measure"."code" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$' AND "units_of_measure"."version" > 0),
	CONSTRAINT "units_of_measure_conversion" CHECK ("units_of_measure"."dimension" IN ('count', 'mass', 'volume')
    AND "units_of_measure"."numerator" BETWEEN 1 AND 1000000000000 AND "units_of_measure"."denominator" BETWEEN 1 AND 1000000000000
    AND gcd("units_of_measure"."numerator", "units_of_measure"."denominator") = 1 AND ("units_of_measure"."dimension" <> 'count' OR "units_of_measure"."denominator" = 1))
);
--> statement-breakpoint
ALTER TABLE "brands" ADD CONSTRAINT "brands_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenant_parent_fk" FOREIGN KEY ("organization_id","parent_id") REFERENCES "public"."categories"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units_of_measure" ADD CONSTRAINT "units_of_measure_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "categories_active_children_idx" ON "categories" USING btree ("organization_id","parent_id") WHERE NOT "categories"."archived";
--> statement-breakpoint
DO $$
DECLARE
  helper name;
  relation name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected catalog migration database';
  END CASE;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('GRANT UPDATE (active) ON public.permissions TO %I', helper);
  FOREACH relation IN ARRAY ARRAY['brands', 'categories', 'units_of_measure'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO %I', relation, helper);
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
UPDATE public.permissions SET active = true WHERE key IN ('product:read', 'product:write');
--> statement-breakpoint
CREATE FUNCTION public.f05_list_masters(p_org uuid, p_session text, p_kind text, p_after uuid,
  p_search text, p_active_only boolean)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org, p_session, 'product:read');
  active_only boolean := coalesce(p_active_only, false) OR NOT EXISTS (
    SELECT FROM public.f04_grants(p_org, actor) g WHERE g.permission_key = 'product:write'
  );
  needle text := normalize(casefold(coalesce(p_search, '') COLLATE pg_catalog."pg_unicode_fast"), NFC);
BEGIN
  IF char_length(coalesce(p_search, '')) > 120 THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  PERFORM set_config('app.organization_id', p_org::text, true);
  CASE p_kind
    WHEN 'units' THEN
      RETURN QUERY SELECT to_jsonb(r) FROM (
        SELECT p_kind AS kind, id, code, name, description, version, false AS archived,
          dimension, numerator::text, denominator::text
        FROM public.units_of_measure u WHERE organization_id = p_org AND (p_after IS NULL OR id > p_after)
          AND (needle = '' OR strpos(normalize(casefold(u.name COLLATE pg_catalog."pg_unicode_fast"), NFC), needle) > 0
            OR strpos(lower(u.code), needle) > 0)
        ORDER BY id LIMIT 51
      ) r;
    WHEN 'categories' THEN
      RETURN QUERY SELECT to_jsonb(r) FROM (
        SELECT p_kind AS kind, c.id, c.code, c.name, c.description, c.version, c.archived,
          c.parent_id AS "parentId", parent.name AS "parentName"
        FROM public.categories c LEFT JOIN public.categories parent
          ON (parent.organization_id, parent.id) = (c.organization_id, c.parent_id)
        WHERE c.organization_id = p_org AND (p_after IS NULL OR c.id > p_after)
          AND (NOT active_only OR NOT c.archived)
          AND (needle = '' OR strpos(c.name_key, needle) > 0 OR strpos(lower(c.code), needle) > 0)
        ORDER BY c.id LIMIT 51
      ) r;
    WHEN 'brands' THEN
      RETURN QUERY SELECT to_jsonb(r) FROM (
        SELECT p_kind AS kind, id, code, name, description, version, archived
        FROM public.brands b WHERE organization_id = p_org AND (p_after IS NULL OR id > p_after)
          AND (NOT active_only OR NOT archived)
          AND (needle = '' OR strpos(b.name_key, needle) > 0 OR strpos(lower(b.code), needle) > 0)
        ORDER BY id LIMIT 51
      ) r;
    ELSE RAISE EXCEPTION USING ERRCODE = 'SG422';
  END CASE;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f05_write_master(p_org uuid, p_session text, p_kind text, p_id uuid,
  p_version integer, p_input jsonb, p_request text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org, p_session, 'product:write', true);
  target uuid := coalesce(p_id, gen_random_uuid());
  label text := normalize(btrim(regexp_replace((p_input->>'name') COLLATE pg_catalog."pg_unicode_fast", '[[:space:]]+', ' ', 'g')), NFC);
  details text := p_input->>'description';
  generated_code text;
  previous integer;
  was_archived boolean := false;
  archive_record boolean := coalesce((p_input->>'archived')::boolean, false);
  parent uuid := (p_input->>'parentId')::uuid;
  unit_numerator bigint;
  unit_denominator bigint;
BEGIN
  PERFORM set_config('app.organization_id', p_org::text, true);
  IF (p_id IS NULL) <> (p_version IS NULL) OR (archive_record AND (p_id IS NULL OR p_kind = 'units'))
    OR label IS NULL OR char_length(label) NOT BETWEEN 1 AND 120 OR label ~ '[[:cntrl:]]'
    OR details IS NULL OR char_length(details) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;

  -- Write authorization above takes the organization lock before examining any catalog rows.
  CASE p_kind
    WHEN 'units' THEN SELECT version INTO previous FROM public.units_of_measure WHERE organization_id = p_org AND id = p_id;
    WHEN 'categories' THEN SELECT version, archived INTO previous, was_archived FROM public.categories WHERE organization_id = p_org AND id = p_id;
    WHEN 'brands' THEN SELECT version, archived INTO previous, was_archived FROM public.brands WHERE organization_id = p_org AND id = p_id;
    ELSE RAISE EXCEPTION USING ERRCODE = 'SG422';
  END CASE;
  IF p_id IS NOT NULL THEN
    IF previous IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
    IF previous <> p_version THEN RAISE EXCEPTION USING ERRCODE = 'SG412'; END IF;
    IF was_archived OR previous = 2147483647 THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  END IF;

  IF p_id IS NULL AND p_kind <> 'units' THEN
    generated_code := coalesce(nullif(left(trim(BOTH '-' FROM regexp_replace(upper(label COLLATE "C"), '[^A-Z0-9]+', '-', 'g')), 24), ''),
      CASE p_kind WHEN 'categories' THEN 'CATEGORY' ELSE 'BRAND' END) || '-' || upper(replace(target::text, '-', ''));
  END IF;

  CASE p_kind
    WHEN 'units' THEN
      IF NOT coalesce((p_input->>'numerator') ~ '^[1-9][0-9]{0,12}$', false)
        OR NOT coalesce((p_input->>'denominator') ~ '^[1-9][0-9]{0,12}$', false) THEN
        RAISE EXCEPTION USING ERRCODE = 'SG422';
      END IF;
      unit_numerator := (p_input->>'numerator')::bigint;
      unit_denominator := (p_input->>'denominator')::bigint;
      IF p_id IS NULL THEN
        INSERT INTO public.units_of_measure (id, organization_id, code, name, description, dimension, numerator, denominator)
        VALUES (target, p_org, p_input->>'code', label, details, p_input->>'dimension', unit_numerator, unit_denominator);
      ELSE
        UPDATE public.units_of_measure u SET name = label, description = details, dimension = p_input->>'dimension',
          numerator = unit_numerator, denominator = unit_denominator, version = u.version + 1
        WHERE u.organization_id = p_org AND u.id = p_id;
      END IF;
    WHEN 'categories' THEN
      IF parent IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.categories c WHERE c.organization_id = p_org AND c.id = parent AND NOT c.archived
      ) THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
      IF parent IS NOT NULL AND EXISTS (
        WITH RECURSIVE ancestors(id, parent_id) AS (
          SELECT c.id, c.parent_id FROM public.categories c WHERE c.organization_id = p_org AND c.id = parent
          UNION
          SELECT c.id, c.parent_id FROM ancestors a JOIN public.categories c
            ON c.organization_id = p_org AND c.id = a.parent_id
        ) SELECT FROM ancestors WHERE id = target
      ) THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
      IF archive_record AND EXISTS (
        SELECT FROM public.categories c WHERE c.organization_id = p_org AND c.parent_id = p_id AND NOT c.archived
      ) THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
      IF p_id IS NULL THEN
        INSERT INTO public.categories (id, organization_id, code, name, description, parent_id)
        VALUES (target, p_org, generated_code, label, details, parent);
      ELSE
        UPDATE public.categories c SET name = label, description = details, parent_id = parent,
          archived = archive_record, version = c.version + 1 WHERE c.organization_id = p_org AND c.id = p_id;
      END IF;
    WHEN 'brands' THEN
      IF p_id IS NULL THEN
        INSERT INTO public.brands (id, organization_id, code, name, description)
        VALUES (target, p_org, generated_code, label, details);
      ELSE
        UPDATE public.brands b SET name = label, description = details, archived = archive_record,
          version = b.version + 1 WHERE b.organization_id = p_org AND b.id = p_id;
      END IF;
  END CASE;

  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, before, after, request_id)
  VALUES (p_org, actor, CASE WHEN p_id IS NULL THEN 'catalog.created' WHEN archive_record THEN 'catalog.archived' ELSE 'catalog.updated' END,
    CASE p_kind WHEN 'units' THEN 'unit' WHEN 'categories' THEN 'category' ELSE 'brand' END, target,
    CASE WHEN p_id IS NOT NULL THEN jsonb_build_object('version', previous) END,
    jsonb_build_object('version', coalesce(previous, 0) + 1, 'archived', archive_record), p_request);
  RETURN target;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  helper name := current_user;
  runtime name := CASE current_database() WHEN 'supplygrid_dev' THEN 'supplygrid_app' ELSE 'supplygrid_test_runtime' END;
BEGIN
  REVOKE ALL ON FUNCTION public.f05_list_masters(uuid, text, text, uuid, text, boolean) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.f05_write_master(uuid, text, text, uuid, integer, jsonb, text) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f05_list_masters(uuid, text, text, uuid, text, boolean) TO %I', runtime);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f05_write_master(uuid, text, text, uuid, integer, jsonb, text) TO %I', runtime);
  RESET ROLE;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', helper);
  EXECUTE format('REVOKE UPDATE (active) ON public.permissions FROM %I', helper);
END
$$;
