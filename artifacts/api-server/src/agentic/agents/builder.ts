import { restrictedBuilder } from "../playbooks/presets.js";
import { technicalPart } from "../../utils/plainError.js";
import { isRejectedBeforeWrite } from "../../utils/retry.js";
import { callTool, type CallContext } from "../toolBridge.js";
import { getPath, isTruthy, resolve, type Scope } from "../playbooks/template.js";
import type { Brief, BuildStep, Entities } from "../types.js";

/**
 * Builder: executes playbook steps deterministically. No LLM. Every ID it uses comes from
 * a previous tool result stored in `entities`. Progress is persisted after every call, so
 * a retried job resumes where it stopped instead of creating duplicates.
 */

const BUILD_PARALLEL = Math.max(1, Number(process.env.AGENTIC_BUILD_PARALLEL ?? 4));
const ZERO_DECIMAL = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "PYG", "UGX"]);

/** Text fields a create call may carry, with the fewest items Google accepts. Parallel pin arrays follow their text. */
const TEXT_LISTS: { key: string; min: number; pins?: string }[] = [
  { key: "headlines", min: 3, pins: "headlinePins" }, { key: "descriptions", min: 2, pins: "descriptionPins" },
  { key: "callouts", min: 1 }, { key: "values", min: 3 }, { key: "longHeadlines", min: 1 },
];

/**
 * From a Google policy refusal ("[policy: TOPIC (PROHIBITED): "words", ...]"), remove the lines that hold the flagged
 * words. Digits are compared without letters/spaces (Google flagged "18000250269" inside "RERA PM1180002502690").
 * Returns null when nothing matches or a list would fall below Google's minimum: then the step fails as before.
 */
export function dropFlaggedText(args: Record<string, unknown>, errorText: string): { args: Record<string, unknown>; removed: string[]; policy: string } | null {
  const m = /\[policy: ([^\]]+)\]/.exec(errorText);
  if (!m || !/POLICY_FINDING|PROHIBITED|policy/i.test(errorText)) return null;
  const policy = m[1].split(":")[0].trim();
  const words = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1].toLowerCase()).filter(Boolean);
  if (!words.length) return null;
  const hit = (t: string) => words.some((w) => t.toLowerCase().includes(w) || (/^\d{6,}$/.test(w) && t.replace(/\D/g, "").includes(w)));
  const next: Record<string, unknown> = { ...args };
  const removed: string[] = [];
  for (const { key, min, pins } of TEXT_LISTS) {
    const list = args[key];
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string")) continue;
    const keep = list.map((t, idx) => ({ t: t as string, idx })).filter(({ t }) => !hit(t));
    if (keep.length === list.length) continue;
    if (keep.length < min) return null;
    removed.push(...list.filter((t) => hit(t as string)) as string[]);
    next[key] = keep.map((k) => k.t);
    if (pins && Array.isArray(args[pins])) next[pins] = keep.map((k) => (args[pins] as unknown[])[k.idx] ?? null);
  }
  return removed.length ? { args: next, removed, policy } : null;
}

export function deriveValues(brief: Brief, spec: unknown): Record<string, unknown> {
  const factor = ZERO_DECIMAL.has((brief.currency ?? "").toUpperCase()) ? 1 : 100;
  const metaBudgetMinor = Math.round(brief.dailyBudget * factor);
  const adSets = Array.isArray((spec as { adSets?: unknown[] })?.adSets) ? (spec as { adSets: unknown[] }).adSets.length : 1;
  return {
    dailyBudgetMicros: Math.round(brief.dailyBudget * 1_000_000),
    metaBudgetMinor,
    metaAdSetBudgetMinor: Math.floor(metaBudgetMinor / Math.max(1, adSets)),
    businessName25: brief.businessName.slice(0, 25),
    // The ad's "Business name" shown as the project (team rule for Demand Gen); cut at a word when longer than 25.
    projectName25: fit25(brief.projectName ?? brief.product ?? brief.businessName),
    // Search business-name asset: the builder brand (trainer doc), else the business name.
    // Trademark-listed builders (presets.RESTRICTED_BUILDERS) may not be named in ads: use the project name.
    brandName25: (restrictedBuilder(brief) ? (brief.projectName || brief.product) : (brief.builderName || brief.businessName)).slice(0, 25),
    whatsappPhone: brief.whatsappPhone || brief.phone || undefined,
    projectLabel: brief.projectName || brief.product,
    // meta_leads: countries, or cities/regions picked from research (geo keys only, no names sent).
    metaGeoLocations: (() => {
      const s = (spec ?? {}) as { countries?: string[]; cities?: unknown[]; regions?: unknown[] };
      return { countries: s.countries, cities: s.cities, regions: s.regions };
    })(),
  };
}

export class BuildStepError extends Error {
  constructor(message: string, readonly stepId: string, readonly retryable: boolean) { super(message); }
}

const DONE = "__done";

export async function executeSteps(opts: {
  steps: BuildStep[];
  baseScope: Omit<Scope, "entities">;
  entities: Entities;
  ctx: CallContext;
  persist: (entities: Entities) => Promise<void>;
  log: (stepId: string, message: string, data?: unknown, isError?: boolean) => Promise<void>;
}): Promise<Entities> {
  const entities: Entities = { ...opts.entities };
  const done = new Set<string>((entities[DONE] as string[] | undefined) ?? []);
  // Saves run strictly one after another, each with a snapshot taken when it was asked for, so parallel steps can
  // never write an older state over a newer one (a resumed build must never repeat a create).
  let saving: Promise<void> = Promise.resolve();
  const markDone = async (k: string) => {
    done.add(k);
    entities[DONE] = [...done];
    const snap = structuredClone(entities);
    saving = saving.then(() => opts.persist(snap));
    await saving;
  };

  for (const step of opts.steps) {
    const scope = (): Scope => ({ ...opts.baseScope, entities });

    // "!path": the step runs only when the path is empty (e.g. the image ad when no YouTube video is given).
    const negate = step.when?.startsWith("!");
    if (step.when && isTruthy(getPath(scope(), negate ? step.when.slice(1) : step.when)) === negate) {
      await opts.log(step.id, `Skipped "${step.title}" (condition ${step.when} not met)`);
      continue;
    }

    const items: unknown[] | null = step.forEach ? ((getPath(scope(), step.forEach) as unknown[]) ?? []) : null;
    const iterations = items ? items.map((item, i) => ({ item, i })) : [{ item: undefined, i: -1 }];

    const runOne = async ({ item, i }: { item: unknown; i: number }) => {
      const doneKey = i >= 0 ? `${step.id}#${i}` : step.id;
      if (done.has(doneKey)) return;

      const args = resolve(step.args, { ...scope(), item, $index: i }) as Record<string, unknown>;
      let result;
      try {
        result = await callTool(opts.ctx, step.tool, args);
      } catch (e) {
        await opts.log(step.id, `${step.title} blocked: ${(e as Error).message}`, { args }, true);
        throw new BuildStepError((e as Error).message, step.id, false);
      }
      // Google refuses parallel writes to one campaign with CONCURRENT_MODIFICATION before writing anything:
      // wait a moment and send again (up to 4 times), so items can safely run side by side.
      for (let tries = 0; !result.ok && /CONCURRENT_MODIFICATION|concurrent modification/i.test(result.text) && tries < 4; tries++) {
        await new Promise((r) => setTimeout(r, 700 * (tries + 1) + Math.random() * 700));
        result = await callTool(opts.ctx, step.tool, args);
      }
      await opts.log(step.id, `${step.title}${i >= 0 ? ` [${i}]` : ""}: ${result.ok ? "ok" : "FAILED"}`,
        { tool: step.tool, args, result: result.json ?? result.text.slice(0, 2000) }, !result.ok);

      // Google refused the text for a policy and named the words (nothing was created): drop only those lines and
      // send once more. Text is only removed, never written here, and the reviewer is told exactly what went.
      if (!result.ok) {
        const fix = dropFlaggedText(args, result.text);
        if (fix) {
          result = await callTool(opts.ctx, step.tool, fix.args);
          await opts.log(step.id, `${step.title}${i >= 0 ? ` [${i}]` : ""}: Google refused ${fix.removed.map((r) => `"${r}"`).join(", ")} (${fix.policy}); sent again without ${fix.removed.length > 1 ? "them" : "it"}: ${result.ok ? "ok" : "FAILED"}`,
            { tool: step.tool, args: fix.args, result: result.json ?? result.text.slice(0, 2000) }, !result.ok);
          if (result.ok) entities.buildNotes = [...new Set([...((entities.buildNotes as string[] | undefined) ?? []),
            `${step.title}${i >= 0 ? ` [${i + 1}]` : ""}: Google refused ${fix.removed.map((r) => `"${r}"`).join(", ")} (${fix.policy}), so ${fix.removed.length > 1 ? "they were" : "it was"} left out. Add a replacement in Google Ads if you want.`])];
        }
      }

      if (!result.ok) {
        if (step.optional) {
          // Not fatal, but never silent: it goes on the reviewer's checklist.
          entities.buildNotes = [...new Set([...((entities.buildNotes as string[] | undefined) ?? []),
            `${step.title}${i >= 0 ? ` (${i + 1})` : ""} did not go through: ${result.text.replace(/\s+/g, " ").slice(0, 240)}. Add it in Google Ads or fix and rebuild.`])];
          await markDone(doneKey); return;
        }
        // Build steps write to the ad account. Re-running a step is only safe when the platform clearly refused it
        // (rate limit / quota: rule O6 "wait and retry"). After a timeout, dropped connection or 5xx the object may
        // already exist, so the run stops instead of re-sending the create (no duplicates, rule C6).
        const raw = technicalPart(result.text);
        const retryable = isRejectedBeforeWrite(new Error(raw));
        const unknownOutcome = !retryable && /timeout|timed out|network|econnreset|socket|fetch failed|50[0-4]|unavailable|deadline/i.test(raw);
        throw new BuildStepError(
          `${step.title} failed: ${result.text.slice(0, 1500)}` +
            (unknownOutcome ? " — outcome unknown: the item may have been created. Check the ad account (or run sync) before retrying this run." : ""),
          step.id, retryable);
      }

      // Parts a tool could not set (team settings, display targeting): kept for the reviewer's checklist.
      // Also what Google's API cannot set (to_do_by_hand: device models, operating systems on Performance Max, segments only in Google Ads).
      const j = (result.json ?? {}) as { settings?: unknown; failed?: unknown; to_do_by_hand?: unknown };
      const byHand = Array.isArray(j.to_do_by_hand) ? j.to_do_by_hand : typeof j.to_do_by_hand === "string" && j.to_do_by_hand ? [j.to_do_by_hand] : [];
      const partNotes = [...(Array.isArray(j.settings) ? j.settings : []).filter((x) => /NOT set/.test(String(x))), ...(Array.isArray(j.failed) ? j.failed : []), ...byHand.map((x) => `set by hand in Google Ads before switching on: ${String(x)}`)].map(String);
      if (partNotes.length) entities.buildNotes = [...new Set([...((entities.buildNotes as string[] | undefined) ?? []), ...partNotes.map((n) => `${step.title}: ${n}`)])];

      if (step.save) {
        let value = step.save.from ? getPath((result.json ?? {}) as Scope, step.save.from) : result.json;
        if (step.save.transform === "lastSegment" && typeof value === "string") value = value.split("/").pop();
        if (value === undefined || value === null) {
          throw new BuildStepError(`${step.title}: result has no "${step.save.from}" — got ${result.text.slice(0, 300)}`, step.id, false);
        }
        if (i >= 0) {
          // In place: parallel items of one step each fill their own slot.
          if (!Array.isArray(entities[step.save.key])) entities[step.save.key] = [];
          (entities[step.save.key] as unknown[])[i] = value;
        } else {
          entities[step.save.key] = value;
        }
      }
      for (const extra of step.alsoSave ?? []) {
        let v = getPath((result.json ?? {}) as Scope, extra.from);
        if (extra.transform === "lastSegment" && typeof v === "string") v = v.split("/").pop();
        if (v !== undefined && v !== null && i < 0) entities[extra.key] = v;
      }
      await markDone(doneKey);
    };
    // Items of one step (ad groups, keywords, ads) are independent: 4 at a time. Steps stay in order.
    if (items && items.length > 1 && step.parallel !== false) {
      let next = 0; let firstError: unknown = null;
      await Promise.all(Array.from({ length: Math.min(BUILD_PARALLEL, iterations.length) }, async () => {
        while (next < iterations.length && !firstError) {
          const it = iterations[next++];
          try { await runOne(it); } catch (e) { firstError ??= e; }
        }
      }));
      if (firstError) throw firstError;
    } else {
      for (const it of iterations) await runOne(it);
    }
  }
  return entities;
}

/** A name in Google's 25-character business name: whole words when it is longer. */
function fit25(name: string): string {
  const t = name.trim().replace(/\s+/g, " ");
  if (t.length <= 25) return t;
  const cut = t.slice(0, 25); const sp = cut.lastIndexOf(" ");
  return (sp >= 10 ? cut.slice(0, sp) : cut).trim();
}
