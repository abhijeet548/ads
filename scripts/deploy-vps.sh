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
pnpm db:push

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
