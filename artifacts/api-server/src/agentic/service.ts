import { platformEnabled, platformOffMessage } from "../lib/platformKeys.js";
import { byCurrency, focusConfig } from "./searchFocus.js";
import { accountCurrency } from "../mcp/currency.js";
import { checkBriefMedia } from "./mediaGuard.js";
import { getAccountFacts, isAssetField, runPreflight } from "./accountChecks.js";
import { randomUUID } from "crypto";
import { db, pool, agentBatches, agentRuns, agentApprovals, type AgentRun } from "@workspace/db";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { listWorkspaceAccounts, normId } from "./chat/scope.js";
import { BriefSchema, discoveryNumber, fillBriefAliases, type Brief, type PlaybookDefinition } from "./types.js";
import { enqueue, enqueueMany } from "./queue.js";
import { getActivePlaybook, resolvePlaybookKey } from "./playbooks/store.js";
import { missingBriefFields } from "./agents/validator.js";
import { accountGroupKey } from "./pipeline.js";
import { callTool } from "./toolBridge.js";
import { logEvent } from "./events.js";
import { withWorkspaceLock } from "./workspaceLock.js";
import { logger } from "../lib/logger.js";

/**
 * One service layer for every input mode (chat, form, CSV/JSON upload, API):
 * create campaigns, edit or optimize existing ones, import campaigns that already live in the account.
 */

export type Operation =
  | { type: "create"; brief: unknown }
  | { type: "edit"; runId: string; instruction: string; briefChanges?: Record<string, unknown> }
  | { type: "optimize"; runId: string }
  | { type: "import"; platform: "google_ads" | "meta_ads"; adAccountId?: string };

export interface OperationResult { index: number; type: string; ok: boolean; runId?: string; batchId?: string; errors?: string[]; imported?: number }

/** Distinctive words of a project/product name (generic property words dropped). */
const GENERIC = new Set(["bhk", "1bhk", "2bhk", "3bhk", "4bhk", "5bhk", "apartment", "apartments", "flat", "flats", "home", "homes", "villa", "villas", "plot", "plots",
  "in", "at", "the", "and", "of", "near", "for", "by", "a", "an", "project", "projects", "new", "launch", "luxury", "premium", "residential", "commercial",
  "search", "pmax", "display", "demand", "gen", "video", "leads", "traffic", "campaign", "brand", "comp", "discovery"]);
export function keyWords(s: unknown): string[] {
  return [...new Set(String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2 && !GENERIC.has(w) && !/^\d+$/.test(w)))];
}

/** Same account + type + business + product + locations = the same campaign. */
export function briefFingerprint(b: Partial<Brief>, typeKey: string, platform: string): string {
  const acct = b.adAccountId ? normId(platform === "meta_ads" ? "meta_ads" : "google_ads", b.adAccountId) : "";
  const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // Demand Gen types 1/2/3 (brand / brokers / nri) for the same project are separate campaigns, and so are campaigns
  // the user names differently (audienceName = the user's campaign / audience name).
  const n = /demand/i.test(typeKey) ? discoveryNumber(b) : null;
  // Search: brand, NRI, Generic and competitor campaigns of one project are separate campaigns (an NRI run's places become "NRI").
  const focus = b.campaignFocus && b.campaignFocus !== "brand" ? b.campaignFocus : "";
  const extra = [focus, b.audienceType && b.audienceType !== "brand" ? `${b.audienceType}${b.audienceRegion ? `-${b.audienceRegion}` : ""}` : "", norm(b.campaignName), norm(b.audienceName), n ? `dg${n}` : ""].filter(Boolean).join("+");
  return [acct, typeKey, norm(b.businessName), norm(b.product), focus === "nri" ? "nri" : (b.locations ?? []).map(norm).sort().join(","), ...(extra ? [extra] : [])].join("|");
}

/**
 * Checks done before anything is queued, for every input mode: the account is one of this workspace's client accounts,
 * the currency matches the account, and the same campaign is not already in the Factory (or twice in this batch).
 */
async function preSubmitChecks(userId: string, items: { index: number; brief: Brief; platform: string; key: string }[]) {
  const errors = new Map<number, string[]>();
  const add = (i: number, e: string) => errors.set(i, [...(errors.get(i) ?? []), e]);
  const known = items.some((x) => x.brief.adAccountId) ? await listWorkspaceAccounts(userId).catch(() => null) : null;
  for (const x of items) {
    for (const e of await checkBriefMedia(userId, x.brief)) add(x.index, e);
    if (!platformEnabled(x.platform)) { add(x.index, platformOffMessage(x.platform)); continue; }
    if (!x.brief.adAccountId || !known) continue;
    const plat = x.platform === "meta_ads" ? "meta_ads" : "google_ads";
    const id = normId(plat, x.brief.adAccountId);
    let acc = known.find((k) => k.platform === plat && k.id === id);
    if (!acc) acc = (await listWorkspaceAccounts(userId, true).catch(() => [])).find((k) => k.platform === plat && k.id === id);
    if (!acc) { add(x.index, `Account ${id} is not one of your connected ${plat === "meta_ads" ? "Meta ad accounts" : "Google client accounts"} (manager/MCC accounts cannot hold campaigns).`); continue; }
    x.brief.adAccountId = id;
    if (acc.currency) {
      if (!x.brief.currency) x.brief.currency = acc.currency;
      else if (x.brief.currency.toUpperCase() !== acc.currency.toUpperCase()) add(x.index, `Account ${id} uses ${acc.currency}, but the row says ${x.brief.currency}. Budgets are in the account's currency.`);
    }
  }
  // Campaigns made outside the panel count too: pull the accounts' current campaigns in first (cached 10 min).
  const touched = [...new Map(items.filter((x) => x.brief.adAccountId && !errors.has(x.index))
    .map((x) => [`${x.platform}:${x.brief.adAccountId}`, { platform: x.platform, id: x.brief.adAccountId! }])).values()];
  await autoImport(userId, touched);
  // Duplicates: inside this batch, then against Factory runs that are not rejected/failed.
  const seen = new Map<string, number>();
  for (const x of items) {
    if (x.brief.allowDuplicate) continue;
    const fp = briefFingerprint(x.brief, x.key, x.platform);
    if (seen.has(fp)) add(x.index, `Same campaign as row ${seen.get(fp)! + 1} of this batch (same account, type, project, product, locations and audience).`);
    else seen.set(fp, x.index);
  }
  const accts = [...new Set(items.map((x) => x.brief.adAccountId).filter(Boolean) as string[])];
  const existing = await db.select({ id: agentRuns.id, kind: agentRuns.kind, status: agentRuns.status, brief: agentRuns.brief, entities: agentRuns.createdEntities, platform: agentRuns.platform, campaignType: agentRuns.campaignType, adAccountId: agentRuns.adAccountId })
    .from(agentRuns).where(and(eq(agentRuns.userId, userId), inArray(agentRuns.kind, ["create", "recreate", "import"]), notInArray(agentRuns.status, ["rejected", "failed", "cancelled", "discarded"]),
      ...(accts.length ? [inArray(agentRuns.adAccountId, accts)] : [])));
  const prints = new Map(existing.map((r) => [briefFingerprint((r.brief ?? {}) as Brief, r.campaignType ?? "", r.platform), r]));
  for (const x of items) {
    if (x.brief.allowDuplicate || errors.has(x.index)) continue;
    const r = prints.get(briefFingerprint(x.brief, x.key, x.platform));
    if (r) { add(x.index, `Already on the Campaigns page: run ${r.id.slice(0, 8)} (${r.status.replace(/_/g, " ")}). To change it, use edit; to really build a second one, set allowDuplicate = yes.`); continue; }
    // Same type of campaign in the same account whose name contains the project/product: likely the same campaign.
    const want = keyWords(x.brief.product);
    // Only campaigns that came from the ad account (made outside the Factory); Factory runs are matched exactly above.
    // Search: an imported BRAND_ campaign is not the project's NRI_ / GENERIC_ / COMP_ campaign, and the other way round.
    const kindOf = (name: string) => /^\s*nri[\s_-]/i.test(name) ? "nri" : /^\s*generic[\s_-]/i.test(name) ? "generic" : /^\s*comp(etitor)?[\s_-]/i.test(name) ? "competitor" : "brand";
    const twin = want.length ? existing.find((e) => e.kind === "import" && e.adAccountId === x.brief.adAccountId && e.campaignType === x.key && e.platform === x.platform
      && (x.key !== "google_search" || kindOf(String((e.entities as any)?.importedName ?? "")) === (x.brief.campaignFocus ?? "brand"))
      && !((x.brief.campaignName ?? x.brief.audienceName) && keyWords(String((e.entities as any)?.importedName ?? "")).join(" ") !== keyWords(x.brief.campaignName ?? x.brief.audienceName).join(" "))
      && (() => { const have = new Set(keyWords(String((e.entities as any)?.importedName ?? (e.brief as any)?.businessName ?? ""))); return want.every((w) => have.has(w)); })()) : undefined;
    if (twin) add(x.index, `Looks like an existing campaign in this account: "${(twin.brief as any)?.businessName}" (run ${twin.id.slice(0, 8)}). Edit or optimise that one; if you really want a separate campaign, set allowDuplicate = yes.`);
  }
  return errors;
}

/** Dry run of createBatch: which briefs would be accepted, and why the others would not. Nothing is saved. */
export async function prepareBriefs(userId: string, briefs: unknown[]) {
  const rejected: { index: number; errors: string[] }[] = [];
  const accepted: { index: number; brief: Brief; playbookId: number; platform: string; key: string }[] = [];
  const cache = new Map<string, Awaited<ReturnType<typeof getActivePlaybook>>>();

  for (let i = 0; i < briefs.length; i++) {
    // The playbook's brief defaults (e.g. Performance Max ₹200 a day, team doc) fill only what the brief leaves out.
    let raw = fillBriefAliases(briefs[i]) as Record<string, unknown>;
    const preKey = typeof raw?.campaignType === "string" ? resolvePlaybookKey(raw.campaignType) : null;
    if (preKey) {
      if (!cache.has(preKey)) cache.set(preKey, await getActivePlaybook(userId, preKey));
      const bd = ((cache.get(preKey)?.definition as PlaybookDefinition | undefined)?.defaults as { briefDefaults?: Record<string, unknown> } | undefined)?.briefDefaults;
      if (bd) raw = { ...Object.fromEntries(Object.entries(bd).filter(([k]) => raw[k] === undefined || raw[k] === null || raw[k] === "")), ...Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== null && v !== "")) };
    }
    // NRI / Generic Search: the team's daily budget for the account's currency when the brief gives none (searchFocus.ts).
    if (preKey && (raw.dailyBudget === undefined || raw.dailyBudget === null || raw.dailyBudget === "")) {
      const focus = BriefSchema.shape.campaignFocus.safeParse(raw.campaignFocus);
      const f = focus.success ? focusConfig(cache.get(preKey)?.definition as PlaybookDefinition | undefined, focus.data) : undefined;
      if (f?.dailyBudget && typeof raw.adAccountId === "string") {
        const cur = (typeof raw.currency === "string" && raw.currency) || await accountCurrency(userId, "google_ads", raw.adAccountId.replace(/-/g, ""));
        const amount = byCurrency(f.dailyBudget, cur);
        if (amount) raw = { ...raw, dailyBudget: amount };
        else { rejected.push({ index: i, errors: [`dailyBudget: no team budget for ${focus.data} campaigns in ${cur ?? "this account's currency"} (set: ${Object.entries(f.dailyBudget).map(([c, v]) => `${c} ${v}`).join(", ")}); give a daily budget`] }); continue; }
      }
    }
    const parsed = BriefSchema.safeParse(raw);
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
  if (accepted.length) {
    const bad = await preSubmitChecks(userId, accepted);
    for (const [i, errs] of bad) rejected.push({ index: i, errors: errs });
    for (let k = accepted.length - 1; k >= 0; k--) if (bad.has(accepted[k].index)) accepted.splice(k, 1);
    rejected.sort((x, y) => x.index - y.index);
  }
  return { accepted, rejected };
}

export async function createBatch(userId: string, name: string, briefs: unknown[]) {
  return withWorkspaceLock(userId, () => createBatchUnlocked(userId, name, briefs));
}
async function createBatchUnlocked(userId: string, name: string, briefs: unknown[]) {
  const { accepted, rejected } = await prepareBriefs(userId, briefs);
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

/** Two open change proposals for one campaign would be built on the same old state and clash: allow one at a time. */
async function noPendingChange(userId: string, campaignRunId: string) {
  const open = await db.select({ id: agentRuns.id, kind: agentRuns.kind, status: agentRuns.status }).from(agentRuns)
    .where(and(eq(agentRuns.userId, userId), eq(agentRuns.sourceCampaignId, campaignRunId), inArray(agentRuns.kind, ["edit", "optimize"]),
      inArray(agentRuns.status, ["queued", "running", "awaiting_brain", "awaiting_review", "approved"])));
  if (open.length) throw new Error(`This campaign already has an open ${open[0].kind} (run ${open[0].id.slice(0, 8)}, ${open[0].status.replace(/_/g, " ")}). Approve or reject it in Campaigns → Home → Needs you first, so changes do not clash.`);
}

/** An edit is its own run (kind "edit") pointing at the campaign's run; it ends awaiting review. */
export async function createEdit(userId: string, runId: string, instruction: string): Promise<string> {
  return withWorkspaceLock(userId, () => createEditUnlocked(userId, runId, instruction));
}
async function createEditUnlocked(userId: string, runId: string, instruction: string): Promise<string> {
  const parent = await ownRun(userId, runId);
  if (!parent) throw new Error("Campaign not found");
  if (!["live", "applied"].includes(parent.status) && parent.kind !== "import") throw new Error(`Campaign is ${parent.status}; only live or imported campaigns can be edited (use "Request changes" during review)`);
  if (!instruction.trim()) throw new Error("Describe the change");
  await noPendingChange(userId, parent.id);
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
  return withWorkspaceLock(userId, () => triggerOptimizeUnlocked(userId, runId));
}
async function triggerOptimizeUnlocked(userId: string, runId: string) {
  const run = await ownRun(userId, runId);
  if (!run || run.status !== "live") throw new Error("Only live campaigns can be optimized");
  await noPendingChange(userId, run.id);
  const { rows } = await pool.query(`SELECT 1 FROM agent_jobs WHERE run_id = $1 AND stage = 'optimize' AND status IN ('pending', 'running') LIMIT 1`, [run.id]);
  if (rows.length) throw new Error("An optimisation of this campaign is already running. Wait for its proposal in Campaigns → Home → Needs you.");
  await enqueue({ runId: run.id, stage: "optimize", groupKey: accountGroupKey(run), priority: 80 });
}

/** Bring campaigns that already exist in the ad account under the engine (sync, edit, optimize). */
export async function importCampaigns(userId: string, platform: "google_ads" | "meta_ads", adAccountId?: string): Promise<number> {
  return withWorkspaceLock(userId, () => importCampaignsUnlocked(userId, platform, adAccountId));
}
const GOOGLE_TYPE: Record<string, string> = {
  SEARCH: "google_search", PERFORMANCE_MAX: "google_pmax", DISPLAY: "google_display", DEMAND_GEN: "google_demandgen",
  DISCOVERY: "google_demandgen", VIDEO: "google_video", SHOPPING: "google_shopping", MULTI_CHANNEL: "google_app",
};
const META_TYPE: Record<string, string> = {
  OUTCOME_LEADS: "meta_leads", LEAD_GENERATION: "meta_leads", OUTCOME_TRAFFIC: "meta_traffic", LINK_CLICKS: "meta_traffic",
  OUTCOME_SALES: "meta_sales", CONVERSIONS: "meta_sales", OUTCOME_AWARENESS: "meta_awareness", REACH: "meta_awareness",
  BRAND_AWARENESS: "meta_awareness", OUTCOME_ENGAGEMENT: "meta_engagement", POST_ENGAGEMENT: "meta_engagement",
  OUTCOME_APP_PROMOTION: "meta_app", APP_INSTALLS: "meta_app",
};

/**
 * Brings every campaign of an ad account under the engine, however it was made (by hand in Google/Meta, another tool,
 * or this panel), so it can be checked for duplicates, edited and optimised. Campaigns already tracked are skipped;
 * imported campaigns that were removed in the ad platform are closed.
 */
async function importCampaignsUnlocked(userId: string, platform: "google_ads" | "meta_ads", adAccountId?: string): Promise<number> {
  if (!adAccountId) throw new Error("Say which ad account to import (adAccountId).");
  const acct = normId(platform, adAccountId);
  const ctx = { userId, allowGoLive: false };
  const LIMIT = platform === "google_ads" ? 2000 : 500;
  const list = platform === "google_ads"
    ? await callTool(ctx, "google_list_campaigns", { customerId: acct, limit: LIMIT })
    : await callTool(ctx, "meta_list_campaigns", { accountId: acct, limit: LIMIT });
  if (!list.ok || !Array.isArray(list.json)) throw new Error(`Could not list campaigns: ${list.text.slice(0, 300)}`);
  const live = list.json as Array<Record<string, any>>;

  const existing = await db.select({ id: agentRuns.id, kind: agentRuns.kind, status: agentRuns.status, e: agentRuns.createdEntities, adAccountId: agentRuns.adAccountId })
    .from(agentRuns).where(and(eq(agentRuns.userId, userId), eq(agentRuns.platform, platform)));
  const tracked = new Set(existing.map((r) => String((r.e as Record<string, unknown> | null)?.campaignId ?? "")).filter(Boolean));
  const currency = (await listWorkspaceAccounts(userId).catch(() => [])).find((a) => a.platform === platform && a.id === acct)?.currency;
  const pbCache = new Map<string, Awaited<ReturnType<typeof getActivePlaybook>>>();

  let n = 0;
  for (const c of live) {
    const id = String(c.id ?? "");
    if (!id || tracked.has(id) || /REMOVED|ARCHIVED|DELETED/i.test(String(c.status ?? ""))) continue;
    const key = platform === "google_ads" ? (GOOGLE_TYPE[String(c.channelType ?? "")] ?? "google_search") : (META_TYPE[String(c.objective ?? "")] ?? "meta_traffic");
    if (!pbCache.has(key)) pbCache.set(key, await getActivePlaybook(userId, key));
    const pb = pbCache.get(key) ?? (await getActivePlaybook(userId, platform === "google_ads" ? "google_search" : "meta_traffic"));
    if (!pb) throw new Error("Default playbook missing");
    // google_list_campaigns returns dailyBudget in the account currency (was labelled "dailyBudgetUsd"); Meta in minor units.
    const dailyBudget = platform === "google_ads" ? Number(c.dailyBudget ?? c.dailyBudgetUsd ?? 0) : Number(c.daily_budget ?? 0) / 100;
    await db.insert(agentRuns).values({
      id: randomUUID(), userId, kind: "import", platform, campaignType: pb.key, playbookId: pb.id,
      adAccountId: acct, status: "live", stage: "done",
      brief: { campaignType: pb.key, businessName: String(c.name ?? id), product: String(c.name ?? id), landingPageUrl: "", dailyBudget, locations: [], adAccountId: acct, ...(currency ? { currency } : {}) },
      createdEntities: { campaignId: id, importedName: c.name ?? null, channelType: c.channelType ?? c.objective ?? null, liveStatus: c.status ?? null },
    });
    tracked.add(id);
    n++;
  }
  // Imported campaigns removed in the ad platform since: close them (only when the list is complete).
  if (live.length < LIMIT) {
    const removed = new Set(live.filter((c) => /REMOVED|ARCHIVED|DELETED/i.test(String(c.status ?? ""))).map((c) => String(c.id)));
    const present = new Set(live.map((c) => String(c.id)));
    for (const r of existing) {
      const cid = String((r.e as any)?.campaignId ?? "");
      if (r.kind !== "import" || r.status !== "live" || !cid || normId(platform, r.adAccountId ?? "") !== acct) continue;
      if (removed.has(cid) || !present.has(cid)) {
        await db.update(agentRuns).set({ status: "cancelled", error: "Removed in the ad platform", updatedAt: new Date() }).where(eq(agentRuns.id, r.id));
      }
    }
  }
  return n;
}

const lastAutoImport = new Map<string, number>();
/** Keeps the Factory's view of these accounts current (at most every 10 minutes per account). Never throws. */
export async function autoImport(userId: string, accounts: { platform: string; id: string }[], maxAgeMs = 10 * 60_000): Promise<void> {
  for (const a of accounts.slice(0, MAX_AUTO_IMPORT)) {
    const plat = a.platform === "meta_ads" ? "meta_ads" : a.platform === "google_ads" ? "google_ads" : null;
    if (!plat) continue;
    const k = `${userId}:${plat}:${normId(plat, a.id)}`;
    if (Date.now() - (lastAutoImport.get(k) ?? 0) < maxAgeMs) continue;
    lastAutoImport.set(k, Date.now());
    try { await importCampaigns(userId, plat, a.id); }
    catch (e) { lastAutoImport.delete(k); logger.warn({ account: a.id, err: (e as Error).message.slice(0, 200) }, "auto import failed"); }
  }
}
const MAX_AUTO_IMPORT = 50;

export async function submitOperations(userId: string, ops: Operation[], batchName: string): Promise<OperationResult[]> {
  return withWorkspaceLock(userId, () => submitOperationsUnlocked(userId, ops, batchName));
}
async function submitOperationsUnlocked(userId: string, ops: Operation[], batchName: string): Promise<OperationResult[]> {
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
      if (o.type === "edit") {
        // A new campaign still waiting for review is not edited in place: the change becomes "Request changes"
        // (a corrected copy, built PAUSED), exactly like the button on its review page.
        const target = await ownRun(userId, o.runId);
        if (target && target.status === "awaiting_review" && !CHANGE_KINDS_SVC.has(target.kind) && target.kind !== "import") {
          const r = await review(userId, target, "revise", o.instruction, o.briefChanges);
          results.push({ index: i, type: "revise", ok: true, runId: (r as { runId: string }).runId });
        } else results.push({ index: i, type: o.type, ok: true, runId: await createEdit(userId, o.runId, o.instruction) });
      }
      else if (o.type === "optimize") { await triggerOptimize(userId, o.runId); results.push({ index: i, type: o.type, ok: true, runId: o.runId }); }
      else if (o.type === "import") results.push({ index: i, type: o.type, ok: true, imported: await importCampaigns(userId, o.platform, o.adAccountId) });
    } catch (e) {
      results.push({ index: i, type: o.type, ok: false, errors: [(e as Error).message] });
    }
  }
  return results.sort((a, b) => a.index - b.index);
}

export type Decision = "approve" | "reject" | "revise";

const CHANGE_KINDS_SVC = new Set(["edit", "optimize"]);

export async function review(userId: string, run: AgentRun, decision: Decision, notes: string | undefined, briefChanges?: Record<string, unknown>) {
  return withWorkspaceLock(run.userId, async () => {
    // Re-read inside the lock: another reviewer may have decided a moment ago.
    const [fresh] = await db.select().from(agentRuns).where(eq(agentRuns.id, run.id)).limit(1);
    return reviewUnlocked(userId, fresh ?? run, decision, notes, briefChanges);
  });
}

/** Fields a change request may not touch (they decide which account / campaign type it is). */
const FIXED_FIELDS = new Set(["adAccountId", "campaignType", "platform", "currency"]);
/** Fields whose change only affects the ads / budget step: no new plan or research needed. */
const LIGHT_FIELDS = new Set(["dailyBudget", "maxCpc", "phone", "whatsappPhone", "offers", "typologyPrices", "startingPrice", "usps", "notes", "amenities", "nearbyPlaces", "audience"]);

/** Applies settings changes of a "Request changes" to the brief, checked by the brief schema. */
function changedBrief(run: AgentRun, changes: Record<string, unknown> | undefined): { brief: Brief; keys: string[] } {
  const cur = run.brief as Brief;
  const keys = Object.keys(changes ?? {}).filter((k) => changes![k] !== undefined && JSON.stringify(changes![k]) !== JSON.stringify((cur as any)[k]));
  if (!keys.length) return { brief: cur, keys: [] };
  const fixed = keys.filter((k) => FIXED_FIELDS.has(k));
  if (fixed.length) throw new Error(`${fixed.join(", ")} cannot change in a change request (start a new campaign for another account or type)`);
  const next = BriefSchema.safeParse({ ...cur, ...Object.fromEntries(keys.map((k) => [k, changes![k]])) });
  if (!next.success) throw new Error(`The change is not valid: ${next.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return { brief: next.data, keys };
}
async function reviewUnlocked(userId: string, run: AgentRun, decision: Decision, notes: string | undefined, briefChanges?: Record<string, unknown>) {
  if (run.status !== "awaiting_review") throw new Error(`Run is ${run.status}, not awaiting review`);
  if (decision === "revise" && !notes?.trim()) throw new Error("Notes are required to request changes");
  // New campaigns are never switched on by the panel: the user turns them on in Google Ads / Meta, and the
  // launch watch (worker → sync) marks them live. Only edits/optimisations of existing campaigns are applied here.
  if (decision === "approve" && !CHANGE_KINDS_SVC.has(run.kind)) {
    throw new Error("New campaigns are turned on by you in Google Ads / Meta, not from the panel. It stays PAUSED here; once you switch it on there, the panel marks it Live by itself (checked every 15 minutes).");
  }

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
  // Settings changes (budget, locations, phone…) go into the new brief; new places / project facts need a fresh plan + research.
  const { brief: newBrief, keys } = changedBrief(run, briefChanges);
  const fresh = keys.some((k) => !LIGHT_FIELDS.has(k));
  const startStage = fresh ? "strategize" : "compose";
  const changeNote = keys.length ? `\nSettings changed: ${keys.map((k) => `${k} → ${JSON.stringify((newBrief as any)[k])}`).join("; ")}` : "";
  const newId = randomUUID();
  await db.insert(agentRuns).values({
    id: newId, batchId: run.batchId, userId: run.userId, kind: "recreate", platform: run.platform, campaignType: run.campaignType,
    playbookId: run.playbookId, adAccountId: run.adAccountId, brief: newBrief, strategy: run.strategy, research: run.research,
    spec: run.spec, reviewNotes: `${notes!}${changeNote}`, sourceCampaignId: run.id, stage: startStage, chatSessionId: run.chatSessionId,
  });
  await db.update(agentRuns).set({ status: "rejected", reviewNotes: `Superseded by revision ${newId}: ${notes}`, updatedAt: new Date() })
    .where(eq(agentRuns.id, run.id));
  await logEvent(run.id, "review", "info", `Revision ${newId} created. Paused entities from this run were left paused: ${JSON.stringify(run.createdEntities)}`);
  await enqueue({ runId: newId, stage: startStage, priority: 60 });
  return { runId: newId };
}

