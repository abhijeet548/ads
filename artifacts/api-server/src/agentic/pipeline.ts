import { db, agentRuns, agentApprovals, type AgentRun } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "crypto";
import { enqueue, type Job } from "./queue.js";
import { getPlaybookById } from "./playbooks/store.js";
import { BriefSchema, type Brief, type Entities, type PlaybookDefinition, type Stage } from "./types.js";
import { runStrategist, type Strategy } from "./agents/strategist.js";
import { runResearch, type Research } from "./agents/researcher.js";
import { runComposer } from "./agents/composer.js";
import { missingBriefFields, validateSpec } from "./agents/validator.js";
import { deriveValues, executeSteps } from "./agents/builder.js";
import { proposalToSteps, runOptimizer, type Proposal } from "./agents/optimizer.js";
import { addLlmCost, logEvent } from "./events.js";

/** Thrown for problems retrying can't fix (bad brief, guard violations, approval missing). */
export class FatalRunError extends Error {}

async function loadRun(runId: string): Promise<AgentRun> {
  const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
  if (!run) throw new FatalRunError(`Run ${runId} not found`);
  return run;
}

async function updateRun(runId: string, patch: Partial<typeof agentRuns.$inferInsert>) {
  await db.update(agentRuns).set({ ...patch, updatedAt: new Date() }).where(eq(agentRuns.id, runId));
}

export function accountGroupKey(run: Pick<AgentRun, "platform" | "adAccountId" | "userId">) {
  return `${run.platform}:${run.adAccountId ?? `user:${run.userId}`}`;
}

async function next(run: AgentRun, stage: Stage, extra: { approvalId?: number; priority?: number } = {}) {
  await updateRun(run.id, { stage, status: "queued" });
  await enqueue({ runId: run.id, stage, groupKey: accountGroupKey(run), ...extra });
}

export async function processJob(job: Job): Promise<void> {
  const run = await loadRun(job.run_id);
  if (["cancelled", "rejected"].includes(run.status)) return; // stale job for a stopped run
  if (job.stage === "optimize" && run.status !== "live") return; // only live campaigns are optimized

  const playbook = await getPlaybookById(run.playbookId);
  if (!playbook) throw new FatalRunError(`Playbook ${run.playbookId} missing`);
  const def = playbook.definition as PlaybookDefinition;
  const brief = BriefSchema.parse(run.brief) as Brief;
  const log = (type: Parameters<typeof logEvent>[2], msg: string, data?: unknown) => logEvent(run.id, job.stage, type, msg, data);

  await updateRun(run.id, { status: "running", stage: job.stage, error: null });

  switch (job.stage) {
    case "strategize": {
      const missing = missingBriefFields(brief, def.requiredBriefFields);
      if (missing.length) throw new FatalRunError(`Brief is missing required fields for ${playbook.name}: ${missing.join(", ")}`);
      const { strategy, usage } = await runStrategist(run.userId, brief, def, playbook.name);
      await addLlmCost(run.id, usage);
      await updateRun(run.id, { strategy });
      await log("agent_output", "Strategist produced a plan", strategy);
      return next(run, "research");
    }

    case "research": {
      const research = await runResearch(run.userId, brief, run.strategy as Strategy, def,
        (msg, data) => log("tool_call", msg, data));
      await updateRun(run.id, { research });
      if (research.warnings.length) await log("info", `Research warnings: ${research.warnings.join(" | ")}`);
      return next(run, "compose");
    }

    case "compose": {
      const { spec, usage } = await runComposer({
        userId: run.userId, brief, def, strategy: run.strategy as Strategy, research: run.research as Research,
        reviewerNotes: run.reviewNotes, previousSpec: run.spec,
        onAttempt: async (attempt, errors) => {
          if (errors.length) await log("validation", `Composer attempt ${attempt}: ${errors.length} issue(s), self-repairing`, errors);
        },
      });
      await addLlmCost(run.id, usage);
      await updateRun(run.id, { spec, reviewNotes: null });
      await log("agent_output", "Composer produced the campaign spec", spec);
      return next(run, "validate");
    }

    case "validate": {
      // Independent re-check with the *current* playbook before touching the ad account.
      const errors = validateSpec(run.spec, def.validation, brief, run.research as Research);
      if (errors.length) {
        const retries = Number((run.validation as { retries?: number } | null)?.retries ?? 0);
        if (retries >= 2) throw new FatalRunError(`Spec still invalid after ${retries} recompositions: ${errors.slice(0, 5).join("; ")}`);
        await updateRun(run.id, { validation: { ok: false, retries: retries + 1, errors } });
        await log("validation", `Validation failed (${errors.length}); sending back to composer`, errors);
        await updateRun(run.id, { reviewNotes: `Fix these validation errors:\n- ${errors.join("\n- ")}` });
        return next(run, "compose");
      }
      const research = run.research as Research | null;
      const strategy = run.strategy as Strategy | null;
      await updateRun(run.id, {
        validation: { ok: true, checkedAt: new Date().toISOString(), warnings: [...(research?.warnings ?? []), ...(strategy?.risks ?? [])] },
      });
      await log("validation", "All checks passed");
      return next(run, "build");
    }

    case "build": {
      const entities = await executeSteps({
        steps: def.buildSteps,
        baseScope: { brief, spec: run.spec, derived: deriveValues(brief, run.spec), defaults: def.defaults },
        entities: (run.createdEntities as Entities) ?? {},
        ctx: { userId: run.userId, allowGoLive: false },
        persist: (e) => updateRun(run.id, { createdEntities: e }),
        log: (stepId, msg, data, isError) => log(isError ? "error" : "tool_call", msg, { stepId, ...(data as object) }),
      });
      await updateRun(run.id, { createdEntities: entities, status: "awaiting_review", stage: "review" });
      await log("info", "Built PAUSED. Waiting for human review before go-live.");
      return;
    }

    case "go_live": {
      if (!job.approval_id) throw new FatalRunError("go_live job has no approval");
      const [approval] = await db.select().from(agentApprovals)
        .where(and(eq(agentApprovals.id, job.approval_id), eq(agentApprovals.runId, run.id))).limit(1);
      if (!approval || approval.decision !== "approved") throw new FatalRunError("Approval missing or not approved");

      const isOptimize = run.kind === "optimize";
      const steps = (isOptimize ? proposalToSteps(run.spec as Proposal) : def.goLiveSteps)
        .map((s) => ({ ...s, id: `live:${s.id}` }));
      const entities = await executeSteps({
        steps,
        baseScope: { brief, spec: run.spec, derived: deriveValues(brief, run.spec), defaults: def.defaults },
        entities: (run.createdEntities as Entities) ?? {},
        ctx: { userId: run.userId, allowGoLive: true },
        persist: (e) => updateRun(run.id, { createdEntities: e }),
        log: (stepId, msg, data, isError) => log(isError ? "error" : "tool_call", msg, { stepId, ...(data as object) }),
      });
      await updateRun(run.id, { createdEntities: entities, status: isOptimize ? "applied" : "live", stage: "done" });
      await log("info", isOptimize ? "Approved optimizations applied." : "Campaign is LIVE.");
      return;
    }

    case "optimize": {
      const derived = deriveValues(brief, run.spec);
      const { proposal, performance, usage } = await runOptimizer({
        userId: run.userId, platform: run.platform, entities: (run.createdEntities as Entities) ?? {},
        def, brief, adSetBudgetMinor: run.platform === "meta_ads" ? Number(derived.metaAdSetBudgetMinor) : null,
      });
      await addLlmCost(run.id, usage);
      await updateRun(run.id, { status: "live", stage: "done" });
      if (proposal.actions.length === 0) {
        await log("agent_output", `Optimizer: no changes proposed. ${proposal.summary}`);
        return;
      }
      const childId = randomUUID();
      await db.insert(agentRuns).values({
        id: childId, batchId: run.batchId, userId: run.userId, kind: "optimize", platform: run.platform,
        campaignType: run.campaignType, playbookId: run.playbookId, adAccountId: run.adAccountId,
        status: "awaiting_review", stage: "review", brief: run.brief, research: performance, spec: proposal,
        createdEntities: run.createdEntities, sourceCampaignId: run.id,
      });
      await logEvent(childId, "optimize", "agent_output", `Optimizer proposed ${proposal.actions.length} change(s): ${proposal.summary}`, proposal);
      await log("info", `Optimization proposal ${childId} awaiting review`);
      return;
    }

    default:
      throw new FatalRunError(`Unknown stage ${job.stage}`);
  }
}
