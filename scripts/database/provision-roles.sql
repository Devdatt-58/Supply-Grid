-- Run through provision-roles.ps1, never directly: passwords use psql prompts.
BEGIN;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '5s';
SET LOCAL idle_in_transaction_session_timeout = '15s';
SET LOCAL transaction_timeout = '45s';
SET LOCAL password_encryption = 'scram-sha-256';
SET LOCAL log_statement = 'none';
SET LOCAL log_min_duration_statement = -1;
SET LOCAL log_min_duration_sample = -1;
SET LOCAL log_transaction_sample_rate = 0;
SET LOCAL log_min_error_statement = 'panic';
SET LOCAL search_path = pg_catalog;
DO $guard$
BEGIN
  IF current_database() IS DISTINCT FROM 'supplygrid_dev'
     OR current_user IS DISTINCT FROM 'supplygrid_bootstrap'
     OR session_user IS DISTINCT FROM 'supplygrid_bootstrap'
     OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
    RAISE EXCEPTION 'Unexpected target or connection';
  END IF;
  IF NOT pg_try_advisory_xact_lock(71010706) THEN
    RAISE EXCEPTION 'Another provisioning session is active';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname !~ '^pg_'
             AND rolname <> 'supplygrid_bootstrap') THEN
    RAISE EXCEPTION 'Existing roles: refusing provisioning or password rotation';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_database WHERE datname = current_database()
                 AND datdba = current_user::regrole AND datacl IS NULL)
     OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname = 'public'
                    AND nspowner = 'pg_database_owner'::regrole
                    AND nspacl::text = '{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner}') THEN
    RAISE EXCEPTION 'Unexpected initial ownership or ACL';
  END IF;
  IF EXISTS (SELECT FROM pg_default_acl)
     OR EXISTS (SELECT FROM pg_auth_members WHERE roleid = current_user::regrole
                OR member = current_user::regrole)
     OR EXISTS (SELECT FROM pg_namespace WHERE nspname NOT IN
                ('public', 'pg_catalog', 'pg_toast', 'information_schema'))
     OR EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_extension WHERE extname <> 'plpgsql') THEN
    RAISE EXCEPTION 'Unexpected memberships, defaults, schemas or objects';
  END IF;
  IF EXISTS (SELECT FROM pg_hba_file_rules WHERE error IS NOT NULL
             OR (type LIKE 'host%' AND auth_method <> 'scram-sha-256')) THEN
    RAISE EXCEPTION 'Unexpected TCP authentication rules';
  END IF;
END
$guard$;
-- MUTATION
CREATE ROLE supplygrid_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;
CREATE ROLE supplygrid_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;
ALTER DATABASE supplygrid_dev OWNER TO supplygrid_migrator;
REVOKE ALL ON DATABASE supplygrid_dev FROM PUBLIC;
GRANT CONNECT ON DATABASE supplygrid_dev TO supplygrid_migrator, supplygrid_app;
ALTER SCHEMA public OWNER TO supplygrid_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO supplygrid_app;
-- Global scope is intentional: schema-local revocation cannot remove this default.
ALTER DEFAULT PRIVILEGES FOR ROLE supplygrid_migrator
  REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
-- PASSWORDS
-- The wrapper runs two psql \password commands here, in this same transaction.
ALTER ROLE supplygrid_migrator LOGIN;
ALTER ROLE supplygrid_app LOGIN;
DO $verify$
BEGIN
  IF (SELECT count(*) FROM pg_authid WHERE rolname IN
      ('supplygrid_bootstrap', 'supplygrid_migrator', 'supplygrid_app')
      AND left(rolpassword, 14) = 'SCRAM-SHA-256$') <> 3 THEN
    RAISE EXCEPTION 'SCRAM verifier check failed';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('supplygrid_migrator', 'supplygrid_app')
             AND (NOT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole
                  OR rolreplication OR rolbypassrls))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member IN
                ('supplygrid_migrator'::regrole, 'supplygrid_app'::regrole)
                OR roleid IN ('supplygrid_migrator'::regrole, 'supplygrid_app'::regrole))
     OR has_database_privilege('supplygrid_app', current_database(), 'CONNECT') IS DISTINCT FROM true
     OR has_database_privilege('supplygrid_app', current_database(), 'CREATE,TEMP') IS DISTINCT FROM false
     OR has_schema_privilege('supplygrid_app', 'public', 'USAGE') IS DISTINCT FROM true
     OR has_schema_privilege('supplygrid_app', 'public', 'CREATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Role or effective runtime privilege check failed';
  END IF;
  IF (SELECT datdba FROM pg_database WHERE datname = current_database())
       IS DISTINCT FROM 'supplygrid_migrator'::regrole
     OR (SELECT nspowner FROM pg_namespace WHERE nspname = 'public')
       IS DISTINCT FROM 'supplygrid_migrator'::regrole THEN
    RAISE EXCEPTION 'Ownership check failed';
  END IF;
END
$verify$;
COMMIT;
SELECT 'PROVISIONED';
