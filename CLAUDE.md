# Digital Rubix Ads — project guide

## Canonical repository
- **All work happens in `abhijeet548/ads`** (https://github.com/abhijeet548/ads).
- **Mirror:** `abhijeetpandeywork/ads` (private) gets a copy of every branch and tag via `scripts/mirror-sync.sh`
  (cron every 10 min, also after each deploy). After `git push origin`, run `bash scripts/mirror-sync.sh`.
  Its token lives only in `/root/.config/drx/mirror-token` (chmod 600). Never commit or print it.
- `anuj395/digital-rubix-ads` is the old source repo. Treat it as read-only history; do not commit or push there.

## Stack
pnpm monorepo (Node 22+, TypeScript):
- `artifacts/api-server` — Express 5 API + MCP server (`/mcp/sse`)
- `artifacts/adspirer` — React + Vite frontend
- `artifacts/mockup-sandbox` — UI mockup playground
- `lib/db` — Drizzle ORM schema (PostgreSQL)
- `lib/api-spec`, `lib/api-zod`, `lib/api-client-react` — OpenAPI spec, zod types, React Query client
- `scripts` — utility scripts

## Agentic Campaign Engine (core product direction)
- Goal: bulk, agent-driven Google + Meta campaign creation that follows trainer playbooks, never goes live without human review.
- Design + decisions: `docs/AGENTIC_ENGINE.md`. Full build history + open items: `docs/SESSION_LOG.md`. Approved trainer rules: `docs/TRAINER_RULES.md`. Code: `artifacts/api-server/src/agentic/`, API `routes/agentic.ts`, UI `artifacts/adspirer/src/pages/factory.tsx`.
- Invariants — do not break:
  - LLM only produces validated JSON specs; the deterministic Builder executes playbook steps. Never let an LLM call tools freely or invent IDs.
  - Everything is created PAUSED. Enable/activate tools are blocked by `toolBridge.ts` unless the job carries an approved `agent_approvals` row.
  - Trainer process lives in playbooks (versioned in DB); prefer changing playbooks over hardcoding behaviour.

## Local setup
1. `cp .env.example .env` and fill in values (`SESSION_SECRET`: `openssl rand -hex 32`; set `ADMIN_SEED_PASSWORD` to seed admin users).
2. Postgres 16 running with database `digital_rubix` (see `DATABASE_URL`).
3. `pnpm install`
4. `pnpm db:push` — create/update tables
5. `pnpm dev:api` (port 8080) and `pnpm dev:web`

## Checks
- `pnpm typecheck` before committing; `pnpm build` for a full build.

## Rules
- Use pnpm only (npm/yarn are blocked by `preinstall`).
- Never commit `.env` or real credentials; `.env.example` holds placeholders only.
- Ad-platform keys can also be set in the app under Administration → Keys & integrations.
- Internal tool, not SaaS: no public sign-up (ALLOW_SIGNUP=true reopens it), no plans/billing/payments, no usage limits (ENFORCE_PLAN_LIMITS=true restores them). The admin adds users (Team or Administration → Users).
- Tools and prompts stay in sync: every MCP tool (`server.tool("name", …)` in `artifacts/api-server/src/mcp/tools/`) needs at least one prompt in `artifacts/api-server/src/mcp/promptLibrary.ts` (₹ amounts, campaigns paused, switch-on done by the user). `pnpm typecheck` runs `scripts/check-tool-sync.mjs`, which fails on a tool without a prompt, a prompt for a removed tool, or any file naming a tool that does not exist. Pages show tool lists/counts from `GET /api/user/prompt-library`, never hard-coded.
