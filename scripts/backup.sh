#!/usr/bin/env bash
# Daily backup: PostgreSQL (custom-format dump) + uploaded files + .env, kept 14 days in /var/backups/drx (root only).
# Restore: see docs/DEPLOY.md "Backups".
set -euo pipefail
DIR="${BACKUP_DIR:-/var/backups/drx}"; KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
umask 077; mkdir -p "$DIR"
TS=$(date +%Y%m%d-%H%M)
sudo -u postgres pg_dump -Fc digital_rubix > "$DIR/db-$TS.dump"
tar -C /opt/ads -czf "$DIR/uploads-$TS.tgz" uploads 2>/dev/null || true
cp /opt/ads/.env "$DIR/env-$TS"
# Quick check that the dump is readable.
pg_restore -l "$DIR/db-$TS.dump" >/dev/null
find "$DIR" -type f -mtime +"$KEEP_DAYS" -delete
echo "backup ok $TS db=$(du -h "$DIR/db-$TS.dump" | cut -f1) uploads=$(du -h "$DIR/uploads-$TS.tgz" | cut -f1)"
# Off-server encrypted copy (private mirror repo, branch "backups").
"$(dirname "$0")/backup-offsite.sh" || echo "offsite copy FAILED (local backup is fine)"
