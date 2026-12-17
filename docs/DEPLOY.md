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
