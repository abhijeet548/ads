import { z } from "zod";
import { linkRunsToChat } from "../../agentic/discard.js";
import { accessOf, runAllowed } from "../../lib/access.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db, pool, agentRuns, agentRunEvents, knowledgeItems, users, chatFiles } from "@workspace/db";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { BrainParkedError, countBrainTasks, getBrainTask, nextBrainTasks, submitBrainResult } from "../../agentic/llm/brain.js";
import { processJob } from "../../agentic/pipeline.js";
import { submitOperations, review, type Operation } from "../../agentic/service.js";
import { decideKnowledge, proposeKnowledge } from "../../agentic/knowledge/store.js";
import { ProposalSchema as LearnerProposalSchema } from "../../agentic/knowledge/learner.js";
import { logEvent } from "../../agentic/events.js";
import { CreativeMakeArgs, CreativeStatusArgs, creativeMake, creativeStatus } from "../../agentic/creativeTools.js";
import type { Stage } from "../../agentic/types.js";

/**
 * Campaign Factory tools for Claude (claude.ai custom connector). Claude acts as the agents' brain
 * on the user's subscription: it completes brain tasks; the server validates and builds.
 * Spend-affecting decisions (go-live, applying changes, knowledge approval) still require the
 * user's explicit approval in the chat.
 */

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const err = (m: string) => ({ content: [{ type: "text" as const, text: m }], isError: true });

export function registerFactoryTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "factory_overview",
    "Campaign Factory status: open brain tasks waiting for you, runs by status, review queue, campaigns changed outside the engine. Call this first when the user asks about campaigns or to 'process' / 'run' the factory.",
    {},
    async () => {
      // Team access: a member's overview counts only their own platforms / accounts.
      const acc = auth.actorId && auth.actorId !== auth.userId ? await accessOf(auth.actorId) : null;
      const all = (await pool.query(`SELECT status, platform, ad_account_id, (drift_at > NOW() - INTERVAL '7 days') AS drifted FROM agent_runs WHERE user_id = $1`, [auth.userId])).rows
        .filter((r: any) => !acc || runAllowed(acc, { platform: r.platform, adAccountId: r.ad_account_id }));
      const byStatus = new Map<string, number>(); for (const r of all) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
      const rows = [...byStatus].map(([status, n]) => ({ status, n }));
      const drift = { rows: [{ n: all.filter((r: any) => r.drifted).length }] };
      const proposals = await pool.query(`SELECT COUNT(*)::int AS n FROM knowledge_items WHERE status = 'proposed' AND (owner_user_id = $1 OR owner_user_id IS NULL)`, [auth.userId]);
      return text({
        brainTasksWaiting: acc && !acc.full ? (await nextBrainTasks(auth.userId, 500, (r) => runAllowed(acc, r))).length : await countBrainTasks(auth.userId),
        runs: Object.fromEntries(rows.map((r: any) => [r.status, r.n])),
        campaignsChangedOutsideEngineLast7d: drift.rows[0].n,
        knowledgeProposalsWaiting: proposals.rows[0].n,
        howTo: "Work brain tasks with factory_next_brain_tasks → factory_submit_brain_result until none remain. Show the review queue to the user; approve only what they explicitly approve.",
      });
    },
  );

  server.tool(
    "factory_next_brain_tasks",
    "Get AI steps waiting for you (strategy, campaign spec, change proposal, weekly learning). Each task has a system prompt, input and the exact JSON shape expected. Follow the system prompt as your instructions for that task, produce the JSON, and submit it with factory_submit_brain_result. Tasks with `errors` were rejected by validation: fix every error and resubmit. Pass runId (or its first 8 characters) to get the task of the campaign you are working on right away. Order: fixes, then campaign builds, then optimiser/learner work. Tasks of different campaigns are independent: work them in parallel when you can (e.g. one sub-agent per task).",
    {
      limit: z.number().int().min(1).max(20).default(5),
      runId: z.string().min(4).max(36).optional().describe("Only this campaign's waiting step (full id or first 8 characters)"),
      taskId: z.number().int().optional().describe("With part: get one part of a long task"),
      part: z.number().int().min(1).optional().describe("Part number of a long task (1, 2, …), as the first answer says"),
    },
    async ({ limit, runId, taskId, part }) => {
      const memberAccess = auth.actorId && auth.actorId !== auth.userId ? await accessOf(auth.actorId) : null;
      const tasks = await nextBrainTasks(auth.userId, taskId ? 50 : limit, memberAccess && !memberAccess.full ? (r) => runAllowed(memberAccess, r) : undefined, runId);
      if (!tasks.length) return text(runId ? `No step of campaign ${runId} is waiting for you.` : "No brain tasks waiting.");
      // Indentation inside the prompts is only for people: dropping it keeps the same content ~30% smaller.
      const squeeze = (x: unknown) => typeof x === "string" ? x.replace(/\n[ \t]+/g, "\n") : x;
      const items = tasks.map((t: any) => ({
        taskId: t.id, runId: t.run_id, stage: t.stage, kind: t.kind, attempts: t.attempts,
        errorsToFix: t.errors ?? undefined, instructions: squeeze(t.system), input: squeeze(t.prompt), output: squeeze(t.output_guide),
      }));
      // AI clients cut long tool answers (Claude Code saves anything over ~50 KB to a file the brain agent cannot read,
      // and the step then loops). A long task is therefore sent in parts of PART_CHARS that the client always shows.
      const PART_CHARS = 30_000;
      const one = (it: (typeof items)[number]) => JSON.stringify(it);
      if (taskId) {
        const it = items.find((x) => x.taskId === taskId);
        if (!it) return err(`Task ${taskId} is not waiting for you`);
        const full = one(it); const n = Math.ceil(full.length / PART_CHARS); const k = Math.min(part ?? 1, n);
        return text(`PART ${k} OF ${n} of task ${taskId} (join all parts in order; together they are one JSON object):\n${full.slice((k - 1) * PART_CHARS, k * PART_CHARS)}`);
      }
      const all = JSON.stringify(items);
      if (all.length <= PART_CHARS) return text(all);
      const first = items[0]; const full = one(first);
      if (full.length <= PART_CHARS) return text(JSON.stringify([first]) + (items.length > 1 ? `\n(${items.length - 1} more task(s) waiting: call again after submitting this one.)` : ""));
      const n = Math.ceil(full.length / PART_CHARS);
      return text(`Task ${first.taskId} (run ${first.runId}, ${first.stage}) is long, so it comes in ${n} parts. Call factory_next_brain_tasks with taskId ${first.taskId} and part 2${n > 2 ? ` … ${n}` : ""}, join all parts in order into one JSON object {taskId, instructions, input, output, errorsToFix}, then do the task.\nPART 1 OF ${n}:\n${full.slice(0, PART_CHARS)}`);
    },
  );

  server.tool(
    "factory_submit_brain_result",
    "Submit your JSON result for a brain task. The server validates it with the same schema, character limits and policy checks as always. Returns 'accepted' (the run continues automatically) or the list of errors to fix and resubmit.",
    { taskId: z.number().int(), result: z.record(z.unknown()).describe("The JSON object the task asked for") },
    async ({ taskId, result }) => {
      const task = await getBrainTask(auth.userId, taskId);
      if (!task) return err("Task not found");
      if (auth.actorId && auth.actorId !== auth.userId) {
        const acc = await accessOf(auth.actorId);
        if (!acc.full) {
          const [r] = task.run_id ? await db.select({ platform: agentRuns.platform, adAccountId: agentRuns.adAccountId }).from(agentRuns).where(eq(agentRuns.id, task.run_id)).limit(1) : [];
          if (!r || !runAllowed(acc, r)) return err("No access to this campaign. The account owner can change your access on the Team page.");
        }
      }
      if (!(await submitBrainResult(auth.userId, taskId, result))) return err(`Task is ${task.status}; nothing to submit`);

      // Weekly learner: no run behind it — validate and file proposals directly.
      if (task.kind === "learner") {
        const parsed = LearnerProposalSchema.safeParse(result);
        if (!parsed.success) {
          const errors = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
          await pool.query(`UPDATE brain_tasks SET status = 'rejected', errors = $2, attempts = attempts + 1 WHERE id = $1`, [taskId, JSON.stringify(errors)]);
          return text({ status: "rejected", errors });
        }
        const week = String(task.stage).split(":")[1] ?? null;
        const n = await proposeKnowledge(parsed.data.proposals.map((p) => ({
          ownerUserId: auth.userId, dataset: p.dataset, scope: p.scope, title: p.title, content: p.content,
          source: "learner", evidence: p.evidence, proposedFor: week ?? "",
        })));
        await pool.query(`UPDATE brain_tasks SET status = 'consumed' WHERE id = $1`, [taskId]);
        return text({ status: "accepted", proposalsFiled: n, note: "They wait for the user's approval on the Knowledge tab." });
      }

      // Run the parked stage now so you get the validation result immediately.
      const fakeJob = { id: -1, run_id: task.run_id, stage: task.stage as Stage, status: "running", group_key: null, attempts: 1, max_attempts: 1, approval_id: null };
      try {
        await processJob(fakeJob);
        const [run] = await db.select({ status: agentRuns.status, stage: agentRuns.stage }).from(agentRuns).where(eq(agentRuns.id, task.run_id)).limit(1);
        return text({ status: "accepted", run });
      } catch (e) {
        if (e instanceof BrainParkedError) {
          const t = await getBrainTask(auth.userId, e.taskId);
          if (t?.id === taskId || t?.status === "rejected") return text({ status: "rejected", taskId: e.taskId, errors: t?.errors ?? [], fix: "Fix every error and call factory_submit_brain_result again with the full corrected JSON." });
          await db.update(agentRuns).set({ status: "awaiting_brain", updatedAt: new Date() }).where(eq(agentRuns.id, task.run_id));
          return text({ status: "accepted", next: `Run needs another brain task (#${e.taskId}); fetch it with factory_next_brain_tasks.` });
        }
        const message = (e as Error).message;
        // Any other error ends this step (same as the worker with no attempts left): mark the run failed with the
        // reason, so it never stays "running" with nothing happening (e.g. the AI gave up after 3 tries).
        await db.update(agentRuns).set({ status: "failed", error: message.slice(0, 2000), updatedAt: new Date() }).where(eq(agentRuns.id, task.run_id));
        await logEvent(task.run_id, task.stage, "error", message).catch(() => {});
        return err(`Stage failed after your result was accepted: ${message}`);
      }
    },
  );

  server.tool(
    "factory_submit_operations",
    "Start work in bulk: create campaigns from briefs, edit or optimize existing ones, or import campaigns from an ad account. operations[]: {type:'create', brief:{campaignType, businessName, product, landingPageUrl, dailyBudget, locations[], adAccountId, vertical, builderName, projectName, sublocation, typology, startingPrice, amenities[], nearbyPlaces[], phone, whatsappPhone, officialWebsite, typologyPrices[], offers, adGroupPlan:[{name, keywords[]}] (the user's own ad groups + keywords, or their pasted campaign/adset/keyword table as text: ALWAYS pass it when the user gives one; kept exactly and themed), extraKeywords[] (user keywords without a group), onlyUserKeywords (only when the user asks for no additions), campaignFocus:'brand'|'nri'|'generic'|'competitor' (Search: nri = NRI_ campaign with NRI places, India excluded and the team's NRI keywords; generic = GENERIC_ campaign with only non-brand keywords; for these two leave dailyBudget and maxCpc out unless the user names them, the team's amounts for the account currency are used), market:'india'|'nri'|'uae', campaignFocus:'brand'|'competitor', competitors[], reraNumber, reraWebsite, imageUrls[], squareImageUrls[], portraitImageUrls[], tallImageUrls[], logoUrl, targetCpa (Demand Gen, account currency; team default ₹400), campaignName (the user's exact name; Demand Gen also ad group + audience), adGroupName, audienceName, audienceKeywords[], audienceUrls[] (Demand Gen: the user's own audience, built as given), audienceType (Demand Gen: brand | brokers | nri = Type 1 / Type 2 / Type 3), audienceRegion (Type 2 only: IN = Type 2 India, AE = Type 2 Dubai; when not said, the landing page location picks it), projectRadiusKm (radius around the project), projectLocation (the Google Maps link or lat, lng of the project: exact centre of that radius), metaPageId, leadFormId, ...}} | {type:'edit', runId, instruction, briefChanges?:{dailyBudget, locations[], phone, offers, typologyPrices[], …}} (a campaign still awaiting review becomes Request changes: a corrected copy built PAUSED; put budget / location / phone changes in briefChanges) | {type:'optimize', runId} | {type:'import', platform:'google_ads'|'meta_ads', adAccountId?}. Confirm the list with the user before calling. Everything is built PAUSED.",
    { operations: z.array(z.record(z.unknown())).min(1).max(1000), name: z.string().optional() },
    async ({ operations, name }) => {
      const results = await submitOperations(auth.userId, operations as unknown as Operation[], name ?? `Claude ${new Date().toISOString().slice(0, 16)}`);
      if (auth.chatSessionId) await linkRunsToChat(results.map((r) => r.runId), auth.chatSessionId);
      // What the engine really received of the user's structure, so the chat reports facts, not intentions.
      const ids = results.map((r) => r.runId).filter((x): x is string => !!x);
      const received = ids.length ? (await db.select({ id: agentRuns.id, brief: agentRuns.brief }).from(agentRuns).where(inArray(agentRuns.id, ids))).map((r) => {
        const b = (r.brief ?? {}) as { adGroupPlan?: { keywords: string[] }[]; extraKeywords?: string[]; onlyUserKeywords?: boolean };
        return { runId: r.id, userAdGroups: b.adGroupPlan?.length ?? 0, userKeywords: (b.adGroupPlan ?? []).reduce((s, g) => s + g.keywords.length, 0) + (b.extraKeywords?.length ?? 0), onlyUserKeywords: !!b.onlyUserKeywords };
      }) : [];
      return text({ results, received, next: "Then work brain tasks (factory_next_brain_tasks) until none remain." });
    },
  );

  server.tool(
    "factory_list_runs",
    "List campaign runs (newest first). Filter by status: queued, running, awaiting_brain, needs_input, awaiting_review, approved, live, applied, failed, rejected.",
    { status: z.string().optional(), limit: z.number().int().min(1).max(200).default(50) },
    async ({ status, limit }) => {
      const conds = [eq(agentRuns.userId, auth.userId)];
      if (status) conds.push(eq(agentRuns.status, status));
      const runs = await db.select({
        id: agentRuns.id, kind: agentRuns.kind, campaignType: agentRuns.campaignType, status: agentRuns.status, stage: agentRuns.stage,
        brief: agentRuns.brief, error: agentRuns.error, driftAt: agentRuns.driftAt, updatedAt: agentRuns.updatedAt,
        platform: agentRuns.platform, adAccountId: agentRuns.adAccountId,
      }).from(agentRuns).where(and(...conds)).orderBy(desc(agentRuns.updatedAt)).limit(limit);
      // Team access: a member sees only campaigns of the platforms / accounts they may use.
      const access = await accessOf(auth.actorId && auth.actorId !== auth.userId ? auth.actorId : null);
      return text(runs.filter((r) => runAllowed(access, r)).map((r) => ({ ...r, brief: { businessName: (r.brief as any)?.businessName, product: (r.brief as any)?.product, dailyBudget: (r.brief as any)?.dailyBudget } })));
    },
  );

  server.tool(
    "factory_get_run",
    "Full detail of one run: brief, strategy, spec or proposal, created IDs, policy notes, drift and the last audit events. Use it to show the user exactly what will go live before they approve.",
    { runId: z.string() },
    async ({ runId }) => {
      const [run] = await db.select().from(agentRuns).where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, auth.userId))).limit(1);
      if (!run) return err("Run not found");
      const events = await db.select().from(agentRunEvents).where(eq(agentRunEvents.runId, runId)).orderBy(asc(agentRunEvents.id));
      const { __snapshot, __done, ...entities } = (run.createdEntities as Record<string, unknown>) ?? {};
      void __snapshot; void __done;
      return text({ ...run, createdEntities: entities, events: events.slice(-25).map((e) => ({ at: e.createdAt, stage: e.stage, type: e.type, message: e.message })) });
    },
  );

  server.tool(
    "factory_review",
    "Record the USER's review decision on a run awaiting review: approve (only for edit/optimize runs: applies the change to an existing campaign), reject, or revise (rebuild a new campaign with notes). New campaigns are NEVER switched on by the panel: tell the user to turn them on in Google Ads / Meta themselves; the panel then marks them Live automatically. Only call this after the user has explicitly told you their decision for these specific runs in this conversation. Never approve on your own judgement.",
    {
      runIds: z.array(z.string()).min(1).max(200),
      decision: z.enum(["approve", "reject", "revise"]),
      notes: z.string().optional(),
      briefChanges: z.record(z.unknown()).optional().describe("For revise: settings to change in the new copy, e.g. {dailyBudget: 800, locations: [\"Delhi NCR\"]}"),
      userExplicitlyDecided: z.literal(true).describe("Must be true: the user stated this decision in the conversation"),
    },
    async ({ runIds, decision, notes, briefChanges }) => {
      const runs = await db.select().from(agentRuns).where(and(eq(agentRuns.userId, auth.userId), inArray(agentRuns.id, runIds)));
      const results = [];
      for (const run of runs) {
        try { const r = await review(auth.actorId ?? auth.userId, run, decision, notes ? `${notes} (via Claude)` : "via Claude", decision === "revise" ? briefChanges : undefined); results.push({ runId: run.id, ok: true, resultRunId: r.runId }); }
        catch (e) { results.push({ runId: run.id, ok: false, error: (e as Error).message }); }
      }
      return text(results);
    },
  );

  server.tool(
    "factory_list_uploads",
    "List images, videos and files uploaded in the Digital Rubix panel chat by this team, newest first, with the project each was uploaded for and public URLs to put in a brief's imageUrls / squareImageUrls / logoUrl / videoUrls. Use only files whose project matches the campaign (the server refuses another project's files). Filter by project or file name.",
    { search: z.string().max(100).optional(), imagesOnly: z.boolean().default(true), limit: z.number().int().min(1).max(200).default(50) },
    async ({ search, imagesOnly, limit }) => {
      const team = await db.select({ id: users.id }).from(users).where(eq(users.teamOwnerId, auth.userId));
      const owners = [auth.userId, ...team.map((u) => u.id)];
      const rows = await db.select().from(chatFiles).where(inArray(chatFiles.userId, owners)).orderBy(desc(chatFiles.createdAt)).limit(1000);
      const q = (search ?? "").toLowerCase().trim();
      const out = rows
        .filter((f) => (!imagesOnly || f.publicUrl) && (!q || f.name.toLowerCase().includes(q) || (f.project ?? "").toLowerCase().includes(q)))
        .slice(0, limit)
        .map((f) => ({ name: f.name, project: f.project ?? "(not tagged: ask which project)", type: f.mime, sizeKb: Math.round(f.size / 1024), url: f.publicUrl ?? undefined, uploadedAt: f.createdAt }));
      if (!out.length) return text(`No uploads${q ? ` matching "${search}"` : ""}. Ask the user to upload them in the panel chat at ${(process.env.PUBLIC_URL ?? "").replace(/\/$/, "")}/chat and choose the project they are for.`);
      return text(out);
    },
  );

  server.tool(
    "creative_make",
    "Make the project's ad creatives in the background (4 creatives in 1200×628, 1200×1200, 960×1200, 1080×1920 with project name, developer, configuration, price, location, a call to action and a very small \"Artistic impression\" line). Pictures: the user's uploads, then the project's pages, the developer's page about the project, brochure PDFs; when nothing exists, artistic impressions from the details. Returns at once with a jobId; nothing is published or sent to an ad account. With video: true it also makes video ads (16:9, 1:1, 9:16, ~14 s) from the same photos and facts for a Demand Gen video campaign (they go to Google through YouTube links). Call it as soon as the project name, developer and a website are known, then go on with the brief.",
    CreativeMakeArgs.shape,
    async (args) => { try { return text(await creativeMake(auth.userId, args)); } catch (e) { return { content: [{ type: "text" as const, text: (e as Error).message }], isError: true }; } },
  );

  server.tool(
    "creative_status",
    "Progress and result of creative_make (by jobId, or the latest for a projectName): where the pictures came from, the creatives' links by size, what is printed on them, and notes for the reviewer (RERA, policy).",
    CreativeStatusArgs.shape,
    async (args) => text(await creativeStatus(auth.userId, args)),
  );

  server.tool(
    "factory_knowledge",
    "List knowledge dataset items (status: proposed | approved). Proposed items come from the weekly learner and need the user's approval.",
    { status: z.enum(["proposed", "approved", "rejected", "retired"]).default("proposed") },
    async ({ status }) => {
      const items = await db.select().from(knowledgeItems).where(and(eq(knowledgeItems.status, status),
        or(isNull(knowledgeItems.ownerUserId), eq(knowledgeItems.ownerUserId, auth.userId)))).orderBy(desc(knowledgeItems.createdAt)).limit(100);
      return text(items.map((k) => ({ id: k.id, dataset: k.dataset, scope: k.scope, title: k.title, content: k.content, source: k.source, evidence: k.evidence })));
    },
  );

  server.tool(
    "factory_decide_knowledge",
    "Approve, reject or retire knowledge items. Only after the user explicitly decided in this conversation.",
    { ids: z.array(z.number().int()).min(1).max(100), decision: z.enum(["approved", "rejected", "retired"]), userExplicitlyDecided: z.literal(true) },
    async ({ ids, decision }) => {
      const own = await db.select({ id: knowledgeItems.id }).from(knowledgeItems)
        .where(and(inArray(knowledgeItems.id, ids), eq(knowledgeItems.ownerUserId, auth.userId)));
      for (const { id } of own) await decideKnowledge(id, auth.userId, decision);
      return text({ updated: own.length, skipped: ids.length - own.length });
    },
  );
}
