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
  on 17 Dec 2026. Repo copy: `docs/TRAINER_RULES.md`. Open comment on the doc: which states the projects are
  RERA-registered in (decides where the QR-code rule applies) — still unanswered.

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

Still to do on the server (Claude Code there):
1. PostgreSQL 16 + DB `digital_rubix` / user `rubix` (password generated with openssl, stored only in `.env`).
2. `.env` from `.env.example`: `PUBLIC_URL=https://digitalrubix.co`,
   `ALLOWED_ORIGINS=https://digitalrubix.co,https://www.digitalrubix.co`, `SESSION_SECRET` (openssl rand -hex 32),
   `AGENTIC_BRAIN=claude`, `AGENTIC_WORKERS_IN_API=true` (single process is fine on 8 GB), `GOOGLE_ADS_API_VERSION=v26`.
   Owner types `ADMIN_EMAILS` / `ADMIN_SEED_PASSWORD` himself.
3. `pnpm install`, `pnpm typecheck` (first real run — fix errors, commit), `pnpm db:push`, build web + API,
   copy web `dist/public` into API `dist/public`, pm2 start + `pm2 save` + `pm2 startup`.
4. nginx reverse proxy → 127.0.0.1:8080 (`proxy_buffering off` for SSE and `/mcp/sse`, long read timeout),
   certbot for digitalrubix.co + www, ufw allow OpenSSH + Nginx Full.
5. Then owner: Cloudflare proxy back on (orange) + SSL/TLS mode **Full (strict)**.

## Owner preferences for working style
- Writes in Hinglish; wants autonomous "do needful" work with decisions taken and explained briefly.
- Hard rule: nothing that spends money goes live without his review (everything built PAUSED).
- Secrets (passwords, keys, tokens) are never pasted in chat — he types them on the server.
- Prefers step-by-step instructions with copy-paste commands and screenshots for checking.

## Open items / next steps
1. `pnpm install && pnpm typecheck` — fix any real type errors (previous checks ran without dependencies).
2. Finish the VPS deploy (section above); then Google Cloud OAuth client (redirect `https://digitalrubix.co/api/oauth/google/callback`)
   and Meta app (redirect `https://digitalrubix.co/api/oauth/meta/callback`); owner pastes their secrets in Admin → Integrations.
3. Collect account IDs (guides in the chat; summary: Google customer/MCC IDs, Cloud project + OAuth client;
   Meta business ID, act_ IDs, Page/IG IDs, Pixel IDs, lead form IDs, app ID).
4. Add the claude.ai custom connector (`https://digitalrubix.co/mcp/sse`), run first paused test builds, fix what live APIs reject.
5. Answer: which states are the projects RERA-registered in.
6. Later: PMax image linking, Demand Gen video ads, replace legacy YouTube tool.
