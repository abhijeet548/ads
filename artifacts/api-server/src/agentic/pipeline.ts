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
import { applyCompliance } from "./agents/compliance.js";
import { BuildStepError, deriveValues, executeSteps } from "./agents/builder.js";
import { proposalToSteps, runChangeAgent, type Proposal } from "./agents/change.js";
import { diagnose } from "./agents/healer.js";
import { diffSnapshots, takeSnapshot, type Snapshot } from "./sync.js";
import { knowledgeFor } from "./knowledge/store.js";
import { addLlmCost, logEvent } from "./events.js";

/** Thrown for problems retrying can't fix (bad brief, guard violations, approval missing). */
export class FatalRunError extends Error {}

const CHANGE_KINDS = new Set(["optimize", "edit"]);

async function loadRun(runId: string): Promise<AgentRun> {
  const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
  if (!run) throw new FatalRunError(`Run ${runId} not found`);
  return run;
}

export async function updateRun(runId: string, patch: Partial<typeof agentRuns.$inferInsert>) {
  await db.update(agentRuns).set({ ...patch, updatedAt: new Date() }).where(eq(agentRuns.id, runId));
}

export function accountGroupKey(run: Pick<AgentRun, "platform" | "adAccountId" | "userId">) {
  return `${run.platform}:${run.adAccountId ?? `user:${run.userId}`}`;
}

async function next(run: AgentRun, stage: Stage, extra: { approvalId?: number; priority?: number } = {}) {
  await updateRun(run.id, { stage, status: "queued" });
  await enqueue({ runId: run.id, stage, groupKey: accountGroupKey(run), ...extra });
}

function complianceDerived(run: AgentRun) {
  return ((run.validation as { compliance?: Record<string, unknown> } | null)?.compliance) ?? {};
}

/** Refresh the live snapshot; record drift if the platform state changed outside the engine. */
export async function syncRun(run: AgentRun): Promise<Snapshot | null> {
  const entities = (run.createdEntities as Entities) ?? {};
  const snap = await takeSnapshot(run.userId, run.platform, run.adAccountId, entities);
  if (!snap) return null;
  const prev = entities.__snapshot as Snapshot | undefined;
  const patch: Partial<typeof agentRuns.$inferInsert> = {
    createdEntities: { ...entities, __snapshot: snap }, syncedAt: new Date(),
  };
  if (prev && prev.hash !== snap.hash) {
    const changes = diffSnapshots(prev, snap);
    patch.driftAt = new Date();
    patch.drift = { detectedAt: snap.takenAt, changes };
    await logEvent(run.id, "sync", "drift", `Changed outside the engine (${changes.length} difference(s)) — recorded; engine will not overwrite without approval`, changes);
  }
  await updateRun(run.id, patch);
  return snap;
}

export async function processJob(job: Job): Promise<void> {
  const run = await loadRun(job.run_id);
  if (["cancelled", "rejected"].includes(run.status)) return; // stale job for a stopped run
  if ((job.stage === "optimize" || job.stage === "sync") && run.status !== "live") return;

  const playbook = await getPlaybookById(run.playbookId);
  if (!playbook) throw new FatalRunError(`Playbook ${run.playbookId} missing`);
  const def = playbook.definition as PlaybookDefinition;
  // Imported campaigns have partial briefs; everything else must be a full, valid brief.
  const parsedBrief = BriefSchema.safeParse(run.brief);
  if (!parsedBrief.success && !["import", "edit", "optimize"].includes(run.kind)) {
    throw new FatalRunError(`Invalid brief: ${parsedBrief.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  }
  const brief = (parsedBrief.success ? parsedBrief.data : run.brief) as Brief;
  const log = (type: Parameters<typeof logEvent>[2], msg: string, data?: unknown) => logEvent(run.id, job.stage, type, msg, data);
  const knowledge = () => knowledgeFor(run.userId, run.platform, brief.vertical);

  if (job.stage !== "sync") await updateRun(run.id, { status: "running", stage: job.stage, error: null });

  switch (job.stage) {
    case "strategize": {
      const missing = missingBriefFields(brief, def.requiredBriefFields);
      if (missing.length) throw new FatalRunError(`Brief is missing required fields for ${playbook.name}: ${missing.join(", ")}`);
      const { strategy, usage } = await runStrategist(run.userId, brief, def, playbook.name, await knowledge(), run.id);
      await addLlmCost(run.id, usage);
      await updateRun(run.id, { strategy });
      await log("agent_output", "Strategist produced a plan", strategy);
      return next(run, "research");
    }

    case "research": {
      const research = await runResearch(run.userId, brief, run.strategy as Strategy, def, (msg, data) => log("tool_call", msg, data));
      await updateRun(run.id, { research });
      if (research.warnings.length) await log("info", `Research warnings: ${research.warnings.join(" | ")}`);
      return next(run, "compose");
    }

    case "compose": {
      const { spec, usage } = await runComposer({
        userId: run.userId, runId: run.id, platform: run.platform, knowledge: await knowledge(), brief, def,
        strategy: run.strategy as Strategy, research: run.research as Research,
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
      // Independent re-check with the *current* playbook + policy layer before touching the ad account.
      const research = run.research as Research | null;
      const comp = applyCompliance(run.platform, brief, run.spec);
      const errors = [...validateSpec(comp.spec, def.validation, brief, research), ...comp.errors];
      const retries = Number((run.validation as { retries?: number } | null)?.retries ?? 0);
      if (errors.length) {
        if (retries >= 2) throw new FatalRunError(`Spec still invalid after ${retries} recompositions: ${errors.slice(0, 5).join("; ")}`);
        await updateRun(run.id, { validation: { ok: false, retries: retries + 1, errors }, reviewNotes: `Fix these validation errors:\n- ${errors.join("\n- ")}` });
        await log("validation", `Validation failed (${errors.length}); sending back to composer`, errors);
        return next(run, "compose");
      }
      const strategy = run.strategy as Strategy | null;
      await updateRun(run.id, {
        spec: comp.spec,
        validation: {
          ok: true, retries, checkedAt: new Date().toISOString(), compliance: comp.derived,
          warnings: [...(research?.warnings ?? []), ...(strategy?.risks ?? []), ...comp.warnings],
        },
      });
      await log("validation", comp.warnings.length ? `All checks passed; ${comp.warnings.length} policy note(s) for the reviewer` : "All checks passed", comp.warnings);
      return next(run, "build");
    }

    case "build": {
      const entitiesIn = (run.createdEntities as Entities) ?? {};
      let entities: Entities;
      try {
        entities = await executeSteps({
          steps: def.buildSteps,
          baseScope: { brief, spec: run.spec, derived: { ...deriveValues(brief, run.spec), ...complianceDerived(run) }, defaults: def.defaults },
          entities: entitiesIn,
          ctx: { userId: run.userId, allowGoLive: false },
          persist: (e) => updateRun(run.id, { createdEntities: e }),
          log: (stepId, msg, data, isError) => log(isError ? "error" : "tool_call", msg, { stepId, ...(data as object) }),
        });
      } catch (e) {
        if (!(e instanceof BuildStepError)) throw e;
        const fresh = await loadRun(run.id);
        const heals = ((fresh.validation as { heals?: string[] } | null)?.heals) ?? [];
        const fix = diagnose(e.message, fresh.spec, (fresh.createdEntities as Entities) ?? {}, heals);
        if (fix.kind === "retry_spec") {
          await updateRun(run.id, { spec: fix.spec, validation: { ...(fresh.validation as object), heals: [...heals, fix.note.split(":")[0]] } });
          await log("heal", `Self-heal: ${fix.note}`);
          return next(fresh, "build");
        }
        if (fix.kind === "recompose") {
          await updateRun(run.id, { reviewNotes: fix.notes, validation: { ...(fresh.validation as object), heals: [...heals, "recompose"] } });
          await log("heal", "Self-heal: platform rejected the copy before anything was created; rewriting");
          return next(fresh, "compose");
        }
        if (fix.kind === "needs_input") {
          await updateRun(run.id, { status: "needs_input", error: fix.message });
          await log("heal", fix.message);
          return;
        }
        throw e;
      }

      // Definition of Done: read back what was built and confirm it is there and paused.
      let verification: Record<string, unknown> = { checked: false };
      try {
        const fresh = await loadRun(run.id);
        const snap = await takeSnapshot(run.userId, run.platform, run.adAccountId, entities);
        if (snap) {
          const camp = snap.state.campaign as Record<string, unknown> | undefined;
          const status = String(camp?.status ?? "");
          verification = {
            checked: true, campaignFound: !!camp && !camp.missing, paused: /PAUSED/i.test(status),
            status, takenAt: snap.takenAt,
          };
          entities = { ...entities, __snapshot: snap };
          if (!verification.campaignFound || !verification.paused) await log("error", "Post-build check: campaign missing or not paused", verification);
        }
        await updateRun(run.id, { validation: { ...(fresh.validation as object), verification } });
      } catch (err) {
        await log("info", `Post-build check could not run: ${(err as Error).message}`);
      }

      await updateRun(run.id, { createdEntities: entities, status: "awaiting_review", stage: "review" });
      await log("info", "Built PAUSED. Waiting for human review before go-live.");
      return;
    }

    case "go_live": {
      if (!job.approval_id) throw new FatalRunError("go_live job has no approval");
      const [approval] = await db.select().from(agentApprovals)
        .where(and(eq(agentApprovals.id, job.approval_id), eq(agentApprovals.runId, run.id))).limit(1);
      if (!approval || approval.decision !== "approved") throw new FatalRunError("Approval missing or not approved");

      const isChange = CHANGE_KINDS.has(run.kind);
      const steps = (isChange ? proposalToSteps(run.spec as Proposal, run.adAccountId) : def.goLiveSteps)
        .map((s) => ({ ...s, id: `live:${s.id}` }));
      const entities = await executeSteps({
        steps,
        baseScope: { brief, spec: run.spec, derived: { ...deriveValues(brief, run.spec), ...complianceDerived(run) }, defaults: def.defaults },
        entities: (run.createdEntities as Entities) ?? {},
        // Changes never need to switch anything on; only a create's go-live does.
        ctx: { userId: run.userId, allowGoLive: !isChange },
        persist: (e) => updateRun(run.id, { createdEntities: e }),
        log: (stepId, msg, data, isError) => log(isError ? "error" : "tool_call", msg, { stepId, ...(data as object) }),
      });
      // Reset the baseline so the engine's own change is not reported as drift.
      await updateRun(run.id, { createdEntities: { ...entities, __snapshot: undefined }, status: isChange ? "applied" : "live", stage: "done" });
      if (isChange && run.sourceCampaignId) {
        const parent = await loadRun(run.sourceCampaignId);
        await updateRun(parent.id, { createdEntities: { ...((parent.createdEntities as object) ?? {}), __snapshot: undefined } });
        await logEvent(parent.id, "go_live", "info", `${run.kind === "edit" ? "Edit" : "Optimization"} ${run.id} applied after approval`);
      }
      await log("info", isChange ? "Approved changes applied." : "Campaign is LIVE.");
      return;
    }

    case "optimize":
    case "edit": {
      // `optimize` runs on a live parent; `edit` runs are their own run pointing at the parent.
      const parent = job.stage === "optimize" ? run : await loadRun(run.sourceCampaignId ?? "");
      if (job.stage === "edit" && !["live", "applied"].includes(parent.status) && parent.kind !== "import") {
        throw new FatalRunError("Only live or imported campaigns can be edited");
      }
      let snapshot: Snapshot | null = null;
      try { snapshot = await syncRun(parent); } catch (err) { await log("info", `Live sync failed before ${job.stage}: ${(err as Error).message}`); }
      const parentFresh = await loadRun(parent.id);
      const derived = deriveValues(brief.dailyBudget ? brief : ({ ...brief, dailyBudget: 1 } as Brief), parentFresh.spec);
      const instruction = (run.strategy as { instruction?: string } | null)?.instruction;
      const { proposal, performance, usage } = await runChangeAgent({
        mode: job.stage === "optimize" ? "optimize" : "edit",
        userId: run.userId, runId: run.id, platform: run.platform, adAccountId: run.adAccountId,
        entities: (parentFresh.createdEntities as Entities) ?? {}, snapshot, def, brief, instruction,
        adSetBudgetMinor: run.platform === "meta_ads" && brief.dailyBudget ? Number(derived.metaAdSetBudgetMinor) : null,
        knowledge: await knowledge(),
      });
      await addLlmCost(run.id, usage);

      if (job.stage === "optimize") {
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
          createdEntities: parentFresh.createdEntities, sourceCampaignId: run.id,
        });
        await logEvent(childId, "optimize", "agent_output", `Optimizer proposed ${proposal.actions.length} change(s): ${proposal.summary}`, proposal);
        await log("info", `Optimization proposal ${childId} awaiting review`);
        return;
      }

      await updateRun(run.id, {
        spec: proposal, research: performance, createdEntities: parentFresh.createdEntities,
        status: proposal.actions.length ? "awaiting_review" : "failed", stage: "review",
        error: proposal.actions.length ? null : `No change proposed: ${proposal.summary}`,
      });
      await log("agent_output", `Edit proposal: ${proposal.actions.length} change(s). ${proposal.summary}`, proposal);
      return;
    }

    case "sync": {
      await syncRun(run);
      return;
    }

    default:
      throw new FatalRunError(`Unknown stage ${job.stage}`);
  }
}
