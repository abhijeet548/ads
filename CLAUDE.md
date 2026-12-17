# Digital Rubix Ads — project guide

## Canonical repository
- **All work happens in `abhijeet548/ads`** (https://github.com/abhijeet548/ads).
- `anuj395/digital-rubix-ads` is the old source repo. Treat it as read-only history; do not commit or push there.

## Stack
pnpm monorepo (Node 22+, TypeScript):
- `artifacts/api-server` — Express 5 API + MCP server (`/mcp/sse`)
- `artifacts/adspirer` — React + Vite frontend
- `artifacts/mockup-sandbox` — UI mockup playground
- `lib/db` — Drizzle ORM schema (PostgreSQL)
- `lib/api-spec`, `lib/api-zod`, `lib/api-client-react` — OpenAPI spec, zod types, React Query client
- `scripts` — utility scripts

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
- Ad-platform and Stripe keys can also be set in the app under Admin → Integrations.
