-- Run as the approved bootstrap administrator with a password supplied by the caller.
\set ON_ERROR_STOP on
\getenv worker_password SG_WORKER_PASSWORD
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '5s';
SET LOCAL log_statement = 'none';
SET LOCAL log_min_duration_statement = -1;
SET LOCAL log_min_duration_sample = -1;
SET LOCAL log_min_error_statement = 'panic';
SET LOCAL password_encryption = 'scram-sha-256';
DO $$
DECLARE worker_name text; migrator_name text;
BEGIN
  IF current_user <> session_user OR session_user NOT IN ('supplygrid_bootstrap','supplygrid_ci_bootstrap')
    OR inet_client_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_database() NOT IN ('supplygrid_dev','supplygrid_test')
    OR NOT pg_try_advisory_xact_lock(71010812) THEN
    RAISE EXCEPTION 'Unexpected worker provisioning target';
  END IF;
  worker_name := CASE current_database() WHEN 'supplygrid_dev' THEN 'supplygrid_worker' ELSE 'supplygrid_test_worker' END;
  migrator_name := CASE current_database() WHEN 'supplygrid_dev' THEN 'supplygrid_migrator' ELSE 'supplygrid_test_migrator' END;
  IF NOT EXISTS (SELECT FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)=migrator_name)
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE nspname='public' AND pg_get_userbyid(nspowner)=migrator_name)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname=worker_name) THEN
    RAISE EXCEPTION 'Unexpected worker provisioning state';
  END IF;
END $$;
SELECT CASE current_database() WHEN 'supplygrid_dev' THEN 'supplygrid_worker' ELSE 'supplygrid_test_worker' END AS worker_role \gset
CREATE ROLE :"worker_role" LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS NOREPLICATION PASSWORD :'worker_password';
GRANT CONNECT ON DATABASE :DBNAME TO :"worker_role";
GRANT USAGE ON SCHEMA public TO :"worker_role";
COMMIT;
