import type { ZodType, ZodTypeDef } from "zod";
import { pool } from "@workspace/db";

/**
 * "Claude brain" mode — runs the agents on the user's Claude subscription instead of an API key.
 *
 * When no API key is available (or AGENTIC_BRAIN=claude), an AI step does not call a model.
 * It parks a BRAIN TASK (system prompt + input + expected JSON shape). Claude, connected to
 * this server as a custom connector, fetches tasks with `factory_next_brain_tasks`, does the
 * thinking, and submits JSON with `factory_submit_brain_result`. The server then validates the
 * result with exactly the same schema + policy checks as API mode; failures go back to Claude
 * with the errors. Nothing Claude submits is trusted without validation.
 */

export class BrainParkedError extends Error {
  constructor(readonly taskId: number, message = "Waiting for Claude to complete a brain task") { super(message); }
}

/** The AI's answer kept failing the checks: the run stops with the reasons instead of looping (not retried). */
export class BrainGaveUpError extends Error {
  constructor(readonly taskId: number, readonly errors: string[]) {
    super(`The AI could not finish this step after ${MAX_REPAIRS} tries. What is wrong: ${errors.slice(0, 5).join("; ")}. Fix the brief (for example the locations) and start it again.`);
  }
}
/** Rejected answers allowed per step before the run stops (AGENTIC_BRAIN_MAX_REPAIRS, default 3). */
export const MAX_REPAIRS = Math.max(1, Number(process.env.AGENTIC_BRAIN_MAX_REPAIRS ?? 3));

export type BrainMode = "claude" | "api" | "auto";
export const BRAIN_MODE = (process.env.AGENTIC_BRAIN ?? "auto") as BrainMode;

export interface BrainKey { userId: string; runId: string | null; stage: string; kind: string }

interface TaskRow { id: number; status: string; result: unknown; errors: unknown }

/** Stop a step whose AI keeps answering nothing (auto brain). Discards its open task; returns the last errors. */
export async function giveUpTask(runId: string): Promise<string[]> {
  const { rows } = await pool.query<{ errors: string[] | null }>(
    `UPDATE brain_tasks SET status = 'discarded', updated_at = NOW() WHERE run_id = $1 AND status IN ('pending','rejected') RETURNING errors`, [runId]);
  return rows.flatMap((r) => r.errors ?? []);
}

/**
 * Resolve an AI step through a brain task. Returns validated data when Claude's submitted
 * result passes; otherwise (re)parks the task and throws BrainParkedError.
 */
export async function resolveViaBrain<T>(opts: BrainKey & {
  system: string; prompt: string; outputGuide: string; schema: ZodType<T, ZodTypeDef, unknown>; validate?: (v: T) => string[];
}): Promise<T> {
  const { rows } = await pool.query<TaskRow>(
    `SELECT id, status, result, errors FROM brain_tasks
     WHERE user_id = $1 AND run_id IS NOT DISTINCT FROM $2 AND stage = $3 AND status IN ('pending','submitted','rejected')
     ORDER BY id DESC LIMIT 1`, [opts.userId, opts.runId, opts.stage]);
  const open = rows[0];

  if (open?.status === "submitted") {
    let errors: string[] = [];
    let data: T | undefined;
    const parsed = opts.schema.safeParse(open.result);
    if (!parsed.success) errors = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    else { data = parsed.data as T; errors = opts.validate ? opts.validate(data) : []; }
    if (errors.length === 0 && data !== undefined) {
      await pool.query(`UPDATE brain_tasks SET status = 'consumed', updated_at = NOW() WHERE id = $1`, [open.id]);
      return data;
    }
    const up = await pool.query<{ attempts: number }>(`UPDATE brain_tasks SET status = 'rejected', errors = $2, attempts = attempts + 1, updated_at = NOW() WHERE id = $1 RETURNING attempts`,
      [open.id, JSON.stringify(errors.slice(0, 60))]);
    if ((up.rows[0]?.attempts ?? 0) >= MAX_REPAIRS) {
      await pool.query(`UPDATE brain_tasks SET status = 'discarded', updated_at = NOW() WHERE id = $1`, [open.id]);
      throw new BrainGaveUpError(open.id, errors);
    }
    throw new BrainParkedError(open.id, `Claude's result failed validation (${errors.length} issue(s)); sent back for repair`);
  }

  if (open) {
    await pool.query(`UPDATE brain_tasks SET system = $2, prompt = $3, output_guide = $4, updated_at = NOW() WHERE id = $1`,
      [open.id, opts.system, opts.prompt, opts.outputGuide]);
    throw new BrainParkedError(open.id);
  }
  const ins = await pool.query<{ id: number }>(
    `INSERT INTO brain_tasks (user_id, run_id, stage, kind, system, prompt, output_guide)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [opts.userId, opts.runId, opts.stage, opts.kind, opts.system, opts.prompt, opts.outputGuide]);
  throw new BrainParkedError(ins.rows[0].id);
}

export async function submitBrainResult(userId: string, taskId: number, result: unknown) {
  const { rowCount } = await pool.query(
    `UPDATE brain_tasks SET status = 'submitted', result = $3, updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status IN ('pending','rejected')`, [taskId, userId, JSON.stringify(result)]);
  return (rowCount ?? 0) > 0;
}

export async function getBrainTask(userId: string, taskId: number) {
  const { rows } = await pool.query(`SELECT * FROM brain_tasks WHERE id = $1 AND user_id = $2`, [taskId, userId]);
  return rows[0] ?? null;
}

export async function nextBrainTasks(userId: string, limit: number, allowed?: (run: { platform: string | null; adAccountId: string | null }) => boolean, runId?: string) {
  // With a team-access filter: only steps of campaigns the person may work on (learner tasks stay with the owner).
  const { rows } = await pool.query(
    `SELECT t.id, t.run_id, t.stage, t.kind, t.status, t.system, t.prompt, t.output_guide, t.errors, t.attempts, t.created_at,
            r.platform, r.ad_account_id
     FROM brain_tasks t LEFT JOIN agent_runs r ON r.id = t.run_id
     WHERE t.user_id = $1 AND t.status IN ('pending','rejected') AND ($3::text IS NULL OR t.run_id::text = $3 OR t.run_id::text LIKE $3 || '%')
     -- Fixes first, then campaign builds (strategy / research / ads), and only then optimiser and learner work,
     -- so a new campaign never waits behind a pile of weekly optimiser checks.
     ORDER BY (t.status = 'rejected') DESC, (t.stage = 'optimize' OR t.kind = 'learner' OR t.stage LIKE 'learn%') ASC, t.id ASC LIMIT $2`, [userId, allowed ? 500 : limit, runId ?? null]);
  if (!allowed) return rows;
  return rows.filter((r: any) => r.run_id && allowed({ platform: r.platform, adAccountId: r.ad_account_id })).slice(0, limit);
}

export async function countBrainTasks(userId: string): Promise<number> {
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM brain_tasks WHERE user_id = $1 AND status IN ('pending','rejected')`, [userId]);
  return rows[0].n;
}
