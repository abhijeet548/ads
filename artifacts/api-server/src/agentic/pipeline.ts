import { SPEC_GUIDE } from "./agents/specs.js";
import { applyFocusToBrief } from "./searchFocus.js";
import { platformEnabled, platformOffMessage } from "../lib/platformKeys.js";
import { skillsBlock } from "./skills.js";
import { db, agentRuns, agentApprovals, type AgentRun } from "@workspace/db";
import { and, eq, ne } from "drizzle-orm";
import { randomUUID } from "crypto";
import { enqueue, type Job } from "./queue.js";
import { getPlaybookById } from "./playbooks/store.js";
import { syncTeamSettings } from "./settings.js";
import { BriefSchema, fillBriefAliases, type Brief, type Entities, type PlaybookDefinition, type Stage } from "./types.js";
import { runStrategist, type Strategy } from "./agents/strategist.js";
import { addPageFacts, runResearch, type Research } from "./agents/researcher.js";
import { runComposer } from "./agents/composer.js";
import { missingBriefFields, validateSpec } from "./agents/validator.js";
import { applyCompliance } from "./agents/compliance.js";
import { applyProcess, audienceTypeFor, type ProcessConfig } from "./agents/process.js";
import { BuildStepError, deriveValues, executeSteps } from "./agents/builder.js";
import { proposalToSteps, runChangeAgent, type Proposal } from "./agents/change.js";
import { diagnose } from "./agents/healer.js";
import { findLandingMedia, fitImages, deriveImages, type Shape } from "./landingMedia.js";
import { shareProjectCopy } from "./sameCopy.js";
import { AUDIENCE_URLS_MAX, AUDIENCE_URLS_MIN, verifyAudienceUrls } from "./audienceUrls.js";
import { getCreativeJob, requestFromBrief, startCreativeJob, waitCreativeJob, type CreativeResult } from "./creativeEngine.js";
import { complianceRegion } from "./compliance.js";
import { diffSnapshots, takeSnapshot, type Snapshot } from "./sync.js";
import { knowledgeFor } from "./knowledge/store.js";
import { addLlmCost, logEvent } from "./events.js";
import { getAccountFacts, isAssetField, reuseExistingAssets, runPreflight, trackingHealth, verifyBuild } from "./accountChecks.js";
import { callTool } from "./toolBridge.js";

/** Thrown for problems retrying can't fix (bad brief, guard violations, approval missing). */
export class FatalRunError extends Error {}

const CHANGE_KINDS = new Set(["optimize", "edit"]);

async function loadRun(runId: string): Promise<AgentRun> {
  const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
  if (!run) throw new FatalRunError(`Run ${runId} not found`);
  return run;
}

export async function updateRun(runId: string, patch: Partial<typeof agentRuns.$inferInsert>) {
  // A discarded run stays discarded: a step that was already running when it was discarded can't revive it.
  await db.update(agentRuns).set({ ...patch, updatedAt: new Date() }).where(and(eq(agentRuns.id, runId), ne(agentRuns.status, "discarded")));
}

export function accountGroupKey(run: Pick<AgentRun, "platform" | "adAccountId" | "userId">) {
  return `${run.platform}:${run.adAccountId ?? `user:${run.userId}`}`;
}

async function next(run: AgentRun, stage: Stage, extra: { approvalId?: number; priority?: number } = {}) {
  const [cur] = await db.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.id, run.id)).limit(1);
  if (cur?.status === "discarded") return; // discarded while this step ran: don't queue the next one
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
  if (["cancelled", "rejected", "discarded"].includes(run.status)) return; // stale job for a stopped run
  // Platform switched off in Administration → Keys & integrations: background passes skip quietly, real work stops with a plain reason.
  if (!platformEnabled(run.platform)) {
    if (["sync", "optimize"].includes(job.stage)) return;
    throw new FatalRunError(platformOffMessage(run.platform));
  }
  // An optimiser pass that parked for the AI comes back as awaiting_brain/running: let it finish.
  if (job.stage === "optimize" && !(run.status === "live" || (["awaiting_brain", "running"].includes(run.status) && run.stage === "optimize"))) return;
  if (job.stage === "sync" && !(run.status === "live" || (run.status === "awaiting_review" && !CHANGE_KINDS.has(run.kind)))) return;

  // The team's shared lists (negatives, places, builders) as saved in Team settings, also in a separate worker process.
  await syncTeamSettings().catch(() => {});
  const playbook = await getPlaybookById(run.playbookId);
  if (!playbook) throw new FatalRunError(`Playbook ${run.playbookId} missing`);
  const def = playbook.definition as PlaybookDefinition;
  // Imported campaigns have partial briefs; everything else must be a full, valid brief.
  const parsedBrief = BriefSchema.safeParse(fillBriefAliases(run.brief));
  if (!parsedBrief.success && !["import", "edit", "optimize"].includes(run.kind)) {
    throw new FatalRunError(`Invalid brief: ${parsedBrief.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  }
  const brief = (parsedBrief.success ? parsedBrief.data : run.brief) as Brief;
  const log = (type: Parameters<typeof logEvent>[2], msg: string, data?: unknown) => logEvent(run.id, job.stage, type, msg, data);
  // Approved knowledge + the team's AI rules & memory (business rules; the playbook still wins on process).
  const knowledge = async () => [await knowledgeFor(run.userId, run.platform, brief.vertical), await skillsBlock(run.userId, run.platform)].filter(Boolean).join("\n\n");

  // A live campaign stays "Live" while the optimiser looks at it (it may wait hours for the AI); everything else shows running.
  if (job.stage !== "sync" && !(job.stage === "optimize" && run.status === "live")) await updateRun(run.id, { status: "running", stage: job.stage, error: null });

  switch (job.stage) {
    case "strategize": {
      // P1/P8: the named account must be reachable and usable; budgets are in the ACCOUNT's currency.
      let b = brief;
      const carry: Record<string, unknown> = {};
      if (run.adAccountId) {
        const facts = await getAccountFacts(run.userId, run.platform, run.adAccountId);
        if (!facts.usable) throw new FatalRunError(facts.notes.join("; ") || `Ad account ${run.adAccountId} cannot be used`);
        if (facts.currency) {
          if (b.currency && b.currency.toUpperCase() !== facts.currency.toUpperCase()) {
            throw new FatalRunError(`Brief currency ${b.currency} but ad account ${run.adAccountId} uses ${facts.currency}. Budgets are in the account currency: fix the brief.`);
          }
          b = { ...b, currency: facts.currency.toUpperCase() };
        }
        carry.account = facts;
        await log("info", `Account ${facts.name ?? ""} ${run.adAccountId}: ${facts.currency ?? "?"}${facts.notes.length ? ` · ${facts.notes.join("; ")}` : " · ok"}`);
        // P10: reuse this project's images already in the account before asking for uploads.
        const reuse = await reuseExistingAssets(run.userId, run.platform, b, def.requiredBriefFields);
        if (reuse.reused.length) {
          b = reuse.brief;
          carry.reusedAssets = reuse.reused;
          await log("info", `Reused existing account images (check them at review): ${reuse.reused.join(" | ")}`);
        }
        await updateRun(run.id, { brief: b, validation: { ...((run.validation as object) ?? {}), ...carry } });
      }
      // NRI Search campaign: NRI places with India excluded and the team's NRI keyword sheet (searchFocus.ts).
      {
        const f = applyFocusToBrief(b, def);
        if (f.notes.length) { b = f.brief; await updateRun(run.id, { brief: b }); for (const n of f.notes) await log("info", n); }
      }
      // Trainer doc 19 Dec 2026: photos and logo may come from the project's own landing page when none were uploaded.
      // When the playbook does not need pictures to plan (Search), this runs AT THE SAME TIME as the AI plan below.
      const addLandingMedia = async (cur: Brief): Promise<Brief> => {
        // Demand Gen also shows 4:5 and 9:16 photos (team sizes: 1200×628, 1200×1200, 960×1200, 1080×1920).
        const tallShapes = def.specKind === "google_demandgen";
        if (!(run.platform === "google_ads" && cur.landingPageUrl && (!cur.imageUrls?.length || !cur.squareImageUrls?.length || !cur.logoUrl
          || (tallShapes && (!cur.portraitImageUrls?.length || !cur.tallImageUrls?.length))))) return fitShapes(cur);
        const media = await findLandingMedia(cur.landingPageUrl, { userId: run.userId, project: cur.projectName || cur.product }).catch((e) => { void log("info", `Could not read photos from the landing page: ${(e as Error).message}`); return null; });
        if (!media) return fitShapes(cur);
        let nb = cur;
        const took: string[] = [];
        if (!nb.imageUrls?.length && media.landscape.length) { nb = { ...nb, imageUrls: media.landscape.slice(0, 5) }; took.push(`${nb.imageUrls!.length} landscape`); }
        if (!nb.squareImageUrls?.length && media.square.length) { nb = { ...nb, squareImageUrls: media.square.slice(0, 5) }; took.push(`${nb.squareImageUrls!.length} square`); }
        if (!nb.logoUrl && media.logo) { nb = { ...nb, logoUrl: media.logo }; took.push("the logo"); }
        if (tallShapes && !nb.portraitImageUrls?.length && media.portrait.length) { nb = { ...nb, portraitImageUrls: media.portrait.slice(0, 5) }; took.push(`${nb.portraitImageUrls!.length} portrait 4:5`); }
        if (tallShapes && !nb.tallImageUrls?.length && media.tall.length) { nb = { ...nb, tallImageUrls: media.tall.slice(0, 5) }; took.push(`${nb.tallImageUrls!.length} vertical 9:16`); }
        const note = took.length
          ? `Took ${took.join(", ")} from the landing page (checked ${media.checked} pictures${media.cropped ? `, ${media.cropped} cropped to Google's shapes and saved in the Library` : ""}). Check at review: this project's own photos, no text on them, and the RERA QR where the state needs it.`
          : `The landing page has no photo or logo in Google's shapes (landscape 1.91:1, square 1:1, logo 1:1; checked ${media.checked}). Upload cropped ones in the Library for this project.`;
        carry.landingMedia = note;
        await log("info", note);
        const fresh = await loadRun(run.id);
        await updateRun(run.id, { brief: { ...(fresh.brief as object), imageUrls: nb.imageUrls, squareImageUrls: nb.squareImageUrls, logoUrl: nb.logoUrl, portraitImageUrls: nb.portraitImageUrls, tallImageUrls: nb.tallImageUrls } as never, validation: { ...((fresh.validation as object) ?? {}), ...carry } });
        return fitShapes(nb);
      };
      // Every photo in Google's exact shape (a wrong one stops the build with ASPECT_RATIO_NOT_ALLOWED), and for Demand
      // Gen the 4:5 and 9:16 photos made from the project's own photos when none were given.
      const fitShapes = async (cur: Brief): Promise<Brief> => {
        if (run.platform !== "google_ads" || !["google_demandgen", "google_display", "google_pmax"].includes(def.specKind)) return cur;
        const project = cur.projectName || cur.product || null;
        const fields: [keyof Brief, Shape][] = [["imageUrls", "landscape"], ["squareImageUrls", "square"], ["portraitImageUrls", "portrait"], ["tallImageUrls", "tall"]];
        let nb = cur; const done: string[] = [];
        for (const [field, shape] of fields) {
          const list = (nb[field] as string[] | undefined) ?? [];
          if (list.length) {
            const r = await fitImages(run.userId, project, list, shape).catch(() => null);
            if (r?.cropped) { nb = { ...nb, [field]: r.urls }; done.push(`${r.cropped} ${shape} cropped to the exact size`); }
          } else if ((def.specKind === "google_demandgen" && (shape === "portrait" || shape === "tall")) || (def.specKind === "google_pmax" && shape === "portrait")) {
            const made = await deriveImages(run.userId, project, [...(nb.squareImageUrls ?? []), ...(nb.imageUrls ?? [])], shape).catch(() => []);
            if (made.length) { nb = { ...nb, [field]: made }; done.push(`${made.length} ${shape === "tall" ? "vertical 9:16" : "portrait 4:5"} made from the project's photos`); }
          }
        }
        // Team (22 Dec 2026): 4 creatives with the project's facts on the photo, in every shape, put before the plain photos.
        // Made by the creative engine (creativeEngine.ts): a job the chat started for the same facts is reused (or waited
        // for); otherwise one starts now. It finds photos itself (uploads → project pages → developer's project page →
        // brochure) or makes artistic impressions when nothing exists.
        const dg = (def.defaults as { demandGen?: { creatives?: number; creativeCta?: string; creativeDisclaimer?: string; imagesPerShape?: number } }).demandGen ?? {};
        const want = Number(dg.creatives ?? 0);
        // UAE / Maharashtra: the regulator's number and QR are mandatory on the creatives (compliance.ts).
        // Video ad with its YouTube links (and a logo) already given: nothing to make.
        const linksGiven = adFormatOf(nb, def) === "video" && !!(nb.youtubeVideoUrls?.length || nb.youtubeVideoUrl) && !!nb.logoUrl;
        if (CREATIVE_KINDS.has(def.specKind) && want > 0 && !nb.creativesMade && !linksGiven && (nb.projectName || nb.product)) {
          // Video version (brief.adFormat "video"): the engine makes the video ads too, from the same photos and facts.
          const video = adFormatOf(nb, def) === "video";
          const req = requestFromBrief(nb, { count: want, cta: dg.creativeCta, disclaimer: dg.creativeDisclaimer, video });
          let started = await startCreativeJob(run.userId, req).catch((e) => { void log("info", `Creative engine did not start: ${(e as Error).message}`); return null; });
          // A job made before this project was known as UAE / Maharashtra (e.g. in the chat, without the city) has no
          // regulator's QR / number: make it again with the compliance check.
          if (started?.reused && started.job.status === "done" && complianceRegion({ ...req, city: req.city }) && !(started.job.result as CreativeResult | null)?.compliance)
            started = await startCreativeJob(run.userId, req, { fresh: true }).catch(() => started);
          const job = started ? (started.job.status === "running" ? await waitCreativeJob(started.job.id, (video ? 16 : 10) * 60_000) : started.job) : null;
          const r = job?.status === "done" ? (job.result as CreativeResult) : null;
          if (video && r) {
            // The ad is a video ad: no image uploads (they would sit unused in the account); the logo is still needed.
            nb = { ...nb, creativesMade: true, logoUrl: nb.logoUrl ?? r.logo ?? undefined, imageUrls: undefined, squareImageUrls: undefined, portraitImageUrls: undefined, tallImageUrls: undefined, creativeJobId: job!.id } as Brief;
            done.push(`${r.videos?.length ?? 0} video ad(s) made (${(r.videos ?? []).map((v) => `${v.label}: ${v.url}`).join(", ") || "none"}); no images uploaded (video ad)`);
            await log("info", `Creative notes: ${r.notes.join(" ")}`);
          } else if (r?.creatives.square.length) {
            // Team (24 Dec 2026): at most 4 images in the ad = 1 per size (1.91:1, 4:5, 9:16, 1:1); playbook imagesPerShape.
            const per = Math.max(1, Math.min(5, Number(dg.imagesPerShape ?? 5)));
            // Made artistic impressions go in only as creatives (with the label), never as plain "photos".
            nb = { ...nb, creativesMade: true, logoUrl: nb.logoUrl ?? r.logo ?? undefined,
              imageUrls: [...r.creatives.landscape, ...(nb.imageUrls ?? [])].slice(0, per),
              squareImageUrls: [...r.creatives.square, ...(nb.squareImageUrls ?? [])].slice(0, per),
              portraitImageUrls: [...r.creatives.portrait, ...(nb.portraitImageUrls ?? [])].slice(0, per),
              tallImageUrls: [...r.creatives.tall, ...(nb.tallImageUrls ?? [])].slice(0, per) };
            const f = r.facts;
            done.push(`${r.creatives.square.length} creatives in all 4 sizes${started?.reused ? " (made earlier in the chat)" : ""} from ${r.source}${f ? ` with "${[f.project, f.builder && `by ${f.builder}`, f.config, f.price, f.place].filter(Boolean).join(" · ")}"` : ""} (check the text at review)`);
            await log("info", `Creative notes: ${r.notes.join(" ")}`);
            // Kept on the run: the validate stage stops the build when a mandatory item (UAE / Maharashtra QR, number) is missing.
            nb = { ...nb, creativeJobId: job!.id } as Brief;
          } else if (job) await log("info", `Creatives not made: ${job.status === "running" ? "still being made after 10 minutes; the plain photos are used" : job.error ?? "no result"}`);
        }
        // The ad's image limit holds even when only plain photos were found (team: never more than 4 images).
        if (CREATIVE_KINDS.has(def.specKind) && dg.imagesPerShape) {
          const cap = Math.max(1, Number(dg.imagesPerShape));
          const over = (["imageUrls", "squareImageUrls", "portraitImageUrls", "tallImageUrls"] as const).some((k) => (nb[k]?.length ?? 0) > cap);
          if (over) {
            nb = { ...nb, imageUrls: nb.imageUrls?.slice(0, cap), squareImageUrls: nb.squareImageUrls?.slice(0, cap), portraitImageUrls: nb.portraitImageUrls?.slice(0, cap), tallImageUrls: nb.tallImageUrls?.slice(0, cap) };
            done.push(`kept ${cap} image per size (team limit: ${cap * 4} images in the ad)`);
          }
        }
        if (!done.length) return cur;
        const note = `Photos fitted to Google's sizes (1200×628, 1200×1200, 960×1200, 1080×1920): ${done.join(", ")}. Saved in the Library; check them at review.`;
        await log("info", note);
        const fresh = await loadRun(run.id);
        await updateRun(run.id, { brief: { ...(fresh.brief as object), imageUrls: nb.imageUrls, squareImageUrls: nb.squareImageUrls, portraitImageUrls: nb.portraitImageUrls, tallImageUrls: nb.tallImageUrls, creativesMade: nb.creativesMade, creativeJobId: (nb as any).creativeJobId, logoUrl: nb.logoUrl } as never });
        return nb;
      };
      const needsPicturesToPlan = def.requiredBriefFields.some(isAssetField);
      let mediaTask: Promise<Brief> | null = null;
      if (needsPicturesToPlan) b = await addLandingMedia(b); else mediaTask = addLandingMedia(b);
      const missing = missingBriefFields(b, def.requiredBriefFields);
      if (missing.length && missing.every(isAssetField)) {
        const msg = `Missing ${missing.join(", ")} for ${playbook.name}, and no images named for "${b.product}" were found in the ad account. Add them to the brief and submit again.`;
        await updateRun(run.id, { status: "needs_input", error: msg });
        await log("info", msg);
        return;
      }
      if (missing.length) throw new FatalRunError(`Brief is missing required fields for ${playbook.name}: ${missing.join(", ")}`);
      if (b.campaignFocus === "competitor" && (b.competitors?.length ?? 0) < 15) {
        const msg = `A competitor campaign needs at least 15 competing projects (same area up to ~8 km, similar price, construction status and typology); the brief has ${b.competitors?.length ?? 0}. Add them in the chat and submit again.`;
        await updateRun(run.id, { status: "needs_input", error: msg });
        await log("info", msg);
        return;
      }
      let planned: Awaited<ReturnType<typeof runStrategist>>;
      try {
        planned = await runStrategist(run.userId, b, def, playbook.name, await knowledge(), run.id);
      } finally {
        // The plan waiting for the AI (or failing) must not lose the pictures found meanwhile.
        if (mediaTask) await mediaTask;
      }

      const { strategy, usage } = planned;
      await addLlmCost(run.id, usage);
      await updateRun(run.id, { strategy });
      await log("agent_output", "Strategist produced a plan", strategy);
      return next(run, "research");
    }

    case "research": {
      const research = await runResearch(run.userId, brief, run.strategy as Strategy, def, (msg, data) => log("tool_call", msg, data));
      // A Google spec that needs place IDs cannot be written without one: stop now with the reason (fast), instead of
      // asking the AI for something it cannot do.
      if (run.platform === "google_ads" && def.research.googleGeo && /"locationIds": integer\[\]/.test(SPEC_GUIDE[def.specKind as keyof typeof SPEC_GUIDE] ?? "")
        && !research.geoTargets.length && !research.locationPlan?.include.length && !(brief.projectRadiusKm && brief.sublocation)) {
        throw new FatalRunError(`Google does not know any of these places: ${brief.locations.join(", ")}. Give a city or area Google knows (for example "Faridabad"), then start it again.`);
      }
      // B1/B2/B5: real conversion data for the bidding choice.
      research.tracking = await trackingHealth(run.userId, run.platform, brief)
        .catch((e) => ({ platform: run.platform, checked: false, note: (e as Error).message }));
      if (research.tracking.checked) {
        await log("tool_call", run.platform === "google_ads"
          ? `Tracking: ${research.tracking.primaryActions ?? 0} primary conversion action(s), ${research.tracking.conversions30d ?? 0} conversions in 30 days`
          : `Tracking: pixel ${research.tracking.pixelId ?? "none"}, last fired ${research.tracking.pixelLastFired ?? "never"}`, research.tracking);
      }
      await updateRun(run.id, { research });
      if (research.warnings.length) await log("info", `Research warnings: ${research.warnings.join(" | ")}`);
      return next(run, "compose");
    }

    case "compose": {
      // Revisions / copies re-use older research: give the writer the site facts if they are missing.
      const research = (run.research ?? { geoTargets: [], keywordIdeas: [], metaInterests: [], warnings: [] }) as Research;
      if (!research.pageFacts && run.platform === "google_ads") {
        await addPageFacts(brief, research, (m) => log("info", m), (run.strategy as Strategy | null)?.officialWebsite);
        await updateRun(run.id, { research: research as never });
      }
      const { spec, usage } = await runComposer({
        userId: run.userId, runId: run.id, platform: run.platform, knowledge: await knowledge(), brief, def,
        strategy: run.strategy as Strategy, research,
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
      // UAE / Maharashtra (team rule): the regulator's number and QR code are mandatory on the creatives. When the
      // creative engine could not find them, stop here with the question (the chat asks the user), before anything is built.
      const cjId = (brief as any).creativeJobId as string | undefined;
      // A single YouTube link (brief.youtubeVideoUrl) counts as the video ad's link too.
      if (def.specKind === "google_demandgen" && brief.youtubeVideoUrl && !brief.youtubeVideoUrls?.length) {
        (brief as Brief).youtubeVideoUrls = [brief.youtubeVideoUrl];
        const fresh = await loadRun(run.id);
        await updateRun(run.id, { brief: { ...(fresh.brief as object), youtubeVideoUrls: [brief.youtubeVideoUrl] } as never });
      }
      if (def.specKind === "google_demandgen" && adFormatOf(brief, def) === "video" && !cjId && !brief.youtubeVideoUrls?.length) {
        const msg = "Video ad: the engine could not make the videos for this project (no creatives job). Give YouTube links of the project's videos (youtubeVideoUrls), or build the image version.";
        await updateRun(run.id, { status: "needs_input", error: msg });
        await log("info", msg);
        return;
      }
      if (CREATIVE_KINDS.has(def.specKind) && cjId) {
        const cj = await getCreativeJob(run.userId, { jobId: cjId }).catch(() => null);
        const comp = (cj?.result as CreativeResult | null)?.compliance;
        if (comp?.missing.length) {
          await updateRun(run.id, { status: "needs_input", error: comp.ask });
          await log("info", comp.ask);
          return;
        }
        // Video ad: Google shows video ads only from YouTube. Until the links of the engine's videos are given, stop
        // here (nothing is created) with the videos to upload.
        if (adFormatOf(brief, def) === "video" && !brief.youtubeVideoUrls?.length) {
          const vids = (cj?.result as CreativeResult | null)?.videos ?? [];
          const msg = vids.length
            ? `The video ads are ready: ${vids.map((v) => `${v.label} ${v.url}`).join(" · ")}. Google shows video ads only from YouTube: upload them to the advertiser's YouTube channel as Unlisted, then give the YouTube links (youtubeVideoUrls) and build again.`
            : `The video ads could not be made (${((cj?.result as CreativeResult | null)?.notes ?? []).find((n) => /^Videos? not made|could not be made/i.test(n)) ?? cj?.error ?? "no result"}). Give YouTube links of the project's videos (youtubeVideoUrls), or build the image version.`;
          await updateRun(run.id, { status: "needs_input", error: msg });
          await log("info", msg);
          return;
        }
      }
      // Independent re-check with the *current* playbook + policy layer before touching the ad account.
      const research = run.research as Research | null;
      const pcfg = (def.defaults as { process?: ProcessConfig }).process;
      // One project, one ad copy (team rule): later campaigns take the first one's text before the checks.
      // Only once per campaign: a later edit of this campaign's own text is kept.
      const copyDone = Boolean((run.validation as { copyShared?: boolean } | null)?.copyShared);
      const copyNote = pcfg?.sameCopyPerProject && run.kind === "create" && !copyDone && run.spec && typeof run.spec === "object"
        ? await shareProjectCopy(run, run.spec as Record<string, any>).catch((e) => `Ad copy not matched to the project's other campaigns: ${(e as Error).message.slice(0, 120)}`) : null;
      // Demand Gen audience websites (team: 25-30 pages about this project): every one opened, unrelated ones dropped.
      let urlNote: string | null = null;
      if (pcfg?.audienceFromBrief && def.specKind === "google_demandgen" && run.spec && typeof run.spec === "object" && !(run.spec as any).audienceUrlsChecked
        && audienceTypeFor(pcfg, brief, run.spec as Record<string, unknown>).type.urls) {
        const sp = run.spec as Record<string, any>;
        const cands = [...(brief.audienceUrls ?? []), ...(Array.isArray(sp.audienceUrls) ? sp.audienceUrls : []), brief.landingPageUrl, research?.officialWebsite].filter((u): u is string => typeof u === "string" && !!u);
        const v = await verifyAudienceUrls(brief, cands).catch(() => null);
        if (v) {
          sp.audienceUrls = v.kept; sp.audienceUrlsChecked = true;
          urlNote = `Audience websites: ${v.kept.length} pages checked and about ${brief.projectName ?? "the project"}${v.kept.length < AUDIENCE_URLS_MIN ? ` (team wants ${AUDIENCE_URLS_MIN}-${AUDIENCE_URLS_MAX}: add more portal / SEO / listing pages of the project in the chat)` : ""}${v.dropped.length ? `; ${v.dropped.length} left out: ${v.dropped.slice(0, 6).join("; ")}${v.dropped.length > 6 ? " …" : ""}` : ""}`;
        }
      }
      const proc = applyProcess(pcfg, brief, run.spec, research);
      if (copyNote) proc.notes.unshift(copyNote);
      if (urlNote) proc.notes.push(urlNote);
      const comp = applyCompliance(run.platform, brief, proc.spec);
      comp.warnings.unshift(...proc.notes);
      const errors = [...validateSpec(comp.spec, def.validation, brief, research), ...comp.errors];
      const retries = Number((run.validation as { retries?: number } | null)?.retries ?? 0);
      const prevV = (run.validation ?? {}) as Record<string, unknown>;
      const prevCarry: Record<string, unknown> = { account: prevV.account, reusedAssets: prevV.reusedAssets, landingMedia: prevV.landingMedia, copyShared: copyDone || undefined };
      if (errors.length) {
        if (retries >= 2) throw new FatalRunError(`Spec still invalid after ${retries} recompositions: ${errors.slice(0, 5).join("; ")}`);
        await updateRun(run.id, { validation: { ...prevCarry, ok: false, retries: retries + 1, errors }, reviewNotes: `Fix these validation errors:\n- ${errors.join("\n- ")}` });
        await log("validation", `Validation failed (${errors.length}); sending back to composer`, errors);
        return next(run, "compose");
      }
      const strategy = run.strategy as Strategy | null;
      await updateRun(run.id, {
        spec: comp.spec,
        validation: {
          ...prevCarry, ...(copyNote?.startsWith("Ad copy: same") ? { copyShared: true } : {}), ok: true, retries, checkedAt: new Date().toISOString(), compliance: comp.derived,
          warnings: [
            ...(research?.warnings ?? []), ...(strategy?.risks ?? []), ...comp.warnings,
            ...(prevCarry.landingMedia ? [String(prevCarry.landingMedia)] : []),
            ...(prevCarry.reusedAssets ? [`Images reused from the ad account: check they belong to this project (${(prevCarry.reusedAssets as string[]).join(" | ")})`] : []),
          ],
        },
      });
      await log("validation", comp.warnings.length ? `All checks passed; ${comp.warnings.length} policy note(s) for the reviewer` : "All checks passed", comp.warnings);
      return next(run, "build");
    }

    case "build": {
      const entitiesIn = (run.createdEntities as Entities) ?? {};
      // Google rejects a second active/paused campaign with the same name (e.g. a revision of a paused build):
      // pick the first free "<name> v2", "v3"… before anything is created, and record it on the spec.
      const specName = (run.spec as { campaignName?: string } | null)?.campaignName;
      if (run.platform === "google_ads" && specName && !entitiesIn.campaignId) {
        const base = specName.replace(/ v\d+$/, "");
        const candidates = [specName, ...Array.from({ length: 20 }, (_, i) => `${base} v${i + 2}`)].filter((n, i, a) => a.indexOf(n) === i);
        const taken = await callTool({ userId: run.userId, allowGoLive: false }, "google_list_campaigns", { customerId: run.adAccountId ?? undefined, nameEquals: candidates });
        if (taken.ok && Array.isArray(taken.json)) {
          const live = taken.json as { id?: string; name?: string; status?: string }[];
          const used = new Set(live.map((c) => c.name));
          // A brand-new campaign whose exact name already exists in the account is probably a duplicate: ask first.
          // Revisions (recreate) keep the old paused build, so they take the next free "vN" name.
          const same = live.find((c) => c.name === specName);
          if (same && run.kind === "create" && !(brief as { allowDuplicate?: boolean }).allowDuplicate) {
            const msg = `A campaign called "${specName}" already exists in account ${run.adAccountId} (id ${same.id}, ${String(same.status ?? "").toLowerCase()}). Nothing was created. If it is the same campaign, import it and edit it instead. If you really want a second one, click "Build as a new campaign anyway".`;
            await updateRun(run.id, { status: "needs_input", error: msg, validation: { ...((run.validation as object) ?? {}), duplicateOf: { campaignId: same.id, name: specName, status: same.status } } as never });
            await log("info", msg);
            return;
          }
          const free = candidates.find((n) => !used.has(n));
          if (free && free !== specName) {
            run.spec = { ...(run.spec as object), campaignName: free };
            await updateRun(run.id, { spec: run.spec as never });
            await log("info", `Campaign name "${specName}" is already used in this account; building as "${free}"`);
          }
        }
      }
      let entities: Entities;
      try {
        entities = await executeSteps({
          steps: def.buildSteps,
          baseScope: { brief, spec: run.spec, derived: { ...deriveValues(brief, run.spec), ...complianceDerived(run) }, defaults: def.defaults },
          entities: entitiesIn,
          ctx: { userId: run.userId, allowGoLive: false, brief },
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

      if (Array.isArray(entities.buildNotes) && entities.buildNotes.length) {
        await log("error", `Set these by hand in the ad account: ${(entities.buildNotes as string[]).join(" | ")}`);
        const v = (await loadRun(run.id)).validation as { warnings?: string[] } | null;
        await updateRun(run.id, { validation: { ...(v ?? {}), warnings: [...new Set([...(v?.warnings ?? []), ...(entities.buildNotes as string[])])] } as never });
      }
      // Made by hand (YouTube Video campaigns: Google refuses software): nothing to read back yet. The sheet and the
      // account's ready parts are on the run; the team makes the campaign in Google Ads and the panel checks it after.
      const handMade = (def.defaults as { process?: { handMade?: string } }).process?.handMade;
      if (handMade && !entities.campaignId) {
        await updateRun(run.id, { createdEntities: entities, status: "awaiting_review", stage: "review" });
        await log("info", `${handMade}: Google lets no software create it, so nothing was created as a campaign. Ready in the account: ${[entities.logoAsset && "the logo", entities.audienceName && `the custom segment "${entities.audienceName}"`].filter(Boolean).join(" and ") || "nothing (see the notes)"}. Make the campaign in Google Ads with the sheet (keep it paused), then ask the chat to check it (google_check_video_campaign).`);
        return;
      }
      // Definition of Done (G14): read back what was built, compare with the spec, then run the go-live preflight
      // so the reviewer sees the checklist before deciding. Approval re-runs the preflight on fresh data.
      try {
        const fresh = await loadRun(run.id);
        const snap = await takeSnapshot(run.userId, run.platform, run.adAccountId, entities);
        const verification = await verifyBuild(run.userId, run.platform, run.campaignType, run.adAccountId, fresh.spec, entities, snap);
        if (snap) entities = { ...entities, __snapshot: snap };
        if (verification.checked) {
          if (!verification.campaignFound || !verification.paused) await log("error", "Post-build check: campaign missing or not paused", verification);
          const notes = (entities.buildNotes as string[] | undefined) ?? [];
          if (verification.complete && !notes.length) await log("info", "Post-build check: everything built as planned", verification.found);
          else if (verification.complete) await log("error", `Post-build check: built, but ${notes.length} item(s) did not go through (on your checklist): ${notes.slice(0, 5).join(" | ").slice(0, 900)}`, verification.found);
          else await log("error", `Post-build check: PARTIAL build — ${(verification.gaps ?? []).join("; ")}`, verification);
        }
        const preflight = await runPreflight({ ...fresh, createdEntities: entities });
        await updateRun(run.id, { validation: { ...(fresh.validation as object), verification, preflight } });
        const blocking = preflight.items.filter((i) => i.result === "fail" || i.result === "unknown");
        await log(preflight.ok ? "info" : "error",
          preflight.ok ? `Launch checklist: clear (${preflight.items.filter((i) => i.result === "warn").length} warning(s))`
            : `Launch checklist: ${blocking.length} item(s) to fix before you turn it on: ${blocking.map((i) => i.label).join(", ")}`, preflight.items);
      } catch (err) {
        await log("info", `Post-build check could not run: ${(err as Error).message}`);
      }

      await updateRun(run.id, { createdEntities: entities, status: "awaiting_review", stage: "review" });
      await log("info", CHANGE_KINDS.has(run.kind) ? "Built PAUSED. Waiting for review." : "Built PAUSED. Check it, then turn it on yourself in Google Ads / Meta when ready.");
      return;
    }

    case "go_live": {
      if (!job.approval_id) throw new FatalRunError("go_live job has no approval");
      const [approval] = await db.select().from(agentApprovals)
        .where(and(eq(agentApprovals.id, job.approval_id), eq(agentApprovals.runId, run.id))).limit(1);
      if (!approval || approval.decision !== "approved") throw new FatalRunError("Approval missing or not approved");

      const isChange = CHANGE_KINDS.has(run.kind);
      // The panel never switches a new campaign on: that is done by the user in the ad platform.
      if (!isChange) throw new FatalRunError("New campaigns are turned on by the user in Google Ads / Meta, never by the panel");
      // Look at the live campaign once more right before changing it: if someone changed it in Google/Meta after
      // this proposal was made, applying it would overwrite their work. Stop and ask for a fresh proposal instead.
      if (isChange) {
        const base = ((run.createdEntities as Entities) ?? {}).__snapshot as Snapshot | undefined;
        let now: Snapshot | null = null;
        try { now = await takeSnapshot(run.userId, run.platform, run.adAccountId, (run.createdEntities as Entities) ?? {}); }
        catch (err) { throw new Error(`Could not read the live campaign before applying (will retry): ${(err as Error).message}`); }
        const missing = (now?.state as any)?.campaign?.missing;
        const changes = base && now && base.hash !== now.hash ? diffSnapshots(base, now) : [];
        if (missing || changes.length) {
          const msg = missing
            ? "The campaign no longer exists in the ad account, so nothing was applied."
            : `The campaign was changed in the ad platform after this proposal was made (${changes.length} difference(s): ${changes.slice(0, 4).join("; ")}). Nothing was applied, so their change is kept. Ask for a fresh ${run.kind === "edit" ? "edit" : "optimisation"} that starts from the current state.`;
          // Stale proposal: closed (not applied). A new edit/optimise starts from the live state.
          await updateRun(run.id, { status: "rejected", stage: "done", error: msg, reviewNotes: msg });
          await log("drift", msg, changes);
          return;
        }
      }
      const steps = (isChange ? proposalToSteps(run.spec as Proposal, run.adAccountId) : def.goLiveSteps)
        .map((s) => ({ ...s, id: `live:${s.id}` }));
      const entities = await executeSteps({
        steps,
        baseScope: { brief, spec: run.spec, derived: { ...deriveValues(brief, run.spec), ...complianceDerived(run) }, defaults: def.defaults },
        entities: (run.createdEntities as Entities) ?? {},
        // Changes never need to switch anything on; only a create's go-live does.
        ctx: { userId: run.userId, allowGoLive: !isChange, brief },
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
        knowledge: await knowledge(), parentRunId: parent.id,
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
      const snap = await syncRun(run);
      // Launch watch: a PAUSED build the user has switched on in the ad platform becomes live (and gets optimised).
      if (snap && run.status === "awaiting_review") {
        const camp = (snap.state as { campaign?: { status?: string; effective_status?: string; missing?: boolean } }).campaign ?? {};
        const st = String(camp.effective_status ?? camp.status ?? "").toUpperCase();
        if (camp.missing) {
          await updateRun(run.id, { status: "cancelled", stage: "done", error: "Removed in the ad platform before it was turned on" });
          await log("info", "Campaign no longer exists in the ad account: closed.");
        } else if (st === "ENABLED" || st === "ACTIVE") {
          const fresh = await loadRun(run.id);
          // New baseline: the user's own switch-on is not drift.
          await updateRun(run.id, { status: "live", stage: "done", drift: null, driftAt: null, createdEntities: { ...((fresh.createdEntities as object) ?? {}), __snapshot: snap } });
          await log("info", "Turned on in the ad platform by you: now Live in the panel (optimiser will look after it).");
        }
      }
      return;
    }

    default:
      throw new FatalRunError(`Unknown stage ${job.stage}`);
  }
}

/** The ad's format: the brief's choice, else the playbook's (the YouTube playbook is always "video"). */
function adFormatOf(b: Pick<Brief, "adFormat">, def: PlaybookDefinition): "image" | "video" {
  return b.adFormat ?? ((def.defaults as { demandGen?: { adFormat?: "image" | "video" } }).demandGen?.adFormat) ?? "image";
}

/** Campaign types whose pictures come from the creative engine (Demand Gen; Performance Max per the team doc). */
const CREATIVE_KINDS = new Set(["google_demandgen", "google_pmax"]);
