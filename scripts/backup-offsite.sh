#!/usr/bin/env bash
# Off-server copy of the nightly backups: each day's db dump + uploads + .env is packed, encrypted
# (gpg AES-256, passphrase in /root/.config/drx/backup-passphrase) and pushed to the private mirror repo,
# branch "backups" (one commit, rewritten nightly, last 14 days). Run by backup.sh after the local backup.
# Restore: see docs/DEPLOY.md "Backups".
set -euo pipefail
SRC="${BACKUP_DIR:-/var/backups/drx}"; KEEP="${OFFSITE_KEEP:-14}"
PASS="/root/.config/drx/backup-passphrase"; TOKEN_FILE="${MIRROR_TOKEN_FILE:-/root/.config/drx/mirror-token}"
WORK="/var/backups/drx-offsite"
[ -s "$PASS" ] && [ -s "$TOKEN_FILE" ] || { echo "offsite: passphrase or token missing, skipping"; exit 0; }
URL=$(git -C /opt/ads remote get-url mirror)
umask 077; mkdir -p "$WORK/files"
# Encrypt every local backup set that is not encrypted yet.
for d in "$SRC"/db-*.dump; do
  ts=$(basename "$d" .dump); ts=${ts#db-}; out="$WORK/files/drx-$ts.tar.gpg"
  [ -e "$out" ] && continue
  tar -C "$SRC" -cf - "db-$ts.dump" $( [ -e "$SRC/uploads-$ts.tgz" ] && echo "uploads-$ts.tgz") $( [ -e "$SRC/env-$ts" ] && echo "env-$ts") \
    | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$PASS" --symmetric --cipher-algo AES256 -o "$out"
done
ls -1t "$WORK/files"/drx-*.tar.gpg | tail -n +$((KEEP+1)) | xargs -r rm -f
# One orphan commit with the latest files; force-push replaces history, so the repo does not grow.
[ -d "$WORK/git" ] || git init -q --bare "$WORK/git"
export GIT_DIR="$WORK/git" GIT_WORK_TREE="$WORK/files"
idx="$WORK/index"; rm -f "$idx"
GIT_INDEX_FILE="$idx" git add -A .
tree=$(GIT_INDEX_FILE="$idx" git write-tree)
commit=$(GIT_AUTHOR_NAME=drx-backup GIT_AUTHOR_EMAIL=backup@localhost GIT_COMMITTER_NAME=drx-backup GIT_COMMITTER_EMAIL=backup@localhost \
  git commit-tree "$tree" -m "Encrypted backups $(date -u +%FT%TZ)")
AUTH=$(printf 'x-access-token:%s' "$(cat "$TOKEN_FILE")" | base64 -w0)
git -c http.https://github.com/.extraheader="AUTHORIZATION: basic $AUTH" push --quiet --force "$URL" "$commit:refs/heads/backups" 2>&1 | grep -v '^remote:' || true
echo "offsite ok: $(ls "$WORK/files" | wc -l) encrypted sets, newest $(ls -1t "$WORK/files" | head -1)"
