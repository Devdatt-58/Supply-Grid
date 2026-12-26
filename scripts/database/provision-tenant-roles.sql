-- Run through PostgreSQL's existing bootstrap administrator.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10s';
DO $$
DECLARE
  pair record;
BEGIN
  IF session_user NOT IN ('supplygrid_bootstrap', 'supplygrid_ci_bootstrap')
    OR current_user <> session_user OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_database() NOT IN ('supplygrid_dev', 'supplygrid_test', 'supplygrid_ci') THEN
    RAISE EXCEPTION 'Unexpected tenant provisioning identity';
  END IF;
  IF NOT pg_try_advisory_xact_lock(71010809) THEN
    RAISE EXCEPTION 'Concurrent tenant provisioning';
  END IF;
  FOR pair IN SELECT * FROM (VALUES
    ('supplygrid_dev', 'supplygrid_migrator', 'supplygrid_tenant_bootstrap'),
    ('supplygrid_test', 'supplygrid_test_migrator', 'supplygrid_test_tenant_bootstrap')
  ) AS pairs(db, migrator, helper) LOOP
    IF NOT EXISTS (SELECT FROM pg_database WHERE datname = pair.db AND pg_get_userbyid(datdba) = pair.migrator)
      OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = pair.migrator AND rolcanlogin
        AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)) THEN
      RAISE EXCEPTION 'Unexpected database or migration owner';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = pair.helper) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS NOREPLICATION', pair.helper);
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = pair.helper
      AND (rolcanlogin OR rolinherit OR rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
      OR EXISTS (SELECT FROM pg_auth_members a WHERE a.member = pair.helper::regrole
        OR (a.roleid = pair.helper::regrole AND (a.member <> pair.migrator::regrole
          OR a.inherit_option OR a.admin_option OR NOT a.set_option))) THEN
      RAISE EXCEPTION 'Unexpected tenant function role flags or memberships';
    END IF;
    EXECUTE format('GRANT %I TO %I WITH SET TRUE, INHERIT FALSE, ADMIN FALSE', pair.helper, pair.migrator);
  END LOOP;
END
$$;
COMMIT;
