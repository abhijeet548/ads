import { db, agentRunEvents, agentRuns } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import type { LlmUsage } from "./llm/gateway.js";

export type EventType = "agent_output" | "tool_call" | "validation" | "error" | "approval" | "info" | "heal" | "drift";

export async function logEvent(runId: string, stage: string, type: EventType, message: string, data?: unknown) {
  await db.insert(agentRunEvents).values({ runId, stage, type, message: message.slice(0, 4000), data: (data ?? null) as never });
}

// Rough public list prices per million tokens (input, output) for cost visibility only.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [15, 75],
  "claude-sonnet-5-5": [3, 15],
};

export async function addLlmCost(runId: string, usages: LlmUsage[]) {
  const micros = usages.reduce((sum, u) => {
    const [pin, pout] = PRICES[u.model] ?? [3, 15];
    return sum + Math.round(u.inputTokens * pin + u.outputTokens * pout); // $/M tokens × tokens = micro-dollars
  }, 0);
  if (micros > 0) {
    await db.update(agentRuns).set({ llmCostMicros: sql`${agentRuns.llmCostMicros} + ${micros}` }).where(eq(agentRuns.id, runId));
  }
}
