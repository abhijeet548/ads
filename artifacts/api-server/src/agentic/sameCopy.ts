import { pool } from "@workspace/db";
import type { AgentRun } from "@workspace/db";

/** The ad copy every campaign of one project shares (team rule: same text in all its Discovery campaigns). */
const COPY_KEYS = ["headlines", "longHeadlines", "descriptions", "callToActionText"] as const;

const projectOf = (b: Record<string, unknown>) => String(b.projectName ?? b.product ?? "").trim().toLowerCase();

/**
 * Copies the ad text of the project's first campaign of this kind (same user, platform, account and campaign type) into
 * `spec`. Campaigns started together wait (up to `waitMs`) for the first one's text, so all of them match.
 * Returns a note for the reviewer, or null when this run is the first (it keeps its own text).
 */
export async function shareProjectCopy(run: AgentRun, spec: Record<string, any>, waitMs = 240_000): Promise<string | null> {
  const brief = (run.brief ?? {}) as Record<string, unknown>;
  const project = projectOf(brief);
  if (!project || !run.adAccountId) return null;
  const until = Date.now() + waitMs;
  for (;;) {
    const { rows } = await pool.query(
      `SELECT id, spec, status, spec->>'campaignName' AS name, created_at FROM agent_runs
        WHERE user_id = $1 AND platform = $2 AND campaign_type = $3 AND ad_account_id = $4 AND id <> $5
          AND status NOT IN ('discarded', 'failed', 'rejected')
          AND lower(trim(COALESCE(brief->>'projectName', brief->>'product', ''))) = $6
          AND created_at < $7
        ORDER BY created_at ASC LIMIT 1`,
      [run.userId, run.platform, run.campaignType, run.adAccountId, run.id, project, run.createdAt]);
    const first = rows[0] as { id: string; spec: Record<string, any> | null; name: string | null } | undefined;
    if (!first) return null; // this is the project's first campaign: its text is the one the others copy
    const src = first.spec;
    if (src && Array.isArray(src.headlines) && src.headlines.length && Array.isArray(src.descriptions) && src.descriptions.length) {
      for (const k of COPY_KEYS) if (src[k] !== undefined) spec[k] = structuredClone(src[k]);
      return `Ad copy: same headlines and descriptions as ${first.name ? `"${first.name}"` : "the project's first Discovery campaign"} (team rule: one project, one ad copy)`;
    }
    if (Date.now() > until) return `Ad copy: the project's first campaign ${first.name ? `"${first.name}" ` : ""}had no text yet, so this one has its own; make them the same at review`;
    await new Promise((r) => setTimeout(r, 10_000));
  }
}
