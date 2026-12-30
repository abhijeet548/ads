/**
 * Search campaign kinds besides brand (team message 30 Dec 2026): like BRAND_ and COMP_, also
 *   NRI_{builder}_{project}_search: NRI places with India excluded, the team's NRI keywords, everything else as brand;
 *   GENERIC_{builder}_{project}_search: only generic keywords (no builder or project name), everything else as brand.
 * Budget and max CPC by the account's currency come from the playbook (defaults.process.focus), changeable in Team settings.
 */
import type { Brief, PlaybookDefinition } from "./types.js";
import { kwSingKey } from "./agents/kwKey.js";

export type FocusKind = "nri" | "generic";
export interface FocusConfig {
  campaignName?: string;
  /** Daily budget by account currency, used when the brief gives none. */
  dailyBudget?: Record<string, number>;
  /** Max CPC by account currency, used when the brief gives none. */
  maxCpc?: Record<string, number>;
  /** NRI: the team's keyword sheet, one line per keyword: "ad group | keyword" with {project} {builder} {location1} {location2} {typology}. */
  keywordLines?: string[];
}

export function focusConfig(def: PlaybookDefinition | undefined, focus: unknown): FocusConfig | undefined {
  if (focus !== "nri" && focus !== "generic") return undefined;
  const f = ((def?.defaults as { process?: { focus?: Record<string, FocusConfig> } } | undefined)?.process?.focus ?? {})[focus];
  return f && typeof f === "object" ? f : undefined;
}

/** Amount for the account currency from a { INR: 1000, AED: 100 } table. */
export function byCurrency(table: Record<string, number> | undefined, currency: string | null | undefined): number | undefined {
  if (!table || !currency) return undefined;
  const v = table[currency.toUpperCase()];
  return typeof v === "number" && v > 0 ? v : undefined;
}

/** Values for the team's keyword templates: {location1} = the project's area, {location2} = the city. */
export function templateValues(brief: Partial<Brief>): Record<string, string> {
  const parts = (brief.sublocation ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const city = parts.length > 1 ? parts[parts.length - 1]
    : (brief.locations ?? []).map((x) => x.split(",")[0].trim()).find((x) => x && !/^\d{6}$/.test(x) && !/radius|^nri$/i.test(x)) ?? "";
  const t = (brief.typology ?? "").trim();
  const m = t.match(/(\d+(?:\.\d)?)\s*(?:&|,|and|\/|-)?[^a-z]*bhk/i);
  return {
    project: brief.projectName ?? brief.product ?? "", builder: brief.builderName ?? brief.businessName ?? "",
    city, location1: parts[0] ?? "", location2: city, typology: m ? `${m[1]} BHK` : t.split(/[,&]/)[0].trim(),
  };
}

/** The team's NRI keyword sheet filled for this project. A line with an unknown part is left out, never half-filled. */
export function nriPlan(lines: string[], brief: Partial<Brief>): { name: string; keywords: string[] }[] {
  // (Singular / plural twins and repeated keywords are kept once.)
  const vals = templateValues(brief);
  const known = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].every((x) => (vals[x[1]] ?? "").trim());
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => vals[k] ?? "").replace(/\s+/g, " ").trim();
  const groups = new Map<string, Set<string>>();
  // Singular and plural are one keyword for Google and the engine ("l&t property hyderabad" = "l&t properties hyderabad"):
  // the first form in the sheet is kept, in the first group that has it; a group left with nothing is dropped.
  const seen = new Set<string>();
  for (const line of lines) {
    const [g, k] = line.split("|").map((x) => x.trim());
    if (!g || !k || !known(g) || !known(k)) continue;
    const name = fill(g).toLowerCase().replace(/[^a-z0-9&]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 100);
    const kw = fill(k).toLowerCase();
    if (!name || kw.length < 2 || kw.length > 80 || seen.has(kwSingKey(kw))) continue;
    seen.add(kwSingKey(kw));
    if (!groups.has(name)) groups.set(name, new Set());
    groups.get(name)!.add(kw);
  }
  return [...groups.entries()].map(([name, set]) => ({ name, keywords: [...set] })).filter((g) => g.keywords.length);
}

/**
 * Applied when the run starts (the account currency is known): NRI = the NRI place list with India excluded (the project's own
 * Indian places would clash with that exclusion, so they are not targeted) and the team's NRI keywords as the ad groups.
 */
export function applyFocusToBrief(brief: Brief, def: PlaybookDefinition): { brief: Brief; notes: string[] } {
  const f = focusConfig(def, brief.campaignFocus);
  if (!f || brief.campaignFocus !== "nri") return { brief, notes: [] };
  const notes: string[] = [];
  let b: Brief = { ...brief, market: "nri" };
  if (!brief.adGroupPlan?.length && f.keywordLines?.length) {
    const plan = nriPlan(f.keywordLines, brief);
    if (plan.length) {
      b = { ...b, adGroupPlan: plan, onlyUserKeywords: true };
      notes.push(`NRI keywords: the team's NRI sheet, ${plan.reduce((n, g) => n + g.keywords.length, 0)} keywords in ${plan.length} ad groups`);
    }
  }
  const own = (brief.locations ?? []).filter((l) => !/^\s*nri\s*$/i.test(l));
  if (own.length) notes.push(`NRI places only, India excluded (the project's places ${own.join(", ")} are not targeted)`);
  b = { ...b, locations: ["NRI"] };
  return { brief: b, notes };
}

/** Generic campaign: a keyword naming the builder or the project is removed (brand searches belong in BRAND_). */
export function brandWordsIn(text: string, brief: Partial<Brief>): boolean {
  const norm = (s: string) => ` ${s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()} `;
  const t = norm(text);
  const builder = brief.builderName ?? brief.businessName ?? "";
  const names = [brief.projectName ?? brief.product ?? "", builder, builder.replace(/&/g, "n")]
    .map((n) => norm(n).trim()).filter((n) => n.length >= 2);
  // "L&T" also as "lnt" / "l and t"; a project "Godrej Aria" also as "aria".
  const project = norm(brief.projectName ?? brief.product ?? "").trim();
  const projectOnly = project.startsWith(norm(builder).trim() + " ") ? project.slice(norm(builder).trim().length + 1) : project;
  return [...names, projectOnly].filter((n) => n.length >= 2).some((n) => t.includes(` ${n} `));
}

// Team sheet for the NRI search campaign (same sheet as Demand Gen type 3, 30 Dec 2026).
export const NRI_KEYWORD_LINES = [
  "{project}_{location2} | {project} {location2}",
  "{project}_{location2} | {project} {location1}",
  "{location2}_{builder}_apartments | {location2} {builder} apartments",
  "{location2}_{builder}_apartments | {location1} {builder} apartments",
  "{builder}_{typology}_flats_{location2} | {builder} {typology} flats {location2}",
  "{builder}_{typology}_flats_{location2} | {builder} {typology} flats {location1}",
  "{builder}_apartments_for_sale_{location2} | {builder} apartments for sale {location2}",
  "{builder}_apartments_for_sale_{location2} | {builder} apartments for sale {location1}",
  "{builder}_{project}_apartments_for_sale | {builder} {project} apartments for sale",
  "{builder}_{location2} | {builder} {location1}",
  "{builder}_{location2} | {builder} {location2}",
  "{builder}_group_{location2} | {builder} group {location2}",
  "{builder}_group_{location2} | {builder} group {location1}",
  "{builder}_homes_{location2} | {builder} homes {location2}",
  "{builder}_homes_{location2} | {builder} homes {location1}",
  "{builder}_{location2}_project | {builder} {location2} project",
  "{builder}_{location2}_project | {builder} {location1} project",
  "{builder}_new_apartments | {builder} new apartments {location2}",
  "{builder}_new_apartments | {builder} new apartments {location1}",
  "{builder}_new_project | {builder} new project {location2}",
  "{builder}_new_project | {builder} new project {location1}",
  "{builder}_project | {builder} project {location2}",
  "{builder}_project | {builder} project {location1}",
  "{builder}_properties | {builder} properties {location2}",
  "{builder}_properties | {builder} properties {location1}",
  "{builder}_property | {builder} property {location2}",
  "{builder}_property | {builder} property {location1}",
  "{builder}_residential_apartments | {builder} residential apartments {location1}",
  "{builder}_residential_apartments | {builder} residential apartments {location2}",
  "{builder}_residential_for_sale | {builder} residential for sale {location1}",
  "{builder}_residential_for_sale | {builder} residential for sale {location2}",
  "{builder}_upcoming_launch_project | {builder} upcoming launch project {location2}",
  "{builder}_upcoming_launch_project | {builder} upcoming launch project {location1}",
  "{builder}_residential_projects | {builder} residential projects in {location2}",
  "{builder}_residential_projects | {builder} residential projects in {location1}",
  "{builder}_{location1}_new_launch | {builder} {location1} new launch {location2}",
  "{builder}_{location1}_new_launch | {builder} new launch {location1}",
  "upcoming_{builder}_flats | upcoming {builder} flats {location2}",
  "upcoming_{builder}_flats | upcoming {builder} flats {location1}",
  "{builder}_housing_projects | {builder} housing projects {location2}",
  "{builder}_housing_projects | {builder} housing projects {location1}",
];
