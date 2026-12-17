import { z } from "zod";
import { pool } from "@workspace/db";
import { generateJson } from "../llm/gateway.js";
import { DATASETS } from "./seed.js";
import { getSetting, isoWeek, proposeKnowledge, setSetting } from "./store.js";
import { GOOGLE_ADS_API_VERSION } from "../../mcp/tools/google.js";
import { logger } from "../../lib/logger.js";

/**
 * Weekly learner. Turns what happened in the last 7 days (validation failures, reviewer
 * notes, rejections, applied optimizations, heal events, drift) into PROPOSED knowledge.
 * Nothing it writes reaches the agents until a trainer approves it.
 * Also watches platform API versions so integrations don't silently break.
 */

export const ProposalSchema = z.object({
  proposals: z.array(z.object({
    dataset: z.enum(DATASETS.map((d) => d.key) as [string, ...string[]]),
    scope: z.string().max(80),
    title: z.string().min(3).max(200),
    content: z.string().min(10).max(1500),
    evidence: z.string().max(800),
  })).max(12),
});

async function signalsFor(userId: string) {
  const q = async (sql: string) => (await pool.query(sql, [userId])).rows;
  return {
    validationIssues: await q(`SELECT e.message, e.data FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id
      WHERE r.user_id = $1 AND e.type = 'validation' AND e.created_at > NOW() - INTERVAL '7 days' ORDER BY e.id DESC LIMIT 40`),
    reviewerNotes: await q(`SELECT a.decision, a.notes, r.campaign_type FROM agent_approvals a JOIN agent_runs r ON r.id = a.run_id
      WHERE r.user_id = $1 AND a.notes IS NOT NULL AND a.created_at > NOW() - INTERVAL '7 days' LIMIT 40`),
    appliedOptimizations: await q(`SELECT r.spec, r.campaign_type FROM agent_runs r WHERE r.user_id = $1 AND r.kind = 'optimize'
      AND r.status = 'applied' AND r.updated_at > NOW() - INTERVAL '7 days' LIMIT 20`),
    errors: await q(`SELECT e.message FROM agent_run_events e JOIN agent_runs r ON r.id = e.run_id
      WHERE r.user_id = $1 AND e.type IN ('error','heal') AND e.created_at > NOW() - INTERVAL '7 days' ORDER BY e.id DESC LIMIT 40`),
    drift: await q(`SELECT campaign_type, drift FROM agent_runs WHERE user_id = $1 AND drift_at > NOW() - INTERVAL '7 days' LIMIT 20`),
  };
}

async function learnForUser(userId: string, week: string) {
  const signals = await signalsFor(userId);
  const total = Object.values(signals).reduce((n, a) => n + a.length, 0);
  if (total === 0) return 0;
  const { data } = await generateJson({
    userId, tier: "strategy",
    system: `You are the knowledge engineer for an ad-campaign system. From last week's signals, propose at most 12 concise, reusable rules or facts that would make future campaigns better or prevent repeated mistakes.
Datasets: ${DATASETS.map((d) => `${d.key} (${d.purpose})`).join("; ")}.
Only propose what the evidence supports; cite the evidence. Prefer fixing repeated validation failures and honoring reviewer notes. Never propose anything that breaks Google/Meta policy or law.
Reply: { "proposals": [{ "dataset", "scope" ("all" | "google_ads" | "meta_ads" | "vertical:<name>"), "title", "content", "evidence" }] }`,
    prompt: JSON.stringify(signals).slice(0, 40000),
    schema: ProposalSchema,
    brain: { runId: null, stage: `learner:${week}`, kind: "learner" },
  });
  return proposeKnowledge(data.proposals.map((p) => ({
    ownerUserId: userId, dataset: p.dataset, scope: p.scope, title: p.title, content: p.content,
    source: "learner", evidence: p.evidence, proposedFor: week,
  })));
}

async function watchApiVersions(week: string) {
  try {
    const res = await fetch("https://developers.google.com/google-ads/api/docs/sunset-dates");
    if (!res.ok) return;
    const html = await res.text();
    const versions = [...html.matchAll(/\bv(\d{2})(?:\.\d)?\b/g)].map((m) => Number(m[1])).filter((n) => n >= 20 && n < 60);
    const latest = Math.max(...versions);
    const current = Number(GOOGLE_ADS_API_VERSION.replace(/\D/g, ""));
    if (Number.isFinite(latest) && latest > current) {
      await proposeKnowledge([{
        ownerUserId: null, dataset: "api_versions", scope: "google_ads", title: `Google Ads API v${latest} available`,
        content: `Engine uses ${GOOGLE_ADS_API_VERSION}; v${latest} is listed on Google's sunset page. Upgrade GOOGLE_ADS_API_VERSION after testing a paused build.`,
        source: "https://developers.google.com/google-ads/api/docs/sunset-dates", proposedFor: week,
      }]);
    }
  } catch (e) {
    logger.warn({ err: (e as Error).message }, "API version watch failed");
  }
}

/** Runs at most once per ISO week. */
export async function runWeeklyLearner(): Promise<void> {
  const week = isoWeek();
  if ((await getSetting("agentic.learner.week")) === week) return;
  await setSetting("agentic.learner.week", week);
  await watchApiVersions(week);
  const { rows } = await pool.query(`SELECT DISTINCT user_id FROM agent_runs WHERE updated_at > NOW() - INTERVAL '7 days'`);
  for (const r of rows) {
    try {
      const n = await learnForUser(r.user_id, week);
      if (n) logger.info({ userId: r.user_id, n, week }, "Learner proposed knowledge");
    } catch (e) {
      logger.warn({ userId: r.user_id, err: (e as Error).message }, "Learner failed for user");
    }
  }
}
