import { progressFor } from "./progress.js";
import { pool } from "@workspace/db";
import { cancelRunJobs } from "./queue.js";

/**
 * Discard: campaign work that was started but is not built yet (no PAUSED campaign in the ad account).
 * Discarded work moves to Campaigns → Discarded (nothing is deleted) and can be restored from there.
 * Built work (ready to check, live, applied) is never touched.
 */
export const UNFINISHED = ["queued", "running", "awaiting_brain", "needs_input", "failed"] as const;

export async function linkRunsToChat(runIds: (string | undefined)[], sessionId: string): Promise<void> {
  const ids = runIds.filter((x): x is string => !!x);
  if (ids.length) await pool.query(`UPDATE agent_runs SET chat_session_id = $2 WHERE id = ANY($1) AND chat_session_id IS NULL`, [ids, sessionId]);
}

export async function unfinishedOfChat(userId: string, sessionId: string): Promise<{ id: string; name: string; status: string }[]> {
  const { rows } = await pool.query(
    `SELECT id, status, COALESCE(brief->>'campaignName', brief->>'projectName', brief->>'product', brief->>'businessName', 'Campaign') AS name
     FROM agent_runs WHERE user_id = $1 AND chat_session_id = $2 AND status = ANY($3) ORDER BY created_at`, [userId, sessionId, UNFINISHED]);
  return rows;
}

/** Discard the given runs if they are unfinished. Returns how many moved to Discarded. */
/** How many campaigns started from this chat are already built (they stay untouched when the chat goes). */
export async function builtOfChat(userId: string, sessionId: string): Promise<number> {
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM agent_runs WHERE user_id = $1 AND chat_session_id = $2 AND NOT (status = ANY($3)) AND status <> 'discarded'`, [userId, sessionId, UNFINISHED]);
  return rows[0]?.n ?? 0;
}

export async function discardRuns(userId: string, runIds: string[], reason: string): Promise<number> {
  if (!runIds.length) return 0;
  const { rows } = await pool.query<{ id: string }>(
    `UPDATE agent_runs SET status = 'discarded', error = $3, updated_at = NOW()
     WHERE user_id = $1 AND id = ANY($2) AND status = ANY($4) RETURNING id`, [userId, runIds, reason.slice(0, 300), UNFINISHED]);
  for (const r of rows) {
    await cancelRunJobs(r.id);
    await pool.query(`UPDATE brain_tasks SET status = 'discarded', updated_at = NOW() WHERE run_id = $1 AND status IN ('pending','rejected','submitted')`, [r.id]);
  }
  return rows.length;
}

export async function discardChatWork(userId: string, sessionId: string, reason: string): Promise<number> {
  const runs = await unfinishedOfChat(userId, sessionId);
  return discardRuns(userId, runs.map((r) => r.id), reason);
}

/** Every campaign started from this chat with its build progress (unfinished first, then the built ones of the last 7 days). */
export async function buildsOfChat(userId: string, sessionId: string) {
  const { rows } = await pool.query(
    `SELECT id, status, stage, kind, error, created_at AS "createdAt",
       COALESCE(spec->>'campaignName', brief->>'projectName', brief->>'product', brief->>'businessName', 'Campaign') AS name
     FROM agent_runs WHERE user_id = $1 AND chat_session_id = $2 AND status <> 'discarded'
       AND (status = ANY($3) OR updated_at > NOW() - INTERVAL '7 days') ORDER BY created_at DESC LIMIT 20`, [userId, sessionId, UNFINISHED]);
  const p = await progressFor(rows);
  return rows.map((r) => ({ id: r.id, name: r.name, status: r.status, progress: p[r.id] ?? null, ...(r.status === "needs_input" && r.error ? { reason: String(r.error).slice(0, 400) } : {}) }));
}
