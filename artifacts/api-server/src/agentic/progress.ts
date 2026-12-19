import { pool } from "@workspace/db";

/**
 * Build progress for the panel: how far a campaign build is, roughly how long is left (from the median time of each
 * step in past builds), and how long finished builds took. Read-only; never changes a run.
 */
const ORDER = ["strategize", "research", "compose", "validate", "build"] as const;
const DEFAULT_SEC: Record<string, number> = { strategize: 60, research: 15, compose: 120, validate: 5, build: 240 };
export const STEP_LABEL: Record<string, string> = {
  strategize: "Planning the campaign", research: "Checking keywords and places", compose: "Writing the ads",
  validate: "Checking the team rules", build: "Creating it in the ad account (paused)", review: "Ready for your check",
};
const BUILT = new Set(["awaiting_review", "approved", "live", "applied"]);
const UNFINISHED = new Set(["queued", "running", "awaiting_brain", "needs_input"]);

let cache: { at: number; med: Record<string, number> } | null = null;
async function stepMedians(): Promise<Record<string, number>> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.med;
  const { rows } = await pool.query<{ stage: string; n: number; med: number }>(
    `WITH s AS (
       SELECT e.run_id, e.stage, MIN(e.created_at) AS t FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id
       WHERE r.kind = 'create' AND e.created_at > NOW() - INTERVAL '90 days' GROUP BY 1, 2)
     SELECT s.stage, COUNT(*)::int AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (nx.t - s.t)))::float AS med
     FROM s JOIN LATERAL (SELECT MIN(t) AS t FROM s s2 WHERE s2.run_id = s.run_id AND s2.t > s.t) nx ON nx.t IS NOT NULL
     GROUP BY 1`);
  const med = { ...DEFAULT_SEC };
  for (const r of rows) if (r.stage in med && r.n >= 3) med[r.stage] = Math.min(1800, Math.max(3, Math.round(r.med)));
  cache = { at: Date.now(), med };
  return med;
}

export interface RunProgress {
  percent: number;          // 0-100
  step: string;             // plain words
  etaSec: number | null;    // rough time left; null when waiting on a person
  elapsedSec: number;       // since it started
  builtSec: number | null;  // how long the build took (finished builds)
  waiting: "ai" | "input" | null;
}

export async function progressFor(runs: { id: string; status: string; stage: string; kind?: string; createdAt: Date | string }[]): Promise<Record<string, RunProgress>> {
  const out: Record<string, RunProgress> = {};
  const relevant = runs.filter((r) => (r.kind ?? "create") !== "import" && (UNFINISHED.has(r.status) || BUILT.has(r.status)));
  if (!relevant.length) return out;
  const med = await stepMedians();
  const ids = relevant.map((r) => r.id);
  const { rows } = await pool.query<{ run_id: string; stage: string; t: Date; last: Date }>(
    `SELECT run_id, stage, MIN(created_at) AS t, MAX(created_at) AS last FROM agent_run_events WHERE run_id = ANY($1) GROUP BY 1, 2`, [ids]);
  const starts = new Map<string, Record<string, number>>();
  const buildEnd = new Map<string, number>();
  for (const r of rows) {
    const m = starts.get(r.run_id) ?? {}; m[r.stage] = new Date(r.t).getTime(); starts.set(r.run_id, m);
    if (r.stage === "build" || r.stage === "review") buildEnd.set(r.run_id, Math.max(buildEnd.get(r.run_id) ?? 0, new Date(r.last).getTime()));
  }
  // Waiting on the AI (a brain task not done yet); "rejected" means it is fixing its work after our checks.
  const { rows: brain } = await pool.query<{ run_id: string; status: string; attempts: number }>(
    `SELECT DISTINCT ON (run_id) run_id, status, attempts FROM brain_tasks WHERE run_id = ANY($1) AND status IN ('pending','rejected','submitted') ORDER BY run_id, id DESC`, [ids]);
  const ai = new Map(brain.map((b) => [b.run_id, b]));
  const total = ORDER.reduce((a, s) => a + med[s], 0);
  const now = Date.now();
  for (const r of relevant) {
    const created = new Date(r.createdAt).getTime();
    const st = starts.get(r.id) ?? {};
    const elapsedSec = Math.max(0, Math.round((now - created) / 1000));
    if (BUILT.has(r.status)) {
      const end = st.review ?? buildEnd.get(r.id);
      out[r.id] = { percent: 100, step: STEP_LABEL.review, etaSec: 0, elapsedSec, builtSec: end ? Math.max(1, Math.round((end - created) / 1000)) : null, waiting: null };
      continue;
    }
    const i = Math.max(0, ORDER.indexOf(r.stage as (typeof ORDER)[number]));
    const before = ORDER.slice(0, i).reduce((a, s) => a + med[s], 0);
    const inStep = Math.max(0, (now - (st[ORDER[i]] ?? created)) / 1000);
    const doneSec = before + Math.min(inStep, med[ORDER[i]] * 0.9);
    const task = ai.get(r.id);
    const waiting = r.status === "needs_input" ? "input" : r.status === "awaiting_brain" || task ? "ai" : null;
    const fixing = task?.status === "rejected" ? ` (fixing after the rule check, try ${task.attempts + 1})` : "";
    out[r.id] = {
      percent: Math.min(97, Math.max(3, Math.round((doneSec / total) * 100))),
      step: (STEP_LABEL[ORDER[i]] ?? "Working") + fixing,
      etaSec: waiting ? null : Math.max(15, Math.round(total - doneSec)),
      elapsedSec, builtSec: null, waiting,
    };
  }
  return out;
}
