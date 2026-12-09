#!/usr/bin/env bash
# Hosted runtime for free-tier hosts that only run web services (e.g. Render free plan):
# the three demo providers listen on $PORT (mounted at /fx-primary, /stats, /report, health at /health)
# and the worker loop runs alongside. If either process exits, the service exits so the host restarts it.
set -euo pipefail
export WORKER_STATUS_FILE="${WORKER_STATUS_FILE:-/tmp/settlark-worker-status.json}"
pnpm --filter @settlark/providers start &
pnpm --filter @settlark/worker start &
wait -n
exit 1
