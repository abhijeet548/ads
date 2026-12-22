import { generateJson, type LlmUsage } from "../llm/gateway.js";
import type { Brief, PlaybookDefinition } from "../types.js";
import type { Research } from "./researcher.js";
import { trainerRulesBlock, type Strategy } from "./strategist.js";
import { SPEC_GUIDE, SPEC_SCHEMAS, isSpecKind } from "./specs.js";
import { validateSpec } from "./validator.js";
import { applyCompliance } from "./compliance.js";

/** Ad-group theming (Search): the most important structure rule; checked again by code (validator). */
export function themingRules(brief: Brief): string {
  const plan = brief.adGroupPlan ?? [];
  const project = brief.projectName ?? brief.product;
  return `- AD GROUP THEMING (very important): every ad group is ONE search theme (core brand, location, a typology, price, floor plan, payment plan, possession, site visit, reviews …). Every keyword in a group carries that group's theme words (price group: price / price list; floor plan group: floor plan / floor plans …); a different intent (cost, clubhouse, unit plan, site plan, new launch, address …) is a different theme. A keyword never appears in two ad groups. Brand campaigns: every keyword names the project "${project}" (with or without the builder). The theme headlines after H12 talk about that group's theme.
${plan.length ? `- THE USER'S STRUCTURE (brief.adGroupPlan): build EVERY one of its ${plan.length} groups, with the same name, and EVERY keyword the user gave in that group exactly as written. ${brief.onlyUserKeywords ? "Use ONLY the user's keywords (the user asked for no additions) and no extra groups." : `Then add 2-5 variants per group from research.keywordIdeas and real search habits: the same theme with the other name forms ("${project} <theme>", "<builder> ${project} <theme>", other spellings of the builder), synonyms and new modifiers of that theme. Put each variant in the group of its theme; code then gives every name form and every new search intent its own ad group (team rule T15), so do not write those groups yourself. Write each singular/plural pair once (singular). Extra groups only from the strategy's added themes.`} Never move a user keyword to another group and never merge user groups.
` : ""}${brief.extraKeywords?.length ? `- brief.extraKeywords: put each one, exactly as written, in the ad group of its theme (make a new themed group if none fits).
` : ""}`;
}

/**
 * Composer (copywriter + media planner): turns brief + strategy + research into a spec.
 * Output is schema-checked and rule-checked; errors are sent back for self-repair.
 */
export async function runComposer(opts: {
  userId: string; runId?: string; platform: string; knowledge?: string; brief: Brief; def: PlaybookDefinition; strategy: Strategy; research: Research;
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
- Money values ending in "Micros" are millionths of the account currency (₹50 = 50000000).
${opts.platform === "google_ads" ? "- Google editorial: no emoji, no ALL-CAPS words, no repeated punctuation, no '!' in headlines/callouts/sitelinks, no phone numbers in text." : "- Meta: emojis and line breaks are fine in primary text; no bold/HTML."}
- No claims (#1, cheapest, guaranteed, % returns, better/cheaper than) unless the brief states them; never name competitors.
${brief.reraNumber && opts.platform !== "google_ads" ? `- Mention the RERA number ${brief.reraNumber} in the primary text where it fits.` : ""}
${opts.platform === "google_ads" && (brief.vertical ?? "").toLowerCase().replace(/[\s-]/g, "_") === "real_estate" ? `- DESCRIPTIONS (each max 90 chars, EVERY one names the project "${brief.projectName ?? brief.product}"): D1 developer + project + typology + price + location; D2 project + 2-3 real amenities or specifications; D3 project + a real location advantage (named roads, metro, schools, offices, malls, travel minutes); D4 project + an offer, payment plan, possession or construction status + a call to action. Take the facts from research.pageFacts (the landing page and official website) and the brief, nowhere else. Never generic filler ("Enquire now for location details", "instant callback", "get brochure today") in place of a fact.
` : ""}${opts.platform === "google_ads" && def.specKind === "google_search" ? themingRules(brief) : ""}- Never use the words home, homes, house or houses (team rule). Prices only from brief.startingPrice / offers, written exactly as given. Never put 8+ digits in a row in ad text (headlines, descriptions, callouts, sitelinks): Google refuses it as a phone number, so write "RERA Registered" and leave long RERA numbers to the landing page.
${opts.knowledge ? `\nAPPROVED KNOWLEDGE (trainer-approved datasets — follow it):\n${opts.knowledge}` : ""}`;

  const researchForPrompt = {
    geoTargets: research.geoTargets.slice(0, 20),
    keywordIdeas: research.keywordIdeas.slice(0, 40),
    metaInterests: research.metaInterests.slice(0, 40),
    ...(research.metaLocations ? { metaLocations: research.metaLocations.slice(0, 40) } : {}),
    warnings: research.warnings,
    ...(research.pageFacts?.length ? { pageFacts: research.pageFacts } : {}),
    // Real account conversion data: choose bidding from the approved table (B1/B2), never from instinct.
    accountTracking: research.tracking ?? null,
    ...(research.locationPlan ? { locationPlan: `The engine targets ${research.locationPlan.include.length} team places and excludes ${research.locationPlan.exclude.length}: put any ids from geoTargets in locationIds, they are replaced by code.` } : {}),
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
    validate: (spec: unknown) => [
      ...validateSpec(spec, def.validation, brief, research),
      ...applyCompliance(opts.platform, brief, spec).errors,
    ],
    onAttempt: async ({ attempt, errors }) => { await opts.onAttempt?.(attempt, errors); },
    brain: opts.runId ? { runId: opts.runId, stage: "compose", kind: "spec" } : undefined,
  });
  return { spec: data, usage };
}
