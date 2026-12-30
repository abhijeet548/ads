import { pool } from "@workspace/db";
import type { Stage } from "./types.js";
import { getBuildMode } from "./buildMode.js";

/**
 * Queue mode (Settings → How campaigns are made): the one campaign being made now, across every workspace. A run
 * already being worked (running / waiting for the AI) first, else the oldest queued one. Runs that wait for a person
 * (needs input, review) do not hold the queue.
 */
const CURRENT_RUN = `SELECT id FROM agent_runs WHERE status IN ('running','awaiting_brain','queued') AND kind <> 'optimize'
  ORDER BY (status = 'queued'), created_at, id LIMIT 1`;
export async function currentQueueRun(): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(CURRENT_RUN);
  return rows[0]?.id ?? null;
}

/**
 * Postgres job queue. Claiming uses FOR UPDATE SKIP LOCKED so any number of workers
 * in any number of processes can pull jobs without double-processing.
 * `group_key` (the ad account) caps concurrent jobs per account to protect API rate limits.
 */

export interface Job {
  id: number;
  run_id: string;
  stage: Stage;
  status: string;
  group_key: string | null;
  attempts: number;
  max_attempts: number;
  approval_id: number | null;
}

const ACCOUNT_CONCURRENCY = Number(process.env.AGENTIC_ACCOUNT_CONCURRENCY ?? 2);
const STALE_LOCK_MINUTES = Number(process.env.AGENTIC_STALE_LOCK_MINUTES ?? 15);

/** Stages that hit ad-platform APIs and therefore count against the per-account cap. */
const ACCOUNT_BOUND_STAGES = new Set<Stage>(["research", "build", "go_live", "optimize"]);

export async function enqueue(opts: {
  runId: string; stage: Stage; groupKey?: string | null; priority?: number;
  approvalId?: number | null; delayMs?: number; maxAttempts?: number;
}): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO agent_jobs (run_id, stage, group_key, priority, approval_id, run_after, max_attempts)
     VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' milliseconds')::interval, $7)
     RETURNING id`,
    [
      opts.runId, opts.stage,
      ACCOUNT_BOUND_STAGES.has(opts.stage) ? (opts.groupKey ?? null) : null,
      opts.priority ?? 100, opts.approvalId ?? null, String(opts.delayMs ?? 0), opts.maxAttempts ?? 3,
    ],
  );
  return rows[0].id as number;
}

/** Bulk enqueue for large batches (one round trip). */
export async function enqueueMany(items: { runId: string; stage: Stage; priority?: number }[]): Promise<void> {
  if (items.length === 0) return;
  const values: unknown[] = [];
  const tuples = items.map((it, i) => {
    values.push(it.runId, it.stage, it.priority ?? 100);
    return `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`;
  });
  await pool.query(`INSERT INTO agent_jobs (run_id, stage, priority) VALUES ${tuples.join(",")}`, values);
}

export async function claim(workerId: string): Promise<Job | null> {
  const queueMode = (await getBuildMode()).mode === "queue";
  const { rows } = await pool.query(
    `WITH next AS (
       SELECT j.id FROM agent_jobs j
       WHERE j.status = 'pending' AND j.run_after <= NOW()
         AND (j.group_key IS NULL OR (
           SELECT COUNT(*) FROM agent_jobs r WHERE r.status = 'running' AND r.group_key = j.group_key
         ) < $2)
         -- Queue mode: only the current campaign's steps (other work, e.g. go-live or optimise of live runs, goes on).
         AND (NOT $3::boolean OR j.run_id = (${CURRENT_RUN}) OR NOT EXISTS (
           SELECT 1 FROM agent_runs q WHERE q.id = j.run_id AND q.status IN ('running','awaiting_brain','queued') AND q.kind <> 'optimize'))
       ORDER BY j.priority, j.id
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE agent_jobs SET status = 'running', locked_by = $1, locked_at = NOW(),
       attempts = attempts + 1, updated_at = NOW()
     FROM next WHERE agent_jobs.id = next.id
     RETURNING agent_jobs.*`,
    [workerId, ACCOUNT_CONCURRENCY, queueMode],
  );
  return (rows[0] as Job) ?? null;
}

export async function complete(jobId: number): Promise<void> {
  await pool.query(`UPDATE agent_jobs SET status = 'done', updated_at = NOW() WHERE id = $1`, [jobId]);
}

/** Returns true if the job will be retried, false if it is permanently failed. */
export async function fail(job: Job, error: string, retryable = true): Promise<boolean> {
  const willRetry = retryable && job.attempts < job.max_attempts;
  const backoffMs = Math.min(15_000 * 2 ** (job.attempts - 1), 10 * 60_000);
  await pool.query(
    `UPDATE agent_jobs SET status = $2, last_error = $3, locked_by = NULL,
       run_after = NOW() + ($4 || ' milliseconds')::interval, updated_at = NOW()
     WHERE id = $1`,
    [job.id, willRetry ? "pending" : "failed", error.slice(0, 2000), String(backoffMs)],
  );
  return willRetry;
}

/** Release jobs whose worker died mid-way. */
export async function recoverStaleJobs(): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE agent_jobs SET status = 'pending', locked_by = NULL, updated_at = NOW()
     WHERE status = 'running' AND locked_at < NOW() - ($1 || ' minutes')::interval`,
    [String(STALE_LOCK_MINUTES)],
  );
  return rowCount ?? 0;
}

/**
 * Release jobs held by a worker process on this machine that no longer exists (the server was restarted mid-build).
 * Safe: the builder saves progress after every call, so the job resumes where it stopped. Jobs of live processes,
 * or of other machines, are left alone (those wait for the stale-lock timeout).
 */
export async function recoverOrphanedJobs(host: string): Promise<number> {
  const { rows } = await pool.query<{ id: number; locked_by: string }>(
    `SELECT id, locked_by FROM agent_jobs WHERE status = 'running' AND locked_by LIKE $1`, [`${host}:%`]);
  const dead = rows.filter((r) => {
    const pid = Number(/:(\d+)#/.exec(r.locked_by)?.[1]);
    if (!pid || pid === process.pid) return false;
    try { process.kill(pid, 0); return false; } catch (e) { return (e as NodeJS.ErrnoException).code === "ESRCH"; }
  }).map((r) => r.id);
  if (!dead.length) return 0;
  const { rowCount } = await pool.query(
    `UPDATE agent_jobs SET status = 'pending', locked_by = NULL, run_after = NOW(), updated_at = NOW() WHERE id = ANY($1) AND status = 'running'`, [dead]);
  return rowCount ?? 0;
}

export async function cancelRunJobs(runId: string): Promise<void> {
  await pool.query(`UPDATE agent_jobs SET status = 'failed', last_error = 'cancelled', updated_at = NOW()
    WHERE run_id = $1 AND status = 'pending'`, [runId]);
}

export async function queueStats(): Promise<Record<string, number>> {
  const { rows } = await pool.query(`SELECT status, COUNT(*)::int AS n FROM agent_jobs
    WHERE updated_at > NOW() - INTERVAL '1 day' OR status IN ('pending','running') GROUP BY status`);
  return Object.fromEntries(rows.map((r: any) => [r.status, r.n]));
}
