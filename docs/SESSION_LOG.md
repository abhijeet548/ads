# Session log — claude.ai build chat (17 Dec 2026)

Handoff record of the chat that built the agentic engine, so any later session (Claude Code, a new chat)
has the full history. Read with `CLAUDE.md`, `docs/AGENTIC_ENGINE.md`, `docs/DEPLOY.md`, `docs/TRAINER_RULES.md`.

## People, accounts, repos
- Owner works in Hinglish; prefers "do needful" autonomy with human review before anything spends money.
- Canonical repo: `abhijeet548/ads` (GitHub account abhijeet548). Source/reference repo: `anuj395/digital-rubix-ads` (read-only).
- GitHub account aryan-13 was linked first; abhijeet548 later installed the Claude GitHub App so pushes work.
- A GitHub token was pasted in chat once — it was NOT used; the owner was told to revoke it.
- No Anthropic API key will be provided → the engine runs on the owner's Claude subscription via the MCP connector ("brain mode").

## Artifacts made in the chat
- **Trainer Rules for Approval** (Claude Doc): https://claude.ai/artifact/Mqxzj34gEmd9wpxz95iUVX — all 88 rules marked Approve
  on 17 Dec 2026. Repo copy: `docs/TRAINER_RULES.md`. The RERA-states comment is settled: QR on all,
  MH/UP mandatory (17 Dec 2026).

## What the owner asked for (in order)
1. Set up the project; work in a new repo from now on.
2. Study the system; make it **agentic and process-driven** for Google + Meta ad campaigns; scale to 1,000 campaigns
   with parallel workers; follow the trainer's process; no hallucination; multiple AI keys/accounts possible.
3. Autonomous, but every new build, rebuild and optimization needs **human review before going live** (built paused).
4. All campaign types the industry uses, especially **Demand Gen** on Google.
5. Three input modes — **chat, form, CSV/upload** — for create, update and optimize.
6. Extract trainer rules into readable form for approval; highlight collisions with platform policy.
7. Self-learning datasets (keywords, locations, copy, etc.) improved weekly with approval; self-healing; know about
   changes made directly in the ad panels; rebuild/edit/optimize all in sync.
8. A panel with login and real-time updates (decided: in-app Campaign Factory; no separate panel needed).
9. Run on the Claude subscription, no API key; asked whether a server is needed (answer: yes, one small always-on server).

## Key decisions (see docs/AGENTIC_ENGINE.md for full table)
- Build inside the existing monorepo, reusing the ~130 Google/Meta MCP tool handlers in-process (tool bridge).
- LLM only writes validated JSON specs; a deterministic Builder executes playbook steps; IDs never come from the LLM.
- Everything created PAUSED; enable/ACTIVE blocked in `toolBridge.ts` unless an approval row exists.
- Playbooks = trainer process (versioned in DB). 13 playbooks: Google Search, PMax, Display, Demand Gen, Video (legacy),
  Shopping, App; Meta Leads, Traffic, Sales, Awareness, Engagement, App Promotion.
- Postgres SKIP LOCKED job queue, per-ad-account concurrency cap, standalone worker process.
- Brain: Claude subscription via MCP `factory_*` tools when no API key (`AGENTIC_BRAIN=claude`); API key pool optional.
- Hosting (final): **Hostinger VPS KVM 2** (India, Ubuntu 24.04, 8 GB RAM), IP `191.215.54.246`, hostname `srv2285402.hstgr.cloud`.
  Hostinger shared/managed Node hosting was rejected (apps sleep, MySQL only). Replit Reserved VM remains a fallback.
- Domain (final): **main domain `digitalrubix.co`** (no subdomain), DNS on Cloudflare. A `@` → 191.215.54.246, CNAME `www` → digitalrubix.co.
  The owner accepted that the old Replit site on this domain goes away. The free Hostinger domain `digtialrubix.tech` (misspelled) is unused.

## Critical findings during the chat
- Google Ads API **v20 was sunset June 2026** → code moved to v26 (`GOOGLE_ADS_API_VERSION`).
- Google moved API access management to Google Cloud Console (2026); developer token now optional in code.
- Meta campaigns were created with no Special Ad Category; HOUSING now applied for US/Canada/Europe audiences.
- RERA s.11(2): registration number + RERA website required in Indian project ads — enforced.
- Meta interests consolidated/retired (from 15 Jan 2026) — interests treated as suggestions, re-checked at build.
- Bugs fixed in old tools: Google image upload (invalid LOGO type, MIME), RDA image ratios + finalUrl placement,
  Meta budget unit description, Meta OAuth Graph v21 (removed Jan 2027) → v25 + Pages/lead scopes,
  a non-interpolated template string in Google OAuth.
- Known gaps: YouTube playbook uses legacy Video Action (use Demand Gen); PMax images not yet linked to asset groups;
  **nothing tested against live ad accounts**; `pnpm install`/typecheck never ran (no package access in that sandbox).

## Commits (main)
1. Import codebase · 2. Canonical repo + CLAUDE.md + remove hardcoded admin password ·
3. Round 1 engine (playbooks, agents, queue, LLM pool, review gate, Campaign Factory UI) ·
4. Round 2 (compliance, knowledge datasets + learner, chat/form/CSV, edit/optimize, sync/drift, import, self-heal, SSE,
   Demand Gen + Display, API v26) · 5. Meta OAuth v25 + scopes ·
6. Round 3 (approved rules in playbooks, Claude brain mode, optional dev token, deploy guide) · 7. This log + rules export.

## Deployment status (17 Dec 2026, 19:15 IST)
Done by the owner in the Hostinger web console (as root):
- `apt update && apt upgrade -y`; installed git, curl, gh; Node 22.24 (nodesource); `npm i -g @anthropic-ai/claude-code`.
- `gh auth login` as abhijeet548 (web device flow, no token in chat); repo cloned to `/opt/ads`.
- Claude Code v2.1.x running in `/opt/ads`, logged in with the owner's **Claude Pro** subscription, auto mode on.
- Cloudflare: both records set to **DNS only (grey cloud)** so certbot HTTP-01 works. (While proxied, the site showed
  Cloudflare 525 SSL handshake — expected, nothing was listening on 443 yet.)

Done by Claude Code on the VPS (17 Dec 2026) — see the next section.
Still to do: Cloudflare proxy back on (orange) + SSL/TLS **Full (strict)**.

## Claude Code session 1 — VPS deploy (17 Dec 2026)
Rule from now on: **update this log at the end of every work session** (what was done, what broke, how it was fixed, what is open).

Server state:
- Installed PostgreSQL 16.16, nginx, certbot (+ nginx plugin), pnpm 12.29, pm2 7.1. ufw on: OpenSSH + Nginx Full only.
- DB `digital_rubix`, user `rubix`, password from openssl, stored only in `/opt/ads/.env` (chmod 600, gitignored).
- `.env`: NODE_ENV=production, PUBLIC_URL=https://digitalrubix.co, ALLOWED_ORIGINS (apex + www), SESSION_SECRET and a
  separate TOKEN_ENCRYPTION_KEY (openssl rand -hex 32 each), SEED_DEMO_DATA=false (no demo data in production),
  AGENTIC_BRAIN=claude, AGENTIC_WORKERS_IN_API=true, GOOGLE_ADS_API_VERSION=v26. ADMIN_EMAILS / ADMIN_SEED_PASSWORD
  left for the owner.
- `pnpm db:push` → 21 tables (incl. agent_*). On first start: 13 playbooks + 19 knowledge datasets seeded, 8 workers started.
- pm2 process `rubix` (cwd /opt/ads so it reads `.env`), `pm2 startup` (systemd unit `pm2-root`) + `pm2 save`.
- nginx site `digitalrubix` → 127.0.0.1:8080, buffering off, 24h timeouts, 50 MB body, www → 301 to apex,
  Cloudflare real-IP config. Let's Encrypt cert for both names (registered without email; auto-renew timer, dry-run OK).
- One-command redeploy: `bash scripts/deploy-vps.sh`.

What broke and how it was fixed (commit 82807b4):
1. `pnpm install` failed: pnpm 12 ignores `onlyBuiltDependencies` and refused esbuild's build script → added
   `allowBuilds` to `pnpm-workspace.yaml` (@clerk/shared denied, not needed). Lockfile regenerated (it now records the
   overrides; excluded mac/windows binaries dropped).
2. First real typecheck, 2 API errors (intake.ts, strategist.ts): `generateJson`/brain typed `schema: ZodType<T>`, so T
   came from the schema *input* and `.default([])` fields became optional → typed as `ZodType<T, ZodTypeDef, unknown>`.
3. 3 web errors in factory.tsx (`editing` possibly null) → explicit null check.
4. Production crash found before it hit: Express 5 throws on `app.get("*")` (SPA fallback, only runs when
   NODE_ENV=production) → `"/{*splat}"`, and /api, /mcp paths keep their JSON 404.
5. `.env.example` lacked AGENTIC_BRAIN; added as `auto` (code uses `?? "auto"`, so an empty value would not fall back).

Tests passed: https://digitalrubix.co 200, /factory 200, /api/healthz 200, http → https 301, www → apex 301,
`/mcp/sse` → 401 with `WWW-Authenticate` pointing at `/.well-known/oauth-protected-resource` (correct for the claude.ai
connector), OAuth metadata served with issuer https://digitalrubix.co.

Admin login: owner chose to give the admin email + password in chat (against the no-secrets-in-chat rule) and asked
Claude to set them. Admin `gaurav@digitalrubix.com` seeded (isAdmin, plan max). After seeding, `ADMIN_SEED_PASSWORD` was
blanked in `.env` (only used when the account is first created). **The owner should change this password in
Settings → change password**, because it is in the chat history.
Logged-in tests over HTTPS passed: signin 200 (secure httpOnly cookie `dr.sid`), wrong password 401, `/api/auth/me`
isAdmin true, `/api/agentic/playbooks` 13, `/api/agentic/runs` 200, live stream `/api/agentic/stream` sends the first
event immediately and pings every 2.5 s through nginx (no buffering).

Connector attempt 1 (17 Dec 2026): `/authorize` returned `invalid_client: unknown client_id` because the owner's email
was typed into the claude.ai connector's **OAuth Client ID** field. Leave Client ID / Secret EMPTY: claude.ai uses dynamic
client registration (`POST /register`). Verified: register → `/authorize` → 302 to `/sign-in` (test client deleted).
Connector attempt 2: **connected** (client "Claude" registered 14:20 UTC). In claude.ai the tools list loads (Google ~90,
Meta, LinkedIn, TikTok, Amazon, Microsoft, ChatGPT ads, cross-platform, factory_*). No ad platform connected yet.
A few POST /mcp/sse 400s right before the first successful calls are claude.ai's transport negotiation; harmless.

Cloudflare check (after owner said done): Cloudflare's own nameservers still return the origin IP and responses have no
`cf-ray` → both records were still DNS only (grey). Owner fixed it; re-check passed: DNS → Cloudflare IPs, `server: cloudflare`
+ `cf-ray`, all pages/redirects/MCP OK, real visitor IPs restored in nginx logs, `certbot renew --dry-run` succeeds through
Cloudflare. Owner set SSL/TLS to **Full (strict)**; site re-checked OK.

Google/Meta setup facts (for the owner guide): keys go in Admin → Integrations (stored encrypted in `platform_settings`,
loaded into env at startup, applied immediately). Redirect URIs: Ads connect `https://digitalrubix.co/api/oauth/google/callback`,
`https://digitalrubix.co/api/oauth/meta/callback`; optional social sign-in `/api/auth/social/google/callback`,
`/api/auth/social/facebook/callback`. Google scopes: adwords, analytics.readonly, openid, email, profile.
Meta scopes: ads_management, ads_read, business_management, pages_show_list, pages_read_engagement, leads_retrieval.
Privacy `https://digitalrubix.co/privacy` (has the deletion text), terms `/terms`.
Unverified: Meta "Facebook Login for Business" may need a `config_id` instead of the `scope` param the code sends; test on first connect.

Bug found: clicking Connect with no OAuth keys silently called `/api/oauth/<platform>/simulate-connect`, which saved a FAKE
account (Google `123-456-7890`, mock token, `metadata.simulated=true`) and showed "Successfully connected" (all 7 platforms).
Fix: `routes/index.ts` blocks every simulate-connect with 403 when NODE_ENV=production; the UI now shows the real
"credentials are not configured" message. The fake Google row (created 14:35) was deleted.

Google + Meta keys (17 Dec, ~14:49-14:56 UTC): all saved in Admin → Integrations and verified from the server (values never
printed): Google client id format OK, authorize URL with our redirect → 302 to Google sign-in (no redirect_uri_mismatch),
token endpoint with bogus code → `invalid_grant` (id + secret valid); developer token saved; Meta app token OK, app
"Digital Rubix - Ads Campaigns", domain digitalrubix.co, privacy URL set, category Business.
No account connected yet: earlier "state mismatch" logs were callback URLs opened directly (no Connect first); the two real
Google Connect clicks (14:54) never returned from Google (error on Google's consent page, owner to report the text);
Meta Connect was clicked before its keys were saved and not retried.

**Google Ads connected (15:18 UTC)** — real OAuth (refresh token stored, not simulated). Google user "Jai Shankar";
manager account "MCC - Ganesh" 807-859-2946 (INR) with child accounts (INR + one AED), default customer 7134634570; GA4
properties fetched. API returned real (non-test) accounts, so API access level is fine for production.
Meta connect failed: dialog says `Invalid Scopes: leads_retrieval` → the Meta app has not added that permission (newer apps
only allow permissions added under Use cases). Needed for listing lead forms (`{page}/leadgen_forms`) and reading leads, so
the fix is in the Meta app dashboard, not the code. Fallback if it can't be added: drop it from SCOPES temporarily.

**Meta connected (15:23 UTC)** after the owner added leads_retrieval in the app's Use cases. Real OAuth, user "Gaurav Chopra".
Read-only check: all scopes granted (ads_management, ads_read, business_management, pages_show_list, pages_read_engagement,
leads_retrieval, + catalog_management, email). Reach: 561 ad accounts (435 active; 541 INR, 17 AED, 1 each VND/NOK/USD),
821 Pages, 15 businesses (incl. Digital Rubix, Star Estate, Property Rubix). Long-lived token **expires 15 Feb 2027**
(no refresh token on Meta: reconnect before then). Connect saves only the user; ad account/Page are chosen per brief.

**Adspirer review** (owner request, see AGENTIC_ENGINE.md "Lessons from Adspirer"): two safety fixes deployed —
(1) write calls and build steps are no longer retried after a timeout/5xx (duplicate-campaign risk), only after a clear rate
limit; (2) Google playbooks now require `adAccountId` (v2), so a brief can't silently build in the default account.
Backlog of 7 improvements recorded there (monthly spend on review, go-live preflight, tracking check, asset reuse, deeper
post-build verification, optimizer learning-period guard, currency from the account).

**All 7 Adspirer-inspired improvements built + deployed** (owner: "do all"): monthly spend on review, go-live preflight
(blocks approval on ❌), tracking check feeding bidding, safe asset reuse, full post-build verification, optimizer 7-day
budget guard, currency + account checks from the live account. Details: AGENTIC_ENGINE.md "Built on 17 Dec 2026".
Live read-only test results: MCC 807-859-2946 and the default 713-463-4570 ("Manager") are BOTH manager accounts → blocked
(campaigns need a client account; the MCC reaches ~1,400 client accounts). Client 224-838-7294 + 119-740-8447 INR/ENABLED
usable (119-740-8447: 8 primary conversion actions but 0 conversions in 30 days). 129-528-2664 SUSPENDED → blocked.
108-654-2999 → 403 (not reachable via this login; maybe needs another login-customer-id). Meta act_90256790 "Milestone"
INR active; its pixel last fired Dec 2020 → a Sales build there would be blocked. Account image names are "WhatsApp Image…",
so reuse correctly does nothing until assets are named by project.
**RERA QR rule (R3) decided + built:** owner said "do best" → QR on creatives for every Indian real-estate project; Maharashtra/UP
(detected from RERA website, MahaRERA number format, or city) block go-live until the reviewer clicks "I checked: RERA QR
code is on all images" (recorded with name + time); other states warn. Search campaigns skip it (no images).
**Critical bug fixed: Google tokens never refreshed in the tools** (every Google call failed 1 h after connecting).

**Panel Ads Assistant + Teams built and deployed** (owner: chat in the panel like ChatGPT, any input — text, images,
files — so employees without Claude can create/update/optimize ads; "easy enough for a layman"; keep claude.ai connector too).
`/chat`: sessions, uploads (images/PDF/Excel/CSV), reads accounts (read-only tools), drafts operations → Submit → PAUSED build
→ approval. `/team`: owner adds employees (member / reviewer). Factory page simplified. Tested end-to-end with temporary users
(deleted after): uploads, private files, no-key message, member cannot approve or read others' chats. **Needs a Claude API
key to answer** (Factory → AI keys) — owner decision pending. Incident: one deploy went down ~3 min (missing runtime package
@opentelemetry/api after adding the Claude SDK) → fixed; deploy script now health-checks and stops on db:push prompts.

**Full review pass** (owner: "analyze whole system, logic, layman-friendly, all devices, Claude MCP with team, IP login logging,
cost-effective"): team-aware Claude connector (members: agency accounts, safe tools only), login audit with IP on /team, rate
limits per person (old per-IP limit would have locked out an office), AGENTIC_BRAIN=auto, member menu, phone/tablet layout
verified with screenshots, chat draft logic. Gaurav has already opened the Assistant (one chat "hey"; no key yet). Details:
AGENTIC_ENGINE.md "Review pass".

**Subscription-only** (owner: "use Claude subscription or MCP for chat and factory, not key"): AGENTIC_BRAIN=claude; panel
/chat became the Claude-app guide + image uploads; connector got factory_list_uploads + beginner/team instructions; Factory
shows "waiting for Claude". Open item 5 (API key) is closed: no key. Remaining for owner: add team members, each connects
Claude once, first test campaign.

**Panel chat on Gemini**: owner wants the chat inside the panel without paying per message; has Claude Pro + Gemini Pro.
Built Gemini engine with multi-key failover → Claude fallback; Factory stays on the Claude subscription. Waiting for the
owner to add Gemini key(s) in Campaign Factory → AI keys, then test a real chat. Claude key (no credit) paused.
Answered: running Claude Code with a Pro login as the panel's backend for a team is not allowed by Anthropic's terms.

**Panel chat on the owner's Claude Pro** (owner: "something in the panel only; only I use it"): the panel chat now runs
on Claude Code (headless) with the owner's Pro login, owner email only, locked tools, direct MCP connection. Tested live
(account list + follow-up). Remote Control service dropped (not needed). Gemini key = optional backup.

**My Claude (per-person subscription)**: owner asked to pool several Pro accounts for all users (SaaS: Gaurav =
superadmin + user, more customers coming). Declined the pool (terms); built per-person linking instead (own token,
own folder, own role). Server-login access removed. Next for owner: each person (incl. Abhijeet, on his own panel
login) connects via Ads Assistant → My Claude.

**18 Dec**: gaurav@ connected My Claude (token) and chatted from the panel (answered by Claude Code, his own token).
SaaS model confirmed: each signup = separate workspace (own team, Google/Meta connections, AI keys, chats, uploads,
runs). Team members do NOT share the owner's Claude token (terms); they use their own My Claude or the workspace's
Gemini/Claude API keys.

**Claude Code primary + voice** (owner: "Claude Code chat works best, rest as second option, pool of keys; add voice
typing"): order = own Claude → workspace Claude API key pool (through Claude Code) → Gemini. Pool of personal Pro
logins still not built (terms). Mic button with EN/Hindi. Checked on phone + desktop, no overflow.

**Voice v2**: AI voice via Gemini (tone → "?", Hinglish) when a Gemini key exists; better free browser voice otherwise
(auto ?/., spoken commands, Hindi→Hinglish). Unit-tested sentences; endpoint 401/409/400 checked. Owner will add keys.

**Second repo**: private mirror `abhijeetpandeywork/ads`, synced every 10 min + after deploys. Voice simplified to one
free setup (browser, Hinglish, auto "?"/"."). TODO owner: replace the mirror token (it was pasted in chat and has very
broad scopes) with a new classic token with only "repo".

## Owner preferences for working style
- Writes in Hinglish; wants autonomous "do needful" work with decisions taken and explained briefly.
- Hard rule: nothing that spends money goes live without his review (everything built PAUSED).
- Secrets (passwords, keys, tokens) are never pasted in chat — he types them on the server.
- Prefers step-by-step instructions with copy-paste commands and screenshots for checking.

## Session 18 Dec 2026 (night) — live end-to-end tests, platform completion
- Daily backups: `scripts/backup.sh` (pg_dump + uploads + .env, 14 days, /var/backups/drx, cron 02:30); restore tested.
- Live tests on Google 710-488-0929 (MCC Neil) and Meta act_1222037666228877 ("Backup Business - 104"). See
  AGENTIC_ENGINE.md "Live test round" for every fix (Google v26, PMax rebuild, Demand Gen video, Meta city targeting,
  revision names, token refresh, reconnect banner, campaign names in Factory lists).
- Built PAUSED in Google 710-488-0929 (all "TEST - …"): Search (v1 superseded + v2), PMax, Demand Gen, Video.
  Nothing approved/enabled.
- Meta builds blocked by Meta: "Your account is restricted — temporarily blocked" (subcode 1404078) on the connected
  profile (Gaurav Chopra). Two Meta test runs closed as rejected with that note.

## Session 18 Dec 2026 (late) — rebrand to brand kit v2 + responsive pass
- Source: https://digitalrubix.com/brand-assets/ (logo kit v2, guidelines v2). Official SVG logos in
  `artifacts/adspirer/public/brand/` (light/dark/icon/stacked), favicons + apple-touch + manifest + og-image.png.
- Theme (`src/index.css`): Tailwind blue/zinc/emerald/amber/orange/cyan scales remapped to brand colours, so all
  pages follow the brand; Cloud background, Ink text, Navy dark mode; fonts self-hosted (Outfit headings/buttons,
  Plus Jakarta Sans body, @fontsource-variable); Blue→Cyan gradient for highlighted words.
- Logo component uses the original artwork only (`tone="onDark"` for dark footers).
- Responsive: top bar fits tablets (icon search < lg, name shown ≥ xl), dvh heights for iOS, 16px form fields on
  phones (no Safari zoom), Factory lists become cards on phones, tabs wrap, tables scroll with a shadow hint,
  colour-mix() instead of hsl(from…) for older Safari. Audit: 18 pages × 8 sizes (phone→desktop, 125/150% zoom)
  in Chromium + WebKit: 0 overflow.

- Keyword Planner: the "oneof seed already set" warning on the Search TEST runs dates from before the 00:52 fix
  (revisions copy research). Verified live: keywords + URL works; thin URL results are now topped up with keyword-only
  ideas (sorted by volume, with top-of-page bids). Google 400 "bidding" hint now only shows for bidding errors.

- Cleanup after owner review: the 5 Google TEST campaigns (24649044217, 24637987632, 24649086715, 24642624899,
  24637975914) and their budgets removed in 710-488-0929 (all PAUSED, ₹0 spend; one-off script, guarded on the
  "TEST - Digital Rubix" name + PAUSED). Their runs closed as rejected. Review queue is empty.

- Plain-English errors: `api-server/src/utils/plainError.ts` (explainError rules for Google/Meta/network/login;
  Meta's own error_user_msg preferred over the generic fallback). formatApiError now returns
  "<Platform>: plain\nWhat to do: …\n\nTechnical details: raw". Healer and retry logic read `technicalPart()` only.
  Factory API adds errorPlain / warningsPlain / events[].plain; UI component `friendly-error.tsx` folds raw text
  under "Technical details". Post-build check wording made plain. To add a case: add a rule in plainError.ts.

- Account currency everywhere (owner rule): `mcp/currency.ts` tagCurrency() runs on every Google/Meta/LinkedIn/TikTok
  tool result (MCP server wrapper + toolBridge): drops "Usd"/"_usd" key labels (values were always account currency),
  adds `currency` (from connect-time metadata; Meta via Graph). google_update_budget takes `dailyBudget` (account
  currency; dailyBudgetUsd kept as alias); price extensions default to the account currency; LinkedIn amounts get the
  account currency filled in centrally (was hard-coded USD) and use costInLocalCurrency; TikTok wording fixed.
  AI instructions (MCP + panel chat): always ₹/account currency, never convert to USD. Factory shows ₹ via Intl.
- FOUND: microsoft_*, amazon_* and chatgpt_* tools (14) never called a real API and returned invented numbers /
  fake "created" results. They now return "not available yet" (no fake data). Real integrations = future work.

## Session 18 Dec 2026 (morning) — deep system check
- Server: load/memory/disk fine; ufw on; SSL valid to 1 Mar 2027; nightly backup OK; no pending security updates.
- Fixed: deploys deleted the live web files while building (visitors got errors) → build into dist.next and swap;
  measured 1 failed request (~1 s pm2 restart) in 131 during a deploy. dist.prev kept for rollback.
- Fixed: app listened on all interfaces (ufw blocked it) → 127.0.0.1 only. fail2ban installed for SSH
  (ignores 169.254.0.0/16 = Hostinger console). SSH still allows root password login: owner decision.
- Security libs: removed unused Clerk/axios/MySQL/proxy deps; drizzle-orm 0.45.2; overrides for patched indirect
  deps. pnpm audit 133 → 6 (0 critical); remaining high = zod 3 (needs zod 4 major upgrade, follow-up).
- Verified: all 137 API routes refuse without login (except health/sign-in/sign-up/sign-out/webhook); MCP 401
  without token; go-live gate blocks enable tools + status ENABLED/ACTIVE; google_apply_recommendation now gated too.
- All 20 pages: 0 JS errors, 0 console errors, 0 failed requests (Chromium + WebKit).
- Microsoft/Amazon/ChatGPT Ads shown as "Coming soon" (`adspirer/src/lib/coming-soon.ts`); marketing/docs/terms
  no longer claim 7 working networks.
- SSH: internet = keys only (Hostinger console logs in with a temporary key; password fallback kept for 169.254.0.0/16 + localhost).
- Off-server backups: encrypted nightly copy to the private mirror repo (branch `backups`, last 14). Restore tested end to end
  (download → decrypt → restore into a scratch DB: 27 tables, users and runs intact). Owner must keep the passphrase off-server.
- Panel chat: owner asked to rotate 3–4 Claude Pro tokens (auto/manual) — declined (subscription pooling, ban risk).
  Built instead: AI keys refuses plan tokens (sk-ant-oat) with a plain explanation; own-plan token shows "expired · update →"
  and the dialog has "Update token" (replaces it); failed replies get a "Continue where it stopped" button
  (POST /assistant/sessions/:id/continue) that re-answers the saved message, nothing retyped or lost.
  Owner todo: connect own token on own login (replaces Abhijeet's), delete "gauravkey" in AI keys, add a Gemini key.
- Chat accounts (owner-approved plan): every chat starts with "What are we working on?" —
  **Accounts** (searchable checkbox list of all 1,977 Google client accounts + Meta, max 50, "Select all" per MCC) or
  **Bulk sheet** (CSV/Excel ≤500 rows, header aliases, ₹1,500 → 1500). Stored on `chat_sessions.scope`.
  - Server lock (`agentic/chat/scope.ts`): turn MCP keys carry the scope (`api_keys.scope`); MCP wrapper + toolBridge
    refuse other accounts, fill the only account when there is one, block google_switch_account (no more global
    "active account" clashes between chats), check factory_submit_operations / drafts (account in chat, currency).
  - Duplicate/data guard for ALL inputs (`service.prepareBriefs`): account must be a connected client account, currency
    filled/matched, same campaign (account+type+business+product+locations) twice in a batch or already in the Factory
    (not rejected/failed/cancelled) is refused unless `allowDuplicate`. Build stage: a NEW campaign whose exact name already
    exists live in Google stops as needs_input ("Build as a new campaign anyway" button); revisions still take vN.
    One open edit/optimize per campaign. Edit/optimize already re-sync live state before proposing.
  - Bulk: `agentic/bulkSheet.ts` checks rows (dry run), preview table in chat, "Submit N ready rows" (re-checked at submit,
    double-click safe; resubmits are refused as duplicates). The AI gets the row check in its prompt to help fix rows.
  - Tested live: 13 lock checks, 9-row sheet (all error kinds), double submit, cancel → ready again, real Claude turn
    on 2 accounts (explicit customerIds, refused a non-chat account), desktop + iPhone screens, no overflow/errors.
  - Meta accounts list fails until Meta permission is fixed; the picker shows that warning.
  - Team concurrency: `agentic/workspaceLock.ts` (Postgres advisory lock per workspace, re-entrant) around every
    check-then-save step (createBatch, edit, optimize, import, submitOperations, review — review re-reads the run).
    Tested: 2 chats submitting the same campaign at the same instant → exactly 1 run. Duplicate optimize jobs refused.
  - Campaigns made outside the panel are managed too: `service.importCampaigns` now lists ALL campaigns (google_list_campaigns
    `limit` up to 2000 + channelType; meta_list_campaigns `limit`), maps type (SEARCH/PMAX/DEMAND_GEN/… , Meta objective),
    stores importedName/liveStatus, closes imports removed in the platform. `autoImport` (10-min cache) runs when a chat's
    accounts are chosen and before every submit; lookalike check (same type + project words in the campaign name) refuses
    a new copy of an outside campaign unless allowDuplicate. Tested: 31 campaigns of 2 accounts imported with right types;
    "Taj Sky View Residences" correctly flagged.
  - Fresh live check right before applying an approved edit/optimise: if the campaign changed in the platform after the
    proposal (snapshot hash differs) or was removed, nothing is applied and the proposal is closed. sync.ts snapshots now see
    every campaign (was top-50 by spend → small campaigns looked "missing").
  - Sheets: one server reader for chat bulk and Factory upload (`POST /api/agentic/sheet/check`, CSV + Excel, 5,000 rows in
    Factory). Smarter header guessing ("Client Name", "City 1/2", "Daily Spend Rs", "RERA site"…), manual column mapping
    editor (`components/sheet-mapping.tsx`, saved per chat in scope.bulk.mapping), row preview, only ready rows submitted.
  - OWNER DECISION (18 Dec): the panel never switches a NEW campaign on; the user turns it on in Google Ads / Meta.
    No "Approve & go live" button. service.review refuses approve for non edit/optimize runs; pipeline go_live refuses
    creates (FatalRunError). Launch watch (worker.scheduleLaunchWatch, every ~15 min) syncs PAUSED builds
    (awaiting_review): ENABLED/ACTIVE in the platform → status live (optimiser takes over); removed → cancelled.
    "I turned it on — check now" button → POST /api/agentic/runs/:id/check-live. Edits/optimisations: "Apply changes".
  - Chat delete needs the admin password (workspace owner's, or the person's own if admin); 5 wrong tries → 10-min
    block; new `components/confirm-dialog.tsx` (styled popup, show/hide password, inline error) used for it.
  - Test cleanup (18 Dec): all 9 test runs (+ events/jobs/approvals/brain tasks), 8 test batches and 3 test sheet files
    removed from the panel (backup first: /var/backups/drx/pre-test-cleanup-20261218-1106.sql). The 5 older TEST
    campaigns in Google 7104880929 were already REMOVED there.
  - Google end-to-end test run via the connector (MCP /mcp/sse, temporary API key, deleted after): strategy → keyword
    research (real Keyword Planner data) → compose (validator caught an ALL-CAPS "TEST" headline; fixed) → validate →
    build. Campaign 24644047379 "TEST - Digital Rubix - Google test run - Search" (7104880929) built PAUSED ₹500/day:
    3 ad groups, 17 keywords, 3 RSAs, 6 sitelinks, 6 callouts; launch checklist all green; approve refused; duplicate
    resubmit refused; check-now keeps it "Built PAUSED". Kept PAUSED for the owner to look at; remove after review.
    Fixed: B7 budget note was in USD → now in account currency (₹); go-live wording → "Launch checklist".
  - Owner asked to point the test campaign at digitalrubix.co: .com build rejected + REMOVED in Google (24644047379);
    rebuilt on .co (sitelinks /pricing, /docs, /about, /sign-up). A sitelink said "Prices in rupees" but .co pricing is
    in USD → "Request changes" (revise) rebuild: reviewer note reached the composer as top priority; wrong build
    24650527909 REMOVED. Current test campaign: 24644071886 "TEST - Digital Rubix - Google test run - Search v2",
    PAUSED, all ad URLs https://digitalrubix.co. Remove after owner review. docs.tsx "Sign up at digitalrubix.co".
    Note: .co returns 200 for any path (SPA), so the landing-page check cannot catch a wrong .co sub-page.
  - Campaign Factory redesigned for non-experts (owner: "laymen unfriendly, rehaul, detailed but simple"):
    4 tabs instead of 7 — Home (Needs you / Being built / Live cards + to-do list with one-line next step),
    New campaign (chat / short form / spreadsheet as 3 choices), My campaigns (one list: search, account filter,
    groups; edits/optimisations shown as "N changes waiting" on their campaign), Settings (bring in campaigns,
    all activity, knowledge, playbooks, AI keys, AI cost). No engine words on screen (run/kind/stage/type codes).
    Detail panel: "What happens next", decision card, "Change or improve this campaign", plain "What will run"
    (ad groups, keywords with match type, headlines, texts, sitelinks, callouts, negatives, bidding in words, ₹),
    plain change proposal, timeline; raw JSON folded under "Expert details". Form: account dropdown (currency from
    the account), 5 basics, type-specific fields, optional folded. New `components/factory-plain.tsx`.
    /runs list now returns adAccountId, importedName, platformStatus.
  - Optimiser schedule only picks campaigns switched ON in the platform (22 of 30 imports are paused → no more
    daily brain tasks for them). A live campaign being optimised keeps showing as "Live · being optimised".
  - "Do it now" (Campaigns page banner): the panel works waiting AI tasks itself on the person's own Claude plan
    (Claude Code with ONLY factory_next_brain_tasks + factory_submit_brain_result; results validated as always).
    API: GET /api/agentic/brain/status, POST /api/agentic/brain/work (one job per workspace, 409 if running).
  - Bug fixed: an optimiser pass that parked for the AI never finished (processJob skipped optimize unless status
    live). Now resumes from awaiting_brain/running when stage=optimize. Stuck Taj run 168bd3b6 finished.
  - Whole panel re-organised around the chat: menu = Work (Ads Assistant, Campaigns, Performance) / Setup (Ad
    accounts, AI rules & memory, Team) / Account (Plan & billing, My account, Help) / Advanced (collapsed: Use from
    Claude/ChatGPT, Prompt library) / Administration. Login and "/" open the chat. Looker hub + MCP tools directory
    left the menu (still in Admin). "Campaign Factory" is now "Campaigns" everywhere (UI + server messages).
  - New Performance page (/dashboard, replaces the old developer dashboard): spend, clicks, leads, cost per lead
    per ad account with campaigns in the panel, per currency, 7/14/30 days; read only, cached 30 min
    (GET /api/agentic/performance). "Ask the AI" opens a new chat with the question typed in (lib/ask.ts).
    google_get_account_performance_summary fields no longer say _usd (account currency rule).
  - System check 18 Dec: 23 page loads desktop+iPhone 0 errors/0 overflow; no stuck runs/jobs/brain tasks; no
    temp keys; backups daily OK; disk 7%; TLS to 1 Mar 2027; mirror in sync; go-live guard 409 on new campaigns;
    new endpoints 401 without login. Both Google accounts really had ₹0 spend in 30 days (checked direct).

## Open items / next steps (updated 18 Dec 2026 night)
1. Owner: change the admin password (gaurav@) — still the one shared in chat (verified it still works).
2. Owner: replace the mirror GitHub token with a "repo"-only token in /root/.config/drx/mirror-token.
3. Owner: Meta — (a) check Business Support Home → Account quality for the temporary block on Gaurav's profile;
   (b) in the Meta app (developers.facebook.com → app → Use cases → Ads) add permission `pages_manage_ads`;
   (c) then reconnect Meta in /connections (needed for lead forms; also resets the 15 Feb 2027 expiry).
   Reconnecting before (b) shows "Invalid Scopes" (fallback: set META_OAUTH_SCOPES in .env without it).
4. After Meta works: rerun Meta Traffic + Meta Leads tests (city targeting), then delete all "TEST - …" campaigns.
5. Done: Google TEST campaigns deleted 18 Dec 2026 (Meta tests will create new TEST campaigns, deleted after review).
6. Team chat engine: workspace has no AI keys; add Claude API keys / a Gemini key in Factory → AI keys; add team.
7. Server Claude Code login expires 16 Jan 2027 → `claude` + `/login`.
8. Microsoft / Amazon / ChatGPT Ads: tools are placeholders (now honest "not available"); build real API
   integrations or hide them in the UI.
9. Later: optimize runs need a live campaign with spend to test; Google auction insights need API allowlisting.
  - Admin/Integrations (18 Dec): panel is the source of truth for keys (remove saves a marker, .env copy ignored; panel value wins). Keys shown masked with source; full value via Show + own password (logged, 5 tries/10 min). Platform without app keys is switched OFF everywhere (lib/platformKeys.ts: tools, chat accounts, builds, sync, performance); login kept. Meta was off-keys but its login token still worked: now shows "Switched off". Replit text, .replit and replit.md removed. Then: Admin tabs renamed in plain words (Keys & integrations, Activity log, AI tools list, Images & files, Login expiry, Report templates); Ad accounts header no longer counts a switched-off platform; @replit vite plugins + deps removed (pnpm-lock updated); docs/DEPLOY.md now VPS-first. Tested: all 12 Admin tabs 0 errors; reveal 403 wrong pw / 200 right pw (logged); remove saves marker; Meta switchedOff=true.
  - Popups (18 Dec): all dialogs/sheets white (bg-card) on a darker blurred backdrop (slate-950/60), rounded-2xl, side margins + max 90dvh scroll on phones; confirm bar rounded. New components/ask.tsx (askConfirm/askText + AskHost in App) replaces all 11 browser confirm()/prompt() boxes (rename chat, submit draft, delete file, team reset/remove, RERA QR, fresh copy, duplicate, stop, send sheet rows). Tested desktop+iPhone: chat delete, rename, key Show, disconnect, run sheet, stop: all open, 0 errors.
  - SaaS check (18 Dec): Stripe webhook now drops canceled/unpaid/incomplete_expired subscriptions to Free on update events too. Findings for the owner: only Stripe checkout is built (Razorpay/PayPal = key fields only, no checkout); no Stripe keys set, so nobody can buy a plan; prices are USD; quota counts only connector tool calls (panel chat and Factory are unlimited on every plan); no forgot-password / emails (no SMTP); a new customer has no AI unless they connect their own Claude or the owner gives keys; Google Basic access + Meta App Review needed before outside customers can connect accounts.
  - Internal tool (18 Dec, owner decision): SaaS removed. Sign-up API returns 403 (env ALLOW_SIGNUP=true reopens); Google/Facebook/LinkedIn login only for users already added (error not_invited), no auto-create; MCP plan limit off (ENFORCE_PLAN_LIMITS=true restores); /api/payments unmounted (payments.ts kept unused). UI: landing/pricing/about/sign-up/billing pages deleted (routes redirect to sign-in/settings), "/" goes to sign-in or chat, plan & billing gone from menu/user menu/search/settings/notifications, Admin: Payments + Payment Settings tabs, revenue KPI, users-by-plan, plan dropdown, reset-calls and payment gateway cards removed. Public header/footer slimmed to Help/Privacy/Terms; Terms section 4 = Access (internal, no fees). Live check: signup 403, payments 404.
  - Sign-in cleanup (18 Dec): Google sign-in tested working (reaches Google account chooser, redirect URI accepted). Facebook/LinkedIn login removed (were showing but unconfigured; they reused ad-app keys); old links redirect to sign-in with a note. New GET /api/auth/social/providers; sign-in page shows the Google button only when Google keys exist. Admin Integrations: duplicate "Social Login" key cards replaced by one note; Google Ads card now lists both callback URLs (ads connect + Google sign-in).
  - Prompt library in sync with tools (18 Dec): prompts moved to api-server/src/mcp/promptLibrary.ts (270 prompts, all 268 tools); GET /api/user/prompt-library builds from createToolCatalog(): curated prompts per tool, auto prompt from the description for any new tool, stale prompts dropped, warning logged if out of sync. All $ prompts rewritten in ₹ with Indian examples; create prompts say paused; Google/Meta enable prompts are readiness checks ("you switch it on in Google Ads / Meta", badge), apply_recommendation badge "runs only after your approval". 41 tools that had no prompt now have one (monitors, rules, profile, reports, factory, call/message extensions, audiences, Demand Gen, tracking). get_usage_status no longer talks about plans/quota. Prompts page loads from the API, "Ask in chat" button per prompt (tested desktop+iPhone; 7 empty test chats deleted).
  - Tool sync guard (18 Dec): scripts/check-tool-sync.mjs (pnpm check:tools, runs first in pnpm typecheck, so on every deploy) fails if a tool has no prompt, a prompt names a removed tool, or any file names a non-existent tool. Fixed 47 wrong tool names: Help (docs) hard-coded tool lists removed, now live from /api/user/prompt-library (tools + short desc per platform); Setup count live (268, was "253"); setup/skills list_user_skills -> get_user_skills, amazon_analyze_acos -> amazon_find_wasted_spend, chatgpt_get_campaign_status -> chatgpt_get_performance; utilities amazon_search_terms_report fixed; scope.ts dead google_get_account_hierarchy removed; connector system prompt no longer says "250+". CLAUDE.md rule added.
  - UI rehaul (18 Dec, UI fork): brand-token codemod across 24 frontend files (zinc/white hardcodes -> bg-card/bg-muted/border-border/text-foreground/text-muted-foreground; 188 dark variants added to light tint boxes), so dark mode is navy-on-brand, no white/grey boxes. Chat: user bubble brand blue, assistant markdown readable in dark (prose-invert), mobile chat list opaque, footer wording (switch on yourself). Layout: Home -> chat, simple "Panel online" footer. Admin: payments/Social Login wording and dead plan code removed, link colours fixed. Settings: self-delete removed (ask admin on Team). Privacy wording without quota/subscription. New-campaign form + CSV templates: builderName, projectName, sublocation, propertyType, maxCpc (₹). Audit desktop+iPhone light+dark: grey/white-in-dark 18 -> 0, overflow 0, page errors 0.
  - Google Search team process (18 Dec, trainer doc): playbook google_search v3 = rules T1-T10 (docs/TRAINER_RULES.md) +
    code layer agents/process.ts (real-estate briefs): campaign BRAND_{builder}_{project}_search, ad groups
    {builder}_{project}_{theme} (up to 20), all PHRASE, Manual CPC ₹63 (brief maxCpc overrides; non-INR flagged),
    paths site-visit/enquire-now, sitelinks LP#1..#n, business name + logo + project photos via new tool
    google_add_campaign_brand_assets. New brief/sheet fields: builderName, projectName, sublocation, propertyType, maxCpc.
    Not copied on purpose: ₹0.01 budget trick, broad-then-phrase, internet photos. Test on dummy Google 7104880929:
    campaign 24639766716 BRAND_test_drx_demo_search built PAUSED (6 ad groups, logo + business name linked) — remove
    after owner review. Bug found + fixed: RERA numbers in capitals (PRM/KA/RERA/...) were flagged as ALL-CAPS.
  - Owner rule (18 Dec): connected accounts are live client accounts — no campaign changes/tests there; tests only on
    dummy account 7104880929 with digitalrubix.co links.
  - Chat uploads (18 Dec): photos, videos (MP4/MOV/WebM ≤95 MB; nginx 100m) and docs in chat; content sniffing (fake
    files refused); each photo/video is tagged with its project in the composer (required, or "only to show, not for
    ads"); chat_files.project/session_id. Wrong-photo guard (agentic/mediaGuard.ts, in preSubmitChecks): a panel
    upload in a brief must be the team's own, the right kind, tagged, and tagged for this campaign's project —
    otherwise refused (tested). New Library page (/library, side menu) with project groups, retag, delete; the AI
    is told each file's project. "Use the Claude app instead · upload images" link removed from chat.
  - Bell = real notifications (GET /api/user/notifications): campaigns to review, failed builds (7 days), AI steps
    waiting, connections without refresh about to expire, admin announcements; click opens the page.
    Search (Ctrl+K) now also finds campaigns (/factory?run=), chats (/chat?c=) and project files (/library?q=).
    Administration: "Report templates" (Looker) tab removed. Dark-mode brand blue 61% -> 57% (contrast).
  - File guard everywhere (18 Dec): checkToolMedia runs on EVERY tool call (toolBridge.callTool for builds/chat and the
    MCP wrapper for the Claude app): any panel-upload link in any argument (any platform, nested) must be the team's
    own, a photo/video (not a document), tagged with a project, and in builds tagged for the run's project
    (CallContext.brief). Brief check also covers youtubeVideoUrl. Tested: google_upload_asset with a foreign upload
    link refused before reaching Google.
  - Playbooks vs AI rules (skills), 18 Dec: kept as two layers with one order — safety > playbook (process:
    structure, naming, match types, bidding/CPC, settings, steps) > AI rules & memory (business: facts, voice, words,
    audience, preferences) > AI defaults. agentic/skills.ts: skills now reach the Factory (strategist/composer/change
    via knowledge) and every chat engine (Claude API, Gemini, Claude Code) besides the MCP session prompt; a skill
    about bidding/match type/naming/CPC/switch-on gets a warning (API + Skills page) pointing to Playbooks. Fake
    "System Defaults" list removed from the Skills page (they were never loaded and contradicted the playbooks);
    starter examples are business rules now. Tested: bidding rule warned, brand-voice rule not.
  - Ad accounts: "Switch login" button (OAuth with account chooser; replaces the login only when the new sign-in
    succeeds); card shows "Signed in as <name>". Google reconnect now updates the stored name.
  - Picture guides (18 Dec, owner: "infographic on every option, layman friendly"): components/page-guide.tsx —
    per page: what it is for, 3-4 numbered icon steps with arrows, the PAUSED safety line, and "What each option
    means" (icon + plain meaning for every tab/option). Shown once as a card at the top of each page ("Got it"
    hides it), any time from the new "?" button in the top bar (dialog; chat uses only the dialog). Pages: chat,
    campaigns (all tabs + settings sub-tabs), library, performance, ad accounts, onboarding, AI rules, team, my
    account, prompt library, setup, administration (all tabs). Tested desktop light + iPhone dark: no overflow.
  - Ad accounts (18 Dec): notice "<Platform> uses <name>'s login, not yours" with a "Switch to my login" button when a connection's login name differs from the signed-in person (Google: Jai Shankar vs Gaurav).
  - Full system check + de-duplication (18 Dec, owner: "check all, fill gaps, no duplicate features on many screens").
    Automated pass over every page/tab (desktop): no JS errors, no failed API calls. Fixed:
    - Help page: removed old SaaS price table (Free/Plus/Pro/Max) + "what counts as a tool call"; FAQ rewritten
      (no limits/fees, PAUSED safety, real menu names); every "Dashboard → Ad Networks/API Keys" path → real menus.
    - One place per feature: Team = manage people (Admin → Users is now view-only + "Manage people in Team");
      one password form (My account opens the same dialog as the account menu); Library is the only file manager
      (Claude-app mode in chat links to it); Prompt library is the only prompt list (Ad account cards show a live
      tool count + "See what you can ask →" /prompts?p=<platform>; removed hand-typed counts like "81 tools", real 94);
      /onboarding wizard removed (copy of Ad accounts → Connect): route redirects, Microsoft/Amazon OAuth return to
      /connections, tool texts point to Setup → Ad accounts.
    - Admin "Campaign log" and "Images & files" removed: they read campaign_drafts/assets, which nothing writes
      (always empty) and duplicated Campaigns / Library.
    Kept on purpose: Campaigns → Settings → All activity (trainer view with bulk approve/reject), Admin → Login expiry.
- Pagination + speed + brand pass (18 Dec, owner: "paginations, strong and fast, UI per digitalrubix.com guidelines"):
  - One pager for the whole panel (`components/pager.tsx`: usePaged + Pager "1–25 of N · Page x of y"): My campaigns,
    All activity (now loads up to 1000, 25 a page), Library (40 files a page, grouped by project), Team login activity
    (20 a page). Chat list: search box + 30 at a time ("Show more"). Long chats load the latest 150 messages with
    "Show earlier messages" (API `?limit=`, `hasMore`), so the 1.5 s poll while the AI works stays light.
  - Gaps fixed: server cut lists silently (files 300, chats 200, logins 200) → 5000/2000/1000.
  - Speed: pages lazy-loaded (main JS 1.0 MB → 470 KB, 41 chunks); hashed /assets cached 1 year (immutable) and
    index.html `no-cache` (before: index.html cached 1 day → after a deploy an old page could ask for deleted files
    = blank screen); one-time auto-reload on `vite:preloadError`. DB indexes: agent_runs(user_id, updated_at),
    chat_files(user_id, created_at), tool_calls(created_at) and (user_id, created_at), user_skills(user_id).
    API answers in ~2 ms on the server; ~0.5 s seen from the VPS is the Cloudflare round trip.
  - Brand guide v2 (digitalrubix.com/brand-assets): colours already matched (Blue #1E5BFF, Navy #070B24 dark,
    Ink, Cloud, Line Grey). Added brand Red (#FF0000) and Cyan scales; every off-brand Tailwind colour (purple,
    violet, indigo, pink, rose, sky, teal, slate, gray…) now maps to its brand twin. Card/dialog/sheet titles use
    Outfit like headings + buttons. Checked 16 pages × desktop/phone × light/dark: no overflow, no JS/API errors,
    0 purple/pink pixels painted. All activity: no doubled names for imports, plain status filter names.
- Team access + activity log (18 Dec, owner: "platform access per team member, not everyone gets everything; user
  activity log"):
  - `lib/access.ts`: users.access JSON { platforms[], accounts{google_ads|meta_ads: ids[]} }; null = everything
    (owners; members created before this, e.g. Diksha — owner to set). Chosen when adding a member (default Google
    only, "Everything" must be ticked explicitly) and editable per member (Team → Access). Cached 30 s.
  - Enforced on the server: toolBridge (panel chat tools, CallContext.actorId), MCP wrapper (Claude app / Claude
    Code engine; factory runIds; factory_submit_operations), factory_list_runs, chat account picker + scope PUT,
    chat/bulk submit, /agentic runs list / run detail / actions / bulk-review / operations / batches / import /
    performance. Refusals are plain ("No access to Google Ads account X. You can use only: …").
  - `lib/activity.ts` + table activity_log: middleware logs every POST/PUT/PATCH/DELETE by a signed-in person in
    plain words (no bodies, no secrets), AI tool use (chat + Claude app, with account), and refusals. API
    GET /api/assistant/team/activity (owner/admin: everyone; member: own), filters person/type/search, 50 a page.
    UI: components/team-access.tsx (AccessPicker, account search), components/activity-log.tsx; Team page.
  - Tested with a temporary member (Google, only 7104880929): sees 28/35 campaigns, other account 404, Meta / other
    account submit 403, chat scope on other account 403, log lines recorded; member removed afterwards.
  - Also: Home card "Live & managed" → "In your ad accounts" with "N running · N paused · built here/brought in"
    (the 31 were imports, 22 of them paused); phone tap targets (checkbox/icon buttons get an invisible 40 px area
    on touch screens); phone breadcrumb shows the page name only. Device audit: 22 pages × 9 sizes (320–1920 px)
    Chromium + WebKit: no overflow, no clipped text, no JS errors.
- Access, part 2 (owner: "Diksha's panel still shows Meta"): screens now follow the person's access too, not only
  the server checks. Prompt library (/api/user/prompt-library) and playbooks (/api/agentic/playbooks) are filtered
  per person; Campaigns: campaign-type list only shows platforms with playbooks, "Bring in campaigns" only allowed
  platforms; chat example prompts filtered (components/my-access.tsx useMyAccess); "switch it on in Google Ads /
  Meta" texts → "in your ad account". Tested as a Google-only member: Chat, Campaigns (all tabs), Prompt library,
  Settings show no Meta. Help page still describes all platforms (general guide).
- Access, part 3 (owner: "still shows Meta in AI assistant chat"; "do best for member as per set value"):
  - Chat start screen and account picker: platform buttons only for the person's platforms, no "Meta switched off"
    warnings for platforms they don't have, CSV template rows / help text per access (chat-scope.tsx).
  - The AI is told the person's access (lib/access.ts accessContext) in every engine: panel Claude, Gemini, Claude
    Code engine (also gets --disallowedTools for other platforms' tools) and the Claude app connector (MCP server
    no longer registers other platforms' tools for that member: Google-only member = 0 Meta tools, owner 269).
    The tool catalogue in the panel chat system prompt is filtered too.
- Human test as a team member (19 Dec), only on the dummy Google account 7104880929:
  - Owner added "Human Test" through the Team form (Google, only 7104880929) by clicking; member signed in through
    the sign-in form. Sidebar: Ads Assistant, Campaigns, Library, My account, Help. Owner pages (Ad accounts, Team,
    Admin) send them back to the chat; no Meta text on any page; Campaigns shows 26 (only that account); New
    campaign offers only Google types and only 710-488-0929; chat picker shows only 710-488-0929.
  - Real AI chat (Claude Code engine, server login added for the test email only during the test, then removed):
    Q1 "how many campaigns" → read 7104880929 (33: 2 enabled, 24 paused, 7 removed); Q2 "Meta campaigns + new Meta
    Leads" → "Meta is not in your access … owner can change it on Team"; Q3 "account 2067883400" → refused, not in
    this chat / access. Activity log showed every step; member removed with the Remove button; test chats deleted.
  - Fixed on the way: /admin redirects non-admins (the admin guide was showing above the lock screen); bell
    notifications only for the member's campaigns, no owner login warnings; ⌘K search lists only pages a member can
    open; Library in the member menu and its video note per access; AI activity lines in plain words
    ("AI: list campaigns (Google)").
  - Note: pm2 keeps old env values on reload; source .env before `pm2 reload --update-env` when a setting changes.
- Leak sweep (19 Dec, owner: "all leak gap fill?"): every member-reachable route checked with a member limited to
  7104880929 vs the owner. Fixed: /agentic/batches and /agentic/stats now per access; AI-step queue
  (factory_next_brain_tasks, factory_submit_brain_result, factory_overview, bell count) only the member's
  campaigns; /agentic/brain/work (whole-workspace AI steps) owner-only for limited members; trainer knowledge added
  by a member is "proposed" (waits for owner/reviewer) instead of approved. Verified: runs 28 vs 35, stats live 24
  vs 31, accounts 1 vs all, team/logins/admin 403, playbook edit 403, brain/work 403, member knowledge = proposed.
- Discard (19 Dec, owner: half-built work from a chat kept building after discard / chat delete):
  - agent_runs.chat_session_id links work to its chat (panel submit, bulk sheet submit, and the Claude Code
    engine's factory_submit_operations via the per-turn MCP key name "Panel chat turn <sessionId>").
  - New status "discarded" (agentic/discard.ts): only unfinished work (queued, running, awaiting_brain,
    needs_input, failed); jobs cancelled, brain tasks marked discarded (AI can't submit them), updateRun/next()
    can't revive it, duplicate check ignores it. Built work (awaiting_review, live, applied) is never discarded.
  - Chat: bar "N being built · Discard", or type just "discard"; AI told to point to it. Delete chat: popup lists
    the unfinished campaigns and says they move to Discarded; button "Delete chat and discard N".
  - Campaigns: new "Discarded" filter; run detail: Discard (unfinished), Stop (built, unchanged), Restore
    (discarded → continues from its step). If part was already created PAUSED in Google, the message names it.
  - Owner's stuck run 82e8215f (BRAND_team4_lifespaces_aria_search, compose, nothing in Google) discarded;
    the built v2 (fc77e6fd, PAUSED campaign 24656682883) refused to discard, as intended.
  - Tested in the browser on 7104880929: submit → linked, bar shows, "discard" typed → discarded + reply,
    Discarded section → Restore → building again, delete chat popup → discarded. Test run removed afterwards.
- Popups + Library (19 Dec):
  - All popups wrap long text/URLs ([overflow-wrap:anywhere], min-w-0) and scroll instead of clipping (confirm
    and ask popups had overflow-hidden); smaller icon/padding on phones. Delete-chat popup: lists unfinished work,
    says how many built campaigns from the chat stay untouched, and that its files stay in the Library.
    Tested with a chat holding 1 built + 1 live + 1 unfinished run (panel rows only): after delete, built and live
    unchanged, only the unfinished one discarded (desktop + 320 px phone).
  - Library: 1-2-3 steps, filters (Photos / Videos / Documents / Needs a project), warning for photos without a
    project, every file shows who uploaded it and when, "From chat <title>" (own chats only; opens /chat?c=) or
    uploaded here, "In N campaigns" / "Not used yet"; click a file for a large preview with details, copy / open /
    change project / delete; delete warns with the campaigns that use it. GET /api/assistant/files adds by, from,
    chatId/chatTitle, usedIn (per team access). Verified in the browser; test files, run and chat removed.
- Playbook changes from the trainer doc (19 Dec): see docs/TRAINER_RULES.md "Playbook changes". New presets.ts holds the lists:
  default negatives (India/UAE), city/NRI/Dubai location sets, trademark builders, display placements. Process layer: pinned headlines
  (H1+H4/H2+H5/H3+H6), team location plan, default negatives with a conflict guard, RERA callout, competitor naming.
  Compliance: no home/house, trademark builders, no invented prices, H1/H3/H6/D1 template checks, no keyword insertion for
  competitor/trademark campaigns.
  Search tool: presence, audience observation, AI Max off and the lead-form goal (read back from Google on the dummy account).
  RSA pins. WhatsApp message asset (BUSINESS_MESSAGE).
  New google_set_display_targeting (11 parts, tested on 7104880929). The Display playbook uses it.
  Landing-page photos and logo are centre-cropped with sharp and saved in the Library.
  New brief fields: startingPrice, typology, amenities, nearbyPlaces, market, campaignFocus, whatsappPhone. The chat AI briefs with them.
  All test campaigns on the dummy account were removed.
- Full system re-check (19 Dec): health OK, no error logs, nothing stuck (0 pending AI steps). All 25 pages were clean on desktop and phone (no JS or API
  errors, no overflow). The short form and both CSV templates now carry startingPrice, typology, amenities, nearbyPlaces, whatsappPhone
  and market (+ campaignFocus in the form); the sheet parser maps them. The sample audience text no longer says "homes".
- Library cards (19 Dec): a full-width Preview button opens the large preview (with details, copy link, open full size). Link / Project / Delete sit below it; on phones they show text only, so they fit. Tested on phone and desktop; the test file was removed.
- Fix (19 Dec): a starting price with no number ("On Request") made the D1 rule ask for a ₹ amount. The AI failed 7 times on the Vaibhavlaxmi
  Queens Royale build. Now D1 needs ₹ only when the price has a number; H3/H6 use price-intent text otherwise. Its last spec passes; the build moved on.
- Chat time + build progress (19 Dec): every chat message shows its time (date on other days, full time on hover). AI replies show
  "replied in X", and while the AI works it counts the seconds. New agentic/progress.ts: percent, step in words, rough time left (median of each
  step over the last 90 days of builds), "waiting for the AI / your answer", and "Built in X" once built. Shown in the chat (a "Campaigns from this
  chat" card with bars), the Campaigns list rows and the campaign detail. Refresh is faster while something builds. Read-only, no run changes.
- Restart-safe builds (19 Dec): a deploy during a build left its job locked by the dead process for 15 min. New recoverOrphanedJobs (queue.ts):
  at start it frees jobs held by dead pids on this machine, and the build resumes where it stopped (the builder saves every step). Seen working live.
- Phone-number rule (19 Dec): Google refused the Vaibhavlaxmi RERA ad group: PHONE_NUMBER_IN_AD_TEXT, with RERA "PM1180002502690" read as "18000250269".
  Checked on the dummy account (the same ad without the number passes; the test campaign was removed). Now: compliance errors on 8+ digits in a row in any ad text; the RERA
  callout says "RERA Registered Project" when the number is long; composer + chat guide say so; Google errors now name the policy and the
  flagged words. The failed run's saved plan has those 2 texts fixed (nothing changed in the ad account); the owner presses Try again.
- Trainer note 2 (19 Dec): device bids +5/+10/-90 (the device tool bug fixed: it took percent as a multiplier); Search location = presence or interest;
  T11 brand theming in process.ts themeSplitBrand (example reproduced exactly; real plan 18 → 20 groups, no errors); keywords per group min 1.
  The builder drops only the lines Google refuses with named words (policy finding), retries once and notes it for the reviewer
  (dropFlaggedText; never below Google's minimums). Live checks on 7104880929 read back from Google; the test campaign was removed.
- Vaibhavlaxmi builds: both discarded at 10:14 when their chat was deleted. The first had already made a PAUSED campaign
  BRAND_vaibhavlaxmi_queens_royale_search (15 of 18 ad groups) in 215-777-3788; left for the owner (live account).
- Brain queue + speed (19 Dec): 8 weekly optimiser tasks (#33-#40) hid the Cocoa build's task #41 (the agent sees 5 at a time). Flushed them
  (tasks discarded, their 8 imported campaigns set back to live). Fixes: (1) an optimiser waiting for the AI no longer flips a LIVE campaign to
  awaiting_brain (worker.ts); (2) brain queue order = fixes, then campaign builds, then optimiser/learner; (3) factory_next_brain_tasks takes
  runId (full or 8 chars) and up to 20 tasks, and says independent tasks can run in parallel; (4) landing-page photos download 6 at a time;
  (5) builder runs forEach items 4 at a time (AGENTIC_BUILD_PARALLEL), saves serialized as snapshots (resume-safe), CONCURRENT_MODIFICATION retried.
  Dummy-account test, 6 ad groups: 19.7 s → 10.5 s, every keyword and ad in the right group, test campaigns removed.
- Cocoa review fixes (19 Dec): (1) Descriptions: the ad writer never saw the landing page. Research now reads the landing page + new brief field
  officialWebsite (pageFacts, HTML entities decoded); it is also added at compose time for revisions/copies. The composer gets a D1-D4 template
  (every one names the project, real facts only, no filler), and compliance errors on any description without the project name. Google has no API for
  other advertisers' ad text, so competitor ads are not read (scraping Google results breaks its terms). (2) Photos: both projects' sites share
  files (gal-4.jpg), and landing-media reuse picked the Queens Royale copies, which the project check refused; reuse is now per project. Brand assets
  (business name + logo + images) crashed on one null photo; nulls are now skipped. Optional steps that fail go on the checklist, and the post-build check no longer
  says "everything built as planned" when they did. (3) Call asset: the number goes in without +91 (nationalPhone, also used for WhatsApp); checked on the dummy account.
  WhatsApp WAS on the Cocoa campaign (Message asset, under review). PIN codes: Google Ads has no Indian PIN-code places; a clear warning suggests a radius.
- Trainer note 3 (19 Dec): official website found automatically (findOfficialSite: candidates, DNS pre-check, 5 at a time, scored, early stop,
  runs alongside research, ~10-15 s). Node's 4-slot DNS pool made 24 parallel fetches time out (sobha.com), which is why it now goes 5 at a time. PIN codes → 5 km radius
  (new tool google_add_radius_targets, step radius_pins, process pinRadiusKm). Cocoa research test: 6 pins → radius, countygroup.in found, 8.2k chars of facts.
- Price + promotion (19 Dec): google_create_price_extension rewritten to assets (the old version used extension settings, which Google has switched off); new google_create_promotion_extension
  (money or %, 1,000,000 = 100%). Spec priceItems / promotion → process.ts priceAndPromotion (source check, parseInr) → spec.priceAsset /
  promotionAsset → steps price / promotion (optional). New brief field typologyPrices (form textarea split by line, CSV column, chat guide).
  Dummy test: 3 price items + ₹2 Lakh promotion read back from Google, made-up "Penthouse ₹3 Cr" dropped, test campaign removed.
  Cocoa: no per-BHK prices on cocoacounty.site or countygroup.in (price on request) → needs typologyPrices in the brief.
- Auto brain, parallel agents (19 Dec): agentic/autoBrain.ts. When a build step waits for the AI (AGENTIC_BRAIN=claude, no API key),
  the server starts headless Claude Code by itself, one agent per campaign run (runBrainWork with a runId filter), up to
  AGENTIC_AUTO_BRAIN_PARALLEL (default 3) at once per Claude account. A member's builds run on that member's own linked Claude
  (chat_sessions.user_id), else on the owner's plan. Optimiser / learner tasks stay manual ("Do it now"). On a plan limit or an
  expired login it pauses that person for 15 min. AGENTIC_AUTO_BRAIN=off switches it off. Strategize now reads landing-page
  photos at the same time as the AI plan when the playbook needs no pictures to plan. Search playbook content unchanged (v7).
  Dummy test: 2 campaigns built side by side, no click, about 1 min 50 s each to PAUSED; both removed afterwards.
- Health check (19 Dec): a live campaign showed "running" for hours while an optimiser check waited for the AI (Taj Sky View import
  168bd3b6). pipeline.ts no longer sets a live run to running for an optimize job; 168bd3b6 is set back to live. No crashes in
  the pm2 error log (the restarts are deploys).
- Connections (19 Dec): removed the "X uses <name>'s login, not yours / Switch to my login" banner. Owner: any Google / Meta
  login is fine if it can see the ad accounts, and the product must not carry messages made for one chat. Each card already
  shows "Signed in as …" and has its own reconnect.
- Panel audit (19 Dec), every page and tab read as the owner (no page errors). Fixed:
  - Campaigns AI banner: build steps run by themselves (green "AI agents are writing N campaigns"); "Do it now" only for
    optimiser checks and only for the owner (members were refused before). /brain/status gives buildPending,
    optimisePending, autoWorking, hasClaude, canRun (= Claude + full access).
  - AI keys tab: removed the old "say Process factory tasks" text; describes auto mode.
  - My account: removed the SaaS "Max Plan" badge and plan/usage leftovers.
  - Setup: platform names and count come from the live tool list (no hard-coded "7 Platforms" / "Looker Studio v1.2").
  - Help: introduction, how it works, quick start and examples now describe the panel (chat → built PAUSED →
    switch on yourself), not "a hosted MCP server"; links to Prompt library and Use from Claude.
  - Chat change of a campaign still awaiting review (was refused): an edit operation now becomes "Request changes",
    with briefChanges (budget, locations, phone, offers… schema-checked; account / type / currency locked). Changes
    beyond budget-type fields restart at strategize (new plan + research). Review page: "New daily budget" and
    "Locations" boxes. MCP factory_review gains briefChanges. Dummy test: ₹300 → ₹450 read back from Google; removed.
  - Panel chat (Claude Code) CLAUDE.md in /opt/ads-assistant is now written by code (claudeCode.ts ASSISTANT_GUIDE);
    the old hand-kept file said go-live is approved in the panel Review queue.
  - Static assets are brotli / gzip compressed by the API (472 KB → 137 KB main script) so the first load after a
    deploy is not slow on a CDN miss.
  Left as is: Google accounts list on Ad accounts loads on Refresh (1,982 accounts); Needs you still lists old test /
  suspended-account builds (owner's decision).
- Structure pass (19 Dec): sidebar Campaigns item shows the "Needs you" count (awaiting_review + needs_input + failed,
  from /api/agentic/stats, every 60 s). Administration: removed the Users tab (second copy of Team; Overview's people card
  links to Team; old ?tab=users opens Overview); "Activity log" tab renamed "AI tool calls" (Team keeps the activity log).
  Command palette "Users" → Team; sign-up-closed message and CLAUDE.md point to the Team page. "Don't use it" button
  checked live (dummy test build e8adcb24 rejected through the page).
- Unwanted bits (19 Dec): Setup and Ad accounts no longer show Coming-soon platforms (Amazon, Microsoft, ChatGPT ads are not live integrations); 2 website-style prompt examples replaced with real-estate ones.
- Email alerts (19 Dec): lib/mailer.ts (nodemailer, SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / MAIL_FROM in .env; off
  when missing) + agentic/emailAlerts.ts (every 2 min; awaiting_review / needs_input / failed of create, recreate, edit,
  optimize runs updated in the last 30 min; table email_alerts = each run+status once; one email per person per check;
  to the chat person + the owner; users.email_alerts on/off). Automatic AI work paused → one email to that person.
  My account: "Email alerts" card (switch + Send me a test email). Bell: the brain item now only counts improvement
  checks (builds run by themselves). Tested through a local test SMTP server (subject, sender, escaping) and the alert
  query in a rolled-back transaction. Waiting for the owner's SMTP settings.
- Email setup (19 Dec): Administration → Keys & integrations → Email alerts (SMTP_HOST / PORT / USER / PASS / MAIL_FROM in the encrypted key store, masked, test button); mailer rebuilds its connection when settings change. Server option: scripts/setup-email.sh (asks hidden, writes .env, restarts). Waiting for the owner's app password.
- Account status (19 Dec): agentic/accountHealth.ts reads every reachable Google Ads account's status (one customer_client query per manager, ~7 read-only calls) every 6 h + "Check now" (max once per 15 min). Tables ad_account_status (status, changed_at, since_first_check, team note) and ad_account_status_log (every change, with the window "between previous check and this one" since Google gives no exact date or reason). Ad accounts page → Account status: accounts with campaigns in the panel first, other problem accounts searchable, history (suspended → active again), reason note (owner/full access writes, members read). Members see only accounts their access allows. Bell item for suspended in-use accounts; email when an in-use account becomes suspended or active again. First check: 1,982 accounts (895 active, 322 suspended, 765 cancelled/closed); in use + suspended: 494-688-6121.
- Account status page (19 Dec): own page /account-status under Work (members too; each sees only accounts their access allows). Kept simple: only real data from Google (name, ID, status, date seen; "before <first check>" when already so at the first check), changes list, filters + search. Reason notes and guessed time windows removed. Bell/email link there.
- Ad accounts page cleanup: "active for all AI tools" → "default" with a line explaining it is only the fallback when a request names no account (chats/campaigns use their own pick; default is the dummy 710-488-0929, safest). Removed: duplicate status icons + "1/4 Connected", duplicate "Account:" row (kept only when the platform is switched off), "Upcoming integrations (coming soon)" block. LinkedIn/TikTok hidden while their app keys are missing (one line says where to add them). "Admin → Integrations" renamed everywhere to "Administration → Keys & integrations".
- No default ad account (19 Dec, owner: "there is no default account, system always asks with each new chat"): Google tools never use the saved account (getGoogleAccount returns googleCustomerId null); a call without customerId gets "Which Google Ads account? … ask the user". google_switch_account tool + prompt removed (271 tools). Looker / currency fallbacks removed. Ad accounts page: account list is view-only (no star / Select / default), Looker button that used the default removed. Meta tools already required accountId.
- Campaigns page UX (19 Dec): rows + detail show "Account suspended" (from Account status) with what it means; launch checklist fails the Ad account item when the account is suspended/closed (read from ad_account_status; building is not blocked). Home tab shows the Needs-you count; 3 count cards compact on phone; 1-2-3 explainer only for an empty workspace; green "Updates live" dot; old/broken campaign link shows "Campaign not found" instead of loading forever; "AI usage $0.00" hidden when zero.
- All-pages pass (desktop + phone, no JS/API errors, no sideways scroll): Prompt library and Connect AI Client show only platforms that are switched on (not coming soon, app keys added); Connect AI Client skill text rewritten (no hard-coded counts, Google + Meta only, rules: no default account, ₹, PAUSED, no switch-on, factory_submit_operations); AI rules page "skills" → "rules", search hidden while there are no rules; Account status shows "No name" instead of the ID twice; My account title matches the sidebar.
- Performance page (19 Dec): click an account → its campaigns for the same days (new GET /agentic/performance/:platform/:accountId/campaigns, read only, cached 30 min); "Spent, no leads" tag (amber) + its own Ask-the-AI question (tracking / waste); accounts with no spend in one collapsed line; "Suspended" tag from Account status; names never show the ID twice. google_get_performance: optional dateRange (DURING LAST_N_DAYS = account time zone, so campaign sums equal the account totals) and reads every searchStream batch (before: only the first, e.g. 9 of 13 campaigns on 710-579-1578). Verified sums: 710-579-1578 ₹23,892 = ₹23,892; 880-825-9372 ₹16,308 = ₹16,308.
- Performance + Account status upgrade and review-page helpers (19 Dec, all read-only):
  - New read-only Google tools: google_get_daily_stats (day-by-day in the account's time zone), google_get_policy_issues (disapproved / limited ads in switched-on campaigns), google_forecast_keywords (Keyword Planner estimate, v24 schema, start date +2 days); google_list_ads now returns ad_strength. Prompts added (274 tools in sync).
  - Performance: change vs the previous period on totals and per account (spend change neutral grey, clicks/leads green/red; hidden when an account had not started yet), "<Month> so far" card with month-end estimate, small spend trend per account, "Needs a look" list (no leads for N days with spend, spend spike vs same weekday, leads dropped by half, stopped spending) with Ask-the-AI. Logic in agentic/perfWatch.ts; days before an account first spent are ignored.
  - Daily watch (after 9 am IST, once per workspace): stores items in perf_alerts (schema in ad_account_status.ts), bell item, one email per item that is new since yesterday, only to people allowed on that account.
  - Account status: "Account health" for active accounts with panel campaigns (tracking: conversions in 30 days vs spend; ads disapproved / limited with campaign + reason), problems first. Stored in ad_account_status.health with each 6-hourly check; bell + email when disapproved ads appear.
  - Review page (Google Search): "What it may get" forecast card (clicks/day, cost/day, budget enough or not; low-volume brand keywords explained), Google-style phone ad preview (pick ad group, show other headlines, sitelinks, callouts), launch checklist "Ad strength (Google)" item (warns on POOR, tip for AVERAGE; never blocks).
  - Checked: 880-825-9372 flagged (no leads 7 days ₹16,308, leads 23→0, ₹0 yesterday); 710-579-1578 quiet; dummy 7104880929 forecast 0 (brand keywords) and ad strength 6 average; all pages desktop + phone without errors.
- Performance "Add account" (19 Dec, owner asked why only some accounts show): Performance lists accounts with campaigns in the panel plus accounts added by hand. "Add account" searches the panel's own status list (active accounts only, no extra Google call), respects member access, max PERF_WATCH_LIMIT (default 25) so Google only sees light normal use. Added accounts show an "Added" tag + Remove, are never folded under "no spend", and are included in the daily watch and Account health. Table perf_watch_accounts (schema in ad_account_status.ts). Reads only; nothing changed in any account.
  - Picker shows the total of matching active accounts (888 now), 50 at a time with "Show more"; up to PERF_WATCH_LIMIT can be added. Daily watch logs when it starts and when a tick fails (verified runWatch on test day: 3 items for 880-825-9372, test rows deleted).

## Session 22 Dec 2026 — the user's ad-group structure + tight theming (core)
- Feedback (team, BRAND_wal_serenia_search, 710-579-1578, run 210f6263): the user's 18 ad groups / 19 keywords were not built; the AI made its own 8 groups. Cause: the brief had no field for a structure, so factory_submit_operations dropped it silently (and the chat still told the user "19 ad groups exactly").
- Brief: `adGroupPlan` (list, rows, {group: [kw]}, or the pasted campaign/adset/keyword table as text; aliases adGroups / structure / adsets / keywordStructure map to it), `extraKeywords` (alias keywords), `onlyUserKeywords`.
- Strategist: user groups first (enforced in code), a few extra groups only for missed themes. Composer: theming rules (one theme per group, theme words in every keyword, no keyword in two groups, user keywords exact + 2-5 close variants). Validator `themingErrors`: rejects missing user keyword, split or merged user groups, a keyword in two groups. Process: T11 never moves a user keyword; groups ending with the same theme name are merged (no more "_2" duplicate themes).
- factory_submit_operations returns `received` (user ad groups / keywords the engine got); the chat guide says to report only those numbers.
- TRAINER_RULES T12-T14 added.
- Test on the dummy account 7104880929 (run 65775636, PAUSED, test only): 18 user groups kept with all keywords + 3-4 variants each, commercial shops group added, location duplicates merged; 0 theming errors.
- Live run 210f6263 (710-579-1578) not touched: waiting for the owner's OK to send it a Request changes with the user's structure.
- Team sheet (L&T Aravista, run 181f8eac, "what you did / what we think"): adopted as rule T15 in code (agents/process.ts tightenThemes, flag `tightThemes` in the google_search playbook defaults): each name form its own group (l&t_aravista_*, aravista_*, lnt_aravista, l&t_realty_aravista), a different modifier gets its own group, singular/plural kept once (singular, agents/kwKey.ts shared with the validator), names keep "&" (l&t_). Rename step keeps a project-only name form (aravista_price) instead of turning it into builder_project_*. Composer told to put variants in the theme's group and let code split; validator counts a user's plural as present when the singular is kept. Offline check on 12 recent search specs (no Google calls): Aravista 21 → 52 groups, Serenia test 21 → 56, Vaibhavlaxmi 20 → 39, non-real-estate specs unchanged, 0 theming errors everywhere. Live runs not touched (181f8eac stays as built; new runs and Request changes use the new rule).
- Demand Gen per team doc (bhumika_the_icon review, 22 Dec): rules DG1-DG7 in docs/TRAINER_RULES.md. google_create_demandgen_campaign (campaignLevelLocations, presenceOnly, TARGET_CPA = targetCpa strategy), google_create_demandgen_ad_group (channels, campaignLevelLocations), new google_create_demandgen_audience (custom segment + in-market, attached to the ad group), image ad with portrait 4:5 + vertical 9:16. landingMedia SHAPES + fitImages/deriveImages (attention crop, saved in the Library); brief portraitImageUrls / tallImageUrls / targetCpa. Spec: sitelinks, audienceSearchTerms, audienceUrls.
- Stuck runs fixed (22 Dec): (1) Claude Code saved brain tasks over ~50 KB to a file the brain agent may not read, so the agent quit every ~9 s and auto brain restarted it (42ffc783: 52 times, 44765c9c: 87, c37e6508: 195). factory_next_brain_tasks now strips indentation and sends long tasks in 30 KB parts (taskId + part). (2) Auto brain stops a step after 2 agents in a row submit nothing, and a brain step stops after 3 rejected answers (AGENTIC_BRAIN_MAX_REPAIRS); the run fails with the reasons. (3) Places Google does not know ("10 km radius around Sector 27A, …, Faridabad") are retried part by part (→ Faridabad, with a review note). If nothing is found, the run stops at research with a clear message instead of asking the AI.
- Test on the dummy account 7104880929 (run 5e56ca88, PAUSED, test only, digitalrubix.co, generated test photos): brief to PAUSED campaign in 56 s. Location fixed to Faridabad at campaign level; photos cropped (2 landscape) plus 4:5 and 9:16 made; team channels; audience attached; 5 sitelinks; ad with every shape. Target CPA ₹400 re-checked directly (campaign 24655575063, PAUSED, dummy) after switching to the Target CPA strategy. Live Bhumika runs not touched.
- Demand Gen team doc 2 (bhumika_the_icon_demand_03 review, 22 Dec): "create proper audience with the given keywords and URLs" + "4 creatives 1200×628 / 1200×1200 / 960×1200 / 1080×1920 with project name, configuration, price". Rules DG8-DG10.
  - Brief: audienceName, audienceKeywords (aliases audienceTerms / customSegmentKeywords), audienceUrls (aliases urls / competitorUrls / websites), projectRadiusKm (alias radiusKm), creativesMade (engine). Chat guide + factory_submit_operations description pass them; chat never tells the user to add audience / radius / images by hand.
  - Process `audienceFromBrief`: user keywords (audienceKeywords, adGroupPlan, extraKeywords) first, AI terms fill up to 50; URLs de-duplicated (www / no-www); audience name = brief.audienceName or the ad group name.
  - google_create_demandgen_audience: custom segment type SEARCH ("people who searched for"), URLs as members, exact name (date / number added only when the name is taken; AUTO only as fallback); in-market exact name first, "For Sale" next, never "For Rent" unless asked (the old lookup picked "Residential Properties (For Rent)").
  - agentic/creatives.ts: sharp + SVG text band (FreeSans has ₹), photo cropped around the main subject, logo chip, lines stacked bottom-up so nothing overlaps on any size. Pipeline intake makes them (playbook defaults.demandGen.creatives = 4) and puts them before the plain photos.
  - Locations: PIN codes (6 digits) go straight to radius targeting (process pinRadiusKm 5) and are not sent to the place search; google_add_radius_targets also takes addresses (proximity address) for "10 km around the project" (process projectRadius, step project_radius). Demand Gen spec locationIds may be empty when radius targeting covers the area.
  - Test on the dummy account 7104880929 (run 6bd44ac6, PAUSED, test only, digitalrubix.co): built in 1 min 15 s; Faridabad + 5 km around 121001 + 10 km around Sector 27A; 4 creatives in all 4 sizes uploaded; audience "test_towers_demand_04" type SEARCH with the 4 user keywords first (16 terms) and 2 websites. Earlier dummy ad group 202494835146 kept its first audience (Google allows one per ad group).
  - Live Bhumika runs (4134469627) not touched: demand_03 gets this only through Request changes when the owner asks.
- Demand Gen team doc 3 "Audience for demand" (22 Dec): three audience types, rule DG11. brief.audienceType brand / brokers / nri (aliases "Discovery type 1/2/3", discoveryType). Playbook googleDemandGen process.audienceTypes holds labels, in-market names, NRI term templates + NRI filter, and the India (26) / Dubai (70) broker app lists; country from the brief's places. google_create_demandgen_audience takes apps[] (package names; "pkg - Publisher" text trimmed) as APP members. Spec gets audienceApps / audienceInMarket / audienceType; the audienceSearchTerms min-10 check removed (type 2 has none). Duplicate check: audienceType + audienceName are part of a campaign's identity, so demand_01/02/03 of one project can be submitted together; the "looks like an existing campaign" name match skips campaigns whose name differs from the given audienceName. Chat: one operation per type when the user asks for several.
  - Button text (DG12): Google refused "Book visit" (INVALID_CALL_TO_ACTION_TEXT, image ad failed). demandGenCta maps to Google's list, retry without the text if still refused.
  - Tests on the dummy account 7104880929 (PAUSED, test only): run 9ba9e7d9 type 2 India (26 apps + Apartments/Houses For Sale, SEARCH segment, exact name); run 3523c189 type 3 NRI (20 NRI terms + digitalrubix.co); run 7bba0f3c type 2 Dubai (70 apps accepted; failed on the button text, retried after the fix → built). Live accounts not touched.
- Demand Gen series (owner, 22 Dec: "discovery 1, 4 and 7 ki audience same … 2, 5, 8 … 3, 6, 9"): rules DG13-DG14. types.ts discoveryNumber (campaignName / audienceName / notes / product), playbook process.audienceTypeCycle ["brand","brokers","nri"] + exactNames; brief.campaignName / adGroupName (aliases campaign, campaign_name). Duplicate fingerprint includes campaignName + number (Demand Gen only). Chat: exact name in campaignName, leave audienceType empty unless the user says it.
  - Found by test: without campaignName the AI named both test_towers_demand_08/09 the same and the second stopped ("already exists in account"); with campaignName fixed.
  - Tests on the dummy account 7104880929 (PAUSED, test only): demand_09 → NRI (run 44dd721b); demand_10 → brand, 15 terms + Residential Properties (run d6a544cf); demand_11 → brokers, 26 apps + Apartments/Houses For Sale (run 9c3c1bd4); campaign, ad group and audience named exactly. Run dc891d35 (demand_08, AI name clash) left in needs-input on the dummy account. Live accounts not touched.

## Session 23 Dec 2026 — creative engine
- Owner: "creative engine which works with the AI chat in parallel, so nobody waits or shares images; check developer branding, else the developer's public website, else project PDF / websites; nothing public → artistic impression; each image says 'artistic impression' very small; notes on law and policy for AI images". Rules CE1-CE5 + law/policy notes in docs/TRAINER_RULES.md.
- New: agentic/creativeEngine.ts (job in table creative_jobs, 2 at a time, runs in the background; sources uploads → project pages → developer's page about the project → brochure PDFs → artistic impression; photo checks size / not a plan / dHash duplicates; brand colour = logo's main hue; reuse by printed facts for 7 days), agentic/imageGen.ts (Gemini image model via a Gemini key, or OpenAI OPENAI_API_KEY / OPENAI_IMAGE_MODEL; drawn SVG illustration when no key), agentic/creativeTools.ts. creatives.ts: brand colour, tiny "Artistic impression · RERA No. … · RERA website" line; old makeCreatives removed. landingMedia: originals + PDF links. Dependency unpdf (PDF photos).
- Tools creative_make / creative_status (MCP + panel chat Claude + Gemini + Claude Code allow list in /opt/ads-assistant/.claude/settings.json); prompts added (277 tools). Chat guide: start creative_make as soon as project + developer + a website are known, show the 4 sizes + source + notes before the summary, never ask the user to share images.
- Pipeline (Demand Gen): uses the engine (reuses / waits up to 6 min for the chat's job), fills a missing logo from it; playbook demandGen.creativeCta / creativeDisclaimer.
- No image key is set today (no Gemini key, OPENAI_API_KEY empty): nothing-public projects get drawn impressions until a key is added in Campaigns → Settings → AI keys (Gemini) or OPENAI_API_KEY in .env. The AI image path is written but not yet run against a real key.
- Tests (public pages read only; test Library files and jobs deleted after): The Icon (Bhumika) site → 4 creatives in 24 s from the project website, logo found, gold brand colour; made-up project → drawn impressions; brochure PDF → photo extracted; chat job reused by the build. Dummy account 7104880929 run d02249e6 (test_towers_demand_12, PAUSED): creatives from the engine, image ad built. Live accounts not touched.


## Session 23 Dec 2026 — creative engine 2 (real creatives, no overlap, transparent logo) + Type 1/2 India/2 Dubai/3
- Owner: use actual creatives first, make only when missing; text, logo and picture never overlap; logo a transparent PNG, box only as last resort.
  - `agentic/logoPrep.ts` (new): prepareLogo (flood-fill removal of a plain background + enclosed letter bits, soft edges, trim, brightness) and withGlow.
  - `creatives.ts renderCreative`: two layouts per picture: overlay on the calmest side (busy-ness measured top/bottom) with the logo in the best free corner, or split (photo part + panel) when the picture is busy or the logo is opaque; panel colour = logo background for opaque logos. `fitReadyCreative`: same shape resized, other shapes contain on a blurred copy.
  - `creativeEngine.ts`: order ready creatives → photos → impressions (mixed when short); textScore (letter-edge cells, photos ≤0.10, creatives ≥0.15, cut 0.13); own uploads read from disk; transparent logo stored as PNG in the Library; notes say what came from where.
  - `landingMedia.ts`: storePng; the Google square logo is a transparent PNG (was white JPG).
  - creative_make takes readyCreativeUrls (all chat engines).
- Team voice notes: audiences named Type 1 / Type 2 / Type 3; Type 2 has Type 2 India and Type 2 Dubai app lists (brief.audienceRegion, parsed from "Type 2 Dubai"); chat asks when only "Type 2"; region is part of the duplicate check. Checked: India 26 apps, Dubai 70 apps, Type 3 NRI terms.
- Tests: Bhumika uploads → 1 ready creative + 2 photo creatives + 1 drawn, all 4 sizes, logo cut out (transparent). Test files deleted. Live accounts untouched.
- Owner: "by default Claude Code; other keys only if added". Campaign brain (strategy / spec / changes) now goes to Claude Code even when API keys are saved (`gateway.ts` asks `autoBrain.claudeBrainReady`); keys are the fallback: when the Claude plan hits its limit or its login fails, `autoBrain.handBackToKeys` discards the waiting brain task and queues the step again, and it runs on the key (only when a key exists, so no loop). AGENTIC_BRAIN=claude and auto behave the same; AGENTIC_BRAIN=api keeps keys first. Chat was already Claude Code first (then Claude API keys, then Gemini). Images: Claude Code cannot make pictures, so a Gemini / OpenAI key when added, else drawn.
- Owner: "human look like images, key last resort, free in the system". Built-in photo library: `agentic/stockLibrary.ts` (67 CC0 / public-domain photos from Wikimedia Commons, mostly Unsplash CC0 imports, vetted by eye: no faces, brands, text, exteriors, camera stamps) + `stockPhotos.ts` (scene choice from typology + amenities, per-project stable mix, files in uploads/stock, re-downloaded from source if missing). Engine order now: ready creatives → project photos → library ("Representative image") → AI key → drawing. Live searches were tried and dropped: Pollinations stamps a watermark; Wikimedia search returns 429 / "too busy"; Openverse throttles anonymous use for 24 h. Tested: residential (pool / gym / clubhouse) and retail projects get 4 real-photo creatives in all sizes in 10 s.
- Owner: "Demand Gen: creatives together with the campaign" + "chat waits for input but it is not visible". Found: the Claude Code engine (the main one) never had the creative instructions, so creatives only started at build time. Now shared `CREATIVE_GUIDE` (all three engines): creative_make in the same turn the user asks for Demand Gen, never ask for images or whether to make creatives, submit even if not ready (the build waits and reuses the set). New shared `ASK_RULE`: a reply that needs the user ends with the question, last paragraph, with "?". Chat UI: when the last reply's closing paragraph has a question mark, it shows in an amber "Your answer needed" box, the input box glows amber with "Type your answer here…", and the tab title starts "● Your answer needed". Builds from the chat that are needs_input show an amber "Waiting for you" card with the reason (e.g. duplicate name) instead of a progress bar. Checked on the last 60 replies: 13 highlighted (before: questions sat mid-reply).
- 24 Dec: team doc "audience final 24 dec, 2026" (Drive) applied as TRAINER_RULES DG16. Demand Gen playbook: Type 1 / Type 3 use only the user's audience keywords (no AI/template terms), engine-found URLs, no in-market (Type 1 lost "Residential Properties"); Type 2 = broker apps only, list chosen by the landing page (`landingCountry()` reads pageFacts: AED/Dubai/UAE vs ₹/lakh/crore/Indian cities), in-market the 4 "For Sale" segments only for residential (commercial/plots: apps only). Chat no longer asks "Type 2 India or Dubai?"; a Type 1/3 with no keywords gets a note (and the chat asks for them). In-market lookup no longer adds the same segment twice. Tested 7 cases offline (no ads created).
- 24 Dec: team doc "all changes discovery" → TRAINER_RULES DG17. google_create_demandgen_campaign: leadFormGoal + viewThrough (each applied on its own, reported in settings). Playbook v12: channels in-stream/Shorts/Discover/Gmail/Maps; derived.projectName25 = ad business name; process.ts projectRadiusDefaultKm 10 + projectRadiusOnly (city dropped once the radius is set; notes when no address / no PINs); project_radius step required for Demand Gen; new agentic/sameCopy.ts (validate stage, playbook sameCopyPerProject). Chat suggests 4-8 posh-area PIN codes when none are given. Live test on the dummy account 7104880929: test_towers_demand_13 (run dd214e04, campaign 24666541583, PAUSED) built in ~70 s with view-through on, goal only Submit lead forms, no city, PIN radius 5 km ×2 + 10 km project radius, the new channels, business name "Test Towers", ad copy copied from the project's first Discovery run. Note: a one-off script must call loadCredentials() first (Google keys live in the panel DB, not in .env).
- 24 Dec: Search default negatives replaced by the team's 30 words (TRAINER_RULES S-NEG2): NEGATIVES_TEAM, onlyTeamNegatives in the Search playbook (AI negatives dropped), "layout" off NEGATIVE_NEVER; old lists kept unused. Tested offline: 30 negatives; "Metro Heights" keeps 29 (metro skipped). Existing campaigns unchanged.
- 24 Dec: exact project location for the Discovery radius (agentic/projectPoint.ts, research.projectPoint, spec.radiusPoints, google_add_radius_targets `points` = geoPoint). Tested on 10 real project pages: 6 found from the page's own map (The Icon, Cocoa, Queens Royale, Candeur Eternia, Between The Greens, Trump Towers); the others (maps that only search a name) fall back to OSM / area address. Google Maps internals are not scraped. Channels back to in-feed/Discover/Gmail/Maps (owner screenshot). Dummy test test_towers_demand_14 (campaign 24673305277): geoPoint radius 10 km accepted by Google.
- 24 Dec: creatives redesigned to the owner's sample (creatives.ts rewritten: textWidth() via Pango measures every line; fitLines / fitBlock with a size search; frame check). CREATIVE_DESIGN in creativeEngine.factsKey so old-design jobs are not reused. Demand Gen ad capped at 4 images (imagesPerShape 1, also when only plain photos exist). Audience URLs: agentic/audienceUrls.ts (verify 25-30, related only) in the validate stage; process.ts uses only checked URLs, cap 30; chat guide asks for 25-30 via web search. Samples checked visually (Trump Towers photos, a long-name case); dummy builds test_towers_demand_15/16: 4 images uploaded, new design, URL check notes.
- 24 Dec (later): reviewed Diksha's chat (tribeca_trump_towers_demand_02 / _03, read-only). Found: the chat told a member there is no creative tool (members' connector hid creative_make / creative_status) → opened to members (mcp/server.ts memberMcpAllowed). The Type 2 build got an "audience websites" note → URL check only when the audience type uses URLs (process.ts audienceTypeFor shared with pipeline). Creatives v2 (CREATIVE_DESIGN premium-2026-12-24b): logo plate, edge trim, colour + vignette, bigger 4:5 / 9:16 text. The 30 URLs found for demand_03 were all real project pages. Diksha's runs were left as they are (live account).
- 24 Dec (later): logo per owner: no plate, no shadow, white box last resort (creatives.ts logoLayer + a logo spot above the text). Fixed a real bug: busy() measured the whole picture (sharp stats() reads the input, not the crop), so the calmer text side and the logo contrast were never really measured; now cropped first. CREATIVE_DESIGN premium-2026-12-24c.
- 24 Dec (later): best-of creatives (DG21): creatives.ts renderCreativeBest (2 layouts per size, score + why), creativeEngine photoQuality (sharpness on an 1100 px copy; floor plan 0.27, blurry 0.53, real photos 0.7-0.9) + per-size best-first order. CREATIVE_DESIGN premium-2026-12-24d. Dummy build test_towers_demand_17 OK (4 images, 1 per size, calmer side chosen).
- 24 Dec (later): compliance.ts (region, number, QR via jsqr 1.4.0); creative engine finds / prints QR + number, result.compliance; pipeline validate stops (needs_input) with the ask (creativeJobId on the brief: the plan stage runs twice around brain tasks, so an in-memory flag was lost). Tested on real pages: Ozone Skye (PR1180002601227 + MahaRERA QR, scans after rendering in all 4 sizes) and Queens Royale (PM1180002502690 + QR + agent A51800017775); dummy builds test_towers_demand_18 (before the fix: built) and _19 (stopped at validate with the question). HD output + legal-line fade; logo plain only on a calm spot (LOGO_BUSY).

- 25 Dec: Demand Gen video ads (owner: same campaigns types 1-3, video instead of images). New agentic/videoEngine.ts (ffmpeg 6.1 installed by apt; deploy-vps.sh installs it when missing): 3 sizes (1920×1080, 1080×1080, 1080×1920), 4 scenes from the creative engine's photos + facts + logo + QR (same helpers as creatives.ts, now exported), H.264 CRF 18 + silent AAC, ~40-70 s per video on this VPS. creative_make video: true / CreativeRequest.video (VIDEO_DESIGN in factsKey), result.videos, storeVideo (Library, video/mp4). Brief adFormat "video" + youtubeVideoUrls; pipeline makes the videos, skips image uploads, validate stops (needs_input) with the video links until YouTube links are given; playbook image_ad when "!brief.youtubeVideoUrls" (builder supports "!path"), new video_ad step (long headlines = descriptions). TRAINER_RULES DG23; chat guide + prompt added. Tests: Ozone Skye (MahaRERA QR) all 3 sizes; edge case (long UAE name, no price, no logo, DLD QR); dummy 7104880929 run test_towers_demand_20_video stopped at needs_input with the 3 video links (nothing created). Not done: automatic YouTube upload (needs a YouTube channel login + Google's API audit, else uploads stay private); voice-over / music (needs a TTS key / licensed track).
- 26 Dec: Demand Gen ad button = "Contact us" (DG24, team screenshot). google_create_demandgen_video_ad now takes callToActionText (videoCtaType → CallToActionAsset, e.g. CONTACT_US, attached as callToActions; automatic button if Google refuses). Playbook: defaults.demandGen.adCta "Contact us" used by the image_ad and video_ad steps (and defaults.video.adCta in the Video playbook); the LLM no longer picks the button. Tested live on the dummy account 7104880929 (ad group test_towers_demand_18, public YouTube test video): video ad created with CONTACT_US, ad strength GOOD, then paused. This was also the first real test of the video ad step.
- 28 Dec: YouTube campaign per team doc "Creating Youtube Campaign" (YT1). Checked: Google Ads API and Ads scripts cannot create Video (Video views / Target CPV) campaigns. The google_video playbook is now the Demand Gen machinery (specKind google_demandgen, same process: names, audience types, project radius, videos by the engine) with YouTube-only channels, Maximize clicks, no lead-form goal / view-through, ad group = campaign name, no image uploads, and a last step google_video_views_plan (new tool, writes nothing) that saves entities.videoViewsPlan: the numbered Google Ads steps (goal, formats, places as built, budget, Target CPV, networks, related-video searches sorted by views, ad group name, audience groups + the panel's custom segment, keywords, topics, placements, video, CTA, bid, then pause). Campaign page shows it with Copy. Pipeline: adFormatOf() (brief.adFormat, else playbook demandGen.adFormat); youtubeVideoUrl counts as youtubeVideoUrls; no video job when the links and logo are given. Chat guide bullet added. Dummy tests 7104880929: test_towers_youtube_01 (no keywords given → Type 1 audience empty, as the team rule) and test_towers_youtube_02 (keywords → everything built, PAUSED). Known (pre-existing): view-through setting returns 400 on the dummy account for Demand Gen.
- 28 Dec (later): Performance Max per team doc "Performance campaign" (PM1). google_pmax spec now has Search's assets (shared searchAssets in specs.ts) + audienceSearchTerms / audienceUrls; playbook process = Search's (locations, PIN radius, sitelink anchors, price / promotion, RERA callout, team negatives) + Discovery's audience types; creatives by the engine (pipeline CREATIVE_KINDS: Demand Gen + PMax; portrait 4:5 derived); google_create_pmax_campaign takes assetGroupName, portraitImageAssets, leadFormGoal (shared helper leadFormGoalOnly, also used by Demand Gen); google_create_demandgen_audience can attach to a PMax asset group (assetGroupSignals); builder step alsoSave (asset group ID); playbook defaults.briefDefaults fill missing brief fields before the schema check (PMax dailyBudget 200). Defaults negatives also respect PMax search themes. Dummy test 7104880929 test_towers_pmax_01: no budget given → ₹200; 15 / 5 / 5 texts, 15 themes, audience signal, 4 sitelinks, 10 callouts, snippet, call, WhatsApp, 30 negatives; everything built PAUSED.
- 28 Dec (night): Team settings (owner: every changeable setting in the panel in plain words, add / update, one-click "Reset to best", admin password on every save / reset). New `agentic/settings.ts`: 81 settings in 10 groups (negatives; Search CPC / match type / names / display paths / PIN radius / device bids; places per city, NRI, Dubai include / exclude; builders restricted / allowed; Demand Gen CPA, radius, creatives, images per size, button text, small print, Google CTA, channels, lead goal, view-through; Type 2 apps India / Dubai, in-market, Type 3 NRI terms; YouTube CPV, topics, audience groups, channels; PMax budget ₹200, images, lead goal, PIN radius; Display placements / channels / apps / exclusions / OS; AI rules per campaign type). Stored as the team's changes (platform_settings `team_settings:<workspace>`); playbook settings become the workspace's own version = latest system version + changes (made again at start when a newer system version is seeded, so code improvements still arrive); team lists (presets.ts) replaced in memory (server start + each job). Reset = changes removed. API GET / PUT /api/agentic/team-settings, POST /team-settings/reset: owner or admin only, bcrypt check of the person's own password; the expert Playbooks JSON save / reset now asks for the password too (reset had no role check before). UI: Campaigns → Settings → first tab "Team settings" (components/team-settings.tsx). Tested on a throwaway workspace (bad values refused, save changed Search / DG / YouTube / PMax, one-item and full reset back to best, cleanup); routes 401 without login.
- 28 Dec (night): owner "PMax creatives: text more visible". creatives.ts (all designed creatives, PMax + Demand Gen): base text ~12% bigger on landscape / square, city / builder / address / price label / button bigger, stronger dark shade behind the text, a thin dark edge + stronger shadow on every text line, darker price box. Checked on a very bright picture: all sizes read clearly.
- 28 Dec (night): owner: "129-839-8729 shows on the Accounts tab (MCC - Kiran) but not in chat". Checked read-only with Google: it is an ENABLED manager account (MCC) linked under MCC - Kiran, with no client accounts and no pending invites. Chat lists only client accounts (campaigns cannot live in an MCC), so nothing was wrong. Panel now explains it: GET /api/assistant/accounts also returns `managers` (scope.ts listManagerAccounts); the chat account picker, when a search matches a manager account, says "manager account under …, Google makes campaigns only in normal ad accounts" plus how to create / link one. Owner side: create (or link) a normal INR ad account under it in Google Ads, then refresh.
- 28 Dec (night): owner: daily "which accounts got suspended / active again" without asking the service manager, with dated + timed logs (last 7 days etc.). Upgraded the existing Account status page (one place): status now checked every hour (one customer_client call per MCC; health still every 6 h), log also records accounts new in an MCC and removed from an MCC (only when that MCC answered), log rows keep the MCC id + name, ad_account_status keeps manager_name. New GET /api/agentic/account-status/log?from&to (counts per kind: suspended, reactivated, cancelled, new, removed, other; access-filtered; up to 5000 rows); /account-status also returns every account (active too) with MCC. Page: "Today" counts + now totals; tabs Change log (Today / Yesterday / 7 / 30 days / this month / pick dates, kind filter with counts, search incl. MCC, date + time, hover = between the two checks, CSV download), All accounts (active / suspended / cancelled / removed with counts, MCC column, CSV), In use & health (as before). Checked: 1991 accounts read, MCC names filled; last 7 days = 12 suspended, 3 active again, 27 cancelled.
- 28 Dec (night, later): Account status: one MCC filter at the top (remembered per browser) applied to the Today counts, the Change log and All accounts; "By MCC" table (active / suspended / cancelled / total per MCC, click to filter); "Since" shows days for suspended / cancelled accounts; CSV names carry the MCC. Review fixes: removed a fixed date from the page text (only the data's first log date is shown); REMOVED is now labelled "No longer seen in MCC" (inferred: the MCC answered but the account was not listed), with a plain note. Schema: lib/db ad_account_status(.manager_name) and ad_account_status_log(.manager_id, .manager_name) added to Drizzle (deploy had stopped at the db:push guard, which wanted to drop the columns added at startup; nothing was dropped). Checked after deploy: 1991 accounts, statuses unchanged, 42 log rows kept.
- Working rule from the main user (28 Dec): Gaurav (boss) sometimes types in the session; for new features, send a plan and wait for a yes; argue if something does not make sense; never put static / made-up numbers in the product.
- 28 Dec (evening): team screenshots, Discovery Type 2 in-market (DG25). Commercial project (shops / retail / office / showroom / SCO / mall / food court / high street, from typology / product / propertyType) → only "Commercial Properties (For Sale)" (Google API in-market 80158, exact name match checked read-only on the dummy account); residential unchanged (4 home segments); plots / land → none. Playbook brokers.inMarketCommercial (Demand Gen v17; PMax v7 and YouTube v8 share the audience types); Team setting "Type 2: in-market segments (commercial projects)". Tested applyProcess for apartments / villas / retail / SCO / office / plots on all three playbooks.
- "Residential Plots" (team screenshot, Google Ads UI "In-market: other"): not in Google's API (3511 user_interest rows checked; Audience Insights search refused, needs Google allow-listing). Nothing built; asked the main user: hand to-do on the review screen + auto once Google exposes it? And mixed plots + homes: both or only plots? Waiting for the answer.
- 28 Dec (night): Appeal helper, Phase 1 (approved plan). Account status → new tab "Appeals". agentic/appeals.ts: priority list of suspended accounts (in use first, then spend of the last 90 days in the account currency; websites of the ads; same-website groups with the root = earliest known suspension, "unknown" when all were suspended before checks began), 25 suspended accounts read per hourly check (customer currency + daily cost + ad final URLs; "not readable" kept when Google refuses: some suspended accounts answer "can't be accessed … deactivated"). Prepare appeal: the person pastes Google's notice → reason type (Circumventing systems, Unacceptable business practices, Misrepresentation, Billing / payment, Advertiser verification, Compromised, other; help pages verified 28 Dec) → proof E1… read only (account, ads + texts, ad / asset policy, change history 30 d, landing pages: RERA, phone, privacy, channel-partner line, "official" claims, punycode domains shown as the browser shows them; other suspended accounts with the same website) → AI (Claude Code one-shot `claudeOnce`, no tools; else AI keys) writes summary / likely cause / findings / fixes / documents / draft; code drops findings without proof and refuses links or numbers in the draft that are not in the proof (3 tries). Tracking: Appeal sent (who / when), Rejected, Cancel, notes; hourly check marks sent → won (and preparing / ready → "active again"); counts per period (prepared, sent, won, rejected, average days sent → active). Table account_appeals + ad_account_status spend90 / currency / domains / facts_at / facts_error (raw SQL at start and in Drizzle). Test (read only) on 148-180-7194 with a test reason: 22 proof items, report in 42 s via Claude Code; it found the ad domain xn--gdrejhorizon-0hb.site ("gódrejhorizon.site", look-alike of Godrej), 4 disapproved call assets, pages without builder authorisation proof; test row deleted.
- 28 Dec (night, later): Appeals live. Checks on the server: data kept (1991 accounts, statuses, log); routes 401 without login; first hourly reading read 25 suspended accounts (24 with websites and 90-day spend in INR / AED, 1 refused by Google, shown "not readable"); wrong inputs refused (short reason, account not suspended / not in the MCCs, unknown appeal); unreadable account → honest "unclear" report with placeholders, the account id + Google's answer kept as proof; tracking sent → active again → won, counts. Member access = the Team page setting (Diksha: Google, all accounts → sees all). Ranking fixed: amounts are compared only within one currency (no exchange rate). All test rows deleted.
- 29 Dec: Team settings wording (boss asked why rules / memory are in settings): the playbook rules group is now 'Campaign process notes (per campaign type)' with a link to AI rules & memory; labels only. Checked: no team settings saved, no team playbook copies, system playbooks unchanged (DG v17, PMax v7, YouTube v8, Search v9), campaign making unchanged.
- 29 Dec: Landing page tags phase 1 (approved plan, owner rule: last 7 days never touched, manual runs with a picked date range): Account status → Landing page tags (owner / admin). Read-only scan of the team's Google Cloud buckets → page ↔ ad accounts (final URLs of enabled ads / asset groups, cached 24 h) → each account's lead tag from Google (auto-tagging, manager tracking, imported leads → no web tag) → page check (Google tag, Tag Manager, forms, thank-you page, redirect, iframe, script submit, WhatsApp / call) → preview with one state + reason per page, CSV. No write code yet. Tested: dummy account's real lead tag read; 11 page cases give the right state. Waiting: Google Cloud key (read only), bucket names, sample pages, decisions D2–D8. docs/LANDING_PAGE_TAGS.md.
- 29 Dec: Roles, permissions and audit (owner approved; answered my own 3 questions: Viewer yes, per-person switches yes, admins manage members but only the owner manages admins). lib/permissions.ts: 14 permissions, roles admin / reviewer / member / viewer + switches per person; checked in every route, panel chat submit, Library, AI rules, Team, and the Claude / ChatGPT connector (viewer = read tools only). Team page: role choice, Permissions dialog, Roles table; admins can manage the team. Activity log: Team changes with before → after, refusals as 'Refused: …', date filters, 'Team & access changes', CSV. Tested with 3 throwaway logins over HTTPS (24 checks, all as expected), connector tool sets per role checked; test logins and their log lines deleted. docs/ROLES.md.
- 29 Dec: Landing page tags: Google Cloud setup from the panel (Cloud Shell commands with Copy, choose key file + password, key checked with Google before saving, chmod 600, never shown again; Test the buckets; Remove key). Tested: not-JSON / wrong type / fake key all refused, nothing written; routes 401 without login.
- 29 Dec: Landing page tags on the real buckets (read only). Key saved from the panel (project digital-rubix-448811, default compute service account; the panel asks only for a read-only token). Added 'Add all buckets from Google Cloud' (4,681 domain buckets), scans list only websites in active ads (1,187), compact bucket list with search, 15,000 pages per scan. Fixed: thank-you pages take accounts from every ad URL in their folder; policy/submit pages skipped; Google token refreshed during long scans (942 auth errors → 0); a page already firing the same account's lead event (other label) = already, never a second event. Scan #4: 14,757 pages, 863/863 accounts, 630 thank-you pages on 389 websites (195 accounts) would get the lead event, 787 already, 205 Tag Manager, 0 failed. Found: an automated upload re-creates index/discovery/search in every bucket (29 Dec 07:32–07:51 UTC) → a tag written into the bucket would be lost; fix the template before phase 2.
- 29 Dec: Landing page tags: preview CSV has 'Code for the page builder (Conversion section)' per page (from the account's real tag). Finding: tagged pages carry a filled <!-- Conversion Start/End --> section from the page builder; the 630 untagged thank-you pages have no such section (older template). Uploads come from the page builder's publish (project by project, 07:12–08:17 UTC on 29 Dec), not from this server. Removed two throwaway test files committed by mistake (no secrets inside) and ignored .t.* .
- 29 Dec: Fixed: a campaign run stayed 'running' forever when the AI gave up after 3 tries via factory_submit_brain_result (only FatalRunError marked it failed). Now any non-parked error there marks the run failed with the reason, like the worker. Corrected 3 stuck runs (account 502-458-2805, Search; AI's ads failed playbook checks: pricing headlines H3/H6 with AED price, D1 content) to failed; nothing had been created in Google Ads.
- 29 Dec: New sidebar section Tools: Appeal helper (/appeals, own MCC picker) and Landing page tags (/landing-pages), each with a picture guide; removed both tabs from Account status (red link to the Appeal helper when accounts are suspended; factory 'account suspended' banner links there too). Landing page tags redesigned in plain words: result card (need tag 630 / 389 sites, already fine 787 / 596, Tag Manager 205, no lead conversion 24), Download list with code per group (server-side filter, 0.5 MB instead of 6 MB), 3-step what-to-do, setup folded when done, 'Check the pages again'. Fixed: preview loaded only 5,000 of 14,757 pages; website counts are distinct per group.
- 29 Dec: Sidebar: own sections Appeals (To appeal / In progress / Report) and Landing pages (Overview / Pages to fix / Report / All pages / Setup), each page with a picture guide, tabs on top, breadcrumb, the right item lit and the section opened by itself. New: Landing report by account and MCC + 'since the check before' (only between checks made with the same rules: RULES_VERSION; check #4 = v2, older ones not compared, so no false 'fixed' numbers); Pages to fix with Copy code per page; Appeals report per MCC with spend per currency (₹ and AED never added together), CSV. Checked in a real browser with a throwaway admin login (9 pages, 0 console errors), then deleted.
- 30 Dec: Team docs YouTube 1 Skippable (Reservation), YouTube 2 In-feed, YouTube 3 Shorts (TRAINER_RULES YT4) and 'conversion tag' (CV1). Checked Google's docs again: API v26 still cannot create Video campaigns, Reservation or campaign groups. Brief youtubeFormat (1/skippable, 2/infeed, 3/shorts, views; aliases youtubeType…) + totalBudget (campaignTotal); playbook defaults.videoTypes (views = old YT1 values, skippable, infeed, shorts) drives the sheet and the Demand Gen stand-in's channels (in-stream / in-feed / Shorts only; each single-format ad group accepted by Google on dummy 7104880929, read back, removed). projectKindOf() shared (residential / commercial / plots). Real names checked on the API: topics (Lots & Land, Commercial Properties, New Homes & Custom Homes …) and in-market (no plots / land segment exists). 13 new Team settings (YouTube 1 topics / in-market per kind, campaign group step; YouTube 2/3 CPV and total budget); old YouTube settings moved to videoTypes.views. Sheet tested for all 4 types × 3 kinds. Lead conversion: google_create_conversion_action teamLeadForm (Submit lead form, primary, 1 in account currency always, One, 90/1 days, data-driven) returns the event snippet; tested on dummy (read back, removed). Landing pages → No lead conversion shows the team steps. Chat guide + prompts.
- 30 Dec (later): Owner: no radius around PIN codes, exact PIN codes only (TRAINER_RULES LOC-PIN). Checked on the API: Google has 9,500+ Indian PIN-code places (the old note 'Google has no PIN-code places' was wrong: the suggest search misses many, e.g. 122002 is really absent while 560066 / 411057 / 400050 exist). google_list_geo_targets postalCodes + customerId looks them up exactly (GAQL geo_target_constant Postal Code); research uses it in both location paths; process adds every found PIN place to locationIds by code and Demand Gen's project-radius-only rule keeps them (drops only cities); missing PINs are named in the review, never circled. Removed: research.radiusPins, pinRadiusKm (Search / Display / DG / PMax / YouTube), Team settings search.pin / dg.pin / pmax.pin (none saved), radius_pins build steps. Project 10 km radius unchanged. Tested: lookup (2 of 4 found), DG → [560066, 411057] + project radius, city dropped; Search → city + 2 PINs; Google accepted a PIN place on a paused dummy campaign (removed after).
- 30 Dec: Library shows the panel-made files properly (owner: creatives / videos the engine makes, with account and campaign, easy filters). GET /assistant/files: from 'made' (URL in a creative job's result, or the engine's names Creative n / Video / AI / Drawn / Brochure / QR), madeFor (the campaign whose creativeJobId made it) and usedIn now with platform, ad account id + name (ad_account_status) and the run's campaign name. Library: badges Made by panel / Landing page, campaign · account line on each card, filters Source / Ad account / Used or not, search by campaign or account; details list Made for / Used in with account and status, linking to /factory?run=. Checked read-only on real data: 518 panel-made files (15 videos), 87 creatives linked to campaigns in 5 accounts; files API 401 without login.
- 30 Dec: Demand Gen Type 3 NRI audience from the team sheet nri.csv (41 terms): the user's NRI keywords first, then the sheet's terms filled with {builder} {project} {typology} (size, e.g. 3 BHK) {location1} (area) {location2} (city); a term with an unknown part is dropped, never half-filled; AI terms not used (onlyUserKeywords removed, aiTermsMatch removed). The Team settings list 'Type 3: NRI search terms' is now really used (it was ignored before). Tested on a Tribeca / Trump Towers / Kokapet, Hyderabad brief: 41 terms; with own keyword 42 (own first); without area or typology 19; Type 1 unchanged.
- 30 Dec: Plots projects get in-market 'Residential Plots' (team screenshot: Google Ads → Interests & detailed demographics → 'plots for sale' → Residential Plots, In-market: other). DG Type 2 inMarketPlots + Team setting aud.brokers.inMarketPlots; YouTube 1 sheet inMarketByKind.plots. Checked read-only: Google's API user_interest has 818 in-market (3511 total) and none named Plot; no audience or criterion in the 200 biggest enabled accounts uses an unknown segment or 'Plot'. So google_create_demandgen_audience now reports in_market_not_found + to_do_by_hand, and the review note says to add it by hand when not found.
- 30 Dec (later): 'Residential Plots' found: the team added it on the dummy account (audience brigade_gateway_demand_04). Google stores 'In-market: other' segments as a Google-made custom audience of the account (type PURCHASE_INTENT, name 'Residential Plots', dummy id 1054202286); not in user_interest, and the API cannot create one. google_create_demandgen_audience now reuses the account's own copy by exact name (PURCHASE_INTENT, else INTEREST) for in-market names not in user_interest; others are reported in in_market_not_found / to_do_by_hand (add once by hand, then automatic in that account). Tested on dummy: new audience read back with our search segment + 1054202286. Also found: Google's API ignores status=REMOVED updates on audiences and custom audiences (200, no change); custom audiences need the remove operation; audiences cannot be removed via the API at all. So the tool now checks first that the ad group has no audience yet (Google allows one) and makes nothing otherwise (tested: refused, 0 new); on a failed attach it removes its custom segment with the real remove op. 3 unused test audiences zz_panel_test_* remain in the dummy account (API cannot remove audiences).
- 30 Dec: YouTube type by campaign number (owner): youtubeNumber() reads _youtube_NN / yt NN from the campaign or ad-group name; process.youtubeFormatCycle [skippable, infeed, shorts] → 1/4/7 skippable, 2/5/8 infeed, 3/6/9 shorts; a given youtubeFormat wins; neither → the combined Video views campaign, kept as the default (owner) at target CPV ₹0.40 (was ₹2) and dailyBudget 500 in videoTypes.views; brief youtubeFormat 'combined/default/views' → views. Sheet money shows ₹0.40. Tested 7 names/briefs + the default sheet (Daily ₹500, target CPV ₹0.40).
- 30 Dec: 'Create lead conversion' button (owner) on Landing pages → Pages to fix → No lead conversion, one per account under each website: asks the project name + confirm → POST /agentic/landing-tags/accounts/:id/lead-conversion (landingTags.use + account access) → createLeadConversion (landingTags.ts): ENABLED accounts only; readConv first, and nothing made when a web lead tag exists, a lead conversion is owned elsewhere, leads come by import, or any lead conversion exists; else google_create_conversion_action teamLeadForm via callTool (actor's access enforced, activity log); returns the event snippet with Copy. Tested on the dummy account: bad id refused; account with 'Submit lead form' → 'already there', nothing made (twice); no test conversion left.
- 30 Dec: Team doc age/gender/devices for YouTube + PMax: TEAM_TARGETING (defaults.ts) in google_pmax + google_video defaults.targeting; new tool google_set_demographics_devices (PMax: negative age ranges outside 35-54 + undetermined, negative gender undetermined, devices not listed bid 0; OS + models → to_do_by_hand since the API answers OPERATION_NOT_PERMITTED_FOR_CONTEXT. Demand Gen: devices, OS constants 630562 Android 17.0+ / 630540 iOS 26.0+ / 630144 Macintosh, mobile_device_constant by name or Samsung code in brackets (both 'sm-' and 'sm ' spellings); age/gender only via audience dimensions: google_create_demandgen_audience ageMin/ageMax/genders → audience.dimensions age {minAge 35, maxAge 54, includeUndetermined false} + gender) ; targeting step in both playbooks; YouTube sheet Devices + Demographics steps, 'Devices: all eligible' and the age part of the YT1 demographics line removed. builder.ts: to_do_by_hand from any tool goes into buildNotes → review warnings (also the Residential Plots note). Team settings group tgt.*. Tested on dummy PMax 24676228505 + Demand Gen 24682331914: read back GENDER 1, AGE_RANGE 5, TABLET/TV bid 0; DG OS 3, MOBILE_DEVICE 59 (56 of 63 names; 7 iPhones by hand); age-in-audience accepted (validate only); all test criteria removed, device bids back to 1 (Google cannot remove device criteria). Account status removed from the sidebar and search (owner: followed in their CRM); page, API and daily check kept (Appeals, Landing pages, Campaigns use them).
- 30 Dec: NRI_ and GENERIC_ Search campaigns (team message): brief.campaignFocus nri | generic (preprocess: 'NRI', 'Generic', 'non-brand'); agentic/searchFocus.ts (focus config, nriPlan from NRI_KEYWORD_LINES = team NRI sheet 41 lines / 21 groups, applyFocusToBrief at strategize: market nri, locations ['NRI'], adGroupPlan + onlyUserKeywords; brandWordsIn for generic); google_search defaults.process.focus {nri, generic: campaignName, dailyBudget {INR, AED}, maxCpc {INR, AED}}; prepareBriefs fills dailyBudget by account currency when missing (rejects with a clear message for other currencies); process.ts: focus name, focus CPC by currency (no ₹63 fallback for these), NRI sheet keeps its names (no prefix / theme split / tight themes), generic removes brand keywords and empty groups; briefFingerprint + imported-twin check tell BRAND_/NRI_/GENERIC_/COMP_ apart (before: the 2nd campaign of a project was refused as duplicate). Team settings search.nri.* / search.generic.*; chat + factory tool text; rules N1, G1.
  Tested on dummy 7104880929 (plans only, rejected after, nothing built): GENERIC_ ₹700, CPC ₹13, 4 groups, no brand words; NRI_ ₹1000, CPC ₹65, 20 groups / 39 keywords, 113 NRI places, India (2356) excluded, pricing headlines kept. First NRI try failed: the sheet's 'properties' + 'property' groups are one keyword for the engine (singular = plural) so the check could never pass; nriPlan now keeps such twins once.
- 30 Dec: Creatives restyled from the team's 6 reference images (Drive folder): creatives.ts Palette + PALETTES (ivory / emerald / midnight) + pickPalette(mean RGB of the text zone, real pixels); no black anywhere (shade, vignette, price box, shadows in the theme colour); name spaced serif, diamond rules, double-line price card and frame, espresso CTA on ivory; CREATIVE_DESIGN bumped to premium-2026-12-30-looks so new creatives use it (old ones stay); drawBlock/fitBlock take an optional palette (video engine keeps its layout, box now night blue not black). Checked by eye on 4 real project photos × 3 sizes.
  Logos: logoPrep lumHist + logoInkContrast; a logo reads plainly only when ≥80% of its ink contrasts with the spot (dark-text + gold logos vanished on the dark looks before); else an ivory card with a fine gold edge instead of a plain white box. Checked with a real builder logo on all 3 looks.
- 30 Dec: Team FORMAT doc extended with NRI/Generic Search, Performance Max, YouTube 1/2/3 and Video views blocks (new Google Doc 1oBqmB5iMbDW3dVdusKp9346d_S6IBSC05N3-vuvP1Y4; the team's .docx could not be edited by the connector). Chat assistant: a pasted / attached FORMAT becomes one brief per filled block (heading → type, 'Field - value' → brief fields, empty = team default).
- 30 Dec: Landing pages → **Apply automatically** (owner: one click, continuous, self-sustaining, first check then act, keep records): new agentic/landingApply.ts (planPage per page type, backup → ifGenerationMatch write keeping public access → read-back → live check → record; Undo per website; keeper every 2 h with advisory lock, generation-skip, 15-min settle, daily full re-check, 429 → queued next round, max 400 writes per round), tables landing_tag_managed / landing_tag_applied / landing_tag_log, routes /landing-tags/apply(/pages, /undo), UI button per website in Pages to fix + Automatic tagging card on Overview. First real site globaltechcenter.site (675-860-1933): 3 pages tagged, verified live, second run no writes. Details: docs/LANDING_PAGE_TAGS.md.
- 30 Dec (later): Apply module hardened after a full dry run (389 websites, 0 errors, every page decided): real Tag Manager only (GTM-…; container read, left alone when it already sends the account), gtm.js?id=AW- counted as the Google tag, pages without <head>/</head> handled, schema for the 3 tables (deploy guard had stopped db:push from dropping them), newly turned-on websites picked up within 2 min, "Apply automatically on all" button.
- 30 Dec (later): Pages to fix → Need the tag: checkbox per website, Select all (of the filter, indeterminate when partly), shift-click range, filters All / Not on yet / On / Working / Problem with counts, Apply on selected, Undo on selected (one by one with progress), status badge per row, sticky toolbar. Overview Automatic tagging card: problems first, 30 at a time + Show more, page lists load only when a website is opened.
- 30 Dec (later): Landing pages check every 6 hours by itself (owner: "har 6 hr pe new report"): startAutoScans in landingTags.ts (30-min tick, starts when the newest check is 6 h old, so restarts never skip or double it), all pages and dates; the 7-day "never touched" gap removed from the check (it only reads; it hid tagged / re-uploaded pages), Tag Manager container read in the check too (gtmSends), old check pages cleaned after 7 days (newest 3 kept). Help text on Overview / Setup now describes Apply automatically.
- 30 Dec (later): Appeals → one-click "Fix landing pages" (owner: system fixes what it can, team only copies the appeal text): agentic/appealFix.ts (fixPage pure + unit-tested; reads the account's ad URLs, finds the pages in the buckets, safe write like the conversion tag: backup, generation check, read back, live check; Undo puts the backup back; keeper every 2 h while the appeal is open). Fixes: "official website" only when the site calls itself official (titles / "this is / our / welcome to"; never in denials like "not an official website" or about the builder's site), disclaimer when missing, Privacy Policy link when the page exists, RERA number copied only from the same project (page builder projectRERANumber read; agent numbers never used). Needs a person: RERA / channel-partner RERA "Coming Soon", no privacy page, "guaranteed returns" type promises, unclear "official" sentences, websites outside the buckets, anything in the suspended account. After fixing, the report + appeal text are written again (prompt gets FIXES MADE). Wide test (reads only): 509 websites / 971 pages of suspended accounts, page structure unchanged on all, second run changes nothing. Table appeal_fix_pages, account_appeals.fix (schema). Appeal timing: no new appeal while one is waiting for Google; "I sent the appeal" locked 7 days after the last one was sent (date shown in the list and the dialog).
- 30 Dec (later): Team doc "Youtube Ads final" (YT6): Video views sheet rewritten in the doc's order (Auction → Video views; Campaign total with "Ends in 2 weeks", total = day budget × 14 unless given; 2 related videos read from the ad video's own channel via YouTube oEmbed + the channel's Videos/Shorts tabs; audience + custom search terms named as the campaign; display paths; one long headline / description / business name; logo; sitelinks). Panel build: google_create_demandgen_campaign takes endDate / durationDays (end_date_time), google_video sets 14 days; google_create_demandgen_video_ad takes displayPaths (breadcrumb1/2, retried without them if refused); audience named as the campaign. Age / gender / devices / OS / 63 models already matched the doc (TGT1). Team settings yt.days, yt.related, yt.paths. Tested on dummy 7104880929: campaign PAUSED, end date read back 2027-01-13 23:59:59, video ad read back breadcrumb1 contact-us / breadcrumb2 enquire-now, CTA CONTACT_US; test campaign removed. Sheet test: related videos found from the Digital Rubix channel.
- 31 Dec: Creatives get an eye (CV5). agentic/creativeEye.ts + claudeLook (claudeCode.ts: pictures sent in the message via --input-format stream-json, no tools / files / connector, on the owner's Claude plan; 3 s for one picture). Engine: eye on the found photos (non-project pictures out, weak ones only when not enough good ones, focus point used for the crop), per-size photo by shape fit, review of all creatives, one redo round with the fix + second look, weak ones left out, final order by the eye's score; notes say what the eye did. creatives.ts: light-first looks (new Pearl), dark only for dark photos (DARK_PHOTO 0.3), warm-gold check on the logo colour (Omaxe blue #1b65ac had made blue-gold titles), RenderOpts look / focus / side. CREATIVE_DESIGN bumped (old jobs not reused); the build waits 10 min for creatives. Test on The Lincoln (panel only, nothing sent to Google): 70 s, all light, 7 redrawn, 3 weak left out (wall crop, pixelated aerial, hazy lawn). The live paused campaign was not changed.
- 31 Dec: Campaigns → Settings → AI keys → "How campaigns are made" (agentic/buildMode.ts, platform_settings factory.build_mode, GET/PUT /api/agentic/build-mode, admin only): Queue = one campaign at a time across every workspace (queue.claim only takes the current run's jobs: the run being worked first, else the oldest queued; needs-input / review runs do not hold the line; go-live / optimise of other runs go on; autoBrain starts one agent at a time) or Parallel (campaigns at once per person's own Claude plan, 1-10). API keys: By priority (failover) or Round robin (each AI step starts on the next key; busy keys skipped), engine gateway + chat keys. Claude plan tokens are NOT rotated (same decision as 17-18 Dec: a plan is for its holder's own use); more speed = more API keys or each member's own Claude.
- 31 Dec: Chat list: chats whose last reply ends with a question (same rule as the chat page) or with a campaign in needs-input are highlighted (amber, question line under the title) and listed first, newest question first; "N chats are waiting for your answer" above the list (GET /assistant/sessions adds ask / askAt).
- 31 Dec: YouTube (YT7). Owner: dr_youtube_02 (hand-made Video, Target CPV) right, dr_youtube_03 (panel Demand Gen) wrong. Tested on API v26: Video campaign create refused (MUTATE_NOT_ALLOWED with Target CPV / CPM / manual CPV), and on dr_youtube_02 validate-only edits: rename, end date, location, ad group, keyword, placement refused, age OPERATION_NOT_PERMITTED, only the budget allowed. Google Ads Editor can import Video campaigns but "Video views" support is not documented clearly and cannot be tested from the server: not used. google_video playbook now: upload_logo → custom_segment (google_create_demandgen_audience segmentOnly: custom segment only, named as the campaign) → video_views_plan; process.handMade makes the build stop at review with a plain note (no post-build check of a campaign that does not exist). New read-only tool google_check_video_campaign (rules from the active google_video playbook; age / gender from ad group criteria or from the audience dimensions). Check on dr_youtube_02: type, Target CPV, total, 14 days, names, keywords, segment, location, ad right; age (all ages + Unknown), gender (+ Unknown) and devices (all 4) not as the doc. Dummy test: logo + segment + sheet OK, test segment removed.
- 2 Jan 2027: Google Ads 429 fix. Logs: 1,244 Google 429s (quotaError RESOURCE_EXHAUSTED "Too many requests"), all reads (searchStream), 19 accounts, 4 manager accounts, in bursts (634 in one hour on 24 Dec; 29-30 Dec). Cause: every job / screen called Google at once, retries after 1 s and 2 s. New lib/googleGate.ts: every Google Ads API call (callGoogleApi, accountHealth, appeals, landingTags, oauth account list) goes through one gate: max new calls a second, max open at once, max open per ad account, whole-panel pause on 429 (Google's "Retry in N s", else 5/10/20/40/60 s) and retry (a 429 is refused before anything is done, so writes are safe to retry); no waiting when Google asks more than 5 min (daily limit: clear message). Same read within 30 s answered once (in-flight dedupe too); any write to an account clears its saved reads. Settings: Campaigns → Settings → Google Ads connection (platform_settings google.rate, admin) with live numbers (calls, 429 in 24 h, retried OK, failed, paused now). Not built: switching between several developer tokens (Google allows one per company). Tests: 40 reads at once on dummy 7104880929 → 40 OK, 0 429, 10 s; fake 429 twice → 3rd try OK after the asked 2 s pauses; fake daily limit → fails at once with the daily message.
- 2 Jan 2027: Appeals know the account (owner request: "what I say may not be true, should tally with the account"; company account vs client account). Proof now also reads billing (payments profile name + id, billing status), users with access (role, added when, by whom), linked manager accounts, disapproved keywords, and other suspended accounts with the same payments profile (hourly facts now store pay_profile_id/name). Advertiser verification is not readable through the API (tested: 404), so it is never guessed. Whose name: decideOwner() compares the payments profile name with Our company details (new table appeal_company, admin edits in Appeals → Our company details; empty until filled, nothing hard-coded); team can choose Find out / Our company / The client; a choice that does not match the payments profile gets a warning. The report adds a tally: every point of Google's reason and of "What you want to tell Google" = account shows it / account says no / not shown, with proof ids (code turns a verdict without real proof into "not shown"); contradicted points never go into the draft. Draft written in our company's name or in the client's payments profile name, documents in that exact name. "Prepare again" with a new choice / new points. Tests (read only, test rows deleted): 739-236-9164 (payments profile Fourways Consultants): claim "none of our ads was ever disapproved" → account says no (3 disapproved call assets, 5 ads limited); auto without company details → not decided + [advertiser name]; client mode → draft and documents in the name Fourways Consultants.
- 2 Jan 2027: Our company details filled from real data only: payments profiles of the 27 accounts the panel uses (11 = "DIGITAL RUBIX" / "Digital Rubix"; 5 = "MORES TECHNO PRIVATE LIMITED", not known if ours: asked the owner) + digitalrubix.co.in (Noida, +91-9871633838). GST, registered address and documents left empty (not on the site: an admin fills them). Accounts in another name = client.
- 2 Jan 2027: Appeals ask before writing (owner: "take inputs before making the appeal"). Prepare appeal = 2 steps: paste Google's reason → the panel reads the payments profile (who pays: our company / client) and shows the questions for that reason (common: builder/project, RERA; circumventing: other accounts, earlier suspension, pages changed; misrepresentation / unacceptable: authorisation letter, identity on page, prices backed; payment: unpaid, card name, chargeback; verification: status copied from Google Ads (not readable by software), documents match; compromised: unknown users, secured) + documents to tick (in the client's exact name for client accounts). Answers stored (account_appeals.answers), become proof items marked "team's word" and are checked in the tally; only ticked documents are called attached, the rest go to fixes. Prepare again can change the answers. Test 739-236-9164 (read only, row deleted): test RERA number not on any page → not shown, blank in the draft; ticked letter = attached, GST/RERA docs = not ready.
