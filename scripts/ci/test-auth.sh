#!/usr/bin/env bash
set -euo pipefail

mode="${1:-all}"
case "$mode" in
  all|--notifications-only|--without-notifications) ;;
  *) echo "Unknown HTTP integration mode." >&2; exit 1 ;;
esac
if [[ "$mode" != all ]]; then
  : "${REDIS_QUEUE_URL:?}" "${REDIS_CACHE_URL:?}"
  if [[ "$mode" == --without-notifications ]]; then
    : "${S3_PRIVATE_BUCKET:?}"
  fi
fi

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
  local status=$?
  if [[ -n "$worker_pid" ]]; then
    kill -TERM "$worker_pid" 2>/dev/null || true
    wait "$worker_pid" 2>/dev/null || true
    if (( status != 0 )); then
      # Only print known event names and numeric counters, never raw logs.
      node - "$scratch/worker.log" <<'NODE' || true
const entries = require('node:fs').readFileSync(process.argv[2], 'utf8').split('\n');
const allowed = new Set(['worker.started', 'worker.startup.failed', 'worker.consumer.ready',
  'worker.consumer.unavailable', 'worker.publication.unavailable', 'worker.publication.counts',
  'worker.job.failed', 'redis.unavailable']);
for (const line of entries.slice(-40)) {
  let entry;
  try { entry = JSON.parse(line); } catch { continue; }
  if (!allowed.has(entry?.event)) continue;
  const summary = { event: entry.event };
  for (const key of ['acknowledged', 'failed', 'attempt']) {
    if (Number.isSafeInteger(entry[key])) summary[key] = entry[key];
  }
  console.error(JSON.stringify(summary));
}
NODE
    fi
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
api_dir="$PWD"
(
  unset TEST_MIGRATION_DB_HOST TEST_MIGRATION_DB_PORT TEST_MIGRATION_DB_NAME
  unset TEST_MIGRATION_DB_USER TEST_MIGRATION_DB_PASSWORD_FILE
  export NODE_ENV=test SUPPLYGRID_F02_TEST_DATABASE=yes APP_PORT=4400
  export AUTH_ORIGIN="$origin" AUTH_SECRET_FILE="$scratch/auth-secret" AUTH_MAIL_OUTBOX="$scratch/f02-mail"
  # Keep the developer's apps/api/.env outside the disposable process.
  cd "$scratch"
  exec node "$api_dir/dist/main.js"
) >"$scratch/api.log" 2>&1 &
pid=$!

if [[ "$mode" == --notifications-only || ( -n "${REDIS_QUEUE_URL:-}" && -n "${S3_PRIVATE_BUCKET:-}" ) ]]; then
  export NOTIFICATION_MAIL_OUTBOX="$scratch/f13-mail"
  NODE_ENV=test node dist/worker.js >"$scratch/worker.log" 2>&1 &
  worker_pid=$!
fi

ready=no
for attempt in {1..25}; do
  if [[ -n "$worker_pid" ]]; then
    if ! kill -0 "$worker_pid" 2>/dev/null; then
      echo "The disposable worker exited during startup." >&2
      exit 1
    fi
    if ! grep -qF '"event":"worker.started"' "$scratch/worker.log" ||
       ! grep -qF '"event":"worker.consumer.ready","queue":"notifications"' "$scratch/worker.log"; then
      sleep 0.4
      continue
    fi
  fi
  if node -e 'fetch(process.argv[1]+"/api/v1/health/ready",{signal:AbortSignal.timeout(1000)}).then(r=>{process.exitCode=r.ok?0:1},()=>{process.exitCode=1})' "$origin"; then
    ready=yes
    break
  fi
  if ! kill -0 "$pid" 2>/dev/null; then break; fi
  sleep 0.4
done
if [[ "$ready" != yes ]]; then
  echo "The disposable API or worker did not become ready." >&2
  exit 1
fi

export NODE_ENV=test AUTH_TEST_API_ORIGIN="$origin" AUTH_TEST_PUBLIC_ORIGIN="$origin"
export AUTH_TEST_OUTBOX="$scratch/f02-mail" AUTH_TEST_LOG_FILE="$scratch/api.log"
if [[ "$mode" == --notifications-only ]]; then
  pnpm test:notifications:integration
  kill -0 "$worker_pid"
  exit 0
fi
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
  if [[ "$mode" == all ]]; then
    pnpm test:notifications:integration
  fi
  node --test test/f14-forecast.integration.mjs
  node --test test/f15-decision.integration.mjs
  node --test test/f17-analytics.integration.mjs
fi
