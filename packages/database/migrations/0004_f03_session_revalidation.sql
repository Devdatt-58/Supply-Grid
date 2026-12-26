-- Replace the two routines under their existing non-login owner. The schema
-- privilege is transaction-local in effect and revoked before commit.
DO $$
DECLARE
  helper name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected organization migration database';
  END CASE;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('SET LOCAL ROLE %I', helper);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f03_actor(p_session text, p_verified boolean) RETURNS text
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.user_id FROM public.sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.id = p_session AND s.expires_at > clock_timestamp() AT TIME ZONE 'UTC'
    AND (NOT p_verified OR u.email_verified)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.f03_create(p_session text, p_key text, p_name text, p_slug text,
  p_currency text, p_timezone text, p_request_id text)
RETURNS TABLE (id uuid, slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor text := public.f03_actor(p_session, true);
  fingerprint text;
  prior public.idempotency_keys%ROWTYPE;
  claimed_at timestamptz;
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
  IF actor IS DISTINCT FROM public.f03_actor(p_session, true) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  claimed_at := clock_timestamp();
  SELECT * INTO prior FROM public.idempotency_keys
    WHERE actor_id = actor AND operation = 'organization.create' AND key = p_key;
  IF FOUND AND prior.expires_at > claimed_at THEN
    IF NOT EXISTS (SELECT FROM public.f03_lock(prior.organization_id, p_session, false)) THEN
      RAISE EXCEPTION USING ERRCODE = 'SG404';
    END IF;
    IF actor IS DISTINCT FROM public.f03_actor(p_session, true) THEN
      RAISE EXCEPTION USING ERRCODE = 'SG403';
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
    VALUES (actor, 'organization.create', p_key, org, fingerprint, claimed_at, claimed_at + interval '24 hours')
    ON CONFLICT (actor_id, operation, key) DO UPDATE SET organization_id = excluded.organization_id,
      request_hash = excluded.request_hash, created_at = excluded.created_at, expires_at = excluded.expires_at;
  RETURN QUERY SELECT org, p_slug;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
DO $$
DECLARE
  helper name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected organization migration database';
  END CASE;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', helper);
END
$$;
