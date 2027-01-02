import { progressFor, type RunProgress } from "../agentic/progress.js";
import { applyPages, applySites, applyStatus, undoSite } from "../agentic/landingApply.js";
import { platformEnabled, platformsOff } from "../lib/platformKeys.js";
import { UNFINISHED, discardRuns } from "../agentic/discard.js";
import { accessOf, accountAllowed, checkOperationsAccess, platformAllowed, runAllowed, type Access } from "../lib/access.js";
import { runPreflight } from "../agentic/accountChecks.js";
import { explainError, looksTechnical } from "../utils/plainError.js";
import { actorOf } from "../lib/team.js";
import { processJob } from "../agentic/pipeline.js";
import { ccIdentity, runBrainWork } from "../agentic/chat/claudeCode.js";
import { autoBrainRuns, autoBrainStatus } from "../agentic/autoBrain.js";
import { accountLogFor, accountStatusFor, checkWorkspace } from "../agentic/accountHealth.js";
import { appealDetail, appealIntake, appealsFor, getCompany, markAppeal, redoAppeal, rewriteReport, saveCompany, startAppeal } from "../agentic/appeals.js";
import { fixPages, startFix, undoFix } from "../agentic/appealFix.js";
import { createLeadConversion, importBuckets, removeKey, saveKey, saveSites, scanPages, scanReport, scansFor, startScan, testBuckets } from "../agentic/landingTags.js";
import { deniedText, type Perm } from "../lib/permissions.js";
import { accountSeries, periodSummary, watchItems, watchedAccounts, WATCH_LIMIT } from "../agentic/perfWatch.js";
import { callTool } from "../agentic/toolBridge.js";
import { listWorkspaceAccounts } from "../agentic/chat/scope.js";
import express, { Router, type Request, type Response } from "express";
import { checkSheet, SHEET_FIELDS } from "../agentic/bulkSheet.js";
import { randomUUID } from "crypto";
import { db, pool, agentBatches, agentRuns, agentRunEvents, agentApprovals, agentPlaybooks, llmKeys, type AgentRun } from "@workspace/db";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { requireSession, getSessionUser } from "../middlewares/sessionAuth.js";
import { isAdminUser } from "../middlewares/adminOnly.js";
import { compare } from "bcryptjs";
import { users } from "@workspace/db";
import { readSettings, resetSettings, saveSettings } from "../agentic/settings.js";
import { encryptToken } from "../lib/tokenCrypto.js";
import { BriefSchema, type Brief, type PlaybookDefinition, type Stage } from "../agentic/types.js";
import { enqueue, enqueueMany, cancelRunJobs, queueStats } from "../agentic/queue.js";
import {
  getActivePlaybook, resolvePlaybookKey, savePlaybookVersion, checkPlaybookDefinition,
} from "../agentic/playbooks/store.js";
import { DEFAULT_PLAYBOOKS } from "../agentic/playbooks/defaults.js";
import { accountGroupKey } from "../agentic/pipeline.js";
import { missingBriefFields } from "../agentic/agents/validator.js";
import { logEvent } from "../agentic/events.js";
import { createBatch, submitOperations, triggerOptimize, review, type Decision, type Operation } from "../agentic/service.js";
import { runIntake } from "../agentic/agents/intake.js";
import { decideKnowledge } from "../agentic/knowledge/store.js";
import { DATASETS } from "../agentic/knowledge/seed.js";
import { knowledgeItems } from "@workspace/db";

const router = Router();
router.use(requireSession);

const MAX_BATCH = Number(process.env.AGENTIC_MAX_BATCH ?? 5000);

// Everything here works in the user's WORKSPACE (team members use the owner's): id = workspace id.
// actorId/canApprove identify the person, for approvals and audit.
async function userOr401(req: Request, res: Response) {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return null; }
  const a = await actorOf(user);
  return { ...user, id: a.workspaceId, actorId: a.actorId, canApprove: a.canApprove, role: a.role, perms: a.perms, access: await accessOf(a.actorId) };
}
/** Role / permission check (lib/permissions.ts); a refusal is logged as "denied" by the activity log. */
function need(user: { perms: Set<Perm> }, p: Perm, res: Response): boolean {
  if (user.perms.has(p)) return true;
  res.status(403).json({ error: deniedText(p) }); return false;
}

async function ownRun(userId: string, runId: string, access?: Access): Promise<AgentRun | null> {
  const [run] = await db.select().from(agentRuns).where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, userId))).limit(1);
  // Team access: a member only sees / acts on campaigns of the platforms and accounts they may use.
  if (run && access && !runAllowed(access, run)) return null;
  return run ?? null;
}

// ─────────────── Playbooks (trainer process) ───────────────

router.get("/playbooks", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const out = [];
  for (const p of DEFAULT_PLAYBOOKS) {
    const active = await getActivePlaybook(user.id, p.key);
    if (!active) continue;
    if (!platformAllowed(user.access, active.platform)) continue; // Team access: only the person's platforms
    const def = active.definition as PlaybookDefinition;
    out.push({
      key: active.key, id: active.id, version: active.version, name: active.name, platform: active.platform,
      campaignType: active.campaignType, status: def.status, description: def.description,
      customized: active.ownerUserId === user.id, requiredBriefFields: def.requiredBriefFields,
    });
  }
  res.json({ playbooks: out });
});

router.get("/playbooks/:key", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const active = await getActivePlaybook(user.id, req.params.key);
  if (!active) { res.status(404).json({ error: "Playbook not found" }); return; }
  const versions = await db.select({ id: agentPlaybooks.id, version: agentPlaybooks.version, createdAt: agentPlaybooks.createdAt, ownerUserId: agentPlaybooks.ownerUserId })
    .from(agentPlaybooks)
    .where(and(eq(agentPlaybooks.key, req.params.key), or(isNull(agentPlaybooks.ownerUserId), eq(agentPlaybooks.ownerUserId, user.id))))
    .orderBy(desc(agentPlaybooks.createdAt));
  res.json({ playbook: active, versions });
});

router.put("/playbooks/:key", async (req, res) => {
  // Like Team settings: only the admin, with the password typed again.
  const user = await adminWithPassword(req, res); if (!user) return;
  const definition = req.body?.definition as PlaybookDefinition;
  const errors = checkPlaybookDefinition(definition);
  if (errors.length) { res.status(400).json({ error: "Invalid playbook", details: errors }); return; }
  try {
    const row = await savePlaybookVersion(user.id, req.params.key, definition, req.body?.name);
    res.json({ playbook: row });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

/** Reset to system default by deactivating the user's own versions. */
router.delete("/playbooks/:key", async (req, res) => {
  const user = await adminWithPassword(req, res); if (!user) return;
  await db.update(agentPlaybooks).set({ isActive: false })
    .where(and(eq(agentPlaybooks.key, req.params.key), eq(agentPlaybooks.ownerUserId, user.id)));
  res.json({ ok: true });
});

// ─────────────── Team settings (plain-words editor over playbooks + team lists) ───────────────

/** Saving / resetting team settings: only the owner or an admin, with their own password typed again. */
async function adminWithPassword(req: Request, res: Response, perm: Perm = "teamSettings.edit") {
  const user = await userOr401(req, res); if (!user) return null;
  if (!user.perms.has(perm)) { res.status(403).json({ error: deniedText(perm) }); return null; }
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!password) { res.status(400).json({ error: "Type your admin password to confirm." }); return null; }
  const [me] = await db.select({ passwordHash: users.passwordHash, email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  if (!me?.passwordHash) { res.status(400).json({ error: "Your login has no password (Google sign-in). Set a password on your profile first." }); return null; }
  if (!(await compare(password, me.passwordHash))) { res.status(403).json({ error: "Wrong password. Nothing was changed." }); return null; }
  return { ...user, email: me.email };
}

router.get("/team-settings", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const canEdit = user.perms.has("teamSettings.edit");
  res.json({ ...(await readSettings(user.id)), canEdit });
});

router.put("/team-settings", async (req, res) => {
  const user = await adminWithPassword(req, res); if (!user) return;
  const r = await saveSettings(user.id, user.email, (req.body?.values ?? {}) as Record<string, unknown>);
  if (!r.saved && r.errors.length) { res.status(400).json({ error: r.errors.join(" · ") }); return; }
  res.json({ ...r, ...(await readSettings(user.id)) });
});

router.post("/team-settings/reset", async (req, res) => {
  const user = await adminWithPassword(req, res); if (!user) return;
  const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).map(String) : undefined;
  const r = await resetSettings(user.id, user.email, ids);
  res.json({ ...r, ...(await readSettings(user.id)) });
});

// ─────────────── Batches (bulk creation) ───────────────

router.post("/batches", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const briefs = Array.isArray(req.body?.briefs) ? req.body.briefs : null;
  if (!briefs || briefs.length === 0) { res.status(400).json({ error: "briefs[] is required" }); return; }
  if (briefs.length > MAX_BATCH) { res.status(400).json({ error: `Max ${MAX_BATCH} briefs per batch` }); return; }
  const noAccess = await checkOperationsAccess(user.access, user.id, briefs.map((b: unknown) => ({ type: "create", brief: b })));
  if (noAccess.length) { res.status(403).json({ error: `No access. ${noAccess.join(" ")}` }); return; }
  const r = await createBatch(user.id, String(req.body?.name ?? `Batch ${new Date().toISOString().slice(0, 16)}`), briefs);
  if (!r.batchId) { res.status(400).json({ error: "No valid briefs", rejected: r.rejected }); return; }
  res.status(201).json({ batchId: r.batchId, accepted: r.accepted, rejected: r.rejected });
});

/** Mixed operations from any input mode (CSV with an `operation` column, chat drafts, API). */
router.post("/operations", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const ops = Array.isArray(req.body?.operations) ? (req.body.operations as Operation[]) : null;
  if (!ops?.length) { res.status(400).json({ error: "operations[] is required" }); return; }
  if (ops.length > MAX_BATCH) { res.status(400).json({ error: `Max ${MAX_BATCH} operations` }); return; }
  const bad = ops.findIndex((o) => !o || !["create", "edit", "optimize", "import"].includes((o as { type?: string }).type ?? ""));
  if (bad >= 0) { res.status(400).json({ error: `operations[${bad}].type must be create | edit | optimize | import` }); return; }
  const noAccess = await checkOperationsAccess(user.access, user.id, ops as unknown as Record<string, any>[]);
  if (noAccess.length) { res.status(403).json({ error: `No access. ${noAccess.join(" ")}` }); return; }
  const results = await submitOperations(user.id, ops, String(req.body?.name ?? `Operations ${new Date().toISOString().slice(0, 16)}`));
  res.status(201).json({ results });
});

/**
 * Sheet check for the Factory upload (CSV or Excel, raw body): same reader, column mapping and checks as the chat's
 * bulk sheet. Optional manual mapping in X-Mapping (JSON array, one field per column, "" = ignore). Nothing is saved.
 */
router.post("/sheet/check", express.raw({ type: () => true, limit: "20mb" }), async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || !buf.length) { res.status(400).json({ error: "Empty file" }); return; }
  let mapping: string[] | undefined;
  try { const m = req.header("x-mapping"); if (m) mapping = (JSON.parse(decodeURIComponent(m)) as unknown[]).map((x) => String(x ?? "")); }
  catch { res.status(400).json({ error: "Bad column mapping" }); return; }
  const name = decodeURIComponent(String(req.header("x-file-name") ?? "sheet.csv"));
  const mime = String(req.header("content-type") ?? "text/csv").split(";")[0].trim().toLowerCase();
  const r = await checkSheet(user.id, buf, name, mime, { mapping, maxRows: MAX_BATCH });
  res.json({ ...r, fields: SHEET_FIELDS });
});

/** Chat intake: conversation in, draft operations out (nothing runs until /operations). */
router.post("/chat", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  if (!messages.length) { res.status(400).json({ error: "messages[] is required" }); return; }
  try {
    res.json(await runIntake(user.id, messages.map((m: { role?: string; content?: unknown }) => ({
      role: m.role === "assistant" ? "assistant" as const : "user" as const, content: String(m.content ?? "").slice(0, 8000),
    }))));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

router.get("/batches", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.view", res)) return;
  let batches = await db.select().from(agentBatches).where(eq(agentBatches.userId, user.id)).orderBy(desc(agentBatches.createdAt)).limit(100);
  const ids = batches.map((b) => b.id);
  let counts: any[] = [];
  if (ids.length && !user.access.full) {
    // Team access: only batches (and counts) of campaigns this person may see.
    const runs = (await pool.query(`SELECT batch_id, status, platform, ad_account_id FROM agent_runs WHERE batch_id = ANY($1) AND kind <> 'optimize'`, [ids])).rows
      .filter((r: any) => runAllowed(user.access, { platform: r.platform, adAccountId: r.ad_account_id }));
    const m = new Map<string, number>();
    for (const r of runs) m.set(`${r.batch_id}|${r.status}`, (m.get(`${r.batch_id}|${r.status}`) ?? 0) + 1);
    counts = [...m].map(([k, n]) => ({ batch_id: k.split("|")[0], status: k.split("|")[1], n }));
    const keep = new Set(counts.map((c) => c.batch_id));
    batches = batches.filter((b) => keep.has(b.id));
  } else if (ids.length) counts = (await pool.query(
    `SELECT batch_id, status, COUNT(*)::int AS n FROM agent_runs WHERE batch_id = ANY($1) AND kind <> 'optimize' GROUP BY batch_id, status`, [ids],
  )).rows;
  res.json({
    batches: batches.map((b) => ({
      ...b,
      counts: Object.fromEntries(counts.filter((c: any) => c.batch_id === b.id).map((c: any) => [c.status, c.n])),
    })),
  });
});

// ─────────────── Runs ───────────────

router.get("/runs", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.view", res)) return;
  const conds = [eq(agentRuns.userId, user.id)];
  if (typeof req.query.status === "string") conds.push(eq(agentRuns.status, req.query.status));
  if (typeof req.query.batchId === "string") conds.push(eq(agentRuns.batchId, req.query.batchId));
  if (typeof req.query.kind === "string") conds.push(eq(agentRuns.kind, req.query.kind));
  const limit = Math.min(Number(req.query.limit ?? 200), 1000);
  const runs = await db.select({
    id: agentRuns.id, batchId: agentRuns.batchId, kind: agentRuns.kind, platform: agentRuns.platform,
    campaignType: agentRuns.campaignType, status: agentRuns.status, stage: agentRuns.stage, error: agentRuns.error,
    brief: agentRuns.brief, llmCostMicros: agentRuns.llmCostMicros, sourceCampaignId: agentRuns.sourceCampaignId,
    driftAt: agentRuns.driftAt, syncedAt: agentRuns.syncedAt,
    createdAt: agentRuns.createdAt, updatedAt: agentRuns.updatedAt,
    // The campaign's own name (from the spec) so bulk runs for one client can be told apart in lists.
    campaignName: sql<string | null>`${agentRuns.spec}->>'campaignName'`,
    // For plain lists: which ad account, the name in the ad platform (imports), and whether it is on there.
    adAccountId: agentRuns.adAccountId,
    importedName: sql<string | null>`${agentRuns.createdEntities}->>'importedName'`,
    platformStatus: sql<string | null>`coalesce(${agentRuns.createdEntities}->'__snapshot'->'state'->'campaign'->>'effective_status', ${agentRuns.createdEntities}->'__snapshot'->'state'->'campaign'->>'status', ${agentRuns.createdEntities}->>'liveStatus')`,
  }).from(agentRuns).where(and(...conds)).orderBy(desc(agentRuns.updatedAt)).limit(limit);
  const visible = runs.filter((r) => runAllowed(user.access, r));
  const progress = await progressFor(visible).catch(() => ({} as Record<string, RunProgress>));
  res.json({ runs: visible.map((r) => ({ ...r, errorPlain: r.error ? explainError(r.error) : null, progress: progress[r.id] ?? null })) });
});

router.get("/runs/:id", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.view", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  const events = await db.select().from(agentRunEvents).where(eq(agentRunEvents.runId, run.id)).orderBy(asc(agentRunEvents.id));
  const approvals = await db.select().from(agentApprovals).where(eq(agentApprovals.runId, run.id)).orderBy(asc(agentApprovals.id));
  // Plain-English versions for people; the raw text stays in the original fields.
  const warnings = ((run.validation as { warnings?: string[] } | null)?.warnings ?? []);
  res.json({
    run: {
      ...run,
      errorPlain: run.error ? explainError(run.error) : null,
      warningsPlain: warnings.map((w) => (looksTechnical(w) ? explainError(w) : null)),
      progress: (await progressFor([run]).catch(() => ({} as Record<string, RunProgress>)))[run.id] ?? null,
    },
    events: events.map((e) => ({ ...e, plain: e.type === "error" || looksTechnical(e.message) ? explainError(e.message) : null })),
    approvals,
  });
});

router.post("/runs/:id/review", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.view", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  const decision = req.body?.decision as Decision;
  if (!["approve", "reject", "revise"].includes(decision)) { res.status(400).json({ error: "decision must be approve | reject | revise" }); return; }
  if (decision === "approve" && !user.canApprove) { res.status(403).json({ error: "Only the account owner or a reviewer can approve go-live. Ask them to approve this run." }); return; }
  try {
    const changes = req.body?.briefChanges && typeof req.body.briefChanges === "object" ? req.body.briefChanges as Record<string, unknown> : undefined;
    res.json(await review(user.actorId, run, decision, req.body?.notes, decision === "revise" ? changes : undefined));
  } catch (e) {
    res.status(409).json({ error: (e as Error).message });
  }
});

// Re-run the go-live preflight on fresh account data (e.g. after fixing something in the ad panel). Read-only.
router.post("/runs/:id/preflight", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  if (run.status !== "awaiting_review" || run.kind === "optimize" || run.kind === "edit") {
    res.status(409).json({ error: "Preflight applies to new builds awaiting review" }); return;
  }
  try {
    // The reviewer confirms the RERA QR code is on the creatives (R3); recorded on the brief with who/when.
    if (req.body?.confirmReraQr === true) {
      run.brief = { ...((run.brief as object) ?? {}), reraQrOnImages: true, reraQrConfirmedBy: user.email ?? user.id, reraQrConfirmedAt: new Date().toISOString() };
    }
    const preflight = await runPreflight(run);
    await db.update(agentRuns).set({ brief: run.brief as any, validation: { ...((run.validation as object) ?? {}), preflight }, updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
    res.json({ preflight });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

router.post("/runs/bulk-review", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.view", res)) return;
  const ids: string[] = Array.isArray(req.body?.runIds) ? req.body.runIds.slice(0, 2000) : [];
  const decision = req.body?.decision as Decision;
  if (!ids.length || !["approve", "reject"].includes(decision)) {
    res.status(400).json({ error: "runIds[] and decision (approve | reject) required" }); return;
  }
  if (decision === "approve" && !user.canApprove) { res.status(403).json({ error: "Only the account owner or a reviewer can approve go-live." }); return; }
  const runs = (await db.select().from(agentRuns).where(and(eq(agentRuns.userId, user.id), inArray(agentRuns.id, ids)))).filter((r) => runAllowed(user.access, r));
  const results = [];
  for (const run of runs) {
    try { results.push({ id: run.id, ok: true, ...(await review(user.actorId, run, decision, req.body?.notes)) }); }
    catch (e) { results.push({ id: run.id, ok: false, error: (e as Error).message }); }
  }
  res.json({ results });
});

// ─────────────── Performance (read only) ───────────────
// Spend, clicks, leads per ad account that has campaigns in the panel. Reads only; cached 30 minutes.
const perfCache = new Map<string, { at: number; data: unknown }>();
const PERF_RANGES: Record<string, { google: string; meta: string }> = {
  "7": { google: "LAST_7_DAYS", meta: "last_7d" }, "14": { google: "LAST_14_DAYS", meta: "last_14d" }, "30": { google: "LAST_30_DAYS", meta: "last_30d" },
};
const LEAD_ACTIONS = new Set(["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead", "onsite_web_lead"]);

router.get("/performance", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "performance.view", res)) return;
  const days = PERF_RANGES[String(req.query.days ?? "7")] ? String(req.query.days ?? "7") : "7";
  const key = `${user.id}:${user.access.full ? "all" : user.actorId}:${days}`;
  const hit = perfCache.get(key);
  if (hit && req.query.fresh !== "1" && Date.now() - hit.at < 30 * 60_000) { res.json(hit.data); return; }
  const { rows } = await pool.query(
    `SELECT platform, ad_account_id, COUNT(*) FILTER (WHERE status = 'live' AND upper(coalesce(created_entities->'__snapshot'->'state'->'campaign'->>'effective_status',
       created_entities->'__snapshot'->'state'->'campaign'->>'status', created_entities->>'liveStatus', 'ENABLED')) IN ('ENABLED','ACTIVE'))::int AS live, COUNT(*)::int AS total
     FROM agent_runs WHERE user_id = $1 AND ad_account_id IS NOT NULL AND kind IN ('create','recreate','import')
       AND status NOT IN ('cancelled','rejected') GROUP BY 1, 2`, [user.id]);
  // Accounts added by hand ("Add account"): same numbers, marked so they can be removed.
  const watched = await watchedAccounts(user.id);
  for (const w of watched) {
    const r = rows.find((x: any) => x.platform === w.platform && String(x.ad_account_id).replace(/-/g, "") === w.account_id);
    if (r) r.watched = true; else rows.push({ platform: w.platform, ad_account_id: w.account_id, live: 0, total: 0, watched: true });
  }
  const known = await listWorkspaceAccounts(user.id).catch(() => []);
  const ctx = { userId: user.id, allowGoLive: false };
  const n = (v: unknown) => Number(String(v ?? "0").replace(/,/g, "")) || 0;
  const accounts = await Promise.all(rows.filter((r: any) => platformEnabled(r.platform) && accountAllowed(user.access, r.platform, r.ad_account_id)).map(async (r: any) => {
    const acc = known.find((k) => k.platform === r.platform && k.id === r.ad_account_id);
    const base = { platform: r.platform, id: r.ad_account_id, name: acc?.name ?? null, currency: acc?.currency ?? null, liveCampaigns: r.live, campaigns: r.total, watched: !!r.watched };
    try {
      if (r.platform === "google_ads") {
        const out = await callTool(ctx, "google_get_account_performance_summary", { customerId: r.ad_account_id, dateRange: PERF_RANGES[days].google });
        if (!out.ok || !out.json) return { ...base, error: out.text.slice(0, 300) };
        const j = out.json as any;
        return { ...base, spend: n(j.total_spend), clicks: n(j.clicks), impressions: n(j.impressions), leads: n(j.conversions) };
      }
      const out = await callTool(ctx, "meta_get_insights", { objectId: r.ad_account_id, datePreset: PERF_RANGES[days].meta });
      if (!out.ok || !Array.isArray(out.json)) return { ...base, error: out.text.slice(0, 300) };
      const list = out.json as any[];
      return { ...base, spend: list.reduce((s, c) => s + n(c.spend), 0), clicks: list.reduce((s, c) => s + n(c.clicks), 0),
        impressions: list.reduce((s, c) => s + n(c.impressions), 0),
        leads: list.reduce((s, c) => s + (c.actions ?? []).filter((x: any) => LEAD_ACTIONS.has(x.action_type)).reduce((a: number, x: any) => a + n(x.value), 0), 0) };
    } catch (e) { return { ...base, error: (e as Error).message.slice(0, 300) }; }
  }));
  // Account status (suspended / closed) from the 6-hourly check, so a suspended account is not read as "just quiet".
  const { rows: st } = await pool.query<{ platform: string; account_id: string; status: string }>(
    `SELECT platform, account_id, status FROM ad_account_status WHERE workspace_id = $1 AND status <> 'ENABLED'`, [user.id]).catch(() => ({ rows: [] as any[] }));
  const stOf = new Map(st.map((x) => [`${x.platform}:${x.account_id}`, x.status]));
  for (const a of accounts as any[]) { const v = stOf.get(`${a.platform}:${String(a.id).replace(/-/g, "")}`); if (v) a.accountStatus = v; }
  // Day-by-day numbers (one read per Google account): previous period, this month + estimate, trend, "needs a look".
  await Promise.all((accounts as any[]).filter((a) => a.platform === "google_ads" && !a.error && !a.accountStatus).map(async (a) => {
    const s = await accountSeries(user.id, String(a.id).replace(/-/g, ""), req.query.fresh === "1").catch(() => null);
    if (!s) return;
    Object.assign(a, periodSummary(s, Number(days)));
    const cur = a.currency ? String(a.currency) : "";
    const fmt = (v: number) => (cur === "INR" || !cur ? `₹${Math.round(v).toLocaleString("en-IN")}` : `${cur} ${Math.round(v).toLocaleString("en-IN")}`);
    a.watch = watchItems(s, fmt);
  }));
  const data = { days: Number(days), checkedAt: new Date().toISOString(), accounts, platformsOff: platformsOff() };
  perfCache.set(key, { at: Date.now(), data });
  res.json(data);
});

/** Active accounts that can be added to Performance (from the 6-hourly status list, so no extra Google call). */
router.get("/performance/watchable", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "performance.view", res)) return;
  const q = String(req.query.q ?? "").trim().toLowerCase().replace(/-/g, "");
  const { rows } = await pool.query<{ platform: string; account_id: string; name: string | null }>(
    `SELECT s.platform, s.account_id, s.name FROM ad_account_status s WHERE s.workspace_id = $1 AND s.status = 'ENABLED'
       AND NOT EXISTS (SELECT 1 FROM perf_watch_accounts w WHERE w.workspace_id = s.workspace_id AND w.platform = s.platform AND w.account_id = s.account_id)
       AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.user_id = s.workspace_id AND r.platform = s.platform AND regexp_replace(r.ad_account_id, '-', '', 'g') = s.account_id
                         AND r.kind IN ('create','recreate','import') AND r.status NOT IN ('cancelled','rejected'))
       AND ($2 = '' OR s.account_id LIKE '%' || $2 || '%' OR replace(lower(coalesce(s.name, '')), '-', '') LIKE '%' || $2 || '%')
     ORDER BY (s.name IS NULL OR replace(s.name, '-', '') = s.account_id), s.name`, [user.id, q]);
  // The panel's own saved list (no Google call): all matches counted, shown a page at a time.
  const all = rows.filter((r) => platformEnabled(r.platform) && accountAllowed(user.access, r.platform, r.account_id));
  const show = Math.min(Math.max(Number(req.query.show) || 50, 1), 2000);
  const watched = (await watchedAccounts(user.id)).length;
  res.json({ accounts: all.slice(0, show).map((r) => ({ platform: r.platform, id: r.account_id, name: r.name && r.name.replace(/-/g, "") !== r.account_id ? r.name : null })), total: all.length, watched, limit: WATCH_LIMIT });
});
router.post("/performance/watch", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "performance.view", res)) return;
  const platform = String(req.body?.platform ?? ""), id = String(req.body?.accountId ?? "").replace(/-/g, "");
  if (platform !== "google_ads" || !/^\d{10}$/.test(id)) { res.status(400).json({ error: "Pick a Google Ads account." }); return; }
  if (!accountAllowed(user.access, platform, id)) { res.status(403).json({ error: "You do not have access to this account." }); return; }
  const { rows: st } = await pool.query(`SELECT status FROM ad_account_status WHERE workspace_id = $1 AND platform = $2 AND account_id = $3`, [user.id, platform, id]);
  if (st[0]?.status !== "ENABLED") { res.status(400).json({ error: "Only active accounts can be added (this one is suspended, closed or not found)." }); return; }
  if ((await watchedAccounts(user.id)).length >= WATCH_LIMIT) { res.status(400).json({ error: `Up to ${WATCH_LIMIT} added accounts. Remove one first.` }); return; }
  await pool.query(`INSERT INTO perf_watch_accounts (workspace_id, platform, account_id, added_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [user.id, platform, id, user.actorId]);
  for (const k of perfCache.keys()) if (k.startsWith(`${user.id}:`)) perfCache.delete(k);
  res.json({ ok: true });
});
router.delete("/performance/watch/:platform/:accountId", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "performance.view", res)) return;
  const platform = String(req.params.platform), id = String(req.params.accountId).replace(/-/g, "");
  if (!accountAllowed(user.access, platform, id)) { res.status(403).json({ error: "You do not have access to this account." }); return; }
  await pool.query(`DELETE FROM perf_watch_accounts WHERE workspace_id = $1 AND platform = $2 AND account_id = $3`, [user.id, platform, id]);
  for (const k of perfCache.keys()) if (k.startsWith(`${user.id}:`)) perfCache.delete(k);
  res.json({ ok: true });
});

/** Keyword Planner forecast for a built (or planned) Google Search campaign: what its budget can buy. Read only, cached 6 h. */
const forecastCache = new Map<string, { at: number; data: unknown }>();
router.get("/runs/:id/forecast", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.view", res)) return;
  const { rows } = await pool.query(`SELECT id, platform, campaign_type, ad_account_id, brief, spec, updated_at FROM agent_runs WHERE id = $1 AND user_id = $2`, [String(req.params.id), user.id]);
  const run = rows[0];
  if (!run || !runAllowed(user.access, { platform: run.platform, adAccountId: run.ad_account_id })) { res.status(404).json({ error: "Not found" }); return; }
  const spec = (run.spec ?? {}) as any, brief = (run.brief ?? {}) as any;
  const groups = Array.isArray(spec.adGroups) ? spec.adGroups : [];
  const keywords = groups.flatMap((g: any) => (g.keywords ?? []).map((k: any) => ({ text: String(k.text ?? k), matchType: k.matchType ?? "PHRASE" }))).slice(0, 200);
  if (run.platform !== "google_ads" || !keywords.length || !run.ad_account_id) { res.json({ available: false }); return; }
  const key = `${run.id}:${new Date(run.updated_at).getTime()}`;
  const hit = forecastCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600_000) { res.json(hit.data); return; }
  const bids = groups.map((g: any) => Number(g.cpcBidMicros ?? 0) / 1_000_000).filter((x: number) => x > 0);
  const maxCpc = bids.length ? Math.max(...bids) : Number(brief.maxCpc ?? 0) || 50;
  const out = await callTool({ userId: user.id, allowGoLive: false }, "google_forecast_keywords", {
    customerId: run.ad_account_id, keywords, maxCpc, locationIds: Array.isArray(spec.locationIds) ? spec.locationIds.slice(0, 50) : undefined, dailyBudget: Number(brief.dailyBudget ?? 0) || undefined,
  });
  const data = out.ok ? { available: true, maxCpc, dailyBudget: Number(brief.dailyBudget ?? 0) || null, keywords: keywords.length, ...(out.json as object) } : { available: false, error: out.text.slice(0, 200) };
  forecastCache.set(key, { at: Date.now(), data });
  res.json(data);
});

/** One account's campaigns for the same period (opened on the Performance page). Read only; cached 30 min. */
router.get("/performance/:platform/:accountId/campaigns", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "performance.view", res)) return;
  const platform = String(req.params.platform), accountId = String(req.params.accountId);
  const days = PERF_RANGES[String(req.query.days ?? "7")] ? String(req.query.days ?? "7") : "7";
  if (!["google_ads", "meta_ads"].includes(platform) || !platformEnabled(platform) || !accountAllowed(user.access, platform, accountId)) {
    res.status(403).json({ error: "Not available for this account." }); return;
  }
  const key = `camp:${user.id}:${platform}:${accountId}:${days}`;
  const hit = perfCache.get(key);
  if (hit && req.query.fresh !== "1" && Date.now() - hit.at < 30 * 60_000) { res.json(hit.data); return; }
  const ctx = { userId: user.id, allowGoLive: false };
  const n = (v: unknown) => Number(String(v ?? "0").replace(/[,%]/g, "")) || 0;
  let campaigns: { name: string; spend: number; clicks: number; impressions: number; leads: number }[] = [];
  if (platform === "google_ads") {
    // Same window as the account totals (LAST_N_DAYS in the account's own time zone).
    const out = await callTool(ctx, "google_get_performance", { customerId: accountId, dateRange: PERF_RANGES[days].google });
    if (!out.ok || !Array.isArray(out.json)) { res.status(502).json({ error: out.text.slice(0, 300) }); return; }
    campaigns = (out.json as any[]).map((c) => ({ name: String(c.campaign ?? "Campaign"), spend: n(c.spend ?? c.spendUsd), clicks: n(c.clicks), impressions: n(c.impressions), leads: n(c.conversions) }));
  } else {
    const out = await callTool(ctx, "meta_get_insights", { objectId: accountId, datePreset: PERF_RANGES[days].meta });
    if (!out.ok || !Array.isArray(out.json)) { res.status(502).json({ error: out.text.slice(0, 300) }); return; }
    campaigns = (out.json as any[]).map((c) => ({ name: String(c.campaign_name ?? "Campaign"), spend: n(c.spend), clicks: n(c.clicks), impressions: n(c.impressions),
      leads: (c.actions ?? []).filter((x: any) => LEAD_ACTIONS.has(x.action_type)).reduce((a: number, x: any) => a + n(x.value), 0) }));
  }
  campaigns = campaigns.filter((c) => c.spend > 0 || c.clicks > 0 || c.impressions > 0).sort((a, b) => b.spend - a.spend);
  const data = { days: Number(days), campaigns };
  perfCache.set(key, { at: Date.now(), data });
  res.json(data);
});

// ─────────────── "Do it now": AI work on the person's own Claude plan ───────────────
type BrainJob = { running: boolean; startedAt: number; finishedAt?: number; step: string; accepted: number; error?: string; text?: string };
const brainJobs = new Map<string, BrainJob>();

async function pendingBrain(workspaceId: string): Promise<number> {
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM brain_tasks WHERE user_id = $1 AND status IN ('pending','rejected')`, [workspaceId]);
  return rows[0]?.n ?? 0;
}

router.get("/brain/status", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const cc = await ccIdentity({ actorId: user.actorId, email: user.email });
  // Build steps (plan, ads, requested changes) run by themselves; improvement checks of live campaigns wait for a click.
  const { rows } = await pool.query<{ run_id: string | null; optimise: boolean }>(
    `SELECT t.run_id, (t.stage = 'optimize' OR t.kind = 'learner' OR r.kind = 'optimize' OR t.run_id IS NULL) AS optimise
     FROM brain_tasks t LEFT JOIN agent_runs r ON r.id = t.run_id WHERE t.user_id = $1 AND t.status IN ('pending','rejected')`, [user.id]);
  const working = autoBrainRuns();
  const auto = autoBrainStatus(user.actorId);
  res.json({
    pending: rows.length,
    buildPending: rows.filter((r) => !r.optimise).length,
    optimisePending: rows.filter((r) => r.optimise).length,
    autoWorking: new Set(rows.filter((r) => r.run_id && working.has(r.run_id)).map((r) => r.run_id)).size,
    canRun: !!cc && user.access.full,
    hasClaude: !!cc,
    job: brainJobs.get(user.id) ?? null,
    auto,
  });
});

router.post("/brain/work", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!user.access.full) { res.status(403).json({ error: "AI steps for the whole workspace are run by the account owner (or from your chat for your own campaigns)." }); return; }
  const cur = brainJobs.get(user.id);
  if (cur?.running) { res.status(409).json({ error: "Already working on it.", job: cur }); return; }
  if (!(await pendingBrain(user.id))) { res.status(409).json({ error: "Nothing is waiting for the AI right now." }); return; }
  const cc = await ccIdentity({ actorId: user.actorId, email: user.email });
  if (!cc) { res.status(400).json({ error: "Connect your Claude plan first: Ads Assistant → \"1. Your Claude (My Claude)\"." }); return; }
  const job: BrainJob = { running: true, startedAt: Date.now(), step: "Starting…", accepted: 0 };
  brainJobs.set(user.id, job);
  void runBrainWork(cc, (s) => { job.step = s; const m = /^(\d+) task/.exec(s); if (m) job.accepted = Number(m[1]); })
    .then((r) => { job.accepted = r.accepted; job.text = r.text; job.step = "Finished"; })
    .catch((e) => { job.error = (e as Error).message; job.step = "Stopped"; })
    .finally(() => { job.running = false; job.finishedAt = Date.now(); });
  res.status(202).json({ job });
});

// Ad account status (suspended / cancelled / closed): what this person may see, and a manual re-check.
router.get("/account-status", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  res.json(await accountStatusFor(user.id, user.actorId));
});
router.get("/account-status/log", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  res.json(await accountLogFor(user.id, user.actorId, String(req.query.from ?? ""), String(req.query.to ?? "")));
});
// Appeal helper: priority list + counts, prepare (study + report + draft), detail, mark sent / rejected / note.
router.get("/account-status/appeals", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  res.json(await appealsFor(user.id, user.actorId, String(req.query.from ?? ""), String(req.query.to ?? "")));
});
router.post("/account-status/appeals", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "appeals.use", res)) return;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  const r = await startAppeal(user.id, { actorId: user.actorId, email: me?.email ?? "" }, String(req.body?.accountId ?? ""), String(req.body?.reasonText ?? ""), { claims: req.body?.claims, runsUnder: req.body?.runsUnder, answers: req.body?.answers });
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json(r);
});
// Our company's details for appeals run in our name (Appeals → Our company details): read by the team, changed by an admin.
router.get("/account-status/appeal-company", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  res.json({ ...(await getCompany(user.id)), canEdit: await isAdminUser(user.actorId) });
});
router.put("/account-status/appeal-company", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!(await isAdminUser(user.actorId))) { res.status(403).json({ error: "Only an admin can change the company details" }); return; }
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  res.json(await saveCompany(user.id, me?.email ?? "", req.body ?? {}));
});
// Step 1 of Prepare appeal: questions for this reason and whose name the account runs under (one read, nothing saved).
router.post("/account-status/appeals/intake", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "appeals.use", res)) return;
  const r = await appealIntake(user.id, user.actorId, String(req.body?.accountId ?? ""), String(req.body?.reasonText ?? ""));
  if ("error" in r && r.error) { res.status(400).json({ error: r.error }); return; }
  res.json(r);
});
router.post("/account-status/appeals/:id/redo", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "appeals.use", res)) return;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  const r = await redoAppeal(user.id, { actorId: user.actorId, email: me?.email ?? "" }, Number(req.params.id), { claims: req.body?.claims, runsUnder: req.body?.runsUnder, answers: req.body?.answers });
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json({ ok: true });
});
router.get("/account-status/appeals/:id", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  const d = await appealDetail(user.id, user.actorId, Number(req.params.id));
  if (!d) { res.status(404).json({ error: "Appeal not found" }); return; }
  res.json(d);
});
router.post("/account-status/appeals/:id/mark", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "appeals.use", res)) return;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  const r = await markAppeal(user.id, { actorId: user.actorId, email: me?.email ?? "" }, Number(req.params.id), String(req.body?.status ?? ""), req.body?.note);
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json({ ok: true, ...(await appealDetail(user.id, user.actorId, Number(req.params.id))) });
});
// Owner (30 Dec 2026): one-click landing page fix for an appeal (appealFix.ts). It changes live pages (backup + Undo), so it
// needs Appeals + (Landing pages permission or admin), and access to the account.
async function appealFixUser(req: Request, res: Response) {
  const user = await userOr401(req, res); if (!user) return null;
  if (!need(user, "appeals.use", res)) return null;
  if (!user.perms.has("landingTags.use") && user.role !== "admin" && user.role !== "owner") { res.status(403).json({ error: "Changing landing pages needs an admin or the Landing pages permission (Team page)." }); return null; }
  const d = await appealDetail(user.id, user.actorId, Number(req.params.id));
  if (!d) { res.status(404).json({ error: "Appeal not found" }); return null; }
  return user;
}
router.post("/account-status/appeals/:id/fix", async (req, res) => {
  const user = await appealFixUser(req, res); if (!user) return;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  const actor = { actorId: user.actorId, email: me?.email ?? "" };
  const r = await startFix(user.id, actor, Number(req.params.id), [actor], (id) => rewriteReport(id));
  if (r.error) { res.status(400).json(r); return; }
  res.json({ ok: true, ...(await appealDetail(user.id, user.actorId, Number(req.params.id))) });
});
router.post("/account-status/appeals/:id/fix/undo", async (req, res) => {
  const user = await appealFixUser(req, res); if (!user) return;
  try { const r = await undoFix(user.id, Number(req.params.id)); res.json({ ok: true, ...r }); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
router.get("/account-status/appeals/:id/fix/pages", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  const d = await appealDetail(user.id, user.actorId, Number(req.params.id));
  if (!d) { res.status(404).json({ error: "Appeal not found" }); return; }
  res.json({ pages: await fixPages(user.id, Number(req.params.id)) });
});
// Landing page tags (admin only). The scan only reads; the one write is the team lead conversion (button, below).
async function landingAdmin(req: Request, res: Response) {
  const user = await userOr401(req, res); if (!user) return null;
  if (!user.perms.has("landingTags.use")) { res.status(403).json({ error: deniedText("landingTags.use") }); return null; }
  return user;
}
router.get("/landing-tags", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  res.json(await scansFor(user.id));
});
router.put("/landing-tags/sites", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  const r = await saveSites(user.id, req.body?.sites);
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json(r);
});
router.post("/landing-tags/scans", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  const r = await startScan(user.id, me?.email ?? user.actorId, req.body?.from, req.body?.to);
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json(r);
});
// Google Cloud key from the panel (password asked again); never sent back.
router.post("/landing-tags/key", async (req, res) => {
  const user = await adminWithPassword(req, res, "landingTags.use"); if (!user) return;
  const r = await saveKey(req.body?.key);
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json(r);
});
router.delete("/landing-tags/key", async (req, res) => {
  const user = await adminWithPassword(req, res, "landingTags.use"); if (!user) return;
  res.json(removeKey());
});
router.post("/landing-tags/sites/import", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  const r = await importBuckets(user.id);
  if (r.error) { res.status(400).json({ error: r.error }); return; }
  res.json(r);
});
router.post("/landing-tags/test", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  try { res.json({ results: await testBuckets(user.id) }); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
router.get("/landing-tags/scans/:id/report", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  const r = await scanReport(user.id, Number(req.params.id));
  if (!r) { res.status(404).json({ error: "Check not found (or not finished)." }); return; }
  res.json(r);
});
router.get("/landing-tags/scans/:id/pages", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  const rows = await scanPages(user.id, Number(req.params.id), typeof req.query.group === "string" ? req.query.group : undefined);
  if (!rows) { res.status(404).json({ error: "Scan not found" }); return; }
  res.json({ pages: rows });
});
// Owner (30 Dec 2026): one click puts the conversion tag on a website's pages and keeps it there (landingApply.ts):
// backup, write only if unchanged, read back, live check, Undo. Admins with the Landing pages permission.
router.get("/landing-tags/apply", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  res.json(await applyStatus(user.id));
});
router.get("/landing-tags/apply/pages", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  res.json({ pages: await applyPages(user.id, String(req.query.bucket ?? "")) });
});
router.post("/landing-tags/apply", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  if (user.role !== "admin" && user.role !== "owner") { res.status(403).json({ error: "Only an admin can change websites." }); return; }
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  const all = req.body?.all === true;
  const sites = Array.isArray(req.body?.sites) ? req.body.sites.filter((x: any) => typeof x?.bucket === "string").map((x: any) => ({ bucket: x.bucket, folder: typeof x.folder === "string" ? x.folder : undefined })) : [];
  const r = await applySites(user.id, me?.email ?? user.actorId, all ? "all-needed" : sites);
  if (r.error) { res.status(400).json(r); return; }
  res.json(r);
});
router.post("/landing-tags/apply/undo", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  if (user.role !== "admin" && user.role !== "owner") { res.status(403).json({ error: "Only an admin can change websites." }); return; }
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.actorId)).limit(1);
  try { res.json(await undoSite(user.id, me?.email ?? user.actorId, String(req.body?.bucket ?? ""), String(req.body?.folder ?? ""))); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
// Owner (30 Dec 2026): a button makes the team's lead conversion in one account (measures only, spends nothing),
// for people with the Landing pages permission and access to that account; never when one exists already.
router.post("/landing-tags/accounts/:id/lead-conversion", async (req, res) => {
  const user = await landingAdmin(req, res); if (!user) return;
  if (!accountAllowed(user.access, "google_ads", req.params.id)) { res.status(403).json({ error: "You have no access to this ad account (Team page)." }); return; }
  try {
    const r = await createLeadConversion(user.id, user.actorId, String(req.params.id), String(req.body?.name ?? ""));
    if (r.error) { res.status(400).json(r); return; }
    res.json(r);
  } catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
router.post("/account-status/check", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "accountStatus.view", res)) return;
  const r = await checkWorkspace(user.id, true);
  if (r.error && !r.checked) { res.status(409).json({ error: r.error }); return; }
  res.json({ ...r, ...(await accountStatusFor(user.id, user.actorId)) });
});

/** Launch watch on demand: look at the ad platform now (switched on there → Live here). */
router.post("/runs/:id/check-live", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  if (!["awaiting_review", "live"].includes(run.status)) { res.status(409).json({ error: `Run is ${run.status.replace(/_/g, " ")}` }); return; }
  try { await processJob({ id: `manual-${run.id}`, run_id: run.id, stage: "sync", attempts: 0, max_attempts: 1, approval_id: null } as never); }
  catch (e) { res.status(502).json({ error: `Could not read the ad account: ${(e as Error).message}` }); return; }
  const [fresh] = await db.select().from(agentRuns).where(eq(agentRuns.id, run.id)).limit(1);
  res.json({ status: fresh?.status });
});

router.post("/runs/:id/cancel", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  if (["live", "applied"].includes(run.status)) { res.status(409).json({ error: "Run is live; pause it in the ad platform instead" }); return; }
  await cancelRunJobs(run.id);
  await db.update(agentRuns).set({ status: "cancelled", updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
  res.json({ ok: true });
});

/** Discard unfinished work (not built yet) → Campaigns → Discarded. Built campaigns are never touched. */
router.post("/runs/:id/discard", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  if (!(UNFINISHED as readonly string[]).includes(run.status)) { res.status(409).json({ error: run.status === "discarded" ? "Already discarded." : "This one is already built, so it is not discarded. Pause or remove it in the ad account if you don't need it." }); return; }
  const n = await discardRuns(user.id, [run.id], "Discarded by the user");
  const partial = (run.createdEntities as { campaignId?: string } | null)?.campaignId;
  res.json({ ok: n > 0, partialCampaignId: partial ?? null });
});

/** Bring discarded work back: it continues from the step where it stopped. */
router.post("/runs/:id/restore", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  if (run.status !== "discarded") { res.status(409).json({ error: "Only discarded work can be restored." }); return; }
  if (run.stage === "go_live" || run.stage === "done") { res.status(409).json({ error: "This one can't continue; start it again from the chat or the form." }); return; }
  await db.update(agentRuns).set({ status: "queued", error: null, updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
  await enqueue({ runId: run.id, stage: run.stage as Stage, groupKey: accountGroupKey(run) });
  res.json({ ok: true });
});

router.post("/runs/:id/retry", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  if (!["failed", "needs_input"].includes(run.status)) { res.status(409).json({ error: "Only failed or needs-input runs can be retried" }); return; }
  if (run.stage === "go_live") { res.status(409).json({ error: "Go-live failures need a fresh approval: review the run again" }); return; }
  // "Build as a new campaign anyway" after the duplicate check stopped a build.
  const brief = req.body?.allowDuplicate === true ? { ...((run.brief as object) ?? {}), allowDuplicate: true } : run.brief;
  await db.update(agentRuns).set({ status: "queued", error: null, brief: brief as never, updatedAt: new Date() }).where(eq(agentRuns.id, run.id));
  await enqueue({ runId: run.id, stage: run.stage as Stage, groupKey: accountGroupKey(run) });
  res.json({ ok: true });
});

router.post("/runs/:id/optimize", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  if (!(await ownRun(user.id, req.params.id, user.access))) { res.status(404).json({ error: "Run not found" }); return; }
  try { await triggerOptimize(user.id, req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(409).json({ error: (e as Error).message }); }
});

router.post("/runs/:id/edit", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  if (!(await ownRun(user.id, req.params.id, user.access))) { res.status(404).json({ error: "Run not found" }); return; }
  const r = await submitOperations(user.id, [{ type: "edit", runId: req.params.id, instruction: String(req.body?.instruction ?? "") }], "Edit");
  if (!r[0]?.ok) { res.status(409).json({ error: r[0]?.errors?.join("; ") ?? "Edit failed" }); return; }
  res.status(201).json({ runId: r[0].runId });
});

router.post("/import", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const platform = req.body?.platform;
  if (!["google_ads", "meta_ads"].includes(platform)) { res.status(400).json({ error: "platform must be google_ads or meta_ads" }); return; }
  const noAccess = await checkOperationsAccess(user.access, user.id, [{ type: "import", platform, adAccountId: req.body?.adAccountId || undefined }]);
  if (noAccess.length) { res.status(403).json({ error: `No access. ${noAccess.join(" ")}` }); return; }
  const r = await submitOperations(user.id, [{ type: "import", platform, adAccountId: req.body?.adAccountId || undefined }], "Import");
  if (!r[0]?.ok) { res.status(502).json({ error: r[0]?.errors?.join("; ") }); return; }
  res.json({ imported: r[0].imported });
});

/** Rebuild a campaign (e.g. a live one) with an updated brief. Result is a new PAUSED build awaiting review. */
router.post("/runs/:id/recreate", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const run = await ownRun(user.id, req.params.id, user.access);
  if (!run) { res.status(404).json({ error: "Run not found" }); return; }
  const parsed = BriefSchema.safeParse({ ...(run.brief as object), ...(req.body?.briefPatch ?? {}) });
  if (!parsed.success) { res.status(400).json({ error: "Invalid brief", details: parsed.error.issues }); return; }
  const newId = randomUUID();
  await db.insert(agentRuns).values({
    id: newId, batchId: run.batchId, userId: user.id, kind: "recreate", platform: run.platform, campaignType: run.campaignType,
    playbookId: (await getActivePlaybook(user.id, run.campaignType))?.id ?? run.playbookId,
    adAccountId: parsed.data.adAccountId ?? null, brief: parsed.data, reviewNotes: req.body?.notes ?? null,
    sourceCampaignId: run.id,
  });
  await enqueue({ runId: newId, stage: "strategize", priority: 70 });
  res.status(201).json({ runId: newId });
});

// ─────────────── How campaigns are made (queue / parallel, key order) ───────────────

router.get("/build-mode", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const { getBuildMode } = await import("../agentic/buildMode.js");
  const { currentQueueRun } = await import("../agentic/queue.js");
  const mode = await getBuildMode();
  const { rows } = await pool.query<{ status: string; n: string }>(
    `SELECT status, COUNT(*) AS n FROM agent_runs WHERE status IN ('queued','running','awaiting_brain') AND kind <> 'optimize' GROUP BY status`);
  const keys = await db.select({ provider: llmKeys.provider }).from(llmKeys).where(and(eq(llmKeys.isActive, true), or(isNull(llmKeys.ownerUserId), eq(llmKeys.ownerUserId, user.id))));
  res.json({ ...mode, canEdit: await isAdminUser(user.actorId), current: mode.mode === "queue" ? await currentQueueRun() : null,
    waiting: Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])), apiKeys: keys.length });
});

router.put("/build-mode", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!(await isAdminUser(user.actorId))) { res.status(403).json({ error: "Only an admin can change how campaigns are made" }); return; }
  const { setBuildMode } = await import("../agentic/buildMode.js");
  const v = await setBuildMode(req.body ?? {});
  const { kickAutoBrain } = await import("../agentic/autoBrain.js");
  kickAutoBrain();
  res.json(v);
});

// ─────────────── Google Ads connection: speed limit (lib/googleGate.ts) ───────────────

router.get("/google-rate", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const { getGoogleRate, googleGateStatus } = await import("../lib/googleGate.js");
  res.json({ ...(await getGoogleRate()), canEdit: await isAdminUser(user.actorId), status: googleGateStatus() });
});

router.put("/google-rate", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!(await isAdminUser(user.actorId))) { res.status(403).json({ error: "Only an admin can change the Google Ads speed limit" }); return; }
  const { setGoogleRate } = await import("../lib/googleGate.js");
  res.json(await setGoogleRate(req.body ?? {}));
});

// ─────────────── AI keys (LLM pool) ───────────────

router.get("/llm-keys", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const admin = await isAdminUser(user.actorId);
  const rows = await db.select({
    id: llmKeys.id, provider: llmKeys.provider, label: llmKeys.label, priority: llmKeys.priority, isActive: llmKeys.isActive,
    cooldownUntil: llmKeys.cooldownUntil, lastError: llmKeys.lastError, requestsTotal: llmKeys.requestsTotal,
    ownerUserId: llmKeys.ownerUserId, createdAt: llmKeys.createdAt,
  }).from(llmKeys).where(admin ? or(isNull(llmKeys.ownerUserId), eq(llmKeys.ownerUserId, user.id)) : eq(llmKeys.ownerUserId, user.id))
    .orderBy(asc(llmKeys.priority));
  const env = {
    anthropic: (process.env.ANTHROPIC_API_KEY ?? "").split(",").filter((s) => s.trim()).length,
    openai: (process.env.OPENAI_API_KEY ?? "").split(",").filter((s) => s.trim()).length,
    gemini: (process.env.GEMINI_API_KEY ?? "").split(",").filter((s) => s.trim()).length,
  };
  res.json({ keys: rows.map((r) => ({ ...r, shared: r.ownerUserId === null })), envKeys: env });
});

router.post("/llm-keys", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "keys.manage", res)) return;
  const { provider, label, key, priority, shared } = req.body ?? {};
  if (!["anthropic", "openai", "gemini"].includes(provider)) { res.status(400).json({ error: "provider must be anthropic, openai or gemini" }); return; }
  if (typeof key !== "string" || key.trim().length < 20) { res.status(400).json({ error: "A valid API key is required" }); return; }
  if (/^sk-ant-oat/.test(key.trim())) {
    res.status(400).json({ error: "This is a Claude plan token (from claude setup-token), not an API key. Plan tokens go in Ads Assistant chat → \"1. Your Claude plan\" → connect, and only for the plan holder's own login. API keys start with sk-ant-api and come from platform.claude.com." });
    return;
  }
  const owner = shared && (await isAdminUser(user.actorId)) ? null : user.id;
  const [row] = await db.insert(llmKeys).values({
    ownerUserId: owner, provider, label: String(label || `${provider} key`).slice(0, 100),
    encryptedKey: encryptToken(key.trim())!, priority: Number(priority) || 100,
  }).returning({ id: llmKeys.id });
  res.status(201).json({ id: row.id });
});

router.patch("/llm-keys/:id", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "keys.manage", res)) return;
  const admin = await isAdminUser(user.actorId);
  const id = Number(req.params.id);
  const patch: Partial<typeof llmKeys.$inferInsert> = {};
  if (typeof req.body?.isActive === "boolean") patch.isActive = req.body.isActive;
  if (req.body?.priority !== undefined) patch.priority = Number(req.body.priority) || 100;
  if (req.body?.clearCooldown) { patch.cooldownUntil = null; patch.lastError = null; }
  await db.update(llmKeys).set(patch).where(and(eq(llmKeys.id, id),
    admin ? or(isNull(llmKeys.ownerUserId), eq(llmKeys.ownerUserId, user.id)) : eq(llmKeys.ownerUserId, user.id)));
  res.json({ ok: true });
});

router.delete("/llm-keys/:id", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "keys.manage", res)) return;
  const admin = await isAdminUser(user.actorId);
  await db.delete(llmKeys).where(and(eq(llmKeys.id, Number(req.params.id)),
    admin ? or(isNull(llmKeys.ownerUserId), eq(llmKeys.ownerUserId, user.id)) : eq(llmKeys.ownerUserId, user.id)));
  res.json({ ok: true });
});

// ─────────────── Knowledge datasets (weekly approval) ───────────────

router.get("/knowledge", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const conds = [or(isNull(knowledgeItems.ownerUserId), eq(knowledgeItems.ownerUserId, user.id))];
  if (status) conds.push(eq(knowledgeItems.status, status));
  const items = await db.select().from(knowledgeItems).where(and(...conds)).orderBy(desc(knowledgeItems.createdAt)).limit(500);
  res.json({ datasets: DATASETS, items });
});

router.post("/knowledge", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.create", res)) return;
  const { dataset, scope, title, content, source } = req.body ?? {};
  if (!DATASETS.some((d) => d.key === dataset) || !title || !content) { res.status(400).json({ error: "dataset, title and content are required" }); return; }
  const [row] = await db.insert(knowledgeItems).values({
    ownerUserId: user.id, dataset, scope: String(scope || "all").slice(0, 80), title: String(title).slice(0, 200),
    // A member's note waits for the owner / a reviewer (it would change everyone's campaigns).
    content: String(content), source: String(source || "trainer").slice(0, 300),
    ...(!user.perms.has("campaigns.approve") ? { status: "proposed" } : { status: "approved", decidedBy: user.id, decidedAt: new Date() }),
  }).returning();
  res.status(201).json({ item: row });
});

router.post("/knowledge/:id/decide", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  if (!need(user, "campaigns.approve", res)) return;
  const decision = req.body?.decision;
  if (!["approved", "rejected", "retired"].includes(decision)) { res.status(400).json({ error: "decision must be approved | rejected | retired" }); return; }
  const id = Number(req.params.id);
  const [item] = await db.select().from(knowledgeItems).where(eq(knowledgeItems.id, id)).limit(1);
  const admin = await isAdminUser(user.actorId);
  if (!item || (item.ownerUserId !== user.id && !(item.ownerUserId === null && admin))) { res.status(404).json({ error: "Not found" }); return; }
  await decideKnowledge(id, user.id, decision, { title: req.body?.title, content: req.body?.content });
  res.json({ ok: true });
});

// ─────────────── Real-time stream (Server-Sent Events) ───────────────

router.get("/stream", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  let last = "";
  const tick = async () => {
    try {
      const { rows } = await pool.query(
        `SELECT COALESCE(MAX(updated_at), 'epoch')::text AS at, COUNT(*) FILTER (WHERE status = 'awaiting_review')::int AS review,
                COUNT(*) FILTER (WHERE status IN ('queued','running'))::int AS active, COUNT(*) FILTER (WHERE drift_at > NOW() - INTERVAL '1 day')::int AS drift
         FROM agent_runs WHERE user_id = $1`, [user.id]);
      const payload = JSON.stringify(rows[0]);
      if (payload !== last) { last = payload; res.write(`event: runs\ndata: ${payload}\n\n`); }
      else res.write(`: ping\n\n`);
    } catch { /* keep the stream alive */ }
  };
  await tick();
  const timer = setInterval(tick, 2500);
  req.on("close", () => clearInterval(timer));
});

// ─────────────── Overview ───────────────

router.get("/stats", async (req, res) => {
  const user = await userOr401(req, res); if (!user) return;
  let { rows } = await pool.query(
    `SELECT status, COUNT(*)::int AS n, COALESCE(SUM(llm_cost_micros),0)::bigint AS cost FROM agent_runs WHERE user_id = $1 GROUP BY status`, [user.id]);
  if (!user.access.full) {
    // Team access: counts only over the person's campaigns.
    const all = (await pool.query(`SELECT status, platform, ad_account_id, COALESCE(llm_cost_micros,0)::bigint AS cost FROM agent_runs WHERE user_id = $1`, [user.id])).rows
      .filter((r: any) => runAllowed(user.access, { platform: r.platform, adAccountId: r.ad_account_id }));
    const m = new Map<string, { n: number; cost: number }>();
    for (const r of all) { const x = m.get(r.status) ?? { n: 0, cost: 0 }; x.n++; x.cost += Number(r.cost); m.set(r.status, x); }
    rows = [...m].map(([status, x]) => ({ status, n: x.n, cost: x.cost }));
  }
  res.json({
    runs: Object.fromEntries(rows.map((r: any) => [r.status, r.n])),
    llmCostUsd: rows.reduce((s: number, r: any) => s + Number(r.cost), 0) / 1_000_000,
    queue: await queueStats(),
  });
});

export default router;
