-- Owner-reviewed F01.08 provisioning, invoked only by provision-test.ps1.
-- A session lock spans the separate CREATE DATABASE command (not transactional).
SET statement_timeout = '5s';
SET lock_timeout = '3s';
SET idle_in_transaction_session_timeout = '15s';
SET search_path = pg_catalog;
DO $guard$
BEGIN
  IF current_database() IS DISTINCT FROM 'supplygrid_dev' OR current_user IS DISTINCT FROM 'supplygrid_bootstrap'
     OR session_user IS DISTINCT FROM 'supplygrid_bootstrap'
     OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN RAISE EXCEPTION 'Unexpected provisioning target'; END IF;
  IF NOT pg_try_advisory_lock(71010807) THEN RAISE EXCEPTION 'Provisioning already active'; END IF;
  IF NOT pg_try_advisory_lock(71010808) THEN RAISE EXCEPTION 'Development lifecycle already active'; END IF;
  IF (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'supplygrid_dev') IS DISTINCT FROM 'supplygrid_migrator'
     OR (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'public') IS DISTINCT FROM 'supplygrid_migrator'
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('supplygrid_migrator','supplygrid_app')) <> 2
     OR has_database_privilege('supplygrid_app', 'supplygrid_dev', 'CREATE,TEMP') IS DISTINCT FROM false
     OR has_schema_privilege('supplygrid_app', 'public', 'CREATE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Development baseline mismatch';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('supplygrid_migrator','supplygrid_app',
        'supplygrid_test_migrator','supplygrid_test_runtime')
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR NOT rolcanlogin))
     OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid IN (m.roleid,m.member)
        WHERE r.rolname IN ('supplygrid_migrator','supplygrid_app','supplygrid_test_migrator','supplygrid_test_runtime')) THEN
    RAISE EXCEPTION 'Incompatible role attributes or memberships';
  END IF;
  IF EXISTS (SELECT FROM pg_database d, LATERAL aclexplode(COALESCE(d.datacl, acldefault('d',d.datdba))) a
      WHERE d.datname = 'supplygrid_dev' AND a.grantee = 0) THEN
    RAISE EXCEPTION 'Development PUBLIC database privileges conflict with isolation';
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('supplygrid_test_migrator','supplygrid_test_runtime')) NOT IN (0,2) THEN
    RAISE EXCEPTION 'Partial test role provisioning requires review';
  END IF;
  IF EXISTS (SELECT FROM pg_database WHERE datname = 'supplygrid_test'
      AND (pg_get_userbyid(datdba) IS DISTINCT FROM 'supplygrid_test_migrator'
        OR shobj_description(oid,'pg_database') IS DISTINCT FROM 'supplygrid:F01.08:local:test')) THEN
    RAISE EXCEPTION 'Existing unmarked or incompatible test database requires review';
  END IF;
  IF EXISTS (SELECT FROM pg_database WHERE datname = 'supplygrid_dev'
      AND shobj_description(oid,'pg_database') IS NOT NULL
      AND shobj_description(oid,'pg_database') IS DISTINCT FROM 'supplygrid:F01.08:local:development') THEN
    RAISE EXCEPTION 'Development marker conflict';
  END IF;
END
$guard$;
-- PREFLIGHT_END
-- ROLE_CREATE
BEGIN;
SET LOCAL password_encryption = 'scram-sha-256';
SET LOCAL log_statement = 'none';
SET LOCAL log_min_duration_statement = -1;
SET LOCAL log_min_duration_sample = -1;
SET LOCAL log_transaction_sample_rate = 0;
SET LOCAL log_min_error_statement = 'panic';
CREATE ROLE supplygrid_test_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE supplygrid_test_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- ROLE_FINISH
ALTER ROLE supplygrid_test_migrator LOGIN;
ALTER ROLE supplygrid_test_runtime LOGIN;
COMMIT;
-- CREATE DATABASE cannot run inside a transaction. A partially created database
-- is refused on retry; inspect it manually instead of silently adopting it.
-- DATABASE_CREATE
CREATE DATABASE supplygrid_test OWNER supplygrid_test_migrator TEMPLATE template0 ALLOW_CONNECTIONS false;
-- DATABASE_MARK
COMMENT ON DATABASE supplygrid_test IS 'supplygrid:F01.08:local:test';
-- Fresh database only: deny PUBLIC before enabling connections. Existing test
-- database ACL changes occur later while holding its own lifecycle lock.
REVOKE ALL ON DATABASE supplygrid_test FROM PUBLIC;
ALTER DATABASE supplygrid_test ALLOW_CONNECTIONS true;
-- DATABASE_SETUP
BEGIN;
REVOKE ALL ON DATABASE supplygrid_dev FROM supplygrid_test_migrator, supplygrid_test_runtime;
COMMENT ON DATABASE supplygrid_dev IS 'supplygrid:F01.08:local:development';
COMMIT;
-- TEST_SETUP
SET search_path = pg_catalog;
BEGIN;
DO $schema_guard$
BEGIN
  IF current_database() IS DISTINCT FROM 'supplygrid_test'
     OR current_user IS DISTINCT FROM 'supplygrid_bootstrap'
     OR session_user IS DISTINCT FROM 'supplygrid_bootstrap'
     OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) IS DISTINCT FROM 'supplygrid_test_migrator'
     OR (SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname = current_database()) IS DISTINCT FROM 'supplygrid:F01.08:local:test'
     THEN RAISE EXCEPTION 'Unexpected test provisioning identity'; END IF;
  IF NOT pg_try_advisory_xact_lock(71010807) THEN RAISE EXCEPTION 'Test schema provisioning already active'; END IF;
  IF NOT pg_try_advisory_xact_lock(71010808) THEN RAISE EXCEPTION 'Test lifecycle already active'; END IF;
  IF NOT EXISTS (SELECT FROM pg_namespace WHERE nspname = 'public'
      AND pg_get_userbyid(nspowner) IN ('pg_database_owner','supplygrid_test_migrator')) THEN
    RAISE EXCEPTION 'Incompatible test schema owner';
  END IF;
END
$schema_guard$;
REVOKE ALL ON DATABASE supplygrid_test FROM PUBLIC;
REVOKE ALL ON DATABASE supplygrid_test FROM supplygrid_app, supplygrid_migrator;
GRANT CONNECT ON DATABASE supplygrid_test TO supplygrid_test_migrator, supplygrid_test_runtime;
ALTER SCHEMA public OWNER TO supplygrid_test_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO supplygrid_test_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE supplygrid_test_migrator REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
DO $verify$
BEGIN
  IF has_database_privilege('supplygrid_test_migrator','supplygrid_dev','CONNECT')
     OR has_database_privilege('supplygrid_test_runtime','supplygrid_dev','CONNECT')
     OR has_database_privilege('supplygrid_migrator','supplygrid_test','CONNECT')
     OR has_database_privilege('supplygrid_app','supplygrid_test','CONNECT')
     OR has_database_privilege('supplygrid_test_runtime','supplygrid_test','CREATE,TEMP')
     OR has_schema_privilege('supplygrid_test_runtime','public','CREATE') THEN
    RAISE EXCEPTION 'Isolation verification failed';
  END IF;
END
$verify$;
COMMIT;
SELECT 'TEST_PROVISIONED';
