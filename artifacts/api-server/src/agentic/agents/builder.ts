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

const ZERO_DECIMAL = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "PYG", "UGX"]);

export function deriveValues(brief: Brief, spec: unknown): Record<string, unknown> {
  const factor = ZERO_DECIMAL.has((brief.currency ?? "").toUpperCase()) ? 1 : 100;
  const metaBudgetMinor = Math.round(brief.dailyBudget * factor);
  const adSets = Array.isArray((spec as { adSets?: unknown[] })?.adSets) ? (spec as { adSets: unknown[] }).adSets.length : 1;
  return {
    dailyBudgetMicros: Math.round(brief.dailyBudget * 1_000_000),
    metaBudgetMinor,
    metaAdSetBudgetMinor: Math.floor(metaBudgetMinor / Math.max(1, adSets)),
    businessName25: brief.businessName.slice(0, 25),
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
  const markDone = async (k: string) => {
    done.add(k);
    entities[DONE] = [...done];
    await opts.persist(entities);
  };

  for (const step of opts.steps) {
    const scope = (): Scope => ({ ...opts.baseScope, entities });

    if (step.when && !isTruthy(getPath(scope(), step.when))) {
      await opts.log(step.id, `Skipped "${step.title}" (condition ${step.when} not met)`);
      continue;
    }

    const items: unknown[] | null = step.forEach ? ((getPath(scope(), step.forEach) as unknown[]) ?? []) : null;
    const iterations = items ? items.map((item, i) => ({ item, i })) : [{ item: undefined, i: -1 }];

    for (const { item, i } of iterations) {
      const doneKey = i >= 0 ? `${step.id}#${i}` : step.id;
      if (done.has(doneKey)) continue;

      const args = resolve(step.args, { ...scope(), item, $index: i }) as Record<string, unknown>;
      let result;
      try {
        result = await callTool(opts.ctx, step.tool, args);
      } catch (e) {
        await opts.log(step.id, `${step.title} blocked: ${(e as Error).message}`, { args }, true);
        throw new BuildStepError((e as Error).message, step.id, false);
      }
      await opts.log(step.id, `${step.title}${i >= 0 ? ` [${i}]` : ""}: ${result.ok ? "ok" : "FAILED"}`,
        { tool: step.tool, args, result: result.json ?? result.text.slice(0, 2000) }, !result.ok);

      if (!result.ok) {
        if (step.optional) { await markDone(doneKey); continue; }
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
      const j = (result.json ?? {}) as { settings?: unknown; failed?: unknown };
      const partNotes = [...(Array.isArray(j.settings) ? j.settings : []).filter((x) => /NOT set/.test(String(x))), ...(Array.isArray(j.failed) ? j.failed : [])].map(String);
      if (partNotes.length) entities.buildNotes = [...new Set([...((entities.buildNotes as string[] | undefined) ?? []), ...partNotes.map((n) => `${step.title}: ${n}`)])];

      if (step.save) {
        let value = step.save.from ? getPath((result.json ?? {}) as Scope, step.save.from) : result.json;
        if (step.save.transform === "lastSegment" && typeof value === "string") value = value.split("/").pop();
        if (value === undefined || value === null) {
          throw new BuildStepError(`${step.title}: result has no "${step.save.from}" — got ${result.text.slice(0, 300)}`, step.id, false);
        }
        if (i >= 0) {
          const arr = Array.isArray(entities[step.save.key]) ? [...(entities[step.save.key] as unknown[])] : [];
          arr[i] = value;
          entities[step.save.key] = arr;
        } else {
          entities[step.save.key] = value;
        }
      }
      await markDone(doneKey);
    }
  }
  return entities;
}
