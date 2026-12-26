CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_membership_id" uuid NOT NULL,
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"request_id" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"actor_id" text NOT NULL,
	"operation" text NOT NULL,
	"key" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_keys_actor_id_operation_key_pk" PRIMARY KEY("actor_id","operation","key"),
	CONSTRAINT "idempotency_keys_expiry_check" CHECK ("idempotency_keys"."expires_at" > "idempotency_keys"."created_at")
);
--> statement-breakpoint
CREATE TABLE "membership_roles" (
	"organization_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_roles_organization_id_membership_id_role_id_pk" PRIMARY KEY("organization_id","membership_id","role_id"),
	CONSTRAINT "membership_roles_organization_member_key_unique" UNIQUE("organization_id","membership_id","role_key")
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_organization_user_unique" UNIQUE("organization_id","user_id"),
	CONSTRAINT "memberships_organization_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "memberships_organization_id_status_unique" UNIQUE("organization_id","id","status"),
	CONSTRAINT "memberships_status_check" CHECK ("memberships"."status" IN ('active','inactive'))
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"currency" text NOT NULL,
	"timezone" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"owner_membership_id" uuid NOT NULL,
	"owner_status" text DEFAULT 'active' NOT NULL,
	"owner_role" text DEFAULT 'owner' NOT NULL,
	"warehouse_completed_at" timestamp with time zone,
	"catalog_completed_at" timestamp with time zone,
	"opening_stock_completed_at" timestamp with time zone,
	"employees_completed_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organizations_name_check" CHECK (length("organizations"."name") BETWEEN 1 AND 120 AND "organizations"."name" = btrim("organizations"."name")),
	CONSTRAINT "organizations_slug_check" CHECK (length("organizations"."slug") BETWEEN 3 AND 63 AND "organizations"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    AND "organizations"."slug" NOT IN ('admin','api','health','login','register','forgot-password','reset-password','verify-email','onboarding','organizations','settings','assets','www')),
	CONSTRAINT "organizations_currency_check" CHECK ("organizations"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "organizations_status_check" CHECK (("organizations"."status" IN ('active','inactive') AND "organizations"."archived_at" IS NULL)
    OR ("organizations"."status" = 'archived' AND "organizations"."archived_at" IS NOT NULL)),
	CONSTRAINT "organizations_owner_check" CHECK ("organizations"."owner_status" = 'active' AND "organizations"."owner_role" = 'owner'),
	CONSTRAINT "organizations_settings_check" CHECK (jsonb_typeof("organizations"."settings") = 'object')
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_organization_key_unique" UNIQUE("organization_id","key"),
	CONSTRAINT "roles_organization_id_key_unique" UNIQUE("organization_id","id","key"),
	CONSTRAINT "roles_status_check" CHECK ("roles"."status" IN ('active','inactive') AND ("roles"."key" <> 'owner' OR "roles"."status" = 'active'))
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_fk" FOREIGN KEY ("organization_id","actor_membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_membership_fk" FOREIGN KEY ("organization_id","membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_role_fk" FOREIGN KEY ("organization_id","role_id","role_key") REFERENCES "public"."roles"("organization_id","id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_organization_time_idx" ON "audit_logs" USING btree ("organization_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_roles_single_owner" ON "membership_roles" USING btree ("organization_id") WHERE "membership_roles"."role_key" = 'owner';--> statement-breakpoint
CREATE INDEX "memberships_active_user_idx" ON "memberships" USING btree ("user_id","organization_id") WHERE "memberships"."status" = 'active';
--> statement-breakpoint
-- Drizzle does not model DEFERRABLE foreign keys. These close the ownership
-- cycle at commit and permit an atomic initial insert and ownership transfer.
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_active_owner_fk FOREIGN KEY (id, owner_membership_id, owner_status)
    REFERENCES public.memberships (organization_id, id, status) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT organizations_owner_assignment_fk FOREIGN KEY (id, owner_membership_id, owner_role)
    REFERENCES public.membership_roles (organization_id, membership_id, role_key) DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
CREATE FUNCTION public.f03_immutable_slug() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'organizations_immutable_slug';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER organizations_immutable_slug BEFORE UPDATE OF slug ON public.organizations
FOR EACH ROW EXECUTE FUNCTION public.f03_immutable_slug();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.f03_immutable_slug() FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.f03_actor(p_session text, p_verified boolean) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.user_id FROM public.sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.id = p_session AND s.expires_at > statement_timestamp() AT TIME ZONE 'UTC'
    AND (NOT p_verified OR u.email_verified)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_member(p_org uuid, p_session text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.id FROM public.memberships m JOIN public.organizations o ON o.id = m.organization_id
  WHERE o.id = p_org AND o.status = 'active' AND m.status = 'active'
    AND m.user_id = public.f03_actor(p_session, false)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_lock(p_org uuid, p_session text, p_write boolean)
RETURNS TABLE (member_id uuid, is_owner boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.f03_member(p_org, p_session) IS NULL THEN RETURN; END IF;
  IF p_write THEN
    PERFORM 1 FROM public.organizations WHERE id = p_org FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.organizations WHERE id = p_org FOR SHARE;
  END IF;
  RETURN QUERY
    SELECT m.id, m.id = o.owner_membership_id
    FROM public.organizations o JOIN public.memberships m ON m.organization_id = o.id
    WHERE o.id = p_org AND m.status = 'active' AND m.id = public.f03_member(p_org, p_session)
    FOR SHARE OF m;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_list(p_session text, p_slug text, p_after text, p_limit integer)
RETURNS TABLE (id uuid, name text, slug text, is_owner boolean, setup_complete boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.id, o.name, o.slug, m.id = o.owner_membership_id,
    o.warehouse_completed_at IS NOT NULL AND o.catalog_completed_at IS NOT NULL
    AND o.opening_stock_completed_at IS NOT NULL AND o.employees_completed_at IS NOT NULL
  FROM public.memberships m JOIN public.organizations o ON o.id = m.organization_id
  WHERE m.user_id = public.f03_actor(p_session, false) AND m.status = 'active' AND o.status = 'active'
    AND (p_slug IS NULL OR o.slug = p_slug)
    AND (p_after IS NULL OR o.slug COLLATE "C" > p_after COLLATE "C")
  ORDER BY o.slug COLLATE "C" LIMIT least(greatest(coalesce(p_limit, 21), 1), 51)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_create(p_session text, p_key text, p_name text, p_slug text,
  p_currency text, p_timezone text, p_request_id text)
RETURNS TABLE (id uuid, slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor text := public.f03_actor(p_session, true);
  fingerprint text;
  prior public.idempotency_keys%ROWTYPE;
  org uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  owner_role_id uuid := gen_random_uuid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$'
    OR p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    OR p_timezone IS NULL OR length(p_timezone) > 64
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG400';
  END IF;
  fingerprint := encode(sha256(convert_to(jsonb_build_array(p_name, p_slug, p_currency, p_timezone)::text, 'UTF8')), 'hex');
  PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('organization.create', actor, p_key)::text, 0));
  SELECT * INTO prior FROM public.idempotency_keys
    WHERE actor_id = actor AND operation = 'organization.create' AND key = p_key;
  IF FOUND AND prior.expires_at > clock_timestamp() THEN
    IF NOT EXISTS (SELECT FROM public.f03_lock(prior.organization_id, p_session, false)) THEN
      RAISE EXCEPTION USING ERRCODE = 'SG404';
    END IF;
    IF prior.request_hash <> fingerprint THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
    RETURN QUERY SELECT o.id, o.slug FROM public.organizations o WHERE o.id = prior.organization_id AND o.status = 'active';
    RETURN;
  END IF;

  INSERT INTO public.organizations (id, name, slug, currency, timezone, owner_membership_id)
    VALUES (org, p_name, p_slug, p_currency, p_timezone, member);
  INSERT INTO public.memberships (id, organization_id, user_id) VALUES (member, org, actor);
  INSERT INTO public.roles (id, organization_id, key, name) VALUES (owner_role_id, org, 'owner', 'Owner');
  INSERT INTO public.membership_roles (organization_id, membership_id, role_id, role_key)
    VALUES (org, member, owner_role_id, 'owner');
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, after, request_id)
    VALUES (org, member, 'organization.created', 'organization', org,
      jsonb_build_object('name', p_name, 'slug', p_slug, 'currency', p_currency, 'timezone', p_timezone), p_request_id);
  INSERT INTO public.idempotency_keys (actor_id, operation, key, organization_id, request_hash, created_at, expires_at)
    VALUES (actor, 'organization.create', p_key, org, fingerprint, statement_timestamp(), statement_timestamp() + interval '24 hours')
    ON CONFLICT (actor_id, operation, key) DO UPDATE SET organization_id = excluded.organization_id,
      request_hash = excluded.request_hash, created_at = excluded.created_at, expires_at = excluded.expires_at;
  RETURN QUERY SELECT org, p_slug;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_eligible_members(p_org uuid, p_session text)
RETURNS TABLE (id uuid, name text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.id, u.name, u.email FROM public.organizations o
  JOIN public.memberships m ON m.organization_id = o.id
  JOIN public.users u ON u.id = m.user_id
  WHERE o.id = p_org AND o.owner_membership_id = public.f03_member(p_org, p_session)
    AND m.id <> o.owner_membership_id AND m.status = 'active' AND u.email_verified
  ORDER BY u.name, m.id
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_transfer(p_org uuid, p_session text, p_target uuid, p_reason text, p_request_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor record;
BEGIN
  SELECT * INTO actor FROM public.f03_lock(p_org, p_session, true);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF NOT actor.is_owner THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'SG400';
  END IF;
  PERFORM 1 FROM public.memberships m JOIN public.users u ON u.id = m.user_id
    WHERE m.organization_id = p_org AND m.id = p_target AND m.status = 'active'
      AND u.email_verified AND m.id <> actor.member_id FOR SHARE OF m, u;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG422'; END IF;
  UPDATE public.membership_roles SET membership_id = p_target
    WHERE organization_id = p_org AND membership_id = actor.member_id AND role_key = 'owner';
  UPDATE public.organizations SET owner_membership_id = p_target, updated_at = statement_timestamp() WHERE id = p_org;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, before, after, request_id)
    VALUES (p_org, actor.member_id, 'organization.ownership_transferred', 'organization', p_org,
      jsonb_build_object('ownerMembershipId', actor.member_id),
      jsonb_build_object('ownerMembershipId', p_target, 'reason', p_reason), p_request_id);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f03_archive(p_org uuid, p_session text, p_name text, p_reason text, p_request_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor record;
BEGIN
  SELECT * INTO actor FROM public.f03_lock(p_org, p_session, true);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF NOT actor.is_owner THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'SG400';
  END IF;
  UPDATE public.organizations SET status = 'archived', archived_at = statement_timestamp(), updated_at = statement_timestamp()
    WHERE id = p_org AND name = p_name;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG409'; END IF;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, before, after, request_id)
    VALUES (p_org, actor.member_id, 'organization.archived', 'organization', p_org,
      jsonb_build_object('status', 'active'), jsonb_build_object('status', 'archived', 'reason', p_reason), p_request_id);
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  runtime name;
  helper name;
  rel name;
  signature text;
  tenant_column name;
  predicate text;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN runtime := 'supplygrid_app'; helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN runtime := 'supplygrid_test_runtime'; helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected organization migration database';
  END CASE;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = helper
    AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'Expected restricted tenant function owner';
  END IF;
  EXECUTE format('GRANT USAGE, CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('GRANT SELECT (id, user_id, expires_at) ON public.sessions TO %I', helper);
  EXECUTE format('GRANT SELECT (id, name, email, email_verified), UPDATE (updated_at) ON public.users TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (owner_membership_id, updated_at, status, archived_at) ON public.organizations TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (updated_at) ON public.memberships TO %I', helper);
  EXECUTE format('GRANT INSERT ON public.roles TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE (membership_id) ON public.membership_roles TO %I', helper);
  EXECUTE format('GRANT INSERT ON public.audit_logs TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.idempotency_keys TO %I', helper);

  FOREACH signature IN ARRAY ARRAY[
    'f03_actor(text,boolean)', 'f03_member(uuid,text)', 'f03_lock(uuid,text,boolean)',
    'f03_list(text,text,text,integer)', 'f03_create(text,text,text,text,text,text,text)',
    'f03_eligible_members(uuid,text)', 'f03_transfer(uuid,text,uuid,text,text)', 'f03_archive(uuid,text,text,text,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', signature);
    IF signature <> 'f03_actor(text,boolean)' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', signature, runtime);
    END IF;
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', signature, helper);
  END LOOP;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', helper);

  FOREACH rel IN ARRAY ARRAY['organizations','memberships','roles','membership_roles','audit_logs','idempotency_keys'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rel);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', rel);
    EXECUTE format('CREATE POLICY f03_bootstrap ON public.%I TO %I USING (true) WITH CHECK (true)', rel, helper);
    IF rel IN ('idempotency_keys', 'audit_logs') THEN CONTINUE; END IF;
    tenant_column := CASE WHEN rel = 'organizations' THEN 'id' ELSE 'organization_id' END;
    predicate := format(
      '%1$I = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid AND
       public.f03_member(%1$I, NULLIF(current_setting(''app.tenant_session'', true), '''')) IS NOT NULL', tenant_column);
    EXECUTE format('CREATE POLICY f03_tenant_read ON public.%I FOR SELECT TO %I USING (%s)', rel, runtime, predicate);
    EXECUTE format('GRANT SELECT ON public.%I TO %I', rel, runtime);
  END LOOP;

  predicate := 'id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid AND
      owner_membership_id = public.f03_member(id, NULLIF(current_setting(''app.tenant_session'', true), ''''))';
  EXECUTE format('CREATE POLICY f03_owner_settings ON public.organizations FOR UPDATE TO %I USING (%s) WITH CHECK (%s)', runtime, predicate, predicate);
  EXECUTE format('GRANT UPDATE (name, currency, timezone, updated_at) ON public.organizations TO %I', runtime);
  EXECUTE format('CREATE POLICY f03_audit_insert ON public.audit_logs FOR INSERT TO %I WITH CHECK (
    organization_id = NULLIF(current_setting(''app.organization_id'', true), '''')::uuid AND
    actor_membership_id = public.f03_member(organization_id, NULLIF(current_setting(''app.tenant_session'', true), '''')) AND
    resource_type = ''organization'' AND resource_id = organization_id AND action = ''organization.settings_updated'')', runtime);
  EXECUTE format('GRANT INSERT ON public.audit_logs TO %I', runtime);
END
$$;
