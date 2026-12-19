#!/usr/bin/env bash
# Email alerts setup: asks for the mailbox and its app password (typed hidden, never shown),
# writes the SMTP_* lines into /opt/ads/.env and restarts the panel. (Or set the same in Administration → Keys & integrations.)
# Run it yourself in a terminal on the server:  bash /opt/ads/scripts/setup-email.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo ".env missing" >&2; exit 1; }

echo "Email alerts setup (Google Workspace / Gmail)."
echo "You need an app password: myaccount.google.com/apppasswords (2-Step Verification must be on)."
read -r -p "Sending email address [gaurav@digitalrubix.com]: " user
user=${user:-gaurav@digitalrubix.com}
read -r -s -p "App password (16 letters, typing is hidden): " pass; echo
pass=${pass// /}
[ ${#pass} -ge 12 ] || { echo "That looks too short for an app password. Nothing was changed." >&2; exit 1; }
read -r -p "Mail server [smtp.gmail.com]: " host
host=${host:-smtp.gmail.com}

# Replace any old SMTP lines, keep everything else. File stays readable only by root.
umask 077
tmp=$(mktemp)
grep -vE '^(SMTP_HOST|SMTP_PORT|SMTP_USER|SMTP_PASS|MAIL_FROM)=' .env > "$tmp" || true
{
  echo ""
  echo "# Email alerts (set by scripts/setup-email.sh)"
  echo "SMTP_HOST=$host"
  echo "SMTP_PORT=465"
  echo "SMTP_USER=$user"
  echo "SMTP_PASS=$pass"
  echo "MAIL_FROM=Digital Rubix Ads <$user>"
} >> "$tmp"
cat "$tmp" > .env && rm -f "$tmp"
chmod 600 .env
unset pass

echo "Saved. Restarting the panel…"
pm2 reload rubix --update-env >/dev/null
for i in $(seq 1 30); do curl -fs http://127.0.0.1:8080/api/healthz >/dev/null 2>&1 && break; sleep 1; done

echo "Done. Now open the panel: Administration → Keys & integrations → Email alerts → Send me a test email."
