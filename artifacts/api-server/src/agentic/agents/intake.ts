import { z } from "zod";
import { db, agentRuns } from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { generateJson } from "../llm/gateway.js";
import { BriefSchema, fillBriefAliases } from "../types.js";
import { DEFAULT_PLAYBOOKS } from "../playbooks/defaults.js";

/**
 * Chat intake agent: turns a conversation into structured operations the user confirms
 * before anything runs. It never executes; the UI shows the draft with a Submit button.
 */

export const OpSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create"), brief: z.record(z.unknown()) }),
  z.object({ type: z.literal("edit"), runId: z.string(), instruction: z.string().min(3) }),
  z.object({ type: z.literal("optimize"), runId: z.string() }),
  z.object({ type: z.literal("import"), platform: z.enum(["google_ads", "meta_ads"]), adAccountId: z.string().optional() }),
]);

const IntakeSchema = z.object({
  reply: z.string().max(2000),
  operations: z.array(OpSchema).max(200),
  questions: z.array(z.string().max(300)).max(10).default([]),
});
export type IntakeResult = z.infer<typeof IntakeSchema> & { briefIssues: { index: number; errors: string[] }[] };

export async function runIntake(userId: string, messages: { role: "user" | "assistant"; content: string }[]): Promise<IntakeResult> {
  const recent = await db.select({
    id: agentRuns.id, kind: agentRuns.kind, status: agentRuns.status, platform: agentRuns.platform,
    campaignType: agentRuns.campaignType, brief: agentRuns.brief, entities: agentRuns.createdEntities,
  }).from(agentRuns)
    .where(and(eq(agentRuns.userId, userId), inArray(agentRuns.status, ["live", "applied", "awaiting_review"])))
    .orderBy(desc(agentRuns.updatedAt)).limit(100);
  const campaigns = recent.map((r) => ({
    runId: r.id, status: r.status, kind: r.kind, platform: r.platform, type: r.campaignType,
    name: (r.brief as any)?.businessName + " — " + (r.brief as any)?.product,
    campaignId: (r.entities as any)?.campaignId,
  }));

  const types = DEFAULT_PLAYBOOKS.map((p) => `${p.key} (${p.name}; needs ${p.definition.requiredBriefFields.join(", ")})`).join("\n");
  const briefFields = Object.keys(BriefSchema.shape).join(", ");

  const system = `You are the intake desk of an ad-campaign factory. Convert the user's request into operations. You do not run anything; the user confirms first.
Operations:
- create: one per campaign. brief fields: ${briefFields}. dailyBudget is a number in account currency (e.g. 1500 for ₹1500). locations are place names. imageUrls/squareImageUrls/logoUrl are URLs the user gave. campaignType must be one of the keys below. Multiple cities/products/platforms = multiple creates when the user asks for separate campaigns.
- edit: change an existing campaign (runId from EXISTING CAMPAIGNS) with a clear instruction.
- optimize: ask the optimizer to review an existing live campaign now.
- import: bring campaigns already in an ad account under management.
Campaign types:
${types}
Rules: never invent URLs, budgets, IDs, phone numbers, RERA numbers or claims. If something required is missing, still draft the operation with what you have and ask for the missing piece in "questions". Keep "reply" short and in the user's language (Hinglish is fine).
Reply JSON: { "reply", "operations": [...], "questions": [...] }`;

  const { data } = await generateJson({
    userId, tier: "bulk", system,
    prompt: `EXISTING CAMPAIGNS:\n${JSON.stringify(campaigns)}\n\nCONVERSATION:\n${messages.slice(-20).map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n")}`,
    schema: IntakeSchema,
    validate: (v) => v.operations.flatMap((o, i) =>
      (o.type === "edit" || o.type === "optimize") && !campaigns.some((c) => c.runId === o.runId)
        ? [`operations[${i}].runId ${o.runId} is not in EXISTING CAMPAIGNS`] : []),
  });

  const briefIssues = data.operations.flatMap((o, i) => {
    if (o.type !== "create") return [];
    const p = BriefSchema.safeParse(fillBriefAliases(o.brief));
    return p.success ? [] : [{ index: i, errors: p.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`) }];
  });
  return { ...data, briefIssues };
}
