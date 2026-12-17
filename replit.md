# Digital Rubix — Ads Campaigns (MCP Server SaaS for Advertising)

## Overview

Digital Rubix Ads Campaigns is a hosted MCP (Model Context Protocol) server that lets users connect their ad accounts (Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads) and manage them through AI assistants like Claude, ChatGPT, Cursor, and Gemini via natural language.

## Architecture

pnpm monorepo with TypeScript throughout.

| Package | Path | Purpose |
|---|---|---|
| `@workspace/adspirer` | `artifacts/adspirer/` | React + Vite frontend |
| `@workspace/api-server` | `artifacts/api-server/` | Express 5 API + MCP server (SSE transport) |
| `@workspace/db` | `lib/db/` | Drizzle ORM schema + PostgreSQL client |

## Stack

- **Monorepo**: pnpm workspaces
- **Node.js**: 24 / **TypeScript**: 5.9
- **Frontend**: React + Vite + Tailwind + shadcn/ui + Wouter routing + TanStack Query
- **Auth**: Custom email/password auth with bcryptjs + express-session (cookie: `dr.sid`, 30-day expiry)
- **API**: Express 5
- **MCP**: `@modelcontextprotocol/sdk` with SSE transport
- **Database**: PostgreSQL + Drizzle ORM
- **Payments**: Stripe (subscriptions, checkout, billing portal, webhook)
- **Build**: esbuild (backend)

## Authentication

- **No Clerk** — fully custom email/password auth
- Frontend context: `artifacts/adspirer/src/context/auth.tsx`
- Backend routes: `artifacts/api-server/src/routes/auth.ts`
- Session middleware: `artifacts/api-server/src/middlewares/sessionAuth.ts` (requireSession)
- Admin access: controlled by `ADMIN_EMAILS` env var
- `req.session.userId` is the user's DB varchar(36) UUID
- API key prefix: `dr_`

## Database Schema (PostgreSQL)

Tables: `users`, `connected_accounts`, `api_keys`, `tool_calls`, `subscriptions`

- `users`: email/password user with `plan` (free/plus/pro/max), `passwordHash`, nullable `clerkId`, `toolCallsUsed` counter
- `connected_accounts`: OAuth tokens per platform per user; unique on `(userId, platform)`
- `api_keys`: SHA-256 hashed API keys for MCP authentication
- `tool_calls`: Audit log of every MCP tool invocation
- `subscriptions`: Stripe subscription tracking (`stripeCustomerId`, `stripeSubscriptionId`, `plan`, `status`, `currentPeriodStart/End`)

## MCP Server

- Endpoint: `/mcp/sse` (SSE, GET) — authenticates via `Authorization: Bearer <api_key>` header
- Endpoint: `/mcp/message?sessionId=<id>` (POST) — receives MCP messages
- MCP server name: `digital-rubix-mcp`, version 2.0.0
- Creates a new `McpServer` per SSE session; auth context passed via closure
- **238 tools** across 5 modules (exceeds adspirer's 175+):

### Google Ads (88 tools)
Account (3: list_accounts, switch_account, get_account_info), Campaigns (9 incl. smart_display, shopping), Ad Groups (5 incl. pause/enable), Keywords (7), Ads (6 incl. pause/enable/update_rsa), Extensions (4), PMax (6 incl. list/create asset_groups + audience_signal), Targeting (8 incl. geo_exclusions, ad_schedule, customer_match), Audience Attachment (4: search_user_lists, attach_audience [campaign/ad_group, targeting/observation/exclusion], set_ad_group_audience_mode, list_campaign_audiences), Conversions (2: list/create), Labels (3: list/create/apply), Analysis (8 incl. auction_insights, landing_page, audience_performance, shopping_performance), Optimization (2: get/apply recommendations)

### Meta Ads (45 tools)
Account (2: account_info, list_ad_accounts), Campaigns (7), Ad Sets (5 incl. pause/enable), Ads (7 incl. pause/enable + list), Creatives (3 incl. get_creative), Images (1), Videos (2: list + video_insights), Targeting (5), Audiences (3 incl. custom_audience), Conversions (2: custom_conversions list/create), Lead Gen (2 incl. create_lead_ad_campaign)

### LinkedIn Ads (50 tools)
Campaigns (10 incl. archive, duplicate, update_budget, set_bidding), Campaign Groups (5 CRUD + analytics), Creatives (9 incl. pause/enable/update/delete/duplicate + list_images), Targeting (4 incl. forecast_reach, matched_audiences), Lead Gen (2 incl. get_responses), Conversions (2: create/list), Demographics (1), Analytics (4), Account (3: list_accounts, get_info, organizations)

### TikTok Ads (38 tools)
Campaigns (7 incl. get_campaign, list_ad_accounts), Ad Groups (4 incl. pause/enable), Ads (6 incl. list/pause/enable/update), Audiences (3: list/create + insights), Pixels (1), Account (2: info + balance), Analytics (8 incl. creative_performance)

### Utilities (18 tools)
Core (6: echo_test, connections_status, usage_status, business_profile, generate_report), Benchmarks (2), Monitoring (3), Scheduling (3), plus `generate_looker_studio_link` (Looker dashboards for Google Ads / GA4).

### Looker Studio Integration (Tier 1 — Linking API)
- Backend route: `artifacts/api-server/src/routes/looker.ts` exposing `GET /api/looker/templates`, `GET /api/looker/ga4-properties`, and `GET /api/looker/link?platform=google_ads|ga4&account_id=&template=`.
- Builds URLs at `https://lookerstudio.google.com/reporting/create?` with optional `c.reportId`, `r.reportName`, and `ds.<alias>.connector` + per-connector account ID parameters (`customerId` for Google Ads, `propertyId` for GA4). Both IDs are de-hyphenated before insertion.
- **Report ID resolution priority**: (1) DB override in `platform_settings.looker_templates` (set via admin UI), (2) env var `LOOKER_<PLATFORM>_<TEMPLATE>_REPORT_ID`, (3) blank report (Looker creates a new report with the connector pre-wired).
- **Admin-configurable templates**: `GET/PATCH /api/admin/looker-templates` (gated by `adminOnly`) reads/writes the override map. PATCH validates that keys match known `platform:template` IDs and that values are strings. The new "Looker Templates" admin tab provides per-template editors with source badges (`db`/`env`/`none`), dirty-state tracking, and bulk save/discard.
- Ownership validation: for `google_ads`, the supplied `account_id` must be in the user's stored MCC tree (`connectedAccounts.metadata.customerAccounts` — flattened recursively) or match `googleCustomerId` — otherwise 403. For `ga4`, the ID must be in the user's stored `ga4Properties` (auto-detected at OAuth time) — otherwise 403 with the available list. Falls back to numeric regex (`/^\d{6,}$/`) when no GA4 properties are stored.
- Frontend buttons: per-customer "Open in Looker Studio" button on the Google Ads platform card (dashboard + connections), small "Looker" link on every non-manager MCC child row, and a per-property "Open in Looker" button rendered by `GA4PropertiesPicker` under the Google Ads connection card on the Connections page.

### GA4 Auto-Detection
- Google OAuth scope now includes `analytics.readonly`. After the `/api/oauth/google/callback`, `fetchGA4Properties()` calls the Analytics Admin API (`accountSummaries.list`) and stores the flattened result in `connected_accounts.metadata.ga4Properties: [{propertyId, displayName, accountName, parent}]`. Failures are caught so the OAuth flow always completes.
- Manual refresh: `GET /api/oauth/google/ga4-properties?refresh=true` re-fetches and persists.
- The `generate_looker_studio_link` MCP tool auto-selects when the user has exactly one GA4 property; with multiple properties it returns an error listing the available IDs.

## Error Handling (S10)

All MCP tool files use:
- `withRetry` wrapper on all API call functions (3 attempts, 1s initial delay, exponential backoff)
- `formatApiError(platform, e)` in all catch blocks — produces platform-specific, human-readable error messages for 401/403/429/404/400/503 scenarios
- Retry utility: `artifacts/api-server/src/utils/retry.ts`

## OAuth Flows

Routes at `/api/oauth/{google,meta,linkedin,tiktok}/{connect,callback,disconnect}`. Protected by `requireSession`. Tokens stored in `connected_accounts` table with upsert on `(userId, platform)`.

OAuth callback URLs:
- Google: `{PUBLIC_URL}/api/oauth/google/callback`
- Meta: `{PUBLIC_URL}/api/oauth/meta/callback`
- LinkedIn: `{PUBLIC_URL}/api/oauth/linkedin/callback`
- TikTok: `{PUBLIC_URL}/api/oauth/tiktok/callback`

## Payments (Stripe)

Routes at `artifacts/api-server/src/routes/payments.ts`:
- `POST /api/payments/checkout` — create Stripe Checkout session (requires session auth)
- `GET /api/payments/portal` — redirect to Stripe Billing Portal (requires session auth)
- `POST /api/payments/webhook` — Stripe webhook (raw body, signature verified)

Webhook URL to register in Stripe Dashboard: `{PUBLIC_URL}/api/payments/webhook`

Webhook events handled: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`

Plan sync: `syncPlanToUser()` keeps `users.plan` in sync when subscriptions change.

Price IDs configured per plan via env vars: `STRIPE_PLUS_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_MAX_PRICE_ID`

## Pricing

| Plan | Tool Calls/month | Price |
|------|-----------------|-------|
| Free | 15 | $0 |
| Plus | 150 | $49 |
| Pro | 600 | $99 |
| Max | 3,000 | $199 |

## Frontend Pages

| Route | Page |
|---|---|
| `/` | Landing (MCP SaaS theme, white/blue) |
| `/sign-in` | Email/password sign-in |
| `/sign-up` | Email/password registration |
| `/dashboard` | Platform tiles, usage meter, API key management, MCP URL |
| `/setup` | Per-AI-client setup guides (Claude, Claude Code, ChatGPT, Cursor, Gemini CLI) |
| `/pricing` | Tool-call based pricing with Stripe checkout |
| `/billing` | Current plan, upgrade, Stripe portal |
| `/settings` | User profile, plan, danger zone |
| `/docs` | Documentation with slug routing |
| `/about` | About page |
| `/privacy` | Privacy policy |
| `/terms` | Terms of service |
| `/admin` | Admin panel (11 tabs: Overview, Users, Tool Calls, Campaigns, Assets, Token Expiry, API Health, Integrations, Settings, Analytics, Logs) |

## API Routes

- `POST /api/auth/signup` — register with email/password
- `POST /api/auth/signin` — login, sets session cookie
- `POST /api/auth/signout` — clear session
- `GET /api/auth/me` — current session user
- `GET /api/user/me` — user info, connected accounts, API keys, usage
- `POST /api/user/api-keys` — create API key
- `DELETE /api/user/api-keys/:id` — revoke API key
- `GET /api/user/usage` — tool call history
- `POST /api/payments/checkout` — Stripe checkout session
- `GET /api/payments/portal` — Stripe billing portal redirect
- `POST /api/payments/webhook` — Stripe webhook (raw body)
- `GET /api/admin/*` — admin routes (requires ADMIN_EMAILS match)
  - `GET /api/admin/users` — all users
  - `GET /api/admin/tool-calls` — all tool calls with pagination
  - `GET /api/admin/campaigns` — campaigns across platforms
  - `GET /api/admin/assets` — asset library
  - `GET /api/admin/api-health` — platform API health checks
  - `GET /api/admin/token-expiry` — OAuth token expiry status
  - `GET/POST/DELETE /api/admin/credentials` — credential management
  - `GET/POST /api/admin/settings` — platform settings
  - `GET/PATCH /api/admin/looker-templates` — Looker Studio template ID overrides (per template, persisted in `platform_settings.looker_templates`)

## Key Commands

```bash
pnpm run typecheck                              # typecheck all packages
pnpm --filter @workspace/api-server run dev    # run API server
pnpm --filter @workspace/adspirer run dev      # run frontend
psql "$DATABASE_URL" < schema.sql              # push DB schema directly
```

## Required Environment Variables

- `SESSION_SECRET` — secret for express-session cookie signing (REQUIRED in production, must be ≥16 chars; app refuses to boot otherwise)
- `TOKEN_ENCRYPTION_KEY` — Optional but RECOMMENDED. ≥32 chars; AES-256-GCM key for encrypting OAuth tokens and admin-saved credentials at rest. Generate with `openssl rand -hex 32`. If not set, the key is derived from `SESSION_SECRET` (which must be ≥16 chars) with a warning logged on first use. Setting a dedicated `TOKEN_ENCRYPTION_KEY` allows independent key rotation.
- `ALLOWED_ORIGINS` — optional comma-separated list of origins for CSRF Origin/Referer check (defaults to `https://digitalrubix.co,https://www.digitalrubix.co` in prod)
- `ADMIN_EMAILS` — comma-separated admin emails
- `DATABASE_URL` — PostgreSQL connection string
- `PUBLIC_URL` — base URL for OAuth redirect URIs and Stripe webhook
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_ADS_DEVELOPER_TOKEN`
- `META_APP_ID`, `META_APP_SECRET`
- `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`
- `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PLUS_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_MAX_PRICE_ID`

Note: Ad platform credentials (except Google developer token) are stored per-user in `connected_accounts` via OAuth. Admin-level credentials (Stripe keys, Google developer token) are stored in the `platform_settings` table with `cred.` prefix and loaded into `process.env` at startup via `loadCredentials.ts`.

## Security at Rest & in Transit (launch-readiness pass)

- **OAuth token encryption (AES-256-GCM)**: `lib/tokenCrypto.ts` provides `encryptToken` / `decryptToken` / `decryptAccountTokens` with an `enc:v1:<iv>:<tag>:<cipher>` (base64url) wire format. All `connected_accounts.access_token` / `refresh_token` writes in `routes/oauth/{google,meta,linkedin,tiktok}.ts` go through `encryptToken`. All MCP-tool reads (`mcp/tools/{google,meta,linkedin,tiktok}.ts`) decrypt via the per-platform `getXAccount()` helper. Google's `getValidToken` decrypts/refreshes/re-encrypts. `decryptToken` returns the input unchanged if it lacks the `enc:v1:` prefix, giving a zero-downtime migration over existing plaintext rows.
- **Admin-saved credentials**: `POST /api/admin/credentials` encrypts the value before storing in `platform_settings`. `loadCredentials.ts` decrypts on startup before populating `process.env`, and won't overwrite a real env var supplied via Replit Secrets.
- **MCP OAuth server (`oauth-server.ts`)**: `/authorize` requires PKCE `code_challenge` with `code_challenge_method=S256` (rejects `plain` / missing). `redirect_uri` shape-checked: must be HTTPS or `localhost`/`127.0.0.1`. `/.well-known/oauth-authorization-server` advertises only `S256`.
- **Persisted MCP client registration**: dynamic `/register` (RFC 7591) writes to the `oauth_clients` table with the registered redirect URIs. `/authorize` and `/token` both look up `client_id` and require an exact match against the registered `redirect_uris` array — preventing a malicious MCP client from substituting its own redirect. Registration also rejects non-HTTPS / non-localhost redirect schemes (e.g. `javascript:`).
- **Ad-platform OAuth state CSRF** (`lib/oauthState.ts`): every `/api/oauth/{platform}/connect` issues a per-session, 10-minute, single-use random state stored in `req.session.oauthStates[platform]`. Each `/callback` requires a constant-time match before token exchange. Meta preserves its existing `state:userId` composite — only the first segment is the CSRF token.
- **CSRF middleware** (`middlewares/csrf.ts`): mounted on `/api`, prod-only. Bypasses safe methods, the Stripe webhook, and OAuth callbacks. Rejects state-changing requests whose `Origin`/`Referer` is not in `ALLOWED_ORIGINS`.
- **Production secret enforcement**: `app.ts` throws on boot if `NODE_ENV=production` and `SESSION_SECRET` is missing or <16 chars. `tokenCrypto.ts` derives the AES-256 key from `TOKEN_ENCRYPTION_KEY` if set, otherwise from `SESSION_SECRET` (with a warning) — tokens are encrypted at rest in either case. Throws only if both are missing.
- **Stripe webhook URL**: admin Integrations panel now correctly advertises `${BASE}/api/payments/webhook` (the real route — was previously `/api/payments/stripe/webhook` which 404'd).

## Launch Follow-ups (not strictly blocking, but high-priority)

- **No per-account login lockout.** IP rate-limit (20/15min) is in place; per-email progressive backoff is not.
- **No email verification** before API-key generation.
- **No admin audit log** for password resets or credentials rotation.
- **No automated migrations** — Drizzle still uses `push`. Production schema drift is a real risk; switch to `drizzle-kit generate` + committed migration files.
- **Dead deps**: `@clerk/react`, `@clerk/express`, `express-mysql-session` are unused; `users.clerk_id` column is dead.

## Production Notes

- MCP SSE sessions are in-memory (Map); use sticky sessions for multi-instance deployments
- API keys are SHA-256 hashed; raw keys shown only once at creation time
- Session cookie named `dr.sid`, 30-day expiry, httpOnly, sameSite=lax
- Stripe webhook requires raw body — handled in `app.ts` before JSON body-parser
- All MCP API calls use retry with exponential backoff (max 3 attempts)

## Responsive Design (Mobile / Tablet / Desktop)

The full app is responsive from 360px phones up through tablet and desktop:

- Viewport meta in `index.html`: `width=device-width, initial-scale=1, viewport-fit=cover` — no `maximum-scale` (pinch-zoom enabled for a11y).
- Global CSS in `src/index.css`: `html, body { overflow-x: hidden; -webkit-text-size-adjust: 100% }`; long-word wrap (`overflow-wrap: anywhere`) scoped to prose elements (h1-h6, p, li, dt, dd, blockquote) — NOT applied to `pre/code/a` so code formatting is preserved.
- Header / page-title rows across all pages use the pattern `flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3` with `min-w-0` on the title block and `shrink-0 self-start` on action buttons.
- Authenticated `<main>` has `min-w-0 overflow-x-hidden`; sidebar has hamburger drawer below `lg`.
- Public nav (`public-layout.tsx`) and authenticated header use 40x40 hit-target buttons for the menu toggle (a11y); password visibility toggles in sign-in/sign-up are 36x36.
- Tab bars (setup, prompts) wrap in `overflow-x-auto whitespace-nowrap` with `shrink-0` tabs.
- Pricing grid: `grid sm:grid-cols-2 lg:grid-cols-4`; billing plan grid: `grid sm:grid-cols-2`.
- Hero typography uses `text-3xl sm:text-4xl md:text-5xl` with `break-words`; section padding uses `px-4 sm:px-6` and `py-10 sm:py-16`.

## Documentation Audience Separation

The public docs page (`/docs`) is client-facing. Operator/super-admin setup steps (creating Google/Meta/LinkedIn/TikTok developer apps, generating OAuth credentials, adding env secrets) are flagged with `adminOnly: true` on each step in `PLATFORM_DOCS` inside `artifacts/adspirer/src/pages/docs.tsx`. The renderer filters those out unless `useAuth().user.isAdmin === true`. Admins additionally see a purple "Admin only" badge on each gated step plus a banner explaining the dual view. Clients see only the two end-user steps per platform: "Connect in Dashboard" and "Test with your AI". AI-client integration docs (Claude / ChatGPT / Cursor / etc.) are entirely client-facing and shown to everyone.
