#!/usr/bin/env bash
set -euo pipefail

if [[ "${SUPPLYGRID_TEST_LIFECYCLE_APPROVED:-}" != yes || "${TEST_DATABASE_NAME:-}" != supplygrid_test ||
      "${TEST_DATABASE_USER:-}" != supplygrid_test_runtime || "${TEST_DATABASE_HOST:-}" != 127.0.0.1 ||
      "${TEST_DATABASE_PORT:-}" != 5432 ]]; then
  echo "F02 requires an approved disposable test runtime." >&2
  exit 1
fi

umask 077
scratch="$(node -e 'const { mkdtempSync } = require("node:fs"); const { tmpdir } = require("node:os"); const { resolve } = require("node:path"); process.stdout.write(mkdtempSync(resolve(tmpdir(), "supplygrid-f02-")));')"
pid=
worker_pid=
cleanup() {
  if [[ -n "$worker_pid" ]]; then
    kill -TERM "$worker_pid" 2>/dev/null || true
    wait "$worker_pid" 2>/dev/null || true
  fi
  if [[ -n "$pid" ]]; then
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))' >"$scratch/auth-secret"
origin=http://127.0.0.1:4400
cd apps/api
(
  unset TEST_MIGRATION_DB_HOST TEST_MIGRATION_DB_PORT TEST_MIGRATION_DB_NAME
  unset TEST_MIGRATION_DB_USER TEST_MIGRATION_DB_PASSWORD_FILE
  export NODE_ENV=test SUPPLYGRID_F02_TEST_DATABASE=yes APP_PORT=4400
  export AUTH_ORIGIN="$origin" AUTH_SECRET_FILE="$scratch/auth-secret" AUTH_MAIL_OUTBOX="$scratch/f02-mail"
  exec node dist/main.js
) >"$scratch/api.log" 2>&1 &
pid=$!

if [[ -n "${REDIS_QUEUE_URL:-}" && -n "${S3_PRIVATE_BUCKET:-}" ]]; then
  export NOTIFICATION_MAIL_OUTBOX="$scratch/f13-mail"
  NODE_ENV=test node dist/worker.js >"$scratch/worker.log" 2>&1 &
  worker_pid=$!
fi

ready=no
for attempt in {1..25}; do
  if node -e 'fetch(process.argv[1]+"/api/v1/health/ready",{signal:AbortSignal.timeout(1000)}).then(r=>{process.exitCode=r.ok?0:1},()=>{process.exitCode=1})' "$origin"; then
    ready=yes
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 0.4
done
if [[ "$ready" != yes ]]; then
  echo "The disposable F02 API did not become ready." >&2
  exit 1
fi

export NODE_ENV=test AUTH_TEST_API_ORIGIN="$origin" AUTH_TEST_PUBLIC_ORIGIN="$origin"
export AUTH_TEST_OUTBOX="$scratch/f02-mail" AUTH_TEST_LOG_FILE="$scratch/api.log"
pnpm test:auth:integration
pnpm test:organizations:integration
pnpm test:employees:integration
pnpm test:catalog:integration
pnpm test:warehouses:integration
pnpm test:inventory:integration
pnpm test:procurement:integration
pnpm test:sales:integration
pnpm test:transfers:integration
if [[ -n "$worker_pid" ]]; then
  pnpm test:files:integration
  pnpm test:notifications:integration
  node --test test/f14-forecast.integration.mjs
  node --test test/f15-decision.integration.mjs
  node --test test/f17-analytics.integration.mjs
fi
