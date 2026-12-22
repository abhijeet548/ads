import { kwKey, kwSingKey } from "./kwKey.js";
import type { Brief, ValidationRules } from "../types.js";
import type { Research } from "./researcher.js";

/**
 * Deterministic checks on a composed spec. No LLM involved.
 * Paths: dots for keys, "[]" for every array element, "[n]" for one element.
 *   "adGroups[].rsa.headlines[]"  → every headline of every ad group
 */

export function collect(root: unknown, path: string): { at: string; value: unknown }[] {
  const tokens = path.match(/[^.[\]]+|\[\d*\]/g) ?? [];
  let cur: { at: string; value: unknown }[] = [{ at: "", value: root }];
  for (const tok of tokens) {
    const next: { at: string; value: unknown }[] = [];
    for (const { at, value } of cur) {
      if (value === null || value === undefined) continue;
      if (tok === "[]") {
        if (Array.isArray(value)) value.forEach((v, i) => next.push({ at: `${at}[${i}]`, value: v }));
      } else if (/^\[\d+\]$/.test(tok)) {
        const i = Number(tok.slice(1, -1));
        if (Array.isArray(value) && i < value.length) next.push({ at: `${at}[${i}]`, value: value[i] });
      } else if (typeof value === "object") {
        next.push({ at: at ? `${at}.${tok}` : tok, value: (value as Record<string, unknown>)[tok] });
      }
    }
    cur = next;
  }
  return cur.filter((c) => c.value !== undefined);
}

function hostOf(url: string): string | null {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}

export function validateSpec(spec: unknown, rules: ValidationRules, brief: Brief, research: Research | null): string[] {
  const errors: string[] = [];

  for (const r of rules.textLimits ?? []) {
    for (const { at, value } of collect(spec, r.path)) {
      if (typeof value !== "string") continue;
      // Keyword insertion {KeyWord:Default} counts as its default text (Google's rule).
      const len = [...value.replace(/\{keyword:([^}]*)\}/gi, "$1")].length;
      if (len > r.max) errors.push(`${at} is ${len} chars, max ${r.max}: "${value}" — rewrite as a complete shorter phrase`);
      if (r.min !== undefined && len < r.min) errors.push(`${at} is ${len} chars, min ${r.min}`);
      if (/[^\s]\.\.\.$|…$/.test(value)) errors.push(`${at} looks truncated: "${value}"`);
    }
  }

  for (const r of rules.counts ?? []) {
    const found = collect(spec, r.path);
    if (found.length === 0 && (r.min ?? 0) > 0) errors.push(`${r.path} needs at least ${r.min} items (missing)`);
    for (const { at, value } of found) {
      const n = Array.isArray(value) ? value.length : 0;
      if (r.min !== undefined && n < r.min) errors.push(`${at} has ${n} items, needs at least ${r.min}`);
      if (r.max !== undefined && n > r.max) errors.push(`${at} has ${n} items, max ${r.max}`);
    }
  }

  for (const r of rules.oneAtMost ?? []) {
    for (const { at, value } of collect(spec, r.path)) {
      if (Array.isArray(value) && value.length && !value.some((v) => typeof v === "string" && [...v].length <= r.max)) {
        errors.push(`${at}: at least one item must be ${r.max} characters or fewer`);
      }
    }
  }

  // Duplicate texts inside one list (Google rejects duplicate headlines/descriptions)
  for (const p of ["adGroups[].rsa.headlines", "adGroups[].rsa.descriptions", "headlines", "descriptions", "callouts"]) {
    for (const { at, value } of collect(spec, p)) {
      if (!Array.isArray(value)) continue;
      const seen = new Set<string>();
      for (const v of value) {
        const k = String(v).trim().toLowerCase();
        if (seen.has(k)) errors.push(`${at} contains duplicate "${v}"`);
        seen.add(k);
      }
    }
  }

  // Banned phrases anywhere in the spec text
  const banned = (rules.bannedPhrases ?? []).map((b) => b.toLowerCase()).filter(Boolean);
  if (banned.length) {
    const walk = (v: unknown, at: string) => {
      if (typeof v === "string") {
        const low = v.toLowerCase();
        for (const b of banned) if (low.includes(b)) errors.push(`${at} contains banned phrase "${b}"`);
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
      else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => walk(x, at ? `${at}.${k}` : k));
    };
    walk(spec, "");
  }

  // URLs must be https and on the landing page's domain
  const landingHost = hostOf(brief.landingPageUrl);
  for (const p of rules.urlPaths ?? []) {
    for (const { at, value } of collect(spec, p)) {
      const h = hostOf(String(value));
      if (!String(value).startsWith("https://")) errors.push(`${at} must be an https URL`);
      else if (landingHost && h && h !== landingHost && !h.endsWith(`.${landingHost}`)) {
        errors.push(`${at} (${h}) must be on the brief's domain ${landingHost}`);
      }
    }
  }

  // ── Grounding: IDs may only come from research results ──
  const s = spec as Record<string, unknown>;
  if (research && Array.isArray(s.locationIds)) {
    const allowed = new Set(research.geoTargets.map((g) => Number(g.criteria_id)));
    for (const id of s.locationIds as number[]) {
      if (!allowed.has(Number(id))) errors.push(`locationIds contains ${id}, which is not in research.geoTargets — use only those criteria_id values`);
    }
  }
  if (research) {
    const allowedInterests = new Set(research.metaInterests.map((i) => i.id));
    for (const { at, value } of collect(spec, "adSets[].targeting.interests[]")) {
      const id = (value as { id?: string })?.id;
      if (!id || !allowedInterests.has(id)) errors.push(`${at} interest ${id} is not in research.metaInterests — use only listed ids`);
    }
    if (research.metaLocations) {
      const known = new Map(research.metaLocations.map((l) => [String(l.key), l]));
      const placed = [
        ...collect(spec, "adSets[].targeting.cities[]"), ...collect(spec, "adSets[].targeting.regions[]"),
        ...collect(spec, "cities[]"), ...collect(spec, "regions[]"),
      ];
      for (const { at, value } of placed) {
        const v = value as { key?: string; countryCode?: string };
        const hit = known.get(String(v?.key));
        if (!hit) errors.push(`${at} location key ${v?.key} is not in research.metaLocations — use only listed keys`);
        else if (hit.countryCode && v.countryCode !== hit.countryCode) errors.push(`${at} countryCode must be ${hit.countryCode} (from research.metaLocations)`);
      }
      // R1: when research found the brief's cities/regions, a country-only ad set would silently target the whole country.
      const local = research.metaLocations.some((l) => l.type === "city" || l.type === "region");
      const sets = Array.isArray(s.adSets) ? (s.adSets as { targeting?: Record<string, unknown[]> }[]).map((a, i) => ({ at: `adSets[${i}].targeting`, t: a.targeting ?? {} }))
        : ("ageMin" in s ? [{ at: "spec", t: s as Record<string, unknown[]> }] : []);
      if (local) for (const { at, t } of sets) {
        if (!(t.cities as unknown[])?.length && !(t.regions as unknown[])?.length) errors.push(`${at}: the brief names specific places — target them with cities/regions from research.metaLocations instead of whole countries (R1)`);
      }
    }
  }

  errors.push(...themingErrors(s, brief));

  // Index references must point at real elements
  if (Array.isArray(s.ads)) {
    const adSets = Array.isArray(s.adSets) ? s.adSets.length : 0;
    const images = brief.imageUrls?.length ?? 0;
    (s.ads as Array<{ adSetIndex: number; imageIndex: number }>).forEach((a, i) => {
      if (a.adSetIndex >= adSets) errors.push(`ads[${i}].adSetIndex ${a.adSetIndex} out of range (have ${adSets} ad sets)`);
      if (a.imageIndex >= images) errors.push(`ads[${i}].imageIndex ${a.imageIndex} out of range (brief has ${images} images)`);
    });
  }
  for (const { at, value } of collect(spec, "adSets[].targeting")) {
    const t = value as { ageMin?: number; ageMax?: number };
    if (t.ageMin !== undefined && t.ageMax !== undefined && t.ageMin > t.ageMax) errors.push(`${at} ageMin > ageMax`);
  }

  return errors;
}

/** Brief fields required by the playbook. */
export function missingBriefFields(brief: Brief, required: (keyof Brief)[]): string[] {
  return required.filter((f) => {
    const v = brief[f];
    return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
  }) as string[];
}


/**
 * Search ad-group theming, checked in code: a keyword lives in one ad group only, and the user's own structure
 * (brief.adGroupPlan) is kept: each user group's keywords stay together in one group, no two user groups merged.
 */
export function themingErrors(spec: Record<string, unknown>, brief: Brief): string[] {
  const groups = Array.isArray(spec.adGroups) ? (spec.adGroups as { name?: string; keywords?: { text?: string }[] }[]) : [];
  if (!groups.length || !groups.some((g) => Array.isArray(g.keywords))) return [];
  const errors: string[] = [];
  const where = new Map<string, number>();
  const sing = new Map<string, number>();
  groups.forEach((g, i) => {
    for (const k of g.keywords ?? []) {
      const key = kwKey(k.text);
      const j = where.get(key);
      if (j !== undefined && j !== i) errors.push(`Keyword "${k.text}" is in two ad groups (${groups[j].name} and ${g.name}): keep it only in the group of its theme`);
      else where.set(key, i);
      // Singular and plural count as the same keyword for the user's structure (the engine keeps only the singular).
      if (!sing.has(kwSingKey(k.text))) sing.set(kwSingKey(k.text), i);
    }
  });
  const plan = brief.adGroupPlan ?? [];
  const owner = new Map<number, string>();
  for (const pg of plan) {
    const homes = new Set<number>();
    for (const kw of pg.keywords) {
      const i = sing.get(kwSingKey(kw));
      if (i === undefined) errors.push(`The user's keyword "${kw}" (ad group ${pg.name}) is missing: add it to that ad group (its singular or plural form counts)`);
      else homes.add(i);
    }
    if (homes.size > 1) errors.push(`The user's ad group ${pg.name} is split over ${[...homes].map((i) => groups[i].name).join(", ")}: keep all its keywords in one ad group`);
    const [only] = [...homes];
    if (homes.size === 1) {
      if (owner.has(only)) errors.push(`The user's ad groups ${owner.get(only)} and ${pg.name} were merged into ${groups[only].name}: keep them as separate ad groups`);
      else owner.set(only, pg.name);
    }
    if (!pg.keywords.length && !groups.some((g) => kwKey(g.name).replace(/ /g, "") === kwKey(pg.name).replace(/ /g, ""))) errors.push(`The user's ad group ${pg.name} is missing`);
  }
  return errors;
}
