import { z } from "zod";
import { generateJson, type LlmUsage } from "../llm/gateway.js";
import type { Brief, PlaybookDefinition } from "../types.js";

/** Strategist: decides angle, structure and research seeds. Uses the stronger model tier. */

export const StrategySchema = z.object({
  positioning: z.string().min(10).max(600),
  targetAudience: z.string().min(5).max(600),
  keyMessages: z.array(z.string().max(200)).min(2).max(8),
  structure: z.array(z.object({ name: z.string().max(100), theme: z.string().max(300) })).min(1).max(20),
  seedKeywords: z.array(z.string().max(80)).max(20).default([]),
  interestQueries: z.array(z.string().max(60)).max(10).default([]),
  risks: z.array(z.string().max(300)).max(10).default([]),
  // Google: more places worth targeting beyond the brief and the team presets (nearby cities, posh areas, 6-digit pin codes of posh areas).
  extraLocations: z.array(z.string().max(80)).max(25).default([]),
  // Real estate: the builder's official website if you know it. Code opens it and keeps it only if it is the builder's site.
  officialWebsite: z.string().url().max(200).optional().catch(undefined),
});
export type Strategy = z.infer<typeof StrategySchema>;

export function trainerRulesBlock(def: PlaybookDefinition): string {
  return def.rules.length ? `TRAINER PROCESS RULES from the campaign playbook (mandatory; they win over business rules and your defaults):\n${def.rules.map((r, i) => `${i + 1}. ${r}`).join("\n")}` : "";
}

export async function runStrategist(userId: string, brief: Brief, def: PlaybookDefinition, campaignType: string, knowledge?: string, runId?: string)
  : Promise<{ strategy: Strategy; usage: LlmUsage[] }> {
  const system = `You are a senior performance-marketing strategist planning a ${campaignType} campaign (${def.description}).
${trainerRulesBlock(def)}
${knowledge ? `\nAPPROVED KNOWLEDGE (policies, patterns, libraries — follow it):\n${knowledge}\n` : ""}
Produce a strategy JSON:
{ "positioning", "targetAudience", "keyMessages": string[], "structure": [{ "name", "theme" }] (ad groups / ad sets),
  "seedKeywords": string[] (for Google keyword research; empty for Meta), "interestQueries": string[] (short Meta interest search terms; empty for Google),
  "risks": string[] (policy or data gaps the human reviewer should know),
  "extraLocations": string[] (Google only, optional: up to 25 more places worth targeting that the brief does not name, e.g. nearby
    cities buyers come from and the posh areas / 6-digit pin codes of this city, written "Banjara Hills, Hyderabad, Telangana, India"
    or "500034". Only real places you are sure of; the engine checks every one against Google and drops the unknown.),
  "officialWebsite": string (optional, real estate: the builder's own official website if you know it, e.g. "https://www.godrejproperties.com";
    the engine opens it and keeps it only when the page is that builder's site) }`;

  const { data, usage } = await generateJson({
    userId, tier: "strategy", system,
    prompt: `BRIEF:\n${JSON.stringify(brief, null, 2)}`,
    schema: StrategySchema,
    brain: runId ? { runId, stage: "strategize", kind: "strategy" } : undefined,
  });
  return { strategy: data, usage };
}
