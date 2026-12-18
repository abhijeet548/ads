import { getAccountFacts, isAssetField, runPreflight } from "./accountChecks.js";
import { randomUUID } from "crypto";
import { db, agentBatches, agentRuns, agentApprovals, type AgentRun } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { BriefSchema, type Brief, type PlaybookDefinition } from "./types.js";
import { enqueue, enqueueMany } from "./queue.js";
import { getActivePlaybook, resolvePlaybookKey } from "./playbooks/store.js";
import { missingBriefFields } from "./agents/validator.js";
import { accountGroupKey } from "./pipeline.js";
import { callTool } from "./toolBridge.js";
import { logEvent } from "./events.js";

/**
 * One service layer for every input mode (chat, form, CSV/JSON upload, API):
 * create campaigns, edit or optimize existing ones, import campaigns that already live in the account.
 */

export type Operation =
  | { type: "create"; brief: unknown }
  | { type: "edit"; runId: string; instruction: string }
  | { type: "optimize"; runId: string }
  | { type: "import"; platform: "google_ads" | "meta_ads"; adAccountId?: string };

export interface OperationResult { index: number; type: string; ok: boolean; runId?: string; batchId?: string; errors?: string[]; imported?: number }

export async function createBatch(userId: string, name: string, briefs: unknown[]) {
  const rejected: { index: number; errors: string[] }[] = [];
  const accepted: { index: number; brief: Brief; playbookId: number; platform: string; key: string }[] = [];
  const cache = new Map<string, Awaited<ReturnType<typeof getActivePlaybook>>>();

  for (let i = 0; i < briefs.length; i++) {
    const parsed = BriefSchema.safeParse(briefs[i]);
    if (!parsed.success) {
      rejected.push({ index: i, errors: parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`) });
      continue;
    }
    const key = resolvePlaybookKey(parsed.data.campaignType);
    if (!key) { rejected.push({ index: i, errors: [`Unknown campaignType "${parsed.data.campaignType}"`] }); continue; }
    if (!cache.has(key)) cache.set(key, await getActivePlaybook(userId, key));
    const pb = cache.get(key);
    if (!pb) { rejected.push({ index: i, errors: [`Playbook "${key}" not available`] }); continue; }
    const missing = missingBriefFields(parsed.data, (pb.definition as PlaybookDefinition).requiredBriefFields);
    // Image fields may be filled from the account's existing project images (P10); the pipeline asks if none match.
    const blockingMissing = parsed.data.adAccountId ? missing.filter((f) => !isAssetField(f)) : missing;
    if (blockingMissing.length) { rejected.push({ index: i, errors: [`Missing for ${pb.name}: ${blockingMissing.join(", ")}`] }); continue; }
    accepted.push({ index: i, brief: parsed.data, playbookId: pb.id, platform: pb.platform, key: pb.key });
  }
  if (accepted.length === 0) return { batchId: null, accepted: 0, rejected, runIds: [] as { index: number; runId: string }[] };

  const batchId = randomUUID();
  await db.insert(agentBatches).values({ id: batchId, userId, name: name.slice(0, 200), totalRuns: accepted.length });
  const runs = accepted.map((a) => ({
    id: randomUUID(), batchId, userId, kind: "create", platform: a.platform, campaignType: a.key,
    playbookId: a.playbookId, adAccountId: a.brief.adAccountId ?? null, brief: a.brief,
  }));
  for (let i = 0; i < runs.length; i += 500) await db.insert(agentRuns).values(runs.slice(i, i + 500));
  for (let i = 0; i < runs.length; i += 1000) {
    await enqueueMany(runs.slice(i, i + 1000).map((r) => ({ runId: r.id, stage: "strategize" as const })));
  }
  return { batchId, accepted: runs.length, rejected, runIds: runs.map((r, i) => ({ index: accepted[i].index, runId: r.id })) };
}

async function ownRun(userId: string, runId: string): Promise<AgentRun | null> {
  const [run] = await db.select().from(agentRuns).where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, userId))).limit(1);
  return run ?? null;
}

/** An edit is its own run (kind "edit") pointing at the campaign's run; it ends awaiting review. */
export async function createEdit(userId: string, runId: string, instruction: string): Promise<string> {
  const parent = await ownRun(userId, runId);
  if (!parent) throw new Error("Campaign not found");
  if (!["live", "applied"].includes(parent.status) && parent.kind !== "import") throw new Error(`Campaign is ${parent.status}; only live or imported campaigns can be edited (use "Request changes" during review)`);
  if (!instruction.trim()) throw new Error("Describe the change");
  const id = randomUUID();
  await db.insert(agentRuns).values({
    id, batchId: parent.batchId, userId, kind: "edit", platform: parent.platform, campaignType: parent.campaignType,
    playbookId: parent.playbookId, adAccountId: parent.adAccountId, brief: parent.brief,
    strategy: { instruction: instruction.slice(0, 4000) }, sourceCampaignId: parent.id, stage: "edit",
  });
  await enqueue({ runId: id, stage: "edit", groupKey: accountGroupKey(parent), priority: 60 });
  await logEvent(parent.id, "edit", "info", `Edit requested (${id}): ${instruction.slice(0, 300)}`);
  return id;
}

export async function triggerOptimize(userId: string, runId: string) {
  const run = await ownRun(userId, runId);
  if (!run || run.status !== "live") throw new Error("Only live campaigns can be optimized");
  await enqueue({ runId: run.id, stage: "optimize", groupKey: accountGroupKey(run), priority: 80 });
}

/** Bring campaigns that already exist in the ad account under the engine (sync, edit, optimize). */
export async function importCampaigns(userId: string, platform: "google_ads" | "meta_ads", adAccountId?: string): Promise<number> {
  const ctx = { userId, allowGoLive: false };
  const list = platform === "google_ads"
    ? await callTool(ctx, "google_list_campaigns", { customerId: adAccountId })
    : await callTool(ctx, "meta_list_campaigns", { accountId: adAccountId ?? "" });
  if (!list.ok || !Array.isArray(list.json)) throw new Error(`Could not list campaigns: ${list.text.slice(0, 300)}`);

  const existing = await db.select({ e: agentRuns.createdEntities }).from(agentRuns)
    .where(and(eq(agentRuns.userId, userId), eq(agentRuns.platform, platform)));
  const tracked = new Set(existing.map((r) => String((r.e as Record<string, unknown> | null)?.campaignId ?? "")));
  const key = platform === "google_ads" ? "google_search" : "meta_traffic";
  const pb = await getActivePlaybook(userId, key);
  if (!pb) throw new Error("Default playbook missing");

  let n = 0;
  for (const c of list.json as Array<Record<string, any>>) {
    const id = String(c.id ?? "");
    if (!id || tracked.has(id) || /REMOVED|ARCHIVED|DELETED/i.test(String(c.status ?? ""))) continue;
    // google_list_campaigns returns dailyBudget in the account currency (was labelled "dailyBudgetUsd").
    const dailyBudget = platform === "google_ads" ? Number(c.dailyBudget ?? c.dailyBudgetUsd ?? 0) : Number(c.daily_budget ?? 0) / 100;
    await db.insert(agentRuns).values({
      id: randomUUID(), userId, kind: "import", platform, campaignType: key, playbookId: pb.id,
      adAccountId: adAccountId ?? null, status: "live", stage: "done",
      brief: { campaignType: key, businessName: String(c.name ?? id), product: String(c.name ?? id), landingPageUrl: "", dailyBudget, locations: [], adAccountId },
      createdEntities: { campaignId: id, importedName: c.name ?? null },
    });
    n++;
  }
  return n;
}

export async function submitOperations(userId: string, ops: Operation[], batchName: string): Promise<OperationResult[]> {
  const results: OperationResult[] = [];
  const creates = ops.map((o, i) => ({ o, i })).filter((x) => x.o.type === "create");
  if (creates.length) {
    const r = await createBatch(userId, batchName, creates.map((c) => (c.o as { brief: unknown }).brief));
    const rejected = new Map(r.rejected.map((x) => [x.index, x.errors]));
    const ids = new Map(r.runIds.map((x) => [x.index, x.runId]));
    creates.forEach((c, k) => results.push(
      rejected.has(k) ? { index: c.i, type: "create", ok: false, errors: rejected.get(k) }
        : { index: c.i, type: "create", ok: true, runId: ids.get(k), batchId: r.batchId ?? undefined },
    ));
  }
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    try {
      if (o.type === "edit") results.push({ index: i, type: o.type, ok: true, runId: await createEdit(userId, o.runId, o.instruction) });
      else if (o.type === "optimize") { await triggerOptimize(userId, o.runId); results.push({ index: i, type: o.type, ok: true, runId: o.runId }); }
      else if (o.type === "import") results.push({ index: i, type: o.type, ok: true, imported: await importCampaigns(userId, o.platform, o.adAccountId) });
    } catch (e) {
      results.push({ index: i, type: o.type, ok: false, errors: [(e as Error).message] });
    }
  }
  return results.sort((a, b) => a.index - b.index);
}

export type Decision = "approve" | "reject" | "revise";

export async function review(userId: string, run: AgentRun, decision: Decision, notes: string | undefined) {
  if (run.status !== "awaiting_review") throw new Error(`Run is ${run.status}, not awaiting review`);
  if (decision === "revise" && !notes?.trim()) throw new Error("Notes are required to request changes");

  // Go-live preflight on FRESH data. It only adds checks on top of the bridge's go-live guard, never replaces it.
  if (decision === "approve") {
    if (run.kind === "optimize" || run.kind === "edit") {
      if (run.adAccountId) {
        const facts = await getAccountFacts(run.userId, run.platform, run.adAccountId);
        if (!facts.usable) throw new Error(`Cannot apply: ${facts.notes.join("; ")}`);
      }
    } else {
      const preflight = await runPreflight(run);
      await db.update(agentRuns).set({ validation: { ...((run.validation as object) ?? {}), preflight }, updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
      if (!preflight.ok) {
        const blocking = preflight.items.filter((i) => i.result === "fail" || (i.result === "unknown" && (i.id === "account" || i.id === "campaign")));
        await logEvent(run.id, "review", "error", `Approval blocked by preflight: ${blocking.map((i) => `${i.label}: ${i.detail}`).join(" | ")}`, preflight.items);
        throw new Error(`Preflight failed, not approved. Fix: ${blocking.map((i) => `${i.label} (${i.detail})`).join("; ")}`);
      }
    }
  }

  const [approval] = await db.insert(agentApprovals).values({
    runId: run.id, action: run.kind === "optimize" ? "apply_optimization" : "go_live",
    decision: decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "revise",
    reviewerUserId: userId, notes: notes ?? null,
  }).returning();
  await logEvent(run.id, "review", "approval", `Reviewer decision: ${decision}${notes ? ` — ${notes}` : ""}`);

  if (decision === "approve") {
    await db.update(agentRuns).set({ status: "approved", stage: "go_live", updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
    await enqueue({ runId: run.id, stage: "go_live", groupKey: accountGroupKey(run), approvalId: approval.id, priority: 50 });
    return { runId: run.id };
  }
  if (decision === "reject") {
    await db.update(agentRuns).set({ status: "rejected", reviewNotes: notes ?? null, updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
    return { runId: run.id };
  }
  // revise → new paused build with the reviewer's notes; the old paused entities stay paused (recorded on the old run).
  const newId = randomUUID();
  await db.insert(agentRuns).values({
    id: newId, batchId: run.batchId, userId: run.userId, kind: "recreate", platform: run.platform, campaignType: run.campaignType,
    playbookId: run.playbookId, adAccountId: run.adAccountId, brief: run.brief, strategy: run.strategy, research: run.research,
    spec: run.spec, reviewNotes: notes!, sourceCampaignId: run.id, stage: "compose",
  });
  await db.update(agentRuns).set({ status: "rejected", reviewNotes: `Superseded by revision ${newId}: ${notes}`, updatedAt: new Date() })
    .where(eq(agentRuns.id, run.id));
  await logEvent(run.id, "review", "info", `Revision ${newId} created. Paused entities from this run were left paused: ${JSON.stringify(run.createdEntities)}`);
  await enqueue({ runId: newId, stage: "compose", priority: 60 });
  return { runId: newId };
}

