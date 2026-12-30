import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { ccIdentity, runBrainWork } from "./chat/claudeCode.js";
import { giveUpTask } from "./llm/brain.js";
import { enqueue } from "./queue.js";
import type { Stage } from "./types.js";
import { emailPerson } from "./emailAlerts.js";
import { panelUrl } from "../lib/mailer.js";
import { getBuildMode } from "./buildMode.js";
import { currentQueueRun } from "./queue.js";

/**
 * Auto brain: when a campaign build waits for an AI step and there is no API key, the server starts Claude Code by
 * itself (no "Do it now" click). Each campaign runs on the Claude plan of the PERSON who asked for it in the chat
 * (a member's own linked Claude), else the workspace owner's. One agent per campaign run, up to
 * AGENTIC_AUTO_BRAIN_PARALLEL (default 3) at the same time per Claude account, so bulk builds move side by side
 * and two people never share one plan's limit.
 *
 * Same safety as "Do it now": the agent only has the two brain tools (read a task, submit JSON), every answer is
 * validated by code, and nothing can touch an ad account or switch anything on. Weekly optimiser / learner tasks
 * are left for the manual button, so they never use up the plan unasked.
 * Claude Code is the default brain: AI steps go to it even when API keys are saved (gateway asks claudeBrainReady).
 * The keys are the fallback: when the Claude plan hits its limit or its login stops working, the waiting steps are
 * handed back to the queue and run on the keys (Campaigns → Settings → AI keys), so builds never stall.
 * Switch off with AGENTIC_AUTO_BRAIN=off.
 */
const ENABLED = (process.env.AGENTIC_AUTO_BRAIN ?? "on") !== "off";
const PARALLEL = Math.max(1, Number(process.env.AGENTIC_AUTO_BRAIN_PARALLEL ?? 3));
const BACKOFF_MS = 15 * 60_000;

/** Agents in a row that finished a campaign step without submitting anything: after EMPTY_LIMIT the step stops. */
const EMPTY_LIMIT = 2;
const empty = new Map<string, number>();
const active = new Map<string, Set<string>>();        // Claude account (person) → run ids with an agent working
const pausedUntil = new Map<string, { until: number; reason: string }>();
let timer: NodeJS.Timeout | null = null;
let ticking = false;

/**
 * Can Claude Code take this workspace's AI steps right now? (enabled, a Claude plan for the owner, not paused by a limit.)
 * Used by the gateway: yes → the step goes to Claude Code even when API keys exist; no → the keys answer.
 */
export async function claudeBrainReady(ownerId: string): Promise<boolean> {
  if (!ENABLED) return false;
  const p = pausedUntil.get(ownerId);
  if (p && p.until > Date.now()) return false;
  const { rows } = await pool.query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [ownerId]);
  if (!rows[0]) return false;
  return !!(await ccIdentity({ actorId: ownerId, email: rows[0].email }).catch(() => null));
}

/** Claude Code cannot take these steps (limit / login): give them back to the queue so the API keys run them. */
async function handBackToKeys(ownerId: string, runId: string, stage: string, reason: string): Promise<boolean> {
  const { poolSize } = await import("./llm/gateway.js");
  // Only when a key exists, and only for a step Claude Code really cannot take now (else it would park again: loop).
  if ((await poolSize(ownerId)) === 0 || (await claudeBrainReady(ownerId))) return false;
  const { rowCount } = await pool.query(`UPDATE brain_tasks SET status = 'discarded', updated_at = NOW() WHERE run_id = $1 AND status IN ('pending','rejected')`, [runId]);
  if (!rowCount) return false;
  await pool.query(`UPDATE agent_runs SET status = 'running', updated_at = NOW() WHERE id = $1 AND status = 'awaiting_brain'`, [runId]);
  await enqueue({ runId, stage: stage as Stage });
  await pool.query(`INSERT INTO agent_run_events (run_id, stage, type, message) SELECT id, stage, 'info', $2 FROM agent_runs WHERE id = $1`,
    [runId, `Claude Code is not available right now (${reason.slice(0, 120)}): this step runs on the saved AI key instead`]).catch(() => {});
  return true;
}

let perPlan = PARALLEL;
export function autoBrainStatus(personId: string) {
  const p = pausedUntil.get(personId);
  return { enabled: ENABLED, parallel: perPlan, working: [...(active.get(personId) ?? [])], paused: p && p.until > Date.now() ? { until: new Date(p.until).toISOString(), reason: p.reason } : null };
}

/** Every campaign run an agent is working on right now (any person's plan). */
export function autoBrainRuns(): Set<string> {
  return new Set([...active.values()].flatMap((x) => [...x]));
}

/** Called when a step parks for the AI, and every 20 s as a safety net. */
export function kickAutoBrain() {
  if (!ENABLED) return;
  setTimeout(() => void tick(), 500).unref?.();
}

export function startAutoBrain() {
  if (!ENABLED || timer) return;
  timer = setInterval(() => void tick(), 20_000);
  timer.unref?.();
  kickAutoBrain();
  logger.info({ parallel: PARALLEL }, "Auto brain started");
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    // Build steps only (strategy / campaign spec / change for a review); not the weekly optimiser or learner.
    // person = who started the campaign in the chat (chat_sessions.user_id); null = the workspace owner.
    const { rows } = await pool.query<{ user_id: string; run_id: string; stage: string; owner_email: string; person_id: string | null; person_email: string | null }>(
      `SELECT t.user_id, t.run_id, MAX(t.stage) AS stage, MIN(t.id) AS first, o.email AS owner_email, p.id AS person_id, p.email AS person_email
       FROM brain_tasks t JOIN agent_runs r ON r.id = t.run_id JOIN users o ON o.id = t.user_id
       LEFT JOIN chat_sessions s ON s.id = r.chat_session_id LEFT JOIN users p ON p.id = s.user_id AND p.id <> t.user_id
       WHERE t.status IN ('pending','rejected') AND t.run_id IS NOT NULL AND t.stage <> 'optimize' AND t.kind <> 'learner'
         AND r.kind <> 'optimize' AND r.status NOT IN ('discarded','rejected')
       GROUP BY t.user_id, t.run_id, o.email, p.id, p.email ORDER BY MIN(t.id) LIMIT 50`);
    const running = new Set([...active.values()].flatMap((x) => [...x]));
    // Settings → How campaigns are made: queue = one campaign at a time for the whole panel; parallel = up to perPlan
    // at once on each person's own plan.
    const bm = await getBuildMode();
    perPlan = bm.mode === "queue" ? 1 : bm.perPlan;
    const only = bm.mode === "queue" ? await currentQueueRun() : null;
    for (const r of rows) {
      if (running.has(r.run_id)) continue;
      if (bm.mode === "queue" && (running.size > 0 || (only && r.run_id !== only))) continue;
      // The member's own Claude first; the owner's plan only when the member has none linked.
      const choices = [
        ...(r.person_id && r.person_email ? [{ id: r.person_id, email: r.person_email }] : []),
        { id: r.user_id, email: r.owner_email },
      ];
      let started = false, busy = false, why = "";
      for (const who of choices) {
        const p = pausedUntil.get(who.id);
        if (p && p.until > Date.now()) { why = p.reason; continue; }
        const set = active.get(who.id) ?? new Set<string>();
        if (set.size >= perPlan) { busy = true; break; }   // this person's plan is busy: wait for it rather than use someone else's
        const cc = await ccIdentity({ actorId: who.id, email: who.email });
        if (!cc) { why = why || "no Claude plan linked"; continue; }   // try the next choice
        set.add(r.run_id); active.set(who.id, set); running.add(r.run_id);
        void work(who.id, r.run_id, cc, who.id !== r.user_id);
        started = true;
        break;
      }
      // Nobody's Claude can take it (limit / login): the saved API keys run it instead of waiting.
      if (!started && !busy) await handBackToKeys(r.user_id, r.run_id, r.stage, why || "no Claude plan").catch((e) => logger.warn({ err: e, runId: r.run_id }, "Hand back to keys failed"));
    }
  } catch (e) {
    logger.error({ err: e }, "Auto brain tick failed");
  } finally { ticking = false; }
}

async function work(personId: string, runId: string, cc: NonNullable<Awaited<ReturnType<typeof ccIdentity>>>, member: boolean) {
  const started = Date.now();
  await pool.query(`INSERT INTO agent_run_events (run_id, stage, type, message) SELECT id, stage, 'info', $2 FROM agent_runs WHERE id = $1`,
    [runId, `AI agent started on ${member ? "the team member's own Claude plan" : "the owner's Claude plan"} for this campaign (runs by itself, side by side with other campaigns)`]).catch(() => {});
  try {
    const r = await runBrainWork(cc, () => {}, { runId });
    logger.info({ runId, accepted: r.accepted, seconds: Math.round((Date.now() - started) / 1000) }, "Auto brain agent finished");
    // No answer at all, twice in a row: the step cannot be done as asked (e.g. no Google place found for the locations).
    // Stop it with the reasons so the person sees it at once, instead of starting a new agent every few seconds.
    const n = r.submitted > 0 ? 0 : (empty.get(runId) ?? 0) + 1;
    if (n) empty.set(runId, n); else empty.delete(runId);
    if (n >= EMPTY_LIMIT) {
      empty.delete(runId);
      const errors = await giveUpTask(runId);
      const msg = `The AI could not finish this step${errors.length ? `: ${errors.slice(0, 5).join("; ")}` : ""}. Fix the brief (for example the locations) and start it again.`;
      await pool.query(`UPDATE agent_runs SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1 AND status = 'awaiting_brain'`, [runId, msg.slice(0, 2000)]);
      await pool.query(`INSERT INTO agent_run_events (run_id, stage, type, message) SELECT id, stage, 'error', $2 FROM agent_runs WHERE id = $1`, [runId, msg.slice(0, 1000)]);
      logger.warn({ runId }, "Auto brain gave up on a step with no answer");
    }
  } catch (e) {
    const msg = (e as Error).message;
    // Plan limit or expired login: stop starting agents for a while instead of retrying every 20 s.
    if (/limit|expired|token|login/i.test(msg)) {
      const was = pausedUntil.get(personId);
      pausedUntil.set(personId, { until: Date.now() + BACKOFF_MS, reason: msg.slice(0, 200) });
      // Tell the person once per pause (not every 15 minutes while it stays paused).
      if (!was || was.until < Date.now() - BACKOFF_MS) void emailPerson(personId, "Automatic AI work paused", `${msg.slice(0, 300)} Campaign builds wait until it works again.`, `${panelUrl()}/factory`).catch(() => {});
    }
    await pool.query(`INSERT INTO agent_run_events (run_id, stage, type, message) SELECT id, stage, 'error', $2 FROM agent_runs WHERE id = $1`,
      [runId, `AI agent stopped: ${msg.slice(0, 300)}`]).catch(() => {});
    logger.warn({ runId, err: msg }, "Auto brain agent stopped");
  } finally {
    active.get(personId)?.delete(runId);
    kickAutoBrain();   // next waiting campaign, or the next step of this one
  }
}
