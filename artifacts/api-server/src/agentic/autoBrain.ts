import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { ccIdentity, runBrainWork } from "./chat/claudeCode.js";
import { giveUpTask } from "./llm/brain.js";
import { emailPerson } from "./emailAlerts.js";
import { panelUrl } from "../lib/mailer.js";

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

export function autoBrainStatus(personId: string) {
  const p = pausedUntil.get(personId);
  return { enabled: ENABLED, parallel: PARALLEL, working: [...(active.get(personId) ?? [])], paused: p && p.until > Date.now() ? { until: new Date(p.until).toISOString(), reason: p.reason } : null };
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
    const { rows } = await pool.query<{ user_id: string; run_id: string; owner_email: string; person_id: string | null; person_email: string | null }>(
      `SELECT t.user_id, t.run_id, MIN(t.id) AS first, o.email AS owner_email, p.id AS person_id, p.email AS person_email
       FROM brain_tasks t JOIN agent_runs r ON r.id = t.run_id JOIN users o ON o.id = t.user_id
       LEFT JOIN chat_sessions s ON s.id = r.chat_session_id LEFT JOIN users p ON p.id = s.user_id AND p.id <> t.user_id
       WHERE t.status IN ('pending','rejected') AND t.run_id IS NOT NULL AND t.stage <> 'optimize' AND t.kind <> 'learner'
         AND r.kind <> 'optimize' AND r.status NOT IN ('discarded','rejected')
       GROUP BY t.user_id, t.run_id, o.email, p.id, p.email ORDER BY MIN(t.id) LIMIT 50`);
    const running = new Set([...active.values()].flatMap((x) => [...x]));
    for (const r of rows) {
      if (running.has(r.run_id)) continue;
      // The member's own Claude first; the owner's plan only when the member has none linked.
      const choices = [
        ...(r.person_id && r.person_email ? [{ id: r.person_id, email: r.person_email }] : []),
        { id: r.user_id, email: r.owner_email },
      ];
      for (const who of choices) {
        const p = pausedUntil.get(who.id);
        if (p && p.until > Date.now()) continue;
        const set = active.get(who.id) ?? new Set<string>();
        if (set.size >= PARALLEL) break;   // this person's plan is busy: wait for it rather than use someone else's
        const cc = await ccIdentity({ actorId: who.id, email: who.email });
        if (!cc) continue;   // no Claude linked: try the next choice, else the step waits for "Do it now" / an API key
        set.add(r.run_id); active.set(who.id, set); running.add(r.run_id);
        void work(who.id, r.run_id, cc, who.id !== r.user_id);
        break;
      }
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
