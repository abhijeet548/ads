# Agentic Campaign Engine

Goal: create Google Ads and Meta Ads campaigns at scale (1 or 1,000 per request) through a
multi-agent pipeline that **always follows the process defined by the trainer**, never
hallucinates IDs or settings, and **never goes live without human review**.

## Decisions (and why)

| # | Decision | Why |
|---|----------|-----|
| 1 | Build inside the existing monorepo, reusing the ~130 Google/Meta tool handlers in-process via a **tool bridge** | They already handle OAuth, token decryption, MCC login-customer-id, retries and API-version quirks. Rewriting them would cost weeks and reintroduce bugs. |
| 2 | **Many specialist agents, one LLM gateway** ("one brain service, many workers") | Specialists (Strategist, Copywriter, Optimizer) get small focused prompts → better output, less hallucination. A single gateway gives one place for keys, failover, cost tracking and validation. |
| 3 | **LLM plans, code executes.** The LLM only produces a structured *campaign spec* (JSON). A deterministic **Builder** turns the spec into tool calls following the playbook. | The LLM never invents tool calls or IDs. Every ID comes from a real API response. This is the main anti-hallucination guarantee and what makes 1,000 runs reliable. |
| 4 | Every LLM output is **schema-validated (zod) + rule-validated** (char limits, counts, banned words, URL checks). On failure, errors are fed back for up to 3 self-repair attempts; then the run fails loudly. | Bad output is caught before it reaches an ad account. |
| 5 | Research is **grounded**: keyword ideas come from Google Keyword Planner, interests from Meta targeting search, geo IDs from the geo-target API. The LLM may only *choose from* these. | Prevents invented keywords volumes, interest IDs, location IDs. |
| 6 | **Playbooks = the trainer's process.** Versioned, editable definitions per campaign type: required brief fields, rules injected into agents, validation rules, ordered build steps, review gate. | "Follow the process I declare as trainer." Changing a playbook changes behaviour for all future runs without code changes. |
| 7 | **Postgres job queue** (`FOR UPDATE SKIP LOCKED`), N concurrent workers per process, any number of processes, plus a **per-ad-account concurrency cap** | No new infrastructure (Redis not needed), horizontally scalable, protects ad accounts from API rate limits. |
| 8 | **Everything is created PAUSED.** A run ends in `awaiting_review`. Going live, recreating, or applying an optimization requires an approval record from a human. The bridge physically blocks enable/activate tools unless the job carries an approved approval. | Matches the requirement: autonomous build, human review before anything spends money. |
| 9 | **LLM key pool** with priority + automatic failover across keys and providers (Anthropic, OpenAI). Keys stored encrypted; rate-limited keys cool down automatically. Default: Claude (`claude-sonnet-5-5` for bulk work, `claude-opus-5-5` for strategy). | "If an account hits its limit I can give another key." Add keys in the UI; no restart. |
| 10 | Full audit trail: every agent output, tool call (args + result), retry and approval is stored per run. | Paper trail, debugging, and rollback (created entity IDs are recorded). |

## Pipeline (per campaign run)

```
brief ─► STRATEGIZE ─► RESEARCH ─► COMPOSE ─► VALIDATE ─► BUILD (paused) ─► AWAITING_REVIEW
            (LLM)      (tools,      (LLM,      (code,       (code, tools)        │ human
                        grounded)    spec)      repair loop)                     ▼
                                                                   approve ─► GO_LIVE ─► LIVE ─► OPTIMIZE (scheduled)
                                                                   reject  ─► REJECTED              │ proposals
                                                                   revise  ─► COMPOSE (with notes)  ▼ human review
```

Each stage is a queue job, so stages of different runs interleave across workers and a
crash only retries the current stage. Build steps are idempotent: created IDs are saved
after each step, and a retried step reuses them.

## Scale

* `POST /api/agentic/batches` accepts up to 5,000 briefs (JSON or CSV upload).
* One batch → N runs → jobs. Throughput = workers × processes, bounded by:
  * `AGENTIC_WORKER_CONCURRENCY` (default 8 per process)
  * `AGENTIC_ACCOUNT_CONCURRENCY` (default 2 concurrent builds per ad account)
  * LLM key pool size (more keys = more parallel LLM calls)
* Run extra worker processes with `pnpm --filter @workspace/api-server run worker`.

## Campaign types (playbooks shipped by default)

Google: Search, Performance Max, Display, Demand Gen, YouTube (Video), Shopping, App.
Meta: Leads (instant form), Traffic, Sales/Conversions, Awareness, Engagement, App Promotion.

Fully automated build steps ship first for **Google Search, Google PMax, Meta Leads, Meta
Traffic, Meta Sales**. Other types have playbooks and spec generation; their build steps
use the existing creation tools and are marked `beta` until verified on a live account.

## Code map

```
artifacts/api-server/src/agentic/
  types.ts            shared types (brief, spec, playbook, run states)
  toolBridge.ts       call existing MCP tool handlers in-process, with go-live guard
  llm/gateway.ts      multi-provider, multi-key LLM client + JSON validation/repair
  queue.ts            Postgres job queue (enqueue/claim/complete/fail/retry)
  worker.ts           worker pool + standalone worker entrypoint
  playbooks/          default playbooks + template resolver
  agents/             strategist, researcher, copywriter, validator, builder, optimizer
  pipeline.ts         stage state machine
artifacts/api-server/src/routes/agentic.ts   REST API
lib/db/src/schema/agentic.ts                 tables
artifacts/adspirer/src/pages/factory.tsx     Campaign Factory UI (batches, runs, review, playbooks, keys)
```

## Setup

1. Add at least one LLM key: env `ANTHROPIC_API_KEY` (comma-separate several keys) or in the UI
   under Campaign Factory → AI Keys.
2. Connect Google Ads / Meta in Connected Accounts.
3. `pnpm db:push` (tables are also created automatically at startup).
4. Workers start inside the API server by default (`AGENTIC_WORKERS_IN_API=true`).

## Round 2 additions (Dec 2026)

| Module | File | What it does |
|---|---|---|
| Compliance layer | `agents/compliance.ts` | Google editorial (emoji, caps, punctuation, phone), claims/competitors, RERA number in every description/primary text, Meta HOUSING Special Ad Category + 18-65 age for US/CA/Europe audiences. Errors go back to the composer; policy notes go to the reviewer. |
| Knowledge datasets | `knowledge/` | 9 datasets (policies, format specs, copy patterns, keyword/audience libraries, benchmarks, learnings, API versions, reviewer feedback). Seeded approved; injected into strategist, composer and change agent. |
| Weekly learner | `knowledge/learner.ts` | Once per ISO week: turns validation failures, reviewer notes, applied optimizations, heal events and drift into **proposed** knowledge; watches Google API versions. Only approved items reach agents. |
| Input modes | `service.ts`, `agents/intake.ts` | Chat (intake agent drafts operations, user confirms), Form (per playbook), CSV/JSON with `operation` = create / edit / optimize / import. One service path for all. |
| Edit + optimize | `agents/change.ts` | Whitelisted change proposals (edit = human instruction, optimize = data). IDs must exist in the campaign; text goes through compliance; args re-parsed so no status smuggling; never gets go-live permission. |
| Sync / drift | `sync.ts` | Daily read of live structure/status/budget (no metrics). Changes made in Google Ads / Ads Manager are recorded as drift and shown; engine never overwrites them without approval. Also post-build verification. |
| Import | `service.ts` | Brings existing account campaigns under management (sync, edit, optimize). |
| Self-healing | `agents/healer.ts` | Only approved fixes: conversion bidding → Maximize Clicks, retired Meta interests → removed, rejected copy → rewrite (only if nothing created yet), expired login / missing assets → `needs_input`. Never loops, never duplicates. |
| Real-time | `GET /api/agentic/stream` | Server-Sent Events; UI refreshes on change instead of polling (API rate limit is 300 req / 15 min). |
| Demand Gen | `google_create_demandgen_ad_group`, `google_create_demandgen_image_ad` | Full build: campaign (Max Clicks default) → landscape/square/logo uploads → ad group with locations → multi-asset image ad. |
| Display | playbook + fixed RDA tool | Separate landscape and square images, square logo, final URL on the ad. |

Fixed existing bugs: Google API v20 (sunset) → v26 configurable; image upload sent invalid `LOGO` type and wrong MIME format; RDA reused landscape images as square; Meta always sent no Special Ad Category; Meta ad set budget description wrong (paise, not rupees); a template string in the Google OAuth route never interpolated.

Known gaps (closed 18 Dec 2026, see "Live test round" below): YouTube now builds via Demand Gen video; PMax attaches images/logo; live-tested on Google.

## Round 3 (17 Dec 2026)
- All 88 trainer rules approved → encoded in playbooks (rule IDs P/B/G/X/M/R/O in `playbooks/defaults.ts`) + B7 budget warnings.
- **Claude-subscription brain** (`llm/brain.ts`, `mcp/tools/factory.ts`): with no API key, AI steps park as brain tasks; Claude (custom connector) completes them via `factory_next_brain_tasks` / `factory_submit_brain_result`; server validates exactly as in API mode. Factory tool calls don't count toward the plan quota.
- Google developer token now optional (Google moved API access to Cloud projects in 2026).
- Deployment: `docs/DEPLOY.md` (Replit Reserved VM).

## Lessons from Adspirer (reviewed 17 Dec 2026)
Owner asked to study `github.com/amekala` (ads-mcp, MIT) and `github.com/Adspirer` (MIT skill/plugin packs for a hosted
MCP server; the server code is not public). Our frontend descends from that product. Compared rule by rule with ours;
nothing copied. Where they are stale (PMax search themes 25) our newer official limits stay (50).

Fixed now:
- **No blind retries of writes.** `utils/retry.ts`: `isRejectedBeforeWrite` (429 / rate-limit / Meta #4, #17, #32, #613,
  #800xx) is the only retry condition for create/update calls on Google (`isGoogleAdsRead` keeps search/suggest/generate*
  retryable), Meta, TikTok and LinkedIn. The builder no longer marks timeouts/5xx as retryable: the run stops with
  "outcome unknown: check the account before retrying" instead of re-sending a create (duplicate campaigns).
- **No silent account fallback.** Google playbooks now require `adAccountId` (v2 of all 7), like Meta. Tools still default
  to the active customer for ad-hoc chat use.
- Meta budget units checked: one conversion (builder ×100, zero-decimal currencies ×1), tool passes minor units to Graph. OK.

Built on 17 Dec 2026 (all 7 backlog items) — module `agentic/accountChecks.ts`, tested read-only on live accounts:
1. **Monthly spend** (daily × 30.4) on the review card; optional `monthlyBudget` in the brief/form/CSV.
2. **Go-live preflight** (`runPreflight`): account usable + currency, campaign exists and paused, build complete, budget vs
   monthly plan, tracking vs bidding, landing page reachable, Google final URLs on the brief's domain, ads not disapproved,
   Search sitelinks/callouts ≥ 4. Runs after every build (shown as a checklist with Re-check, `POST /runs/:id/preflight`) and
   again on fresh data at approval: any ❌ (or unknown account/campaign) **blocks the approval**. Adds checks only; the
   bridge's go-live guard is unchanged.
3. **Tracking check**: new read tool `google_get_tracking_health` (primary/enabled conversion actions, conversions in 30 days);
   Meta pixel last-fired. Added to research (`research.tracking`) so the composer applies B1/B2 with real numbers; preflight
   blocks tCPA/tROAS under 30 conv/month, conversion bidding with 0 conversions, PMax/Max Conv with no conversion action,
   Meta Sales whose pixel has not fired in 7 days.
4. **Asset reuse** (P10): new read tool `google_list_image_assets`; Meta `meta_list_images`. Missing images/logo are filled
   only from account images whose NAME matches the project (logos: "logo" + business name), because one account holds
   several projects. Nothing matched → run goes to `needs_input`. Submit no longer rejects briefs missing only images when an
   ad account is named.
5. **Post-build verification** (G14, `verifyBuild`): expected vs found ad groups, keywords, ads, sitelinks, callouts (Google
   Search) and ad sets/ads (Meta); PARTIAL builds are flagged in red at review.
6. **Learning-period guard**: the optimizer may not change the budget of an ad set/campaign changed by an applied proposal in
   the last 7 days; bidding-strategy changes stay outside the optimizer whitelist (human edits only).
7. **Currency from the account**: the strategize stage reads the account (Google `google_get_account_info`, Meta
   `meta_get_account_info`), sets `brief.currency`, and stops if the brief says another currency. It also stops on manager
   (MCC), suspended, cancelled, closed or unreachable accounts (P1/P8). The brief form no longer pre-fills INR.

Found while testing: **Google access tokens were never refreshed** in the Google tools (only GA4 did), so every Google tool
and the engine failed with 401 one hour after connecting. Fixed with `lib/googleToken.ts` (refresh 1 min before expiry,
uses `expires_in`, one shared refresh per user). LinkedIn/TikTok/Amazon/Microsoft tools have the same pattern; fix when
those platforms are connected.

## Panel Ads Assistant + teams (17 Dec 2026)
Two ways to work, both kept: **claude.ai + the Digitalrubix connector** (people with Claude) and the **panel Ads Assistant**
at `/chat` (anyone with a panel login, e.g. agency employees without Claude).
- ChatGPT-style: sessions (new / rename / delete, history kept), attachments: images (shown to the model and given a public
  `/uploads/…` URL usable as ad creatives), PDF, Excel (converted to CSV), CSV/text. Drag-drop and paste work.
- Brain: Claude API (`CHAT_MODEL`, default `claude-opus-5-5`, effort medium, server-side refusal fallback `"default"`), keys
  from the existing AI-keys pool (Factory → AI keys or `ANTHROPIC_API_KEY`). This is the one feature that needs an API key
  (billed per use); without one the chat says so.
- Code: `agentic/chat/assistant.ts` (manual tool loop), routes `routes/assistant.ts` (`/api/assistant`), UI `pages/chat.tsx`.
  Turns run in the background and the page polls (Cloudflare cuts requests at 100 s).
- Tools: `read_ads_data` (only READ tools: `isReadOnlyTool` in toolBridge, 57 of 136), `describe_ads_tool`, `factory_runs`,
  `draft_operations` (validated with the intake OpSchema + BriefSchema), server web search (max 5). **It cannot write to an ad
  account.** A draft shows a Submit button; Submit runs server-side from the saved draft, once, into the normal engine
  (PAUSED build → checklist → approval). Invariants unchanged.
- Beginner mode in the system prompt: one question at a time with a suggested answer, looks things up instead of asking,
  recommends platform/type, summary before drafting, plain-words results.
- **Teams** (`/team`, `lib/team.ts`): the owner adds employees (email + temporary password). Members work in the owner's
  workspace (owner's connected ad accounts, shared factory); chats stay private per person. Roles: member (create/change,
  chat) and reviewer (also approves go-live, playbooks, knowledge, AI keys). Approvals record the real person
  (`reviewerUserId` = actor). Admin checks use the person's own id, never the workspace's.
- Tables: `chat_sessions`, `chat_messages` (exact API messages replayed unchanged), `chat_files`; `users.team_owner_id`,
  `users.team_role`. Also created at startup (`agentic/migrations.ts`). `brain_tasks` is now declared in the Drizzle schema so
  `db:push` never proposes renaming or dropping it.
- Factory page: "how it works" strip, plain status names, opens on the Review queue when something waits, old Factory chat
  replaced by a link to the Assistant, approve buttons disabled for members.

### Review pass (17 Dec 2026, later)
- **Claude connector for teams**: `authenticateMcpRequest` maps a member's connector login to the owner's workspace (accounts,
  quota, skills). Members get only reading tools (all platforms) + the Factory path (`factory_*` except `factory_review` /
  `factory_decide_knowledge`) + safe utilities (129 tools; no direct writes, no enable, no approve). Owners/reviewers
  unchanged. Members on Claude can also process engine brain tasks (`factory_next_brain_tasks`) on their own subscription.
  Connector approvals are recorded under the real person (`auth.actorId`).
- **Login audit** (`login_events`, `lib/loginAudit.ts`): password sign-ins (success + failure with reason), Google/Facebook/
  LinkedIn sign-ins and Claude-connector authorizations, with real client IP (Cloudflare → nginx real_ip → trust proxy 1) and
  device. Owner sees self + team on /team ("Login activity").
- **Rate limits**: API limit per logged-in person (3000/15 min; an office shares one IP and the chat polls), 300/15 min per IP
  when logged out. Login attempts: 20/15 min per IP+email (typos never lock out colleagues) + 200/15 min per IP; reading the
  session is not counted. Before this, one busy chat could have locked out a whole office.
- **Engine brain**: `.env` `AGENTIC_BRAIN` switched from `claude` to `auto` (same as before without a key; with a key the engine
  stops waiting for claude.ai).
- **Members in the panel**: short menu (Start here, Prompts, Settings, Docs), land on /chat, owner-only pages redirect there.
- **Responsive**: chat list is a slide-over on phones, rename/delete visible on touch, auto-growing input, Enter = new line on
  touch devices, safe-area padding; Factory header/tabs wrap or scroll. Checked with headless Chromium at 390/820/1440 px: no
  horizontal overflow.
- Chat logic: only the newest draft in a chat can be submitted (older shows "Replaced"); Submit disabled when every brief is
  incomplete; chats over ~24 MB of replayed files ask for a new chat; plain-words run statuses in the prompt.

### Subscription-only mode (17 Dec 2026, owner decision: "use Claude subscription / MCP for chat and factory, not key")
- `.env` `AGENTIC_BRAIN=claude`: engine AI steps always park as brain tasks for Claude (claude.ai connector), even with a key. Panel chat (updated): switches on by itself when an API key is saved (PANEL_CHAT=off disables); before that
  never calls the API (`/api/assistant/status` → `apiChat:false`, send → 409) even if a key is saved. To allow API billing
  later, set `AGENTIC_BRAIN=auto` and restart.
- `/chat` without API chat = "Chat with Claude" guide: connector URL + steps, Claude Project instructions, ready prompts,
  "N AI steps waiting" banner, and the image uploader (team-shared list, delete own files).
- New connector tool `factory_list_uploads` (images uploaded in the panel, public URLs for briefs); connector instructions
  (18) beginner mode, (19) images, (20) team + keep processing brain tasks after submitting.
- Factory page: violet "waiting for Claude" banner when runs are awaiting_brain.

### Panel chat on Gemini (17 Dec 2026, owner: "chat in the panel; I have Claude Pro + several Gemini Pro accounts")
- Subscriptions (Claude Pro, Gemini Pro) cannot power a chat inside our site; only API keys can. Gemini API keys from
  Google AI Studio have a free tier, so the panel chat now runs on **Gemini first**, then Claude if all Gemini keys are
  busy (`CHAT_PROVIDER` auto | claude | gemini). `agentic/chat/gemini.ts`: same tools, rules, drafts and Submit flow;
  model = `GEMINI_MODEL` or the newest stable `gemini-X-flash` the key lists; keys rotate (429 → rest 65 s, daily
  quota → 4 h, invalid → 6 h); falls back to plain `parameters` schema if `parametersJsonSchema` is refused.
  History stays in Claude format (Gemini replies stored as text + a memo of tools/draft), so a chat can switch engines.
- New tool for both engines: `read_webpage` (`lib/safeFetch.ts`: public IPs only, each redirect checked, 2 MB, 10 s).
- Gemini keys are chat-only (`chatKeys()`); the engine still runs on the Claude subscription (`AGENTIC_BRAIN=claude`).
- AI keys page explains the three parts in plain words; Gemini is the default provider in the form.
- Owner's Claude key (no credit) set inactive; re-enable in AI keys after buying credit. `PANEL_CHAT=off` removed.
- Free tier: Google may use prompts to improve products; using several accounts only to multiply free quota may break
  Google's terms (owner informed).

### Panel chat on the owner's Claude Pro (17 Dec 2026, owner: "chat in the panel only; only I use it")
- Engine `agentic/chat/claudeCode.ts`: runs the official Claude Code CLI headless (`claude -p --output-format
  stream-json`) in `/opt/ads-assistant` with the server's Claude login (owner's Pro). Order for allowed users:
  Claude Code (Pro) → Gemini keys → Claude API key.
- **Owner-only**: `CHAT_CLAUDE_CODE=on` + `CHAT_CLAUDE_CODE_USERS=<panel emails>` (owner accounts only; public sign-ups
  and team members never get it — a personal subscription must not serve other people).
- Tools: connects straight to this server's MCP (`/opt/ads-assistant/.mcp-panel.json`, server `drx`,
  `--strict-mcp-config`, key `DRX_MCP_KEY` in `.env` = api_keys row "Panel chat (Claude Code)"). Allowed/denied tools
  come from `/opt/ads-assistant/.claude/settings.json` (read + factory tools allowed; enable tools, Bash, Edit, Write,
  reading /opt/ads and secrets denied) and are passed per call, so no trust prompt is needed.
- Child process gets a minimal env (PATH, HOME, LANG, DRX_MCP_KEY, MAX_MCP_OUTPUT_TOKENS) — no app secrets.
- Chat memory: `meta.ccSession` → `--resume`; if a session can't be resumed, a recap of the last messages is sent.
- Attachments are copied to `/opt/ads-assistant/files` (Excel → CSV). Pro usage limit → clear message, then Gemini.
- Verified 17 Dec: account list + follow-up question answered from the panel on Pro. Remote Control service removed.
- If the Claude login expires (`claude auth status`): run `claude` on the server, `/login`, no restart needed.

### Every user connects their OWN Claude plan (17 Dec 2026, SaaS)
- Owner's request was a shared pool of several Pro subscriptions for all panel users. Not built: a consumer
  subscription is for its holder only; pooling/rotating breaks Anthropic's terms whatever email Claude sees, and puts
  every linked account at risk of a ban. Built instead (works for any number of customers):
- **My Claude** (chat sidebar): the person runs `claude setup-token` on their computer and pastes the token. Stored
  encrypted in `claude_links` (per person), checked with one tiny request before saving, used ONLY for that person's
  chats. Disconnect any time.
- Engine per turn: own token → `CLAUDE_CODE_OAUTH_TOKEN`, own HOME (`/opt/ads-assistant/.homes/<id>`), own working
  folder (`/opt/ads-assistant/users/<id>`, files staged there; Claude may read only inside it, so customers never see
  each other's files; parent CLAUDE.md still applies), and a one-turn connector key created for THAT person (members
  get member tools, workspace = their owner's), deleted after the turn.
- `CHAT_CLAUDE_CODE_USERS` (server login) now empty: the server's Claude login is the maintainer's own and no longer
  answers panel users. Order per person: own Claude → Gemini keys → Claude API key.

### Claude Code primary for everyone + team key pool + voice typing (18 Dec 2026)
- With `CHAT_CLAUDE_CODE=on`, every turn goes `runTurnClaudeCodeFirst`: (1) the person's own Claude plan (My Claude),
  (2) the workspace's Claude API keys, also through Claude Code (`ANTHROPIC_API_KEY` per turn; keys rotate: no credit /
  invalid → rest 6 h, busy → 65 s; `CcKeyProblemError`), (3) Gemini keys. Clear message listing why each failed.
  API keys may be shared by a team (they are for products); personal subscription tokens are never shared.
- Chat errors moved to `agentic/chat/errors.ts` (engines import each other; avoids load-order crashes).
- Replies show "Claude Code (your Claude plan)", "Claude Code (team key)" or "Gemini (backup)".
- Sidebar box "Your chat runs on" (1/2/3 with status); AI keys page explains the order; Claude is the default provider.
- Voice typing: mic button next to attach (browser speech recognition, free, no key). EN (English/Hinglish in Roman
  letters) or हि (Hindi) toggle, remembered per browser. Hidden in browsers without support (Firefox).
- Removed the stale "Claude Code workspace (Pro)" links (Remote Control not used).

### Voice typing (18 Dec 2026, owner: "one setup only, best and free")
- One free setup: the browser's speech recognition (`adspirer/src/components/voice.tsx`), hi-IN so mixed Hindi/English
  speech is understood, written as Hinglish in Roman letters (Devanagari→Roman with schwa deletion, WhatsApp-style
  vowels, word list for common words and ad terms). Each pause = a sentence: "?" for question words (kya, kaise,
  kitna, what, how, is…), "." otherwise; spoken commands "question mark", "full stop", "comma", "nayi line".
- No key, no server call, no audio stored. Not available in Firefox (mic hidden). The AI-voice variant was removed.


## Live test round (18 Dec 2026)

End-to-end tests on real accounts (Google 710-488-0929 under MCC Neil; Meta "Backup Business - 104"), all PAUSED.
- Google Search, PMax, Demand Gen image, YouTube (Demand Gen video) and a revision ("revise") all build and pass
  the go-live preflight. Nothing was approved; test campaigns are named "TEST - …".
- Google API v26 fixes: campaign dates (`start_date_time`), non-shared budgets (`explicitlyShared: false`; PMax and
  Demand Gen reject shared), keyword planner seed oneof, ~12 GAQL queries, search themes / audience signal shapes,
  bid simulation, auction insights (allowlist only → own impression share fallback).
- PMax tool: text assets first, then budget + campaign + asset group + all links in one atomic `googleAds:mutate`.
- New `google_create_demandgen_video_ad`; `google_create_youtube_campaign` is retired (explains the Demand Gen route).
- Revisions: the build stage picks a free campaign name (`v2`, `v3`…) because Google rejects duplicate names.
- Meta: Factory targets the brief's cities/regions (research `metaLocations`, validator R1 check, compliance uses
  the cities' countries); `is_adset_budget_sharing_enabled=false` is now required on ad-set-budget campaigns;
  errors show Meta's detail and subcode. Lead forms need the `pages_manage_ads` permission (requested on connect).
- Token refresh for LinkedIn / Amazon / Microsoft (`lib/oauthRefresh.ts`); reconnect banner 14 days before a
  non-refreshable token (Meta) expires.
- Not live-tested: Meta builds (the connected Facebook profile is temporarily blocked by Meta, subcode 1404078),
  optimize runs (need live spend data).
