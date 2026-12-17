import { generateJson, type LlmUsage } from "../llm/gateway.js";
import type { Brief, PlaybookDefinition } from "../types.js";
import type { Research } from "./researcher.js";
import { trainerRulesBlock, type Strategy } from "./strategist.js";
import { SPEC_GUIDE, SPEC_SCHEMAS, isSpecKind } from "./specs.js";
import { validateSpec } from "./validator.js";

/**
 * Composer (copywriter + media planner): turns brief + strategy + research into a spec.
 * Output is schema-checked and rule-checked; errors are sent back for self-repair.
 */
export async function runComposer(opts: {
  userId: string; brief: Brief; def: PlaybookDefinition; strategy: Strategy; research: Research;
  reviewerNotes?: string | null; previousSpec?: unknown;
  onAttempt?: (attempt: number, errors: string[]) => Promise<void>;
}): Promise<{ spec: unknown; usage: LlmUsage[] }> {
  const { def, brief, strategy, research } = opts;
  if (!isSpecKind(def.specKind)) throw new Error(`Unknown specKind ${def.specKind}`);
  const schema = SPEC_SCHEMAS[def.specKind];

  const limits = def.validation.textLimits.map((t) => `- ${t.path}: max ${t.max} characters`).join("\n");
  const counts = def.validation.counts.map((c) => `- ${c.path}: ${c.min !== undefined ? `at least ${c.min}` : ""}${c.max !== undefined ? ` at most ${c.max}` : ""}`).join("\n");

  const system = `You are an expert ad copywriter and media planner. You write the final campaign spec that code will build exactly as written.
${trainerRulesBlock(def)}

SPEC FORMAT (reply with exactly this JSON shape):
${SPEC_GUIDE[def.specKind]}

HARD LIMITS (validated by code; violations are rejected):
${limits || "- (none beyond the schema)"}
${counts}
${def.validation.bannedPhrases.length ? `- Never use: ${def.validation.bannedPhrases.join(", ")}` : ""}
- Budgets are set by code from the brief. Do not add budget fields.
- Money values ending in "Micros" are millionths of the account currency (₹50 = 50000000).`;

  const researchForPrompt = {
    geoTargets: research.geoTargets.slice(0, 20),
    keywordIdeas: research.keywordIdeas.slice(0, 40),
    metaInterests: research.metaInterests.slice(0, 40),
    warnings: research.warnings,
  };

  const revision = opts.reviewerNotes
    ? `\n\nHUMAN REVIEWER REQUESTED CHANGES (highest priority):\n${opts.reviewerNotes}\n\nPREVIOUS SPEC:\n${JSON.stringify(opts.previousSpec)}`
    : "";

  const { data, usage } = await generateJson({
    userId: opts.userId,
    tier: "bulk",
    system,
    prompt: `BRIEF:\n${JSON.stringify(brief, null, 2)}\n\nSTRATEGY:\n${JSON.stringify(strategy, null, 2)}\n\nRESEARCH (real platform data — choose IDs only from here):\n${JSON.stringify(researchForPrompt, null, 2)}${revision}`,
    schema: schema as never,
    validate: (spec: unknown) => validateSpec(spec, def.validation, brief, research),
    onAttempt: async ({ attempt, errors }) => { await opts.onAttempt?.(attempt, errors); },
  });
  return { spec: data, usage };
}
