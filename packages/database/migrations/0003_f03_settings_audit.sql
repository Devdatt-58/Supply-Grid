-- Custom SQL migration file, put your code below! --
CREATE FUNCTION public.f03_update_settings(p_org uuid, p_session text, p_name text,
  p_currency text, p_timezone text, p_request_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor record;
  previous public.organizations%ROWTYPE;
  next_currency text;
  next_timezone text;
BEGIN
  IF p_org IS DISTINCT FROM NULLIF(current_setting('app.organization_id', true), '')::uuid
    OR p_session IS DISTINCT FROM NULLIF(current_setting('app.tenant_session', true), '') THEN
    RAISE EXCEPTION USING ERRCODE = 'SG404';
  END IF;
  SELECT * INTO actor FROM public.f03_lock(p_org, p_session, true);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF NOT actor.is_owner THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  IF p_request_id IS NULL OR p_request_id !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
    OR (p_timezone IS NOT NULL AND (length(p_timezone) > 64
      OR NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name = p_timezone))) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG400';
  END IF;
  SELECT * INTO STRICT previous FROM public.organizations WHERE id = p_org;
  next_currency := coalesce(p_currency, previous.currency);
  next_timezone := coalesce(p_timezone, previous.timezone);
  IF (previous.name, previous.currency, previous.timezone) IS NOT DISTINCT FROM (p_name, next_currency, next_timezone) THEN
    RETURN;
  END IF;
  UPDATE public.organizations SET name = p_name, currency = next_currency, timezone = next_timezone,
    updated_at = statement_timestamp() WHERE id = p_org;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, before, after, request_id)
    VALUES (p_org, actor.member_id, 'organization.settings_updated', 'organization', p_org,
      jsonb_build_object('name', previous.name, 'currency', previous.currency, 'timezone', previous.timezone),
      jsonb_build_object('name', p_name, 'currency', next_currency, 'timezone', next_timezone), p_request_id);
END
$$;
--> statement-breakpoint
DROP POLICY f03_owner_settings ON public.organizations;
--> statement-breakpoint
DROP POLICY f03_audit_insert ON public.audit_logs;
--> statement-breakpoint
DO $$
DECLARE
  runtime name;
  helper name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN runtime := 'supplygrid_app'; helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN runtime := 'supplygrid_test_runtime'; helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected organization migration database';
  END CASE;
  EXECUTE format('REVOKE UPDATE (name, currency, timezone, updated_at) ON public.organizations FROM %I', runtime);
  EXECUTE format('REVOKE INSERT ON public.audit_logs FROM %I', runtime);
  EXECUTE format('GRANT UPDATE (name, currency, timezone) ON public.organizations TO %I', helper);
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  REVOKE ALL ON FUNCTION public.f03_update_settings(uuid,text,text,text,text,text) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.f03_update_settings(uuid,text,text,text,text,text) TO %I', runtime);
  EXECUTE format('ALTER FUNCTION public.f03_update_settings(uuid,text,text,text,text,text) OWNER TO %I', helper);
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', helper);
  EXECUTE format('REVOKE UPDATE ON public.idempotency_keys FROM %I', helper);
  EXECUTE format('GRANT UPDATE (organization_id,request_hash,created_at,expires_at) ON public.idempotency_keys TO %I', helper);
END
$$;
