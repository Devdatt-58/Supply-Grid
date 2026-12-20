\set ON_ERROR_STOP on
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';
SET password_encryption = 'scram-sha-256';

DO $$
BEGIN
  IF current_database() <> 'supplygrid_ci' OR session_user <> 'supplygrid_ci_bootstrap'
     OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet
     OR EXISTS (SELECT FROM pg_database WHERE datname IN ('supplygrid_dev', 'supplygrid_test'))
     OR EXISTS (SELECT FROM pg_roles WHERE rolname IN (
       'supplygrid_migrator', 'supplygrid_app', 'supplygrid_test_migrator', 'supplygrid_test_runtime'
     )) THEN
    RAISE EXCEPTION 'Expected a fresh CI PostgreSQL service';
  END IF;
END $$;

\getenv dev_migrate CI_DEV_MIGRATE
\getenv dev_runtime CI_DEV_RUNTIME
\getenv test_migrate CI_TEST_MIGRATE
\getenv test_runtime CI_TEST_RUNTIME

BEGIN;
CREATE ROLE supplygrid_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'dev_migrate';
CREATE ROLE supplygrid_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'dev_runtime';
CREATE ROLE supplygrid_test_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'test_migrate';
CREATE ROLE supplygrid_test_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'test_runtime';
COMMIT;

-- The dev-named database exists only for the suite's cross-database denial checks.
CREATE DATABASE supplygrid_dev OWNER supplygrid_migrator TEMPLATE template0;
CREATE DATABASE supplygrid_test OWNER supplygrid_test_migrator TEMPLATE template0;
REVOKE ALL ON DATABASE supplygrid_ci, supplygrid_dev, supplygrid_test, postgres, template1 FROM PUBLIC;
GRANT CONNECT ON DATABASE supplygrid_dev TO supplygrid_app;
GRANT CONNECT ON DATABASE supplygrid_test TO supplygrid_test_runtime;
COMMENT ON DATABASE supplygrid_test IS 'supplygrid:F01.08:local:test';

\connect supplygrid_test
ALTER SCHEMA public OWNER TO supplygrid_test_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO supplygrid_test_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE supplygrid_test_migrator REVOKE EXECUTE ON ROUTINES FROM PUBLIC;

\connect supplygrid_dev
ALTER SCHEMA public OWNER TO supplygrid_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO supplygrid_app;
ALTER DEFAULT PRIVILEGES FOR ROLE supplygrid_migrator REVOKE EXECUTE ON ROUTINES FROM PUBLIC;
