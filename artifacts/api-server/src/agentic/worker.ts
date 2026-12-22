import { startPerfWatch } from "./perfWatch.js";
import { startAccountHealth } from "./accountHealth.js";
import { startEmailAlerts } from "./emailAlerts.js";
import { kickAutoBrain, startAutoBrain } from "./autoBrain.js";
import { hostname } from "os";
import { pool, db, agentRuns } from "@workspace/db";
import { eq } from "drizzle-orm";
import { claim, complete, fail, recoverOrphanedJobs, recoverStaleJobs, enqueue, type Job } from "./queue.js";
import { processJob, FatalRunError, accountGroupKey } from "./pipeline.js";
import { NoLlmKeyError } from "./llm/gateway.js";
import { BrainParkedError, BrainGaveUpError } from "./llm/brain.js";
import { ToolGuardError } from "./toolBridge.js";
import { BuildStepError } from "./agents/builder.js";
import { logEvent } from "./events.js";
import { logger } from "../lib/logger.js";
import { runWeeklyLearner } from "./knowledge/learner.js";

/**
 * Worker pool. Each slot loops: claim → process → complete/fail.
 * Run more slots with AGENTIC_WORKER_CONCURRENCY, more processes with `pnpm run worker`.
 */

const CONCURRENCY = Number(process.env.AGENTIC_WORKER_CONCURRENCY ?? 8);
const IDLE_MS = 1500;
const OPTIMIZE_EVERY_HOURS = Number(process.env.AGENTIC_OPTIMIZE_INTERVAL_HOURS ?? 24);
const SYNC_EVERY_HOURS = Number(process.env.AGENTIC_SYNC_INTERVAL_HOURS ?? 24);

let running = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function handle(job: Job) {
  try {
    await processJob(job);
    await complete(job.id);
  } catch (e) {
    if (e instanceof BrainParkedError) {
      // Not a failure: the step waits for Claude (subscription brain) to submit its result.
      await complete(job.id);
      // A live campaign's optimiser pass waiting for the AI stays "live" (it is not being built again).
      if (job.stage !== "optimize") await db.update(agentRuns).set({ status: "awaiting_brain", stage: job.stage, error: null, updatedAt: new Date() })
        .where(eq(agentRuns.id, job.run_id)).catch(() => {});
      await logEvent(job.run_id, job.stage, "info", `${e.message} (brain task #${e.taskId})`).catch(() => {});
      kickAutoBrain();
      return;
    }
    const err = e as Error;
    const retryable = !(err instanceof FatalRunError || err instanceof ToolGuardError || err instanceof BrainGaveUpError ||
      (err instanceof BuildStepError && !err.retryable) || err.name === "ZodError");
    // Out of AI keys: wait longer and don't burn attempts.
    if (err instanceof NoLlmKeyError) job.attempts = Math.max(0, job.attempts - 1);
    const willRetry = await fail(job, err.message, retryable);
    await logEvent(job.run_id, job.stage, "error",
      `${err.message}${willRetry ? ` — retrying (attempt ${job.attempts}/${job.max_attempts})` : ""}`).catch(() => {});
    if (!willRetry) {
      await db.update(agentRuns).set({ status: "failed", error: err.message.slice(0, 2000), updatedAt: new Date() })
        .where(eq(agentRuns.id, job.run_id)).catch(() => {});
    }
    logger.warn({ jobId: job.id, runId: job.run_id, stage: job.stage, willRetry, err: err.message }, "Agent job failed");
  }
}

async function slot(workerId: string) {
  while (running) {
    let job: Job | null = null;
    try {
      job = await claim(workerId);
    } catch (e) {
      logger.error({ err: e }, "Job claim failed");
      await sleep(5000);
      continue;
    }
    if (!job) { await sleep(IDLE_MS); continue; }
    await handle(job);
  }
}

/** Queue an optimize pass for live campaigns that haven't been reviewed recently. */
async function scheduleOptimizations() {
  const { rows } = await pool.query(
    `SELECT r.id, r.platform, r.ad_account_id, r.user_id FROM agent_runs r
     WHERE r.status = 'live' AND r.kind IN ('create','recreate','import')
       -- Only campaigns that are switched on in the ad platform: optimising a paused campaign gives nothing to learn from.
       AND upper(coalesce(r.created_entities->'__snapshot'->'state'->'campaign'->>'effective_status',
                          r.created_entities->'__snapshot'->'state'->'campaign'->>'status',
                          r.created_entities->>'liveStatus', 'ENABLED')) IN ('ENABLED','ACTIVE')
       AND r.updated_at < NOW() - ($1 || ' hours')::interval
       AND NOT EXISTS (SELECT 1 FROM agent_jobs j WHERE j.run_id = r.id AND j.stage = 'optimize' AND j.status IN ('pending','running'))
       AND NOT EXISTS (SELECT 1 FROM agent_runs c WHERE c.source_campaign_id = r.id AND c.kind = 'optimize' AND c.status = 'awaiting_review')
     LIMIT 200`,
    [String(OPTIMIZE_EVERY_HOURS)],
  );
  for (const r of rows) {
    await enqueue({
      runId: r.id, stage: "optimize", priority: 200,
      groupKey: accountGroupKey({ platform: r.platform, adAccountId: r.ad_account_id, userId: r.user_id }),
    });
  }
  if (rows.length) logger.info({ count: rows.length }, "Scheduled optimization passes");
}

/** Daily sync of every live or imported campaign so the engine sees changes made directly in ad panels. */
async function scheduleSync() {
  const { rows } = await pool.query(
    `SELECT r.id, r.platform, r.ad_account_id, r.user_id FROM agent_runs r
     WHERE r.status = 'live' AND (r.synced_at IS NULL OR r.synced_at < NOW() - ($1 || ' hours')::interval)
       AND NOT EXISTS (SELECT 1 FROM agent_jobs j WHERE j.run_id = r.id AND j.stage = 'sync' AND j.status IN ('pending','running'))
     LIMIT 500`,
    [String(SYNC_EVERY_HOURS)],
  );
  for (const r of rows) {
    await enqueue({
      runId: r.id, stage: "sync", priority: 300, maxAttempts: 2,
      groupKey: accountGroupKey({ platform: r.platform, adAccountId: r.ad_account_id, userId: r.user_id }),
    });
  }
}

/** Launch watch: every PAUSED build waiting for the user is checked often, so switching it on in Google/Meta shows up fast. */
async function scheduleLaunchWatch() {
  const { rows } = await pool.query(
    `SELECT r.id, r.platform, r.ad_account_id, r.user_id FROM agent_runs r
     WHERE r.status = 'awaiting_review' AND r.kind NOT IN ('edit','optimize')
       AND (r.synced_at IS NULL OR r.synced_at < NOW() - interval '14 minutes')
       AND NOT EXISTS (SELECT 1 FROM agent_jobs j WHERE j.run_id = r.id AND j.stage = 'sync' AND j.status IN ('pending','running'))
     LIMIT 500`,
  );
  for (const r of rows) {
    await enqueue({
      runId: r.id, stage: "sync", priority: 250, maxAttempts: 2,
      groupKey: accountGroupKey({ platform: r.platform, adAccountId: r.ad_account_id, userId: r.user_id }),
    });
  }
}

export function startWorkers(concurrency = CONCURRENCY) {
  if (running) return;
  running = true;
  const base = `${hostname()}:${process.pid}`;
  for (let i = 0; i < concurrency; i++) void slot(`${base}#${i}`);

  const maintenance = async () => {
    try {
      const o = await recoverOrphanedJobs(hostname());
      if (o) logger.warn({ n: o }, "Resumed agent jobs left by a restarted server");
      const n = await recoverStaleJobs();
      if (n) logger.warn({ n }, "Recovered stale agent jobs");
      await scheduleOptimizations();
      await scheduleSync();
      await scheduleLaunchWatch();
      await runWeeklyLearner();
    } catch (e) { logger.error({ err: e }, "Agent maintenance failed"); }
  };
  void maintenance();
  setInterval(maintenance, 5 * 60_000).unref();
  logger.info({ concurrency, worker: base }, "Agentic workers started");
  startAutoBrain();
  startEmailAlerts();
  startAccountHealth();
  startPerfWatch();
}

export function stopWorkers() { running = false; }
