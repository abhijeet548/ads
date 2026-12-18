#!/usr/bin/env bash
# Mirrors this repo to a second GitHub repo (remote "mirror") so both stay in sync.
# Token: /root/.config/drx/mirror-token (chmod 600, never committed). Runs from cron every 10 min and after deploys.
set -euo pipefail
cd "$(dirname "$0")/.."
TOKEN_FILE="${MIRROR_TOKEN_FILE:-/root/.config/drx/mirror-token}"
[ -s "$TOKEN_FILE" ] || { echo "mirror: no token file, skipping"; exit 0; }
git remote get-url mirror >/dev/null 2>&1 || { echo "mirror: no 'mirror' remote, skipping"; exit 0; }
AUTH=$(printf 'x-access-token:%s' "$(cat "$TOKEN_FILE")" | base64 -w0)
# Latest from the main repo first (does not touch the working tree), then push everything to the mirror.
git fetch --quiet --prune origin || true
git -c http.https://github.com/.extraheader="AUTHORIZATION: basic $AUTH" push --quiet --force mirror \
  $(git for-each-ref --format='%(refname):refs/heads/%(refname:lstrip=3)' refs/remotes/origin | grep -v '/HEAD:') \
  'refs/tags/*:refs/tags/*' 2>&1 | grep -v '^remote:' || true
git -c http.https://github.com/.extraheader="AUTHORIZATION: basic $AUTH" ls-remote --heads mirror main | cut -c1-12
