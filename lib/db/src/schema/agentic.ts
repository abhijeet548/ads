import {
  pgTable, serial, varchar, text, integer, boolean, json, timestamp, index, uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Agentic campaign engine tables. See docs/AGENTIC_ENGINE.md.
 * Statuses are plain varchar (validated in code) so new states don't need enum migrations.
 */

/** Trainer-defined process per campaign type. Versioned: edits create a new version row. */
export const agentPlaybooks = pgTable("agent_playbooks", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 80 }).notNull(),            // e.g. "google_search"
  version: integer("version").notNull().default(1),
  ownerUserId: varchar("owner_user_id", { length: 36 }),     // null = system default
  platform: varchar("platform", { length: 30 }).notNull(),  // google_ads | meta_ads
  campaignType: varchar("campaign_type", { length: 50 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  definition: json("definition").notNull(),                 // PlaybookDefinition
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("agent_playbooks_key_owner_version").on(t.key, t.ownerUserId, t.version),
]);

/** A bulk request: 1..N briefs submitted together. */
export const agentBatches = pgTable("agent_batches", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("running"),
  totalRuns: integer("total_runs").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [index("agent_batches_user_idx").on(t.userId)]);

/** One campaign being planned/built/reviewed. */
export const agentRuns = pgTable("agent_runs", {
  id: varchar("id", { length: 36 }).primaryKey(),
  batchId: varchar("batch_id", { length: 36 }),
  /** The panel chat this work was started from (Discard in the chat / on chat delete). */
  chatSessionId: varchar("chat_session_id", { length: 36 }),
  userId: varchar("user_id", { length: 36 }).notNull(),
  kind: varchar("kind", { length: 20 }).notNull().default("create"), // create | recreate | optimize
  platform: varchar("platform", { length: 30 }).notNull(),
  campaignType: varchar("campaign_type", { length: 50 }).notNull(),
  playbookId: integer("playbook_id").notNull(),
  adAccountId: varchar("ad_account_id", { length: 100 }),
  status: varchar("status", { length: 30 }).notNull().default("queued"),
  stage: varchar("stage", { length: 30 }).notNull().default("strategize"),
  brief: json("brief").notNull(),
  strategy: json("strategy"),
  research: json("research"),
  spec: json("spec"),
  validation: json("validation"),
  createdEntities: json("created_entities"),   // { campaignId, adGroupIds, ... } — for idempotency & rollback
  sourceCampaignId: varchar("source_campaign_id", { length: 100 }), // for recreate/optimize
  error: text("error"),
  reviewNotes: text("review_notes"),
  llmCostMicros: integer("llm_cost_micros").notNull().default(0),
  driftAt: timestamp("drift_at"),                 // last time an external change was detected in the ad platform
  drift: json("drift"),                           // what changed outside the engine
  syncedAt: timestamp("synced_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("agent_runs_user_status_idx").on(t.userId, t.status),
  index("agent_runs_batch_idx").on(t.batchId),
]);

/** Append-only audit log: agent outputs, tool calls, retries, approvals. */
export const agentRunEvents = pgTable("agent_run_events", {
  id: serial("id").primaryKey(),
  runId: varchar("run_id", { length: 36 }).notNull(),
  stage: varchar("stage", { length: 30 }).notNull(),
  type: varchar("type", { length: 30 }).notNull(), // agent_output | tool_call | validation | error | approval | info
  message: text("message").notNull(),
  data: json("data"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("agent_run_events_run_idx").on(t.runId)]);

/** Postgres-backed job queue. Claimed with FOR UPDATE SKIP LOCKED. */
export const agentJobs = pgTable("agent_jobs", {
  id: serial("id").primaryKey(),
  runId: varchar("run_id", { length: 36 }).notNull(),
  stage: varchar("stage", { length: 30 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"), // pending | running | done | failed
  groupKey: varchar("group_key", { length: 150 }),   // per-ad-account concurrency
  priority: integer("priority").notNull().default(100),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  runAfter: timestamp("run_after").defaultNow().notNull(),
  lockedBy: varchar("locked_by", { length: 100 }),
  lockedAt: timestamp("locked_at"),
  approvalId: integer("approval_id"),               // required for go_live jobs
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [index("agent_jobs_claim_idx").on(t.status, t.runAfter, t.priority)]);

/** Human review decisions. Nothing goes live without an approved row. */
export const agentApprovals = pgTable("agent_approvals", {
  id: serial("id").primaryKey(),
  runId: varchar("run_id", { length: 36 }).notNull(),
  action: varchar("action", { length: 30 }).notNull(), // go_live | apply_optimization | recreate
  decision: varchar("decision", { length: 20 }).notNull(), // approved | rejected | revise
  reviewerUserId: varchar("reviewer_user_id", { length: 36 }).notNull(),
  notes: text("notes"),
  payload: json("payload"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("agent_approvals_run_idx").on(t.runId)]);

/** LLM API key pool. Keys encrypted at rest (tokenCrypto). */
export const llmKeys = pgTable("llm_keys", {
  id: serial("id").primaryKey(),
  ownerUserId: varchar("owner_user_id", { length: 36 }), // null = shared/system
  provider: varchar("provider", { length: 20 }).notNull(), // anthropic | openai
  label: varchar("label", { length: 100 }).notNull(),
  encryptedKey: text("encrypted_key").notNull(),
  priority: integer("priority").notNull().default(100),    // lower = tried first
  isActive: boolean("is_active").notNull().default(true),
  cooldownUntil: timestamp("cooldown_until"),
  lastError: text("last_error"),
  requestsTotal: integer("requests_total").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Knowledge datasets used by the agents (policies, specs, copy patterns, keyword/audience libraries,
 * benchmarks, learnings). Learner + trainer propose; only `approved` rows reach agents.
 */
export const knowledgeItems = pgTable("knowledge_items", {
  id: serial("id").primaryKey(),
  ownerUserId: varchar("owner_user_id", { length: 36 }),       // null = global
  dataset: varchar("dataset", { length: 50 }).notNull(),
  scope: varchar("scope", { length: 80 }).notNull().default("all"), // all | google_ads | meta_ads | vertical:real_estate | ...
  title: varchar("title", { length: 200 }).notNull(),
  content: text("content").notNull(),
  data: json("data"),
  status: varchar("status", { length: 20 }).notNull().default("proposed"), // proposed | approved | rejected | retired
  source: varchar("source", { length: 300 }).notNull(),         // url | "learner" | "trainer" | "system"
  evidence: json("evidence"),
  proposedFor: varchar("proposed_for", { length: 10 }),         // ISO week, e.g. 2026-W51
  decidedBy: varchar("decided_by", { length: 36 }),
  decidedAt: timestamp("decided_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("knowledge_items_status_idx").on(t.status, t.dataset)]);

export type KnowledgeItem = typeof knowledgeItems.$inferSelect;
export type AgentPlaybook = typeof agentPlaybooks.$inferSelect;
export type AgentBatch = typeof agentBatches.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type AgentRunEvent = typeof agentRunEvents.$inferSelect;
export type AgentJob = typeof agentJobs.$inferSelect;
export type AgentApproval = typeof agentApprovals.$inferSelect;
export type LlmKey = typeof llmKeys.$inferSelect;

/** Claude-brain tasks parked for the claude.ai connector (created at startup by agentic/migrations.ts; declared here so
 *  `drizzle-kit push` knows the table and never proposes renaming or dropping it). */
export const brainTasks = pgTable("brain_tasks", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  runId: varchar("run_id", { length: 36 }),
  stage: varchar("stage", { length: 60 }).notNull(),
  kind: varchar("kind", { length: 30 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  system: text("system").notNull(),
  prompt: text("prompt").notNull(),
  outputGuide: text("output_guide").notNull(),
  result: json("result"),
  errors: json("errors"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [index("brain_tasks_open_idx").on(t.userId, t.status, t.id)]);
