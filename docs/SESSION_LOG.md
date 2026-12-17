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
- Hosting: Replit **Reserved VM** (Autoscale sleeps and would stop workers).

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

## Open items / next steps
1. `pnpm install && pnpm typecheck` — fix any real type errors (previous checks ran without dependencies).
2. Deploy on Replit Reserved VM per `docs/DEPLOY.md`; set secrets; Google Cloud + Meta app redirect URIs.
3. Collect account IDs (guides in the chat; summary: Google customer/MCC IDs, Cloud project + OAuth client;
   Meta business ID, act_ IDs, Page/IG IDs, Pixel IDs, lead form IDs, app ID).
4. Add the claude.ai custom connector (`<PUBLIC_URL>/mcp/sse`), run first paused test builds, fix what live APIs reject.
5. Answer: which states are the projects RERA-registered in.
6. Later: PMax image linking, Demand Gen video ads, replace legacy YouTube tool.
