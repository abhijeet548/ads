import { z } from "zod";
import { callTool } from "../toolBridge.js";
import { generateJson, type LlmUsage } from "../llm/gateway.js";
import type { BuildStep, Entities } from "../types.js";
import { trainerRulesBlock } from "./strategist.js";
import type { PlaybookDefinition } from "../types.js";

/**
 * Optimizer: reads live performance, proposes a small set of whitelisted actions.
 * Proposals are NEVER applied automatically — they become an `optimize` run awaiting review.
 */

const ACTIONS = {
  google_add_negative_keywords: z.object({ campaignId: z.string(), keywords: z.array(z.string()).min(1).max(50) }),
  google_pause_ad_group: z.object({ campaignId: z.string(), adGroupId: z.string() }),
  google_pause_ad: z.object({ adGroupId: z.string(), adId: z.string() }),
  meta_pause_ad: z.object({ adId: z.string() }),
  meta_pause_ad_set: z.object({ adSetId: z.string() }),
  meta_update_ad_set: z.object({ adSetId: z.string(), dailyBudget: z.number().int().positive() }),
} as const;
type ActionTool = keyof typeof ACTIONS;

export const ProposalSchema = z.object({
  summary: z.string().max(1500),
  actions: z.array(z.object({
    tool: z.enum(Object.keys(ACTIONS) as [ActionTool, ...ActionTool[]]),
    args: z.record(z.unknown()),
    reason: z.string().max(400),
  })).max(15),
});
export type Proposal = z.infer<typeof ProposalSchema>;

/** Every ID an action references must be one we created (no hallucinated IDs). */
function knownIds(entities: Entities): Set<string> {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string" || typeof v === "number") ids.add(String(v));
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === "object") Object.values(v).forEach(add);
  };
  for (const [k, v] of Object.entries(entities)) if (k !== "__done") add(v);
  return ids;
}

function checkProposal(p: Proposal, entities: Entities, currentAdSetBudget: number | null): string[] {
  const ids = knownIds(entities);
  const errs: string[] = [];
  p.actions.forEach((a, i) => {
    const parsed = ACTIONS[a.tool].safeParse(a.args);
    if (!parsed.success) { errs.push(`actions[${i}].args invalid for ${a.tool}: ${parsed.error.issues.map((x) => x.message).join("; ")}`); return; }
    for (const [k, v] of Object.entries(parsed.data)) {
      if (k.endsWith("Id") && !ids.has(String(v))) errs.push(`actions[${i}].${k}=${v} is not an ID of this campaign`);
    }
    if (a.tool === "meta_update_ad_set" && currentAdSetBudget) {
      const nb = (parsed.data as { dailyBudget: number }).dailyBudget;
      if (Math.abs(nb - currentAdSetBudget) / currentAdSetBudget > 0.3) errs.push(`actions[${i}] budget change exceeds ±30%`);
    }
  });
  return errs;
}

export async function runOptimizer(opts: {
  userId: string; platform: string; entities: Entities; def: PlaybookDefinition; brief: unknown; adSetBudgetMinor: number | null;
}): Promise<{ proposal: Proposal; performance: unknown; usage: LlmUsage[] }> {
  const ctx = { userId: opts.userId, allowGoLive: false };
  const e = opts.entities as Record<string, unknown>;
  const performance: Record<string, unknown> = {};

  if (opts.platform === "google_ads" && e.campaignId) {
    const st = await callTool(ctx, "google_analyze_search_terms", { campaignId: String(e.campaignId), lookbackDays: 14 });
    performance.searchTerms = st.json ?? st.text.slice(0, 6000);
  } else if (opts.platform === "meta_ads") {
    const campaignId = (e.campaignId ?? (e.leadResult as Record<string, unknown> | undefined)?.campaign_id) as string | undefined;
    if (campaignId) {
      const ins = await callTool(ctx, "meta_get_insights", { objectId: campaignId, datePreset: "last_7d" });
      performance.campaign = ins.json ?? ins.text.slice(0, 4000);
    }
    const adSetIds = (e.adSetIds as string[] | undefined) ?? [];
    performance.adSets = [];
    for (const id of adSetIds.slice(0, 5)) {
      const r = await callTool(ctx, "meta_get_insights", { objectId: id, datePreset: "last_7d" });
      (performance.adSets as unknown[]).push({ adSetId: id, insights: r.json ?? r.text.slice(0, 2000) });
    }
  }

  const system = `You are a performance-marketing optimizer. Propose at most 15 conservative actions backed by the data.
${trainerRulesBlock(opts.def)}
Allowed tools and args:
- google_add_negative_keywords { campaignId, keywords[] } — irrelevant search terms with spend and no conversions
- google_pause_ad_group { campaignId, adGroupId } / google_pause_ad { adGroupId, adId }
- meta_pause_ad { adId } / meta_pause_ad_set { adSetId }
- meta_update_ad_set { adSetId, dailyBudget (minor units, within ±30% of current) }
Use only IDs listed in CAMPAIGN ENTITIES. If data is insufficient (e.g. < 1000 impressions), return no actions and say why.
Reply: { "summary", "actions": [{ "tool", "args", "reason" }] }`;

  const { data, usage } = await generateJson({
    userId: opts.userId, tier: "bulk", system,
    prompt: `BRIEF:\n${JSON.stringify(opts.brief)}\n\nCAMPAIGN ENTITIES:\n${JSON.stringify({ ...e, __done: undefined })}\n\nPERFORMANCE:\n${JSON.stringify(performance).slice(0, 30000)}`,
    schema: ProposalSchema,
    validate: (p) => checkProposal(p, opts.entities, opts.adSetBudgetMinor),
  });
  return { proposal: data, performance, usage };
}

/** Turn an approved proposal into build steps for the executor. */
export function proposalToSteps(p: Proposal): BuildStep[] {
  return p.actions.map((a, i) => ({
    id: `opt_${i}_${a.tool}`, title: `${a.tool} (${a.reason.slice(0, 60)})`, tool: a.tool, args: a.args,
  }));
}
