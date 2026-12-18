#!/usr/bin/env bash
# Redeploy on the Hostinger VPS (see docs/DEPLOY.md, "Hostinger VPS").
# Usage: bash scripts/deploy-vps.sh            (pull + build + restart)
#        SKIP_PULL=1 bash scripts/deploy-vps.sh (build what is on disk)
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo ".env missing: copy .env.example and fill it in first" >&2; exit 1; }
[ "${SKIP_PULL:-0}" = 1 ] || git pull --ff-only origin main

pnpm install --frozen-lockfile
pnpm typecheck
# db:push must never take a decision on its own (it asks about renames/drops). Without a terminal it would stop
# silently; catch that and stop the deploy before anything is rebuilt. New tables are also created at startup.
push_out=$(pnpm db:push < /dev/null 2>&1) || true
echo "$push_out"
if echo "$push_out" | grep -qiE "renamed from another|created or renamed|data loss|are you sure|truncate"; then
  echo "db:push needs a human decision. Run 'pnpm db:push' by hand, answer carefully, then re-run this script." >&2
  exit 1
fi

# Web first; the API build wipes artifacts/api-server/dist, so the web app is copied in after it.
PORT=8080 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/adspirer run build
pnpm --filter @workspace/api-server run build
rm -rf artifacts/api-server/dist/public
cp -r artifacts/adspirer/dist/public artifacts/api-server/dist/public

# cwd = repo root so the server loads /opt/ads/.env
if pm2 describe rubix >/dev/null 2>&1; then
  pm2 reload rubix --update-env
else
  pm2 start "node --enable-source-maps artifacts/api-server/dist/index.mjs" --name rubix --cwd "$PWD" --time
fi
pm2 save

# Health check: say clearly if the new build did not come up.
for i in $(seq 1 15); do
  if curl -fsS -o /dev/null "http://127.0.0.1:8080/api/healthz"; then echo "Deploy OK: API healthy"; bash scripts/mirror-sync.sh >/dev/null 2>&1 || true; exit 0; fi
  sleep 2
done
echo "DEPLOY PROBLEM: API not healthy after restart. Check: pm2 logs rubix --lines 50" >&2
exit 1
