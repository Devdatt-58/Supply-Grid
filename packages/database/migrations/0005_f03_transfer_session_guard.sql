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
CREATE OR REPLACE FUNCTION public.f03_transfer(p_org uuid, p_session text, p_target uuid, p_reason text, p_request_id text)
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
  -- A concurrent recipient profile change can make the target lock wait.
  IF public.f03_member(p_org, p_session) IS DISTINCT FROM actor.member_id THEN
    RAISE EXCEPTION USING ERRCODE = 'SG404';
  END IF;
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
