#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || ! "${CI_POSTGRES_CONTAINER:-}" =~ ^[a-f0-9]{64}$ ]]; then
  echo "Refusing to provision outside the dedicated CI service container." >&2
  exit 1
fi
: "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}" "${CI_BOOTSTRAP_PASSWORD:?}"

umask 077
credentials="$(mktemp -d "$RUNNER_TEMP/supplygrid-ci.XXXXXXXX")"
for role in dev_migrate dev_runtime test_migrate test_runtime dev_worker test_worker; do
  node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$credentials/$role"
done

PGPASSWORD="$CI_BOOTSTRAP_PASSWORD" \
CI_DEV_MIGRATE="$(<"$credentials/dev_migrate")" \
CI_DEV_RUNTIME="$(<"$credentials/dev_runtime")" \
CI_TEST_MIGRATE="$(<"$credentials/test_migrate")" \
CI_TEST_RUNTIME="$(<"$credentials/test_runtime")" \
  docker exec -i -e PGPASSWORD -e CI_DEV_MIGRATE -e CI_DEV_RUNTIME \
    -e CI_TEST_MIGRATE -e CI_TEST_RUNTIME "$CI_POSTGRES_CONTAINER" \
    psql -X -w -h 127.0.0.1 -U supplygrid_ci_bootstrap -d supplygrid_ci -v ON_ERROR_STOP=1 \
    < scripts/ci/provision-postgres.sql

PGPASSWORD="$CI_BOOTSTRAP_PASSWORD" docker exec -i -e PGPASSWORD "$CI_POSTGRES_CONTAINER" \
  psql -X -w -h 127.0.0.1 -U supplygrid_ci_bootstrap -d supplygrid_ci -v ON_ERROR_STOP=1 \
  < scripts/database/provision-tenant-roles.sql

for target in dev test; do
  PGPASSWORD="$CI_BOOTSTRAP_PASSWORD" SG_WORKER_PASSWORD="$(<"$credentials/${target}_worker")" \
    docker exec -i -e PGPASSWORD -e SG_WORKER_PASSWORD "$CI_POSTGRES_CONTAINER" \
    psql -X -w -h 127.0.0.1 -U supplygrid_ci_bootstrap -d "supplygrid_${target}" \
    < scripts/database/provision-worker.sql
done

{
  echo "SUPPLYGRID_TEST_LIFECYCLE_APPROVED=yes"
  echo "SUPPLYGRID_EXPECT_FRESH=yes"
  echo "SUPPLYGRID_DEV_MIGRATOR_PASSWORD_FILE=$credentials/dev_migrate"
  echo "SUPPLYGRID_DEV_RUNTIME_PASSWORD_FILE=$credentials/dev_runtime"
  echo "TEST_MIGRATION_DB_HOST=127.0.0.1"
  echo "TEST_MIGRATION_DB_PORT=5432"
  echo "TEST_MIGRATION_DB_NAME=supplygrid_test"
  echo "TEST_MIGRATION_DB_USER=supplygrid_test_migrator"
  echo "TEST_MIGRATION_DB_PASSWORD_FILE=$credentials/test_migrate"
  echo "TEST_DATABASE_HOST=127.0.0.1"
  echo "TEST_DATABASE_PORT=5432"
  echo "TEST_DATABASE_NAME=supplygrid_test"
  echo "TEST_DATABASE_USER=supplygrid_test_runtime"
  echo "TEST_DATABASE_PASSWORD_FILE=$credentials/test_runtime"
  echo "WORKER_DB_HOST=127.0.0.1"
  echo "WORKER_DB_PORT=5432"
  echo "WORKER_DB_NAME=supplygrid_test"
  echo "WORKER_DB_USER=supplygrid_test_worker"
  echo "WORKER_DB_PASSWORD_FILE=$credentials/test_worker"
} >> "$GITHUB_ENV"
