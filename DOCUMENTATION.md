# Digital Rubix — Ads Campaign Platform
## Complete Feature Documentation

---

## What Is Digital Rubix?

Digital Rubix is an MCP (Model Context Protocol) server SaaS platform that lets users connect their ad accounts (Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads) and manage campaigns through natural language via AI tools like Claude, ChatGPT, Cursor, and Gemini.

**App URL:** https://digitalrubix.co (`PUBLIC_URL`, set in Administration → Keys & integrations)
**Tech Stack:** Node.js, Express, PostgreSQL, React + Vite, Drizzle ORM

---

## Plans & Pricing

| Plan | Monthly Tool Calls | Price |
|------|-------------------|-------|
| Free | 15 | $0 |
| Plus | 150 | $49/month |
| Pro | 600 | $99/month |
| Max | 3,000 | $199/month |

Tool call limits and prices are editable live from **Admin → Payment Settings**.

---

## User-Facing Features

### 1. Authentication
- **Email + Password** sign-up and sign-in (bcrypt hashed, min 8 chars)
- **Google OAuth** social login
- **Facebook / Meta OAuth** social login
- **LinkedIn OAuth** social login
- Sessions stored in PostgreSQL — survive server restarts
- Session cookie: `dr.sid`, 30-day expiry

### 2. Dashboard (`/dashboard`)
- Live tool call usage counter with plan limit and progress bar
- Connected platforms count (out of 4)
- Platform connection cards: Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads
  - Each shows connection status and a **Connect** button
  - Connect triggers OAuth flow for that ad platform
- API Keys section — list of active API keys with prefix shown
- **Create new API key** button
- **Setup AI Client** button → goes to MCP Setup page

### 3. Connections (`/connections`)
- Full list of connected ad accounts
- Disconnect button per platform
- Shows connection date and account info

### 4. MCP Setup (`/setup`)
- Step-by-step instructions for connecting to 5 AI clients:
  - **Claude** (claude.ai) — SSE URL + API key header
  - **Claude Code** — terminal install command: `claude mcp add digital-rubix --transport sse URL --header "Authorization: Bearer KEY"`
  - **ChatGPT** — custom connector setup
  - **Cursor** — JSON config snippet for `mcp_config.json`
  - **Gemini CLI** — `gemini mcp add digital-rubix` command
- Copy-to-clipboard for all commands and config snippets
- Shows your actual MCP SSE URL and masked API key

### 5. Billing (`/billing`)
- Current plan display
- Upgrade Plan button
- Payment history (when payment provider configured)

### 6. Settings (`/settings`)
- Profile settings (name, email)
- Password change
- Notification preferences
- Danger zone: delete account

---

## AI / MCP Features

### MCP Server Endpoint
- **SSE URL:** `YOUR_DOMAIN/mcp/sse`
- **Authentication:** Bearer token (your API key)
- **Server name:** `digital-rubix-mcp`

### Available Tool Calls

#### Google Ads Tools
| Tool | Description |
|------|-------------|
| `google_list_campaigns` | List campaigns with performance metrics |
| `google_pause_campaign` | Pause a specific campaign |
| `google_enable_campaign` | Enable a paused campaign |
| `google_update_budget` | Update campaign daily budget |
| `google_get_performance` | Get metrics by date range |
| `google_list_keywords` | List ad group keywords with metrics |

#### Meta / Facebook Ads Tools
| Tool | Description |
|------|-------------|
| `meta_list_campaigns` | List Meta campaigns with performance |
| `meta_get_insights` | Get Meta Ads insights |
| `meta_pause_campaign` | Pause a campaign |
| `meta_enable_campaign` | Enable a campaign |
| `meta_create_campaign` | Create a new campaign |
| `meta_list_ad_sets` | List ad sets |

#### LinkedIn Ads Tools
| Tool | Description |
|------|-------------|
| `linkedin_list_campaigns` | List LinkedIn campaigns |
| `linkedin_get_analytics` | Get analytics for an account |
| `linkedin_pause_campaign` | Pause a campaign |
| `linkedin_update_campaign` | Update campaign budget or name |

#### TikTok Ads Tools
| Tool | Description |
|------|-------------|
| `tiktok_list_campaigns` | List TikTok campaigns |
| `tiktok_get_reports` | Get performance reports |
| `tiktok_pause_campaign` | Pause a campaign |
| `tiktok_enable_campaign` | Enable a campaign |
| `tiktok_update_campaign` | Update campaign name or budget |
| `tiktok_list_ad_groups` | List ad groups |

**Total: 22 MCP tool calls** across 4 ad platforms.

### Tool Call Rate Limiting
- Each tool call is counted against the user's monthly limit
- Limits reset monthly automatically
- If limit is reached, the MCP server returns a rate-limit error
- Admin can manually reset tool calls per user

---

## Admin Panel (`/admin`)

Only accessible to users whose email is in the `ADMIN_EMAILS` environment variable.

### Left Sidebar Admin Links (visible only to admins)
All 8 sections accessible directly from the sidebar:
1. Overview
2. Users
3. Payments
4. Payment Settings
5. Integrations
6. Alerts
7. Tool Calls
8. MCP Tools

---

### Admin → Overview
- **Total users** count
- **New users this month** vs last month
- **Tool calls today** and this month
- **Estimated MRR** (calculated from plan breakdown × prices)
- **Plan breakdown** chart (Free / Plus / Pro / Max)
- **Platform breakdown** (how many users connected each ad platform)
- **Tool calls by platform** (which platforms are most used)
- **Tool calls by status** (success / error / rate_limited)
- **Total active connections**

---

### Admin → Users
- Paginated user list (50 per page)
- **Search by email**
- Per-user display: email, name, plan badge, connected platforms, API key count, join date, tool calls used
- **Change plan** dropdown per user (free / plus / pro / max)
- **Reset tool calls** button per user
- **Delete user** button per user

---

### Admin → Payments
- **MRR / ARR** summary cards
- **Paid users** list with plan and join date
- Revenue breakdown by plan

---

### Admin → Payment Settings
- **Live plan price editor** — change prices for Plus, Pro, Max plans
- **Live tool call limit editor** — change monthly limits per plan
- Changes take effect immediately (stored in database)
- **Email service configuration** (SMTP settings for sending emails)

---

### Admin → Integrations
In-app credential manager — enter and save all API keys directly without leaving the app.

#### App Configuration
- `PUBLIC_URL` — your app's domain (required for OAuth callbacks to work)

#### Social Login OAuth
Configure once for each provider to enable social login:

| Provider | Credentials Needed | Callback URL |
|----------|--------------------|--------------|
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `YOUR_DOMAIN/api/auth/social/google/callback` |
| Facebook/Meta | `META_APP_ID`, `META_APP_SECRET` | `YOUR_DOMAIN/api/auth/social/facebook/callback` |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | `YOUR_DOMAIN/api/auth/social/linkedin/callback` |

#### Ad Platform OAuth
Same credentials as Social Login above (shared), plus the extra callback URL:

| Platform | Extra Callback URL |
|----------|--------------------|
| Google Ads | `YOUR_DOMAIN/api/oauth/google/callback` |
| Meta Ads | `YOUR_DOMAIN/api/oauth/meta/callback` |
| LinkedIn Ads | `YOUR_DOMAIN/api/oauth/linkedin/callback` |
| TikTok Ads | `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET` → `YOUR_DOMAIN/api/oauth/tiktok/callback` |

#### Payment Providers
| Provider | Credentials Needed | Webhook URL |
|----------|--------------------|-------------|
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PLUS_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_MAX_PRICE_ID` | `YOUR_DOMAIN/api/payments/stripe/webhook` |
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | `YOUR_DOMAIN/api/payments/razorpay/webhook` |
| PayPal | `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID` | `YOUR_DOMAIN/api/payments/paypal/webhook` |

**How credential saving works:**
- Enter the value in the input field (hidden by default, with show/hide toggle)
- Click **Save** — stored securely in the PostgreSQL database
- Green "Saved in app" label confirms it's stored
- Server loads all saved credentials on startup — the panel is the source of truth (a key removed there is off, even if `.env` has a copy)
- Click the red trash icon to remove a saved credential

---

### Admin → Alerts
- System announcement management
- Create announcements shown to all users
- Edit / delete existing announcements
- Toggle active/inactive status

---

### Admin → Tool Calls
- Full log of all MCP tool calls across all users
- Filterable by user, platform, status
- Shows tool name, platform, status (success/error/rate_limited), duration, timestamp

---

### Admin → MCP Tools
- Lists all 22 registered MCP tools grouped by platform
- Shows tool name and description
- Displays the MCP SSE endpoint URL
- Transport type: SSE

---

## Database Tables

| Table | Purpose |
|-------|---------|
| `users` | User accounts (email, password hash, plan, tool call counts, social IDs) |
| `api_keys` | User API keys for MCP authentication |
| `connected_accounts` | OAuth tokens for ad platforms per user |
| `platform_settings` | Admin settings (plan prices, limits, saved credentials) |
| `subscriptions` | Payment subscription records |
| `tool_calls` | Log of every MCP tool invocation |
| `system_announcements` | Admin-created announcements |
| `session` | PostgreSQL-backed session store |

---

## Environment Variables

### Required
| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string (set in `/opt/ads/.env`) |
| `SESSION_SECRET` | Secret for signing session cookies |
| `ADMIN_EMAILS` | Comma-separated list of admin email addresses |
| `PORT` | Server port (set in `/opt/ads/.env`) |

### Optional (set in Administration → Keys & integrations, or `.env`)
| Variable | Description |
|----------|-------------|
| `PUBLIC_URL` | Your app's public domain for OAuth callbacks |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth (social login + Google Ads) |
| `META_APP_ID` / `META_APP_SECRET` | Meta OAuth (Facebook login + Meta Ads) |
| `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` | LinkedIn OAuth (social login + LinkedIn Ads) |
| `TIKTOK_APP_ID` / `TIKTOK_APP_SECRET` | TikTok Ads OAuth |
| `STRIPE_SECRET_KEY` | Stripe payments |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook verification |
| `STRIPE_PLUS_PRICE_ID` | Stripe price ID for Plus plan |
| `STRIPE_PRO_PRICE_ID` | Stripe price ID for Pro plan |
| `STRIPE_MAX_PRICE_ID` | Stripe price ID for Max plan |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay (Indian market) |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook verification |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` | PayPal payments |
| `PAYPAL_WEBHOOK_ID` | PayPal webhook ID |

---

## Quick Setup Checklist

1. **Sign in** to the app with `chopragaurav93@gmail.com`
2. **Set `PUBLIC_URL`** → Admin → Integrations → App Configuration → paste your domain → Save
3. **Add Google credentials** (for Google Ads + Google social login)
   - Go to [console.cloud.google.com](https://console.cloud.google.com) → Create OAuth 2.0 Client ID
   - Add both callback URLs to Authorized Redirect URIs
   - Enable Google Ads API in the API Library
   - Paste Client ID and Secret in Admin → Integrations → Save
4. **Add Meta credentials** (for Meta Ads + Facebook login)
   - Go to [developers.facebook.com](https://developers.facebook.com/apps) → Create Consumer app
   - Add Facebook Login + Marketing API products
   - Paste App ID and Secret in Admin → Integrations → Save
5. **Add LinkedIn credentials** (for LinkedIn Ads + LinkedIn login)
   - Go to [linkedin.com/developers/apps](https://www.linkedin.com/developers/apps) → Create app
   - Request Sign In with LinkedIn + Advertising API products
   - Paste Client ID and Secret in Admin → Integrations → Save
6. **Add TikTok credentials** (for TikTok Ads only)
   - Apply for TikTok Marketing API access
   - Paste App ID and Secret in Admin → Integrations → Save
7. **Set up a payment provider** (optional — needed to accept subscriptions)
   - Stripe recommended: add Secret Key + Webhook Secret + Price IDs
8. **Test the MCP connection** → Dashboard → Setup AI Client → follow steps for your AI tool
