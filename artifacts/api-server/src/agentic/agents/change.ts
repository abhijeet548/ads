import { z } from "zod";
import { db, agentRuns } from "@workspace/db";
import { and, eq, gte } from "drizzle-orm";
import { callTool } from "../toolBridge.js";
import { generateJson, type LlmUsage } from "../llm/gateway.js";
import type { Brief, BuildStep, Entities, PlaybookDefinition } from "../types.js";
import { trainerRulesBlock } from "./strategist.js";
import { applyCompliance } from "./compliance.js";
import type { Snapshot } from "../sync.js";

/**
 * Change agent: proposes whitelisted changes to an existing campaign.
 *  - mode "optimize": driven by performance data (scheduled or on demand)
 *  - mode "edit": driven by a human instruction ("raise budget 20%", "add these keywords")
 * Proposals are NEVER applied automatically — they become a run awaiting review.
 */

const OPTIMIZE_ACTIONS = {
  google_add_negative_keywords: z.object({ campaignId: z.string(), keywords: z.array(z.string()).min(1).max(50) }),
  google_pause_ad_group: z.object({ campaignId: z.string(), adGroupId: z.string() }),
  google_pause_ad: z.object({ adGroupId: z.string(), adId: z.string() }),
  meta_pause_ad: z.object({ adId: z.string() }),
  meta_pause_ad_set: z.object({ adSetId: z.string() }),
  meta_update_ad_set: z.object({ adSetId: z.string(), dailyBudget: z.number().int().positive() }),
};

const EDIT_ACTIONS = {
  ...OPTIMIZE_ACTIONS,
  google_update_campaign: z.object({ campaignId: z.string(), name: z.string().optional(), dailyBudgetMicros: z.number().int().positive().optional() }),
  google_add_keywords: z.object({ adGroupId: z.string(), keywords: z.array(z.object({ text: z.string().max(80), matchType: z.enum(["BROAD", "PHRASE", "EXACT"]) })).min(1).max(50) }),
  google_update_rsa: z.object({
    adGroupId: z.string(), adId: z.string(),
    headlines: z.array(z.string().max(30)).min(3).max(15).optional(),
    descriptions: z.array(z.string().max(90)).min(2).max(4).optional(),
  }),
  google_add_sitelinks: z.object({ campaignId: z.string(), sitelinks: z.array(z.object({ linkText: z.string().max(25), finalUrl: z.string().url(), description1: z.string().max(35).optional(), description2: z.string().max(35).optional() })).min(1).max(8) }),
  google_add_callout_extensions: z.object({ campaignId: z.string(), callouts: z.array(z.string().max(25)).min(1).max(10) }),
  meta_update_ad_set_budget_or_schedule: z.object({ adSetId: z.string(), dailyBudget: z.number().int().positive().optional(), endTime: z.string().optional() }),
};

type Mode = "optimize" | "edit";
const actionsFor = (mode: Mode) => (mode === "optimize" ? OPTIMIZE_ACTIONS : EDIT_ACTIONS) as Record<string, z.ZodTypeAny>;
/** Some proposal names map onto a real tool with a narrower argument set. */
const TOOL_ALIAS: Record<string, string> = { meta_update_ad_set_budget_or_schedule: "meta_update_ad_set" };

export const ProposalSchema = z.object({
  summary: z.string().max(1500),
  actions: z.array(z.object({ tool: z.string(), args: z.record(z.unknown()), reason: z.string().max(400) })).max(20),
});
export type Proposal = z.infer<typeof ProposalSchema> & { mode?: Mode };

function knownIds(entities: Entities, snapshot: Snapshot | null): Set<string> {
  const ids = new Set<string>(snapshot?.knownIds ?? []);
  const add = (v: unknown) => {
    if (typeof v === "string" || typeof v === "number") ids.add(String(v));
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === "object") Object.values(v).forEach(add);
  };
  for (const [k, v] of Object.entries(entities)) if (!k.startsWith("__")) add(v);
  return ids;
}

const BUDGET_KEYS = ["dailyBudget", "dailyBudgetMicros"];
const LEARNING_DAYS = 7;

/**
 * Objects (ad set / campaign IDs) whose budget was changed by an applied proposal in the last 7 days.
 * Every budget move restarts the platform's learning phase, so the optimizer waits before touching them again.
 */
export async function recentBudgetChanges(parentRunId: string): Promise<Map<string, string>> {
  const since = new Date(Date.now() - LEARNING_DAYS * 86_400_000);
  const rows = await db.select({ spec: agentRuns.spec, updatedAt: agentRuns.updatedAt }).from(agentRuns)
    .where(and(eq(agentRuns.sourceCampaignId, parentRunId), eq(agentRuns.status, "applied"), gte(agentRuns.updatedAt, since)));
  const out = new Map<string, string>();
  for (const r of rows) {
    for (const a of ((r.spec as Proposal | null)?.actions ?? [])) {
      const args = (a.args ?? {}) as Record<string, unknown>;
      if (!BUDGET_KEYS.some((k) => args[k] !== undefined)) continue;
      const id = String(args.adSetId ?? args.campaignId ?? "");
      if (id) out.set(id, r.updatedAt.toISOString().slice(0, 10));
    }
  }
  return out;
}

function checkProposal(mode: Mode, p: Proposal, entities: Entities, snapshot: Snapshot | null, brief: Brief, platform: string, currentAdSetBudget: number | null,
  recentBudget: Map<string, string> = new Map()): string[] {
  const allowed = actionsFor(mode);
  const ids = knownIds(entities, snapshot);
  const errs: string[] = [];
  p.actions.forEach((a, i) => {
    const schema = allowed[a.tool];
    if (!schema) { errs.push(`actions[${i}].tool "${a.tool}" is not allowed in ${mode} mode`); return; }
    const parsed = schema.safeParse(a.args);
    if (!parsed.success) { errs.push(`actions[${i}].args invalid: ${parsed.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`); return; }
    for (const [k, v] of Object.entries(parsed.data as Record<string, unknown>)) {
      if (k.endsWith("Id") && !ids.has(String(v))) errs.push(`actions[${i}].${k}=${v} is not an ID in this campaign (use only IDs from CAMPAIGN STATE)`);
    }
    const d = parsed.data as Record<string, unknown>;
    if (typeof d.dailyBudget === "number" && currentAdSetBudget && mode === "optimize"
      && Math.abs(d.dailyBudget - currentAdSetBudget) / currentAdSetBudget > 0.3) {
      errs.push(`actions[${i}] budget change exceeds ±30%`);
    }
    // Learning-period guard (optimizer only; a human-requested edit may change it).
    if (mode === "optimize" && BUDGET_KEYS.some((k) => d[k] !== undefined)) {
      const id = String(d.adSetId ?? d.campaignId ?? "");
      if (recentBudget.has(id)) errs.push(`actions[${i}] budget of ${id} was already changed on ${recentBudget.get(id)}; wait ${LEARNING_DAYS} days (learning period) before changing it again`);
    }
    // Text changes go through the same policy checks as new builds.
    if (d.headlines || d.descriptions || d.callouts) {
      const pseudo = { headlines: d.headlines, descriptions: d.descriptions, callouts: d.callouts };
      errs.push(...applyCompliance(platform, brief, pseudo).errors.map((e) => `actions[${i}] ${e}`));
    }
  });
  return errs;
}

export async function runChangeAgent(opts: {
  mode: Mode; userId: string; runId?: string; platform: string; adAccountId: string | null; entities: Entities; snapshot: Snapshot | null;
  def: PlaybookDefinition; brief: Brief; instruction?: string; adSetBudgetMinor: number | null; knowledge?: string;
  /** The live campaign's run id, to find recently applied budget changes. */
  parentRunId?: string;
}): Promise<{ proposal: Proposal; performance: unknown; usage: LlmUsage[] }> {
  const ctx = { userId: opts.userId, allowGoLive: false };
  const e = opts.entities as Record<string, any>;
  const campaignId = e.campaignId ?? e.leadResult?.campaign_id;
  const performance: Record<string, unknown> = {};

  if (opts.platform === "google_ads" && campaignId) {
    const st = await callTool(ctx, "google_analyze_search_terms", { customerId: opts.adAccountId ?? undefined, campaignId: String(campaignId), lookbackDays: 14 });
    performance.searchTerms = st.json ?? st.text.slice(0, 6000);
  } else if (opts.platform === "meta_ads" && campaignId) {
    const ins = await callTool(ctx, "meta_get_insights", { objectId: String(campaignId), datePreset: "last_7d" });
    performance.campaign = ins.json ?? ins.text.slice(0, 4000);
    performance.adSets = [];
    for (const id of ((e.adSetIds as string[] | undefined) ?? []).slice(0, 5)) {
      const r = await callTool(ctx, "meta_get_insights", { objectId: id, datePreset: "last_7d" });
      (performance.adSets as unknown[]).push({ adSetId: id, insights: r.json ?? r.text.slice(0, 2000) });
    }
  }

  const recentBudget = opts.parentRunId ? await recentBudgetChanges(opts.parentRunId) : new Map<string, string>();

  const allowed = Object.entries(actionsFor(opts.mode))
    .filter(([name]) => name.startsWith(opts.platform === "google_ads" ? "google_" : "meta_"))
    .map(([name]) => `- ${name}`).join("\n");

  const system = `You are a senior performance marketer ${opts.mode === "edit" ? "carrying out a requested change" : "optimizing a live campaign"}.
${trainerRulesBlock(opts.def)}
${opts.knowledge ? `APPROVED KNOWLEDGE:\n${opts.knowledge}\n` : ""}
Allowed actions (tool names; args must match the platform tool):
${allowed}
Rules:
- Use ONLY IDs present in CAMPAIGN STATE. Never invent IDs.
- ${opts.mode === "optimize" ? `Be conservative. If there is too little data (e.g. under 1,000 impressions), return no actions and say why. Budget moves ≤ ±30%. Each budget change restarts the learning phase: do not change budgets of ${recentBudget.size ? [...recentBudget.keys()].join(", ") : "anything changed in the last 7 days"} (changed in the last ${LEARNING_DAYS} days). Bidding strategy changes are not available to the optimizer.` : "Do exactly what the instruction asks, nothing more. If it cannot be done with the allowed actions, return no actions and explain."}
- Never enable or activate anything; status changes to live are not allowed.
- Meta budgets are in the currency's smallest unit (paise); Google budgets in micros.
Reply: { "summary", "actions": [{ "tool", "args", "reason" }] }`;

  const { data, usage } = await generateJson({
    userId: opts.userId, tier: opts.mode === "edit" ? "bulk" : "bulk", system,
    prompt: `${opts.instruction ? `INSTRUCTION:\n${opts.instruction}\n\n` : ""}BRIEF:\n${JSON.stringify(opts.brief)}\n\nCAMPAIGN STATE (entities + live structure):\n${JSON.stringify({ entities: Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith("__"))), live: opts.snapshot?.state }).slice(0, 30000)}\n\nPERFORMANCE:\n${JSON.stringify(performance).slice(0, 20000)}`,
    schema: ProposalSchema,
    validate: (p) => checkProposal(opts.mode, p, opts.entities, opts.snapshot, opts.brief, opts.platform, opts.adSetBudgetMinor, recentBudget),
    brain: opts.runId ? { runId: opts.runId, stage: opts.mode, kind: "change" } : undefined,
  });
  return { proposal: { ...data, mode: opts.mode }, performance, usage };
}

/** Turn an approved proposal into executor steps. */
export function proposalToSteps(p: Proposal, adAccountId: string | null): BuildStep[] {
  return p.actions.map((a, i) => {
    const tool = TOOL_ALIAS[a.tool] ?? a.tool;
    // Re-parse against the whitelist schema: unknown keys (e.g. a smuggled status: ACTIVE) are dropped.
    const schema = actionsFor(p.mode ?? "edit")[a.tool];
    if (!schema) throw new Error(`Action ${a.tool} is not allowed`);
    const args = { ...(schema.parse(a.args) as Record<string, unknown>) };
    if (tool.startsWith("google_") && adAccountId && !args.customerId) args.customerId = adAccountId;
    return { id: `chg_${i}_${tool}`, title: `${tool} (${a.reason.slice(0, 60)})`, tool, args };
  });
}
