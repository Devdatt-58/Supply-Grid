CREATE TABLE "invitation_budgets" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"attempts" timestamp with time zone[] NOT NULL,
	CONSTRAINT "invitation_budgets_attempts_check" CHECK (cardinality("invitation_budgets"."attempts") BETWEEN 1 AND 20 AND array_position("invitation_budgets"."attempts", NULL) IS NULL)
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"inviter_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"delivery" text DEFAULT 'uncertain' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invitations_role_check" CHECK ("invitations"."role_key" IN ('operations_manager','warehouse_manager','procurement_manager','sales_employee','inventory_staff')),
	CONSTRAINT "invitations_email_check" CHECK (length("invitations"."email") BETWEEN 3 AND 254 AND "invitations"."email" = lower(btrim("invitations"."email"))),
	CONSTRAINT "invitations_hash_check" CHECK ("invitations"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "invitations_delivery_check" CHECK ("invitations"."delivery" IN ('uncertain','outbox_written','provider_accepted','failed')),
	CONSTRAINT "invitations_dates_check" CHECK ("invitations"."created_at" <= "invitations"."issued_at" AND "invitations"."expires_at" > "invitations"."issued_at"
    AND ("invitations"."finished_at" IS NULL OR "invitations"."finished_at" >= "invitations"."issued_at")),
	CONSTRAINT "invitations_status_check" CHECK (("invitations"."status" = 'pending' AND "invitations"."finished_at" IS NULL)
    OR ("invitations"."status" IN ('revoked','accepted') AND "invitations"."finished_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"key" text PRIMARY KEY NOT NULL,
	"active" boolean NOT NULL,
	CONSTRAINT "permissions_key_check" CHECK ("permissions"."key" ~ '^[a-z][a-z0-9-]*(:[a-z][a-z0-9-]*)+$')
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"organization_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"role_key" text NOT NULL,
	"permission_key" text NOT NULL,
	CONSTRAINT "role_permissions_organization_id_role_id_permission_key_pk" PRIMARY KEY("organization_id","role_id","permission_key")
);
--> statement-breakpoint
ALTER TABLE "invitation_budgets" ADD CONSTRAINT "invitation_budgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_fk" FOREIGN KEY ("organization_id","role_id","role_key") REFERENCES "public"."roles"("organization_id","id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_inviter_fk" FOREIGN KEY ("organization_id","inviter_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_key_permissions_key_fk" FOREIGN KEY ("permission_key") REFERENCES "public"."permissions"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_fk" FOREIGN KEY ("organization_id","role_id","role_key") REFERENCES "public"."roles"("organization_id","id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_outstanding_email_unique" ON "invitations" USING btree ("organization_id","email") WHERE "invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "invitations_organization_id_idx" ON "invitations" USING btree ("organization_id","id");

--> statement-breakpoint
DO $$
DECLARE
  helper name;
  rel name;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap';
    ELSE RAISE EXCEPTION 'Unexpected employee migration database';
  END CASE;
  EXECUTE format('GRANT CREATE ON SCHEMA public TO %I', helper);
  EXECUTE format('GRANT SELECT ON public.roles TO %I', helper);
  EXECUTE format('GRANT UPDATE (status) ON public.memberships TO %I', helper);
  EXECUTE format('GRANT DELETE ON public.membership_roles TO %I', helper);
  EXECUTE format('GRANT UPDATE (employees_completed_at) ON public.organizations TO %I', helper);
  EXECUTE format('GRANT SELECT ON public.audit_logs TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT ON public.permissions, public.role_permissions TO %I', helper);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.invitations, public.invitation_budgets TO %I', helper);
  FOR rel IN SELECT unnest(ARRAY['permissions', 'role_permissions', 'invitations', 'invitation_budgets']) LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rel);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', rel);
    EXECUTE format('CREATE POLICY f04_helper ON public.%I TO %I USING (true) WITH CHECK (true)', rel, helper);
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I', helper);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_defaults()
RETURNS TABLE(role_key text, permission_key text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH grants(role_key, keys) AS (VALUES
    ('owner', ARRAY['member:read','member:email:read','member:role:write','member:deactivate',
      'member:audit:read','role:read','invitation:read','invitation:create','invitation:resend','invitation:revoke',
      'product:write','inventory:adjust','purchase:issue','transfer:dispatch','transfer:receive','analytics:financial:read','delivery:manage']),
    ('operations_manager', ARRAY['member:read','product:read','product:sell-price:read','inventory:read','inventory:adjust:approve',
      'purchase:read','purchase:approve','customer:read','sales:read','sales:create','sales:exception:approve','sales:dispatch',
      'transfer:read','transfer:create','transfer:approve','forecast:read','recommendation:read','recommendation:approve','delivery:manage']),
    ('warehouse_manager', ARRAY['product:read','inventory:read','inventory:adjust:request','inventory:adjust:approve',
      'purchase:receive','sales:fulfill','sales:dispatch','transfer:read','transfer:create','transfer:dispatch','transfer:receive',
      'recommendation:read','delivery:handoff']),
    ('procurement_manager', ARRAY['product:read','inventory:availability:read','supplier:read','supplier:write','purchase:read',
      'purchase:create','purchase:submit','purchase:cost:read','transfer:read','forecast:read','recommendation:read',
      'recommendation:draft','analytics:procurement:read']),
    ('sales_employee', ARRAY['product:read','product:sell-price:read','inventory:availability:read','customer:read','sales:read',
      'sales:create','recommendation:read','delivery:status:read']),
    ('inventory_staff', ARRAY['product:read','inventory:read','inventory:count','inventory:adjust:request','purchase:receive',
      'sales:fulfill','transfer:read','transfer:task:execute','recommendation:read','delivery:handoff'])
  ), entries AS (SELECT role_key, unnest(keys) AS permission_key FROM grants)
  SELECT role_key, permission_key FROM entries
  UNION
  SELECT 'owner', permission_key FROM entries
$$;
--> statement-breakpoint
INSERT INTO public.permissions (key, active)
SELECT DISTINCT permission_key, permission_key = ANY(ARRAY[
  'member:read','member:email:read','member:role:write','member:deactivate','member:audit:read',
  'role:read','invitation:read','invitation:create','invitation:resend','invitation:revoke'])
FROM public.f04_defaults()
UNION ALL VALUES ('delivery:assigned:read', false), ('delivery:assigned:update', false);
--> statement-breakpoint
CREATE FUNCTION public.f04_seed(p_org uuid)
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
  FROM public.roles r JOIN public.f04_defaults() g ON g.role_key = r.key
  WHERE r.organization_id = p_org
  ON CONFLICT DO NOTHING;
$$;
--> statement-breakpoint
SELECT public.f04_seed(id) FROM public.organizations;
--> statement-breakpoint
CREATE FUNCTION public.f04_seed_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.f04_seed(NEW.organization_id);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_owner_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.invitations
  SET status = 'revoked', finished_at = clock_timestamp()
  WHERE organization_id = NEW.id AND inviter_id = OLD.owner_membership_id AND status = 'pending';
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_grants(p_org uuid, p_member uuid)
RETURNS TABLE(role_id uuid, role_key text, permission_key text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.id, r.key, g.permission_key
  FROM public.membership_roles m
  JOIN public.roles r ON (r.organization_id, r.id, r.key) = (m.organization_id, m.role_id, m.role_key)
  JOIN public.role_permissions g ON (g.organization_id, g.role_id) = (m.organization_id, m.role_id)
  JOIN public.permissions p ON p.key = g.permission_key
  WHERE m.organization_id = p_org AND m.membership_id = p_member AND r.status = 'active' AND p.active
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_access(p_org uuid, p_session text)
RETURNS TABLE(role_id uuid, role_key text, permission_key text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.* FROM public.f03_lock(p_org, p_session, false) m
  CROSS JOIN LATERAL public.f04_grants(p_org, m.member_id) g
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_require(p_org uuid, p_session text, p_permission text, p_write boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f03_lock(p_org, p_session, p_write);
  IF actor IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org, actor) g WHERE g.permission_key = p_permission) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  RETURN actor;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_members(p_org uuid, p_session text, p_target uuid, p_after uuid,
  p_search text, p_role text, p_status text, p_limit integer)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_require(p_org, p_session, 'member:read');
  full_view boolean;
BEGIN
  full_view := EXISTS (SELECT FROM public.f04_grants(p_org, actor) WHERE permission_key = 'member:email:read');
  RETURN QUERY
    SELECT jsonb_build_object('id', m.id, 'name', u.name, 'roles', employee_roles.keys)
      || CASE WHEN full_view THEN jsonb_build_object(
        'email', u.email, 'status', m.status, 'createdAt', m.created_at, 'updatedAt', m.updated_at)
      ELSE '{}'::jsonb END
    FROM public.memberships m
    JOIN public.users u ON u.id = m.user_id
    CROSS JOIN LATERAL (
      SELECT ARRAY(SELECT r.key FROM public.membership_roles mr
        JOIN public.roles r ON (r.organization_id, r.id, r.key) = (mr.organization_id, mr.role_id, mr.role_key)
        WHERE mr.organization_id = p_org AND mr.membership_id = m.id AND r.status = 'active' ORDER BY r.key) AS keys
    ) employee_roles
    WHERE m.organization_id = p_org
      AND (full_view OR m.status = 'active')
      AND (p_target IS NULL OR m.id = p_target)
      AND (p_after IS NULL OR m.id > p_after)
      AND (p_status IS NULL OR m.status = p_status)
      AND (p_role IS NULL OR p_role = ANY(employee_roles.keys))
      AND (p_search IS NULL OR strpos(lower(u.name), lower(p_search)) > 0
        OR (full_view AND strpos(lower(u.email), lower(p_search)) > 0))
    ORDER BY m.id LIMIT greatest(1, least(51, p_limit));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_catalog(p_org uuid, p_session text, p_permissions boolean)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.f04_require(p_org, p_session, 'role:read');
  IF p_permissions THEN
    RETURN QUERY SELECT jsonb_build_object('key', p.key, 'active', p.active)
      FROM public.permissions p ORDER BY p.key;
  ELSE
    RETURN QUERY SELECT jsonb_build_object('key', r.key, 'name', r.name, 'active', r.status = 'active',
      'permissions', ARRAY(SELECT g.permission_key FROM public.role_permissions g
        WHERE (g.organization_id, g.role_id) = (r.organization_id, r.id) ORDER BY g.permission_key))
      FROM public.roles r WHERE r.organization_id = p_org
        AND r.key IN ('owner','operations_manager','warehouse_manager','procurement_manager','sales_employee','inventory_staff','delivery_personnel')
      ORDER BY r.key;
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_employee_audit(p_org uuid, p_session text, p_target uuid, p_after uuid, p_limit integer)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.f04_require(p_org, p_session, 'member:audit:read');
  RETURN QUERY SELECT jsonb_strip_nulls(jsonb_build_object('id', a.id, 'actorMembershipId', a.actor_membership_id,
    'resourceId', a.resource_id, 'action', a.action, 'occurredAt', a.occurred_at,
    'previousRoles', a.before -> 'roles', 'roles', a.after -> 'roles'))
  FROM public.audit_logs a
  WHERE a.organization_id = p_org AND a.resource_type IN ('member', 'invitation')
    AND (p_target IS NULL OR (a.resource_type = 'member' AND a.resource_id = p_target))
    AND (p_after IS NULL OR a.id < p_after)
  ORDER BY a.id DESC LIMIT greatest(1, least(51, p_limit));
END
$$;

--> statement-breakpoint
CREATE FUNCTION public.f04_invitation_view(i public.invitations)
RETURNS jsonb LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role_key, 'delivery', i.delivery,
    'status', CASE WHEN i.status = 'pending' AND i.expires_at <= clock_timestamp() THEN 'expired' ELSE i.status END,
    'createdAt', i.created_at, 'issuedAt', i.issued_at, 'expiresAt', i.expires_at)
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_invitations(p_org uuid, p_session text, p_after uuid, p_status text, p_limit integer)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE cutoff timestamptz := clock_timestamp();
BEGIN
  PERFORM public.f04_require(p_org, p_session, 'invitation:read');
  RETURN QUERY SELECT public.f04_invitation_view(i) FROM public.invitations i
    WHERE i.organization_id = p_org AND (p_after IS NULL OR i.id > p_after)
      AND (p_status IS NULL OR p_status = CASE WHEN i.status = 'pending' AND i.expires_at <= cutoff THEN 'expired' ELSE i.status END)
    ORDER BY i.id LIMIT greatest(1, least(51, p_limit));
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_owner(p_org uuid, p_session text, p_permission text)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid := public.f04_require(p_org, p_session, p_permission, true);
BEGIN
  IF NOT EXISTS (SELECT FROM public.organizations WHERE id = p_org AND owner_membership_id = actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG403';
  END IF;
  RETURN actor;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_issue(p_org uuid, p_session text, p_invite uuid, p_email text,
  p_role text, p_hash text, p_request text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid := public.f04_owner(p_org, p_session, CASE WHEN p_invite IS NULL THEN 'invitation:create' ELSE 'invitation:resend' END);
  prior public.invitations%ROWTYPE;
  role public.roles%ROWTYPE;
  issued public.invitations%ROWTYPE;
  now_at timestamptz := clock_timestamp();
  budget timestamptz[];
BEGIN
  SELECT ARRAY(SELECT t FROM unnest(b.attempts) AS t WHERE t > now_at - interval '1 hour') INTO budget
    FROM public.invitation_budgets b WHERE b.organization_id = p_org;
  budget := coalesce(budget, '{}'::timestamptz[]);
  IF cardinality(budget) >= 20 THEN RETURN jsonb_build_object('error', 'RATE_LIMITED'); END IF;
  INSERT INTO public.invitation_budgets (organization_id, attempts)
    VALUES (p_org, array_append(budget, now_at))
    ON CONFLICT (organization_id) DO UPDATE SET attempts = excluded.attempts;

  IF p_invite IS NOT NULL THEN
    SELECT * INTO prior FROM public.invitations
      WHERE organization_id = p_org AND id = p_invite AND status = 'pending' AND inviter_id = actor;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
    IF prior.issued_at > now_at - interval '1 minute' THEN RETURN jsonb_build_object('error', 'RATE_LIMITED'); END IF;
    p_email := prior.email;
    p_role := prior.role_key;
  ELSE
    IF EXISTS (SELECT FROM public.invitations WHERE organization_id = p_org AND email = p_email AND status = 'pending') THEN
      RETURN jsonb_build_object('error', 'CONFLICT');
    END IF;
  END IF;
  IF EXISTS (SELECT FROM public.memberships m JOIN public.users u ON u.id = m.user_id
    WHERE m.organization_id = p_org AND m.status = 'active' AND u.email = p_email) THEN
    RETURN jsonb_build_object('error', 'CONFLICT');
  END IF;
  SELECT * INTO role FROM public.roles WHERE organization_id = p_org AND key = p_role AND status = 'active'
    AND key IN ('operations_manager','warehouse_manager','procurement_manager','sales_employee','inventory_staff');
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'DOMAIN_INPUT_ERROR'); END IF;

  IF p_invite IS NULL THEN
    INSERT INTO public.invitations (organization_id, email, role_id, role_key, inviter_id, token_hash, created_at, issued_at, expires_at)
      VALUES (p_org, p_email, role.id, role.key, actor, p_hash, now_at, now_at, now_at + interval '72 hours')
      RETURNING * INTO issued;
  ELSE
    UPDATE public.invitations SET token_hash = p_hash, delivery = 'uncertain', issued_at = now_at, expires_at = now_at + interval '72 hours'
      WHERE organization_id = p_org AND id = p_invite RETURNING * INTO issued;
  END IF;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, after, request_id)
    VALUES (p_org, actor, CASE WHEN p_invite IS NULL THEN 'invitation.created' ELSE 'invitation.resent' END,
      'invitation', issued.id, jsonb_build_object('roles', ARRAY[issued.role_key]), p_request);
  RETURN public.f04_invitation_view(issued);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_delivery(p_org uuid, p_session text, p_invite uuid, p_hash text, p_delivery text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid;
BEGIN
  SELECT member_id INTO actor FROM public.f03_lock(p_org, p_session, true) WHERE is_owner;
  IF actor IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM public.f04_grants(p_org, actor) WHERE permission_key IN ('invitation:create','invitation:resend'))
    THEN RETURN; END IF;
  UPDATE public.invitations SET delivery = p_delivery
    WHERE organization_id = p_org AND id = p_invite AND inviter_id = actor AND token_hash = p_hash;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_revoke(p_org uuid, p_session text, p_invite uuid, p_request text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE actor uuid := public.f04_owner(p_org, p_session, 'invitation:revoke');
BEGIN
  UPDATE public.invitations SET status = 'revoked', finished_at = clock_timestamp()
    WHERE organization_id = p_org AND id = p_invite AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, request_id)
    VALUES (p_org, actor, 'invitation.revoked', 'invitation', p_invite, p_request);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_accept(p_session text, p_hash text, p_request text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  org public.organizations%ROWTYPE;
  invite public.invitations%ROWTYPE;
  tenant uuid;
  recipient text := public.f03_actor(p_session, true);
  target uuid;
  target_status text;
BEGIN
  IF recipient IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  SELECT organization_id INTO tenant FROM public.invitations WHERE token_hash = p_hash AND status = 'pending';
  IF tenant IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  SELECT * INTO org FROM public.organizations WHERE id = tenant AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  SELECT * INTO invite FROM public.invitations WHERE organization_id = tenant AND token_hash = p_hash
    AND status = 'pending' AND expires_at > clock_timestamp() AND inviter_id = org.owner_membership_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.f04_grants(tenant, org.owner_membership_id)
    WHERE permission_key = 'invitation:create') OR NOT EXISTS (SELECT FROM public.roles r
    WHERE (r.organization_id, r.id, r.key) = (tenant, invite.role_id, invite.role_key) AND r.status = 'active') THEN
    RAISE EXCEPTION USING ERRCODE = 'SG404';
  END IF;
  SELECT id, status INTO target, target_status FROM public.memberships
    WHERE organization_id = tenant AND user_id = recipient FOR UPDATE;
  PERFORM 1 FROM public.users u WHERE u.id = recipient AND u.email = invite.email AND u.email_verified FOR SHARE;
  IF NOT FOUND OR public.f03_actor(p_session, true) IS DISTINCT FROM recipient
    OR invite.expires_at <= clock_timestamp() OR target_status = 'active' THEN
    RAISE EXCEPTION USING ERRCODE = 'SG404';
  END IF;

  IF target IS NULL THEN
    INSERT INTO public.memberships (organization_id, user_id) VALUES (tenant, recipient) RETURNING id INTO target;
  ELSE
    DELETE FROM public.membership_roles WHERE organization_id = tenant AND membership_id = target;
    UPDATE public.memberships SET status = 'active', updated_at = clock_timestamp() WHERE organization_id = tenant AND id = target;
  END IF;
  INSERT INTO public.membership_roles (organization_id, membership_id, role_id, role_key)
    VALUES (tenant, target, invite.role_id, invite.role_key);
  UPDATE public.invitations SET status = 'accepted', finished_at = clock_timestamp() WHERE organization_id = tenant AND id = invite.id;
  UPDATE public.organizations SET employees_completed_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = tenant AND employees_completed_at IS NULL;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, after, request_id)
    VALUES (tenant, target, CASE WHEN target_status = 'inactive' THEN 'member.reinvited' ELSE 'member.joined' END,
      'member', target, jsonb_build_object('roles', ARRAY[invite.role_key], 'invitationId', invite.id), p_request);
  RETURN jsonb_build_object('id', tenant, 'slug', org.slug);
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.f04_change_member(p_org uuid, p_session text, p_target uuid, p_roles text[], p_request text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  operation text := CASE WHEN p_roles IS NULL THEN 'member:deactivate' ELSE 'member:role:write' END;
  actor uuid := public.f04_owner(p_org, p_session, operation);
  old_roles text[];
  new_roles text[];
BEGIN
  IF p_target IS NULL OR p_target = actor THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  PERFORM 1 FROM public.memberships WHERE organization_id = p_org AND id = p_target AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'SG404'; END IF;
  IF public.f04_owner(p_org, p_session, operation) <> actor THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  SELECT ARRAY(SELECT role_key FROM public.membership_roles WHERE organization_id = p_org
    AND membership_id = p_target ORDER BY role_key) INTO old_roles;
  IF 'owner' = ANY(old_roles) THEN RAISE EXCEPTION USING ERRCODE = 'SG403'; END IF;
  new_roles := ARRAY(SELECT key FROM public.roles WHERE organization_id = p_org AND status = 'active' AND key = ANY(p_roles)
    AND key IN ('operations_manager','warehouse_manager','procurement_manager','sales_employee','inventory_staff') ORDER BY key);
  IF p_roles IS NOT NULL AND cardinality(new_roles) <> cardinality(p_roles) THEN
    RAISE EXCEPTION USING ERRCODE = 'SG422';
  END IF;
  IF p_roles IS NOT NULL AND old_roles = new_roles THEN RETURN; END IF;
  DELETE FROM public.membership_roles WHERE organization_id = p_org AND membership_id = p_target AND NOT (role_key = ANY(new_roles));
  INSERT INTO public.membership_roles (organization_id, membership_id, role_id, role_key)
    SELECT p_org, p_target, id, key FROM public.roles WHERE organization_id = p_org AND key = ANY(new_roles)
    ON CONFLICT DO NOTHING;
  UPDATE public.memberships SET status = CASE WHEN p_roles IS NULL THEN 'inactive' ELSE status END, updated_at = clock_timestamp()
    WHERE organization_id = p_org AND id = p_target;
  INSERT INTO public.audit_logs (organization_id, actor_membership_id, action, resource_type, resource_id, before, after, request_id)
    VALUES (p_org, actor, CASE WHEN p_roles IS NULL THEN 'member.deactivated' ELSE 'member.roles_changed' END,
      'member', p_target, jsonb_build_object('roles', old_roles), jsonb_build_object('roles', new_roles), p_request);
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
CREATE TRIGGER f04_seed_owner_roles AFTER INSERT ON public.roles FOR EACH ROW WHEN (NEW.key = 'owner') EXECUTE FUNCTION public.f04_seed_owner();
--> statement-breakpoint
CREATE TRIGGER f04_revoke_on_owner_change AFTER UPDATE OF owner_membership_id ON public.organizations
  FOR EACH ROW WHEN (OLD.owner_membership_id IS DISTINCT FROM NEW.owner_membership_id) EXECUTE FUNCTION public.f04_owner_changed();
--> statement-breakpoint
DO $$
DECLARE
  helper name;
  runtime name;
  routine record;
BEGIN
  CASE current_database()
    WHEN 'supplygrid_dev' THEN helper := 'supplygrid_tenant_bootstrap'; runtime := 'supplygrid_app';
    WHEN 'supplygrid_test' THEN helper := 'supplygrid_test_tenant_bootstrap'; runtime := 'supplygrid_test_runtime';
    ELSE RAISE EXCEPTION 'Unexpected employee migration database';
  END CASE;
  EXECUTE format('SET LOCAL ROLE %I', helper);
  FOR routine IN
    SELECT p.proname AS name, p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'f04\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', routine.signature);
    IF routine.name IN ('f04_access','f04_members','f04_catalog','f04_employee_audit','f04_invitations',
      'f04_issue','f04_delivery','f04_revoke','f04_accept','f04_change_member') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', routine.signature, runtime);
    END IF;
  END LOOP;
  RESET ROLE;
  EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', helper);
END
$$;
