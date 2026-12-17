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
