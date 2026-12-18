# Deploy & connect — step by step

**Decision:** the system needs one always-on server (OAuth callbacks from Google/Meta, encrypted token storage,
ad-platform API calls, the job queue, daily sync and weekly learning). **Claude (your subscription) is the brain**:
it connects to that server as a custom connector and does the AI work. No Anthropic API key is needed.
If you ever add an API key (Campaign Factory → AI keys), the server uses it automatically for faster bulk runs.

Hosting: **Replit Reserved VM** — the repo is already set up for Replit (API + web app + Postgres). Reserved VM is
required because Autoscale sleeps when idle and would stop the background workers.

## 1. Put the code on Replit (≈10 min)
1. replit.com → **Create App → Import from GitHub** → `abhijeet548/ads`.
2. Add a database: **Database** tool → create PostgreSQL (sets `DATABASE_URL`).
3. **Secrets** tool — add (values never go in chat or in git):
   | Secret | Value |
   |---|---|
   | `SESSION_SECRET` | any random 64 characters |
   | `TOKEN_ENCRYPTION_KEY` | another random 64 characters |
   | `ADMIN_EMAILS` | your login email |
   | `ADMIN_SEED_PASSWORD` | a strong password for that login |
   | `AGENTIC_BRAIN` | `claude` |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from step 3 |
   | `GOOGLE_ADS_DEVELOPER_TOKEN` | only if you have one (optional since Google moved API access to Cloud projects) |
   | `META_APP_ID`, `META_APP_SECRET` | from step 4 |
   | `PUBLIC_URL`, `ALLOWED_ORIGINS` | your published URL (step 2), e.g. `https://digital-rubix.replit.app` |
4. **Shell**: `pnpm install && pnpm db:push`, then press **Run** and open the preview to check it loads.

## 2. Publish (always on)
1. **Publishing** tool → choose **Reserved VM** (not Autoscale) → smallest machine is fine to start → Publish.
2. Copy the URL (e.g. `https://<name>.replit.app`) into the `PUBLIC_URL` and `ALLOWED_ORIGINS` secrets and republish.

## 3. Google login app (Google Cloud Console)
1. console.cloud.google.com → pick or create a project → **APIs & Services → Library** → enable **Google Ads API**.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
3. Authorized redirect URI: `<PUBLIC_URL>/api/oauth/google/callback` → Create → put Client ID/Secret into Replit Secrets.
4. API access level now lives on the Cloud project (Google Ads API overview page in Cloud Console). Test-level access
   only works on test accounts; request Basic access for real accounts.

## 4. Meta app (developers.facebook.com)
1. **My Apps** → your app (or Create App, type Business) → **App settings → Basic**: App ID + App secret → Replit Secrets.
2. Add **Facebook Login for Business**; under its settings add Valid OAuth Redirect URI `<PUBLIC_URL>/api/oauth/meta/callback`.
3. Permissions: `ads_management, ads_read, business_management, pages_show_list, pages_read_engagement, leads_retrieval`.
   Admins/testers of the app can use them immediately; other users need Advanced Access via App Review.
4. Switch the app to **Live**.

## 5. Connect the ad accounts
Open `<PUBLIC_URL>`, sign in with `ADMIN_EMAILS` / `ADMIN_SEED_PASSWORD` → **Connected Accounts** → connect Google and Meta.

## 6. Connect Claude (the brain)
1. claude.ai → **Settings → Connectors → Add custom connector** (Team/Enterprise: an Owner adds it in organization settings).
2. URL: `<PUBLIC_URL>/mcp/sse` → Add → sign in with your Digital Rubix login when asked.
3. In any Claude chat, enable the connector and say: *"Digital Rubix: create these campaigns … then process the factory."*
   Claude submits the work, completes the brain tasks, and shows you the review queue. You approve in chat or in the app.
4. Optional (if your Claude plan has scheduled tasks): a scheduled task every hour with the prompt *"Use the Digital Rubix connector: run factory_overview,
   complete all brain tasks, and summarise what is waiting for my review."* keeps the factory moving while you're away.

## Throughput note
With the subscription brain, speed is bounded by your Claude usage limits (each campaign needs about 2-3 brain tasks).
For thousands of campaigns at once, add an API key later — nothing else changes.

---

# Alternative: Hostinger VPS (not shared hosting)

Hostinger **shared / managed Node.js hosting does not fit**: managed Node.js apps are stopped after a period without
traffic (the queue, daily sync and weekly learner would stop) and shared plans provide MySQL, not PostgreSQL.
Use a **Hostinger VPS (KVM 2: 2 vCPU, 8 GB RAM is comfortable; KVM 1 works to start)** with Ubuntu.

**Live setup (done 17 Dec 2026):** VPS `191.215.54.246`, app at `https://digitalrubix.co` (www redirects to it), repo `/opt/ads`.

## 1. Server (SSH as root, Ubuntu 24.04)
```bash
apt update && apt install -y git nginx postgresql-16 certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
npm i -g pnpm pm2
ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw --force enable
# DB password generated, never printed; it only lives in /opt/ads/.env (DATABASE_URL)
sudo -u postgres psql -c "CREATE USER rubix WITH PASSWORD '<openssl rand -hex 24>';" -c "CREATE DATABASE digital_rubix OWNER rubix;"
```

## 2. App
```bash
cd /opt && git clone https://github.com/abhijeet548/ads && cd ads
cp .env.example .env && chmod 600 .env && nano .env
#   NODE_ENV=production, PUBLIC_URL=https://digitalrubix.co,
#   ALLOWED_ORIGINS=https://digitalrubix.co,https://www.digitalrubix.co,
#   DATABASE_URL=postgresql://rubix:<pw>@127.0.0.1:5432/digital_rubix,
#   SESSION_SECRET / TOKEN_ENCRYPTION_KEY = openssl rand -hex 32 (each), SEED_DEMO_DATA=false,
#   AGENTIC_BRAIN=claude, AGENTIC_WORKERS_IN_API=true, GOOGLE_ADS_API_VERSION=v26,
#   ADMIN_EMAILS / ADMIN_SEED_PASSWORD typed by the owner
bash scripts/deploy-vps.sh        # install, typecheck, db:push, build web + API, copy web into API dist/public, pm2 start
pm2 startup systemd -u root --hp /root && pm2 save   # once: start on boot
```
Redeploy after every push: `cd /opt/ads && bash scripts/deploy-vps.sh`. Logs: `pm2 logs rubix`.
Build order matters: the API build wipes `artifacts/api-server/dist`, so the web app is copied in after it (the script does this).
pnpm 12 note: build scripts are approved through `allowBuilds` in `pnpm-workspace.yaml`.

## 3. Domain + HTTPS (nginx)
- `/etc/nginx/sites-available/digitalrubix` → `proxy_pass http://127.0.0.1:8080`, `proxy_buffering off`, `proxy_cache off`,
  `proxy_read_timeout 24h` (SSE `/api/agentic/stream` and `/mcp/sse`), `client_max_body_size 50m`,
  `X-Forwarded-For $remote_addr` (app uses `trust proxy 1`), www → 301 to `https://digitalrubix.co`.
- `/etc/nginx/conf.d/cloudflare-realip.conf`: Cloudflare IP ranges + `real_ip_header CF-Connecting-IP`, so with the
  Cloudflare proxy on the app still sees real visitor IPs (rate limits). Refresh from https://www.cloudflare.com/ips/ if they change.
- Certificates: `certbot --nginx -d digitalrubix.co -d www.digitalrubix.co --redirect` (auto-renew via `certbot.timer`;
  HTTP-01 renewal keeps working with the Cloudflare proxy on because Cloudflare forwards port 80).
- Then in Cloudflare: proxy ON (orange) for `@` and `www`, SSL/TLS mode **Full (strict)**.

## 4. Then continue with sections 3-6 above (Google app, Meta app, connect accounts, connect Claude).

## Notes for this server (17 Dec 2026)
- `scripts/deploy-vps.sh` stops if `pnpm db:push` asks a question (rename/drop): run `pnpm db:push` by hand and answer
  carefully. New tables are also created at app startup. The script ends with a health check.
- Chat uploads live in `/opt/ads/uploads` (`public/` = images served at `/uploads/…`, `private/` = other files). Not in git;
  include it in server backups. nginx allows 50 MB bodies.

## Deploys, rollback, security, backups (18 Dec 2026)
- **Deploy:** `SKIP_PULL=1 bash scripts/deploy-vps.sh` builds into `artifacts/api-server/dist.next`, then swaps it in
  (old build kept as `dist.prev` only if the health check fails). **Rollback:** `cd artifacts/api-server && rm -rf dist && mv dist.prev dist && pm2 reload rubix`.
- **App port:** the API listens on 127.0.0.1:8080 only; nginx is the only way in.
- **SSH:** keys only from the internet (`/etc/ssh/sshd_config.d/01-drx-hardening.conf`). Passwords still work from the
  Hostinger browser console network (169.254.0.0/16) and localhost, so the console cannot lock you out.
  Undo: `rm /etc/ssh/sshd_config.d/01-drx-hardening.conf && systemctl reload ssh`. fail2ban bans an IP after 6 failures for 1 h
  (`fail2ban-client status sshd`; unban: `fail2ban-client set sshd unbanip <IP>`).
- **Backups:** 02:30 nightly `scripts/backup.sh` → `/var/backups/drx` (db dump, uploads, .env; 14 days), then
  `scripts/backup-offsite.sh` encrypts each set (gpg AES-256) and pushes the last 14 to the private mirror repo, branch
  `backups` (history rewritten each night). Passphrase: `/root/.config/drx/backup-passphrase` — the owner keeps a copy
  outside the server, otherwise off-server copies cannot be opened.
- **Restore** (new server): clone branch `backups` of the mirror repo, then
  `gpg -d drx-<date>.tar.gpg | tar -xf -` (asks for the passphrase), `createdb digital_rubix`,
  `pg_restore -d digital_rubix --no-owner db-<date>.dump`, copy `env-<date>` to `/opt/ads/.env`, unpack `uploads-<date>.tgz` into `/opt/ads`.

## Claude Code on the VPS (optional)
Install the Claude Code CLI on the server and sign in with your Claude subscription to update, debug and redeploy
directly on the server. Day-to-day AI work (brain tasks) runs through the claude.ai connector as described above.

## Panel chat on the owner's Claude Pro (Claude Code headless)
- Workspace `/opt/ads-assistant` (CLAUDE.md ads rules, `.claude/settings.json` tool allow/deny, `.mcp-panel.json`).
- `.env`: `CHAT_CLAUDE_CODE=on`, `CHAT_CLAUDE_CODE_USERS=` (empty: users connect their own Claude in My Claude). `DRX_MCP_KEY` is no longer used (one-turn keys).
- Uses the root Claude Code login. If it expires (`claude auth status`), run `claude` then `/login` on the server.

## Second GitHub repo (mirror)
- `abhijeetpandeywork/ads` (private) mirrors `abhijeet548/ads`: all branches + tags, force-updated.
- `scripts/mirror-sync.sh`; cron `*/10 * * * *` as root (log `/var/log/drx-mirror.log`); also runs after deploy.
- Token file `/root/.config/drx/mirror-token` (600). To replace the token: write the new one into that file
  (`nano /root/.config/drx/mirror-token`), then `bash scripts/mirror-sync.sh` to test. Needs only the "repo" scope.
