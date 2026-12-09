#!/usr/bin/env bash
# Hosted runtime for free-tier hosts that only run web services (e.g. Render free plan):
# the three demo providers listen on $PORT (mounted at /fx-primary, /stats, /report; health at /health)
# and the worker loop runs alongside. If either process exits, the service exits so the host restarts it.
# Build: npx --yes pnpm@9.15.4 install --frozen-lockfile --prod=false
set -euo pipefail
cd "$(dirname "$0")/.."
export WORKER_STATUS_FILE="${WORKER_STATUS_FILE:-/tmp/settlark-worker-status.json}"
(cd services/providers && exec ./node_modules/.bin/tsx src/server.ts) &
(cd apps/worker && exec ./node_modules/.bin/tsx src/index.ts) &
wait -n
exit 1
