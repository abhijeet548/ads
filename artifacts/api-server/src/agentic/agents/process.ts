
import { brandWordsIn, byCurrency, type FocusConfig, type FocusKind } from "../searchFocus.js";
import { discoveryNumber, youtubeNumber, type Brief } from "../types.js";
import type { Research } from "./researcher.js";
import { defaultNegatives } from "../playbooks/presets.js";
import { kwKey, kwSingKey, singular } from "./kwKey.js";

/**
 * Trainer process layer: the team's fixed way of building a campaign, applied by CODE after the AI writes the spec
 * (so it cannot be forgotten or "improved" by the model). Configured per playbook in `defaults.process`, editable in
 * Campaigns → Settings → Playbooks. Source: "Google campaign creation step by step" (trainer doc, 18 Dec 2026).
 *
 * Every step only fills or normalises; nothing here can switch a campaign on or invent an ID.
 */
export interface ProcessConfig {
  /** Only apply to briefs of this vertical (e.g. "real_estate"). Empty = every brief. */
  appliesTo?: string;
  /** e.g. "BRAND_{builder}_{project}_search"; used when builder + project are known. */
  campaignName?: string;
  /** Ad group names become "{builder}_{project}_{theme}" (lower case, underscores). */
  adGroupPrefix?: boolean;
  /** Force every keyword to this match type (trainer: PHRASE). */
  keywordMatchType?: "PHRASE" | "EXACT" | "BROAD";
  /** Bidding the trainer uses for this campaign type. */
  biddingStrategy?: "MANUAL_CPC" | "MAXIMIZE_CLICKS" | "MAXIMIZE_CONVERSIONS" | "TARGET_CPA";
  /** Default max CPC per ad group for MANUAL_CPC, in the account currency. Brief.maxCpc wins. */
  manualCpc?: { amount: number; currency: string };
  /** RSA display paths when the AI left them empty, e.g. ["site-visit", "enquire-now"]. */
  displayPaths?: [string, string?];
  /** Sitelink i points to the landing page with "#i" (trainer: LP#1, LP#2 …). */
  sitelinkAnchors?: boolean;
  /** Pin per headline position (H1..Hn), e.g. [1,2,3,1,2,3]: H1+H4 at position 1, H2+H5 at 2, H3+H6 at 3. */
  headlinePins?: (1 | 2 | 3 | null)[];
  /** Add the team's default negative list for the market (India / UAE), minus words this campaign's own searches use. */
  defaultNegatives?: boolean;
  /** Only the team's negative list (playbooks/presets.ts NEGATIVES_TEAM): the AI's own negatives are not added. */
  onlyTeamNegatives?: boolean;
  /** Target the team location presets resolved in research (city sets, NRI list, Dubai include/exclude). */
  locationPresets?: boolean;
  /** Put the RERA number in a callout when the brief has one (descriptions no longer must carry it). */
  reraCallout?: boolean;
  /**
   * Brand theming (trainer, 19 Dec 2026): keywords made only of builder / project / location words go to their own
   * group: builder+project(+location) → core group, builder+location → {builder}_{location}, project+location →
   * {project}_{location}. Keywords with any other word (amenities, 2 bhk, price …) stay where the AI put them.
   */
  themeSplit?: boolean;
  /**
   * Tight theming (trainer sheet, 22 Dec 2026): one search intent per ad group. Each name form of the brand is its own
   * group ("l&t aravista price" → l&t_aravista_price, "aravista price" → aravista_price, "lnt aravista" → lnt_aravista);
   * a keyword whose theme word is not the group's ("cost" in the price group, "clubhouse" in amenities) moves to its own
   * group; the same keyword in singular and plural is kept once (singular). The user's own keywords never move.
   */
  tightThemes?: boolean;
  /** Demand Gen / Display (spec.headlines): headline 1 = developer + project (team, 22 Dec 2026). */
  firstHeadlineBrand?: boolean;
  /** Demand Gen audience: the user's own keywords / URLs / name first (brief.audienceKeywords, adGroupPlan, audienceUrls). */
  audienceFromBrief?: boolean;
  /** YouTube playbook: the team's YouTube campaign type when the brief names none (key of defaults.videoTypes). */
  youtubeFormat?: string;
  /** YouTube type by the number in the campaign name (1, 4, 7 → [0]; 2, 5, 8 → [1]; 3, 6, 9 → [2]), as audienceTypeCycle. */
  youtubeFormatCycle?: string[];
  /** Demand Gen audience types (team doc "Audience for demand"): brief.audienceType picks one; text and lists live in the playbook. */
  audienceTypes?: Record<string, AudienceTypeConfig>;
  /** Type by campaign number when the brief gives none: number n → cycle[(n-1) % length]. */
  audienceTypeCycle?: string[];
  /** brief.campaignName (and adGroupName) are used exactly as the user gave them. */
  exactNames?: boolean;
  /** brief.projectRadiusKm around brief.sublocation, on the campaign ("10 km radius of the project"). */
  projectRadius?: boolean;
  /** Team target CPA (Demand Gen "Conversions" goal), in the account currency. brief.targetCpa wins. */
  targetCpa?: { amount: number; currency: string };
  /** Project radius when the brief gives none (needs brief.sublocation). */
  projectRadiusDefaultKm?: number;
  /** Locations are only the project radius + the brief's PIN codes: cities / regions are left out (when the radius can be set). */
  projectRadiusOnly?: boolean;
  /** Several campaigns of one project (same kind, same account) share the first one's ad copy (pipeline: sameCopy.ts). */
  sameCopyPerProject?: boolean;
  /** Price + promotion assets from the AI's priceItems / promotion, kept only when every amount is in the sources. */
  priceAndPromotion?: boolean;
  /** Name for competitor campaigns (brief.campaignFocus = competitor). */
  competitorCampaignName?: string;
  /** NRI / Generic Search campaigns: name, budget and max CPC by currency, NRI keyword sheet (searchFocus.ts). */
  focus?: Partial<Record<FocusKind, FocusConfig>>;
}

export const slug = (s: string) =>
  s.normalize("NFKD").replace(/[^\w\s-]/g, " ").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");

/** Like slug, but keeps "&" ("L&T" → "l&t"): used for names only, never for matching. */
const nameSlug = (s: string) =>
  s.normalize("NFKD").replace(/[^\w\s&-]/g, " ").trim().toLowerCase().replace(/\s*&\s*/g, "&").replace(/[\s-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");

const vertical = (b: Brief) => (b.vertical ?? "").toLowerCase().replace(/[\s-]/g, "_");

/** The Demand Gen audience type of a brief (given, or by the number in the name) and its playbook settings. */
export function audienceTypeFor(config: ProcessConfig, brief: Brief, spec: Record<string, unknown>): { num: number | null; typeKey: string; type: AudienceTypeConfig } {
  const num = discoveryNumber(brief, [String(spec.campaignName ?? ""), String(spec.adGroupName ?? "")]) ?? null;
  const cycle = config.audienceTypeCycle ?? [];
  const typeKey = brief.audienceType ?? (num && cycle.length ? cycle[(num - 1) % cycle.length] : undefined) ?? "brand";
  return { num, typeKey, type: config.audienceTypes?.[typeKey] ?? { label: "Brand keywords + project URLs", brandKeywords: true, urls: true } };
}

const YT_NAMES: Record<string, string> = { views: "Video views (combined)", skippable: "1 Skippable", infeed: "2 In-feed", shorts: "3 Shorts" };
/** The YouTube type: the one given, else by the campaign's number (as Demand Gen's audience types), else the playbook's default. */
export function youtubeFormatFor(config: ProcessConfig, brief: Brief, spec: Record<string, unknown>): { format: string; note: string } {
  const label = (f: string) => YT_NAMES[f] ?? f;
  if (brief.youtubeFormat) return { format: brief.youtubeFormat, note: `${label(brief.youtubeFormat)} (as given)` };
  const num = youtubeNumber(brief, [String(spec.campaignName ?? ""), String(spec.adGroupName ?? "")]);
  const cycle = config.youtubeFormatCycle ?? [];
  if (num && cycle.length) { const f = cycle[(num - 1) % cycle.length]; return { format: f, note: `${label(f)} (YouTube campaign ${num}: 1, 4, 7 = type 1; 2, 5, 8 = type 2; 3, 6, 9 = type 3)` }; }
  const f = config.youtubeFormat ?? cycle[0] ?? "skippable";
  return { format: f, note: `${label(f)} (no type and no YouTube number in the campaign name: the team default)` };
}

export interface AudienceTypeConfig {
  label: string;
  /** Use the user's brand keywords (audienceKeywords / adGroupPlan / extraKeywords) and the AI's audienceSearchTerms. */
  brandKeywords?: boolean;
  /** Search terms made from these templates ({project}, {builder}, {city}, {typology}); for NRI. */
  termTemplates?: string[];
  /** Keep only AI terms matching this (case-insensitive regex), e.g. NRI intent. */
  aiTermsMatch?: string;
  /** Use the project's URLs (brief.audienceUrls + the AI's audienceUrls). */
  urls?: boolean;
  /** Apps by country of the ad locations ("IN", "AE", …; "default" when none matches). */
  apps?: Record<string, string[]>;
  inMarket?: string[];
  /** Keywords only as the user gave them (brief.audienceKeywords, else their ad-group / extra keywords): no AI, no templates. */
  onlyUserKeywords?: boolean;
  /** In-market segments only for residential projects (homes / villas); other projects get none (except commercial, below). */
  inMarketResidentialOnly?: boolean;
  /** In-market segments for commercial projects (shops, offices, SCO …), instead of the residential ones (team doc 28 Dec). */
  inMarketCommercial?: string[];
  /** Type 2 in-market for plots / land projects (e.g. Residential Plots). */
  inMarketPlots?: string[];
  /** Pick the apps list by the landing page's location (Dubai / UAE page → AE, Indian page → IN) when the user did not say. */
  regionFromLanding?: boolean;
}

/** Country of the project by its landing page text: "AE" for Dubai / UAE pages, "IN" for Indian ones, null when unclear. */
export function landingCountry(research?: Research | null, url?: string): "IN" | "AE" | null {
  const page = research?.pageFacts?.[0];
  const t = `${url ?? ""} ${page?.url ?? ""} ${page?.title ?? ""} ${(page?.text ?? "").slice(0, 20000)}`.toLowerCase();
  const n = (re: RegExp) => (t.match(re) ?? []).length;
  const ae = n(/\bdubai\b|\buae\b|united arab emirates|abu dhabi|sharjah|\baed\b|\bdirhams?\b|\bdld\b|\brera dubai\b|emaar|damac|\bdhs?\b/g);
  const ind = n(/₹|\b(lakh|lacs?|crore|cr)\b|\binr\b|\bindia\b|\brera\b|gurugram|gurgaon|noida|faridabad|delhi|mumbai|pune|bangalore|bengaluru|hyderabad|chennai|kolkata|ahmedabad|\bbhk\b/g);
  if (ae >= 2 && ae > ind) return "AE";
  if (ind >= 2 && ind >= ae) return "IN";
  return null;
}

/** Country the ads are shown in, from the brief's places (only what the playbook's app lists need). */
function adCountry(brief: Brief): string {
  const t = [...(brief.locations ?? []), brief.currency ?? ""].join(" ").toLowerCase();
  if (/\b(dubai|uae|united arab emirates|abu dhabi|sharjah|ajman|ras al khaimah|aed)\b/.test(t)) return "AE";
  return "IN";
}

/** Kind of project from the brief (team docs): plots / land, commercial (shops, offices, SCO …) or residential. */
export function projectKindOf(brief: Pick<Brief, "typology" | "product" | "propertyType">): "plots" | "commercial" | "residential" {
  const what = `${brief.typology ?? ""} ${brief.product ?? ""} ${brief.propertyType ?? ""}`;
  if (/\bplots?\b|\bland\b/i.test(what)) return "plots";
  if (/shop|retail|office|commercial|food ?court|restaurant|showroom|mall|\bsco\b|plaza|high street/i.test(what)) return "commercial";
  return "residential";
}

export function applyProcess(config: ProcessConfig | undefined, brief: Brief, specIn: unknown, research?: Research | null): { spec: unknown; notes: string[] } {
  if (!config || !specIn || typeof specIn !== "object") return { spec: specIn, notes: [] };
  // YouTube playbook: the team's YouTube type is set for every brief (its build steps need it), real estate or not.
  if (config.youtubeFormat && config.appliesTo && vertical(brief) !== config.appliesTo) {
    const yt = youtubeFormatFor(config, brief, specIn as Record<string, unknown>);
    const spec = { ...(specIn as Record<string, any>), youtubeFormat: yt.format, projectKind: projectKindOf(brief) };
    return { spec, notes: [`YouTube campaign type: ${yt.note}`] };
  }
  if (config.appliesTo && vertical(brief) !== config.appliesTo) return { spec: specIn, notes: [] };
  const spec = structuredClone(specIn) as Record<string, any>;
  const notes: string[] = [];
  if (config.youtubeFormat) {
    const yt = youtubeFormatFor(config, brief, spec);
    spec.youtubeFormat = yt.format;
    spec.projectKind = projectKindOf(brief);
    notes.push(`YouTube campaign type: ${yt.note}; project kind ${spec.projectKind}`);
  }
  const builder = slug(brief.builderName ?? brief.businessName ?? "");
  const project = slug(brief.projectName ?? brief.product ?? "");
  // "zion" when the builder is already part of the product name ("Bollineni Zion") → avoid bollineni_bollineni_zion.
  const projectOnly = builder && project.startsWith(builder + "_") ? project.slice(builder.length + 1) : project;
  const base = [builder, projectOnly].filter(Boolean).join("_");

  const focusCfg = brief.campaignFocus === "nri" || brief.campaignFocus === "generic" ? config.focus?.[brief.campaignFocus] : undefined;
  const nameFormat = brief.campaignFocus === "competitor" ? (config.competitorCampaignName ?? config.campaignName) : focusCfg?.campaignName ?? config.campaignName;
  // NRI: the team's sheet already is the structure (group names and keywords), so the brand re-grouping is not applied.
  const teamSheet = brief.campaignFocus === "nri" && !!focusCfg?.keywordLines?.length;
  if (nameFormat && builder && projectOnly) {
    const name = nameFormat.replace("{builder}", builder).replace("{project}", projectOnly);
    if (spec.campaignName !== name) { spec.campaignName = name; notes.push(`Campaign named by the team format: ${name}`); }
  }

  const groups: any[] = Array.isArray(spec.adGroups) ? spec.adGroups : [];

  if (brief.campaignFocus === "generic" && groups.length) {
    // Generic: brand searches belong in BRAND_; a keyword naming the builder or the project is removed.
    const removed: string[] = [];
    for (const g of groups) if (Array.isArray(g.keywords)) g.keywords = g.keywords.filter((k: any) => { const hit = brandWordsIn(String(k?.text ?? ""), brief); if (hit) removed.push(String(k.text)); return !hit; });
    const emptied = groups.filter((g) => !g.keywords?.length).map((g) => g.name);
    for (const n of emptied) groups.splice(groups.findIndex((g) => g.name === n), 1);
    if (removed.length) notes.push(`Generic campaign: ${removed.length} keyword(s) with the builder or project name removed (${removed.slice(0, 8).join(", ")}${removed.length > 8 ? " …" : ""})${emptied.length ? `; ad groups left empty and removed: ${emptied.join(", ")}` : ""}`);
  }

  if (config.adGroupPrefix && base && groups.length && !teamSheet) {
    // Same theme = same ad group: a second group that ends up with a used name is merged into the first (theming rule T14),
    // never kept as "<name>_2" with an overlapping theme.
    const byName = new Map<string, any>();
    const merged: string[] = [];
    for (const g of [...groups]) {
      const raw = slug(String(g.name ?? ""));
      // Tight theming keeps the brand form the name already has (aravista_price, lnt_aravista); otherwise builder_project_theme.
      const keepForm = config.tightThemes && projectOnly && !raw.startsWith(base) && hasSeq(tok(raw), projectOnly.split("_"));
      let theme = raw;
      for (const w of [base, builder, projectOnly]) if (w && (theme === w || theme.startsWith(w + "_"))) theme = theme.slice(w.length).replace(/^_/, "");
      theme = theme.replace(/^(ad_?group|group)_?\d*_?/, "").replace(/_\d+$/, "");
      const name = (keepForm ? raw.replace(/_\d+$/, "")
        : theme && !["core", "brand", "main", "general", "generic"].includes(theme) ? `${base}_${theme}` : base).slice(0, 100);
      const first = byName.get(name);
      if (first && first !== g) {
        for (const k of g.keywords ?? []) if (!first.keywords.some((x: any) => String(x.text).toLowerCase() === String(k.text).toLowerCase())) first.keywords.push(k);
        groups.splice(groups.indexOf(g), 1);
        merged.push(`${g.name} → ${name}`);
        continue;
      }
      byName.set(name, g);
      g.name = name;
    }
    if (merged.length) notes.push(`Ad groups with the same theme merged: ${merged.join("; ")}`);
  }

  if (config.keywordMatchType) {
    let changed = 0;
    for (const g of groups) for (const k of g.keywords ?? []) if (k && k.matchType !== config.keywordMatchType) { k.matchType = config.keywordMatchType; changed++; }
    // Same keyword twice in one ad group after the change → keep one.
    for (const g of groups) if (Array.isArray(g.keywords)) {
      const seen = new Set<string>();
      g.keywords = g.keywords.filter((k: any) => { const key = String(k.text ?? "").toLowerCase().trim(); if (seen.has(key)) return false; seen.add(key); return true; });
    }
    if (changed) notes.push(`${changed} keyword(s) set to ${config.keywordMatchType} match (team rule)`);
  }


  if (config.priceAndPromotion) priceAndPromotion(spec, brief, research ?? null, notes);

  if (config.themeSplit && builder && projectOnly && groups.length && !teamSheet) {
    const moved = themeSplitBrand(groups, brief, builder, projectOnly, base);
    if (moved.length) notes.push(`Brand keywords re-grouped by theme (team rule T11): ${moved.slice(0, 12).join("; ")}${moved.length > 12 ? " …" : ""}`);
  }

  if (config.tightThemes && projectOnly && groups.length && !teamSheet) {
    const r = tightenThemes(groups, brief, projectOnly);
    if (r.dupes.length) notes.push(`Singular + plural of the same keyword kept once (Google matches both): ${r.dupes.slice(0, 12).join("; ")}${r.dupes.length > 12 ? " …" : ""}`);
    if (r.moved.length) notes.push(`Tight theming, one search intent per ad group (team rule T15): ${r.moved.slice(0, 15).join("; ")}${r.moved.length > 15 ? " …" : ""}. New groups start with the ads of the group they came from: check their theme headlines at review.`);
  }

  // Names keep "&" from the builder's name as the team writes it (L&T → l&t_aravista_price, not l_t_aravista_price).
  const amp = nameSlug(brief.builderName ?? brief.businessName ?? "");
  if (config.adGroupPrefix && builder && amp !== builder && amp.replace(/&/g, "_") === builder) {
    const re = new RegExp(`(^|_)${builder}(?=_|$)`, "g");
    for (const g of groups) if (typeof g.name === "string") g.name = g.name.replace(re, `$1${amp}`);
    if (typeof spec.campaignName === "string") spec.campaignName = spec.campaignName.replace(re, `$1${amp}`);
    const reNote = new RegExp(`(^|[_\\s])${builder}(?=_)`, "g");
    for (let i = 0; i < notes.length; i++) notes[i] = notes[i].replace(reNote, `$1${amp}`);
  }

  if (config.exactNames && brief.campaignName?.trim()) {
    // Team: "campaign, ad group and audience name must be exactly …": the user's name is used as given.
    const n = brief.campaignName.trim();
    spec.campaignName = n;
    if ("adGroupName" in spec) spec.adGroupName = (brief.adGroupName ?? n).trim().slice(0, 100);
    notes.push(`Names exactly as given: campaign "${n}"${"adGroupName" in spec ? `, ad group "${spec.adGroupName}"` : ""}`);
  }

  if (config.audienceFromBrief && "audienceSearchTerms" in spec) {
    // Type 1 brand (default) / 2 brokers' apps + in-market / 3 NRI: what goes in comes from the playbook (audienceTypes).
    const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
    // No type given: the number in the name picks it (team: 1/4/7 brand, 2/5/8 brokers, 3/6/9 nri; playbook audienceTypeCycle).
    const { num, typeKey, type } = audienceTypeFor(config, brief, spec);
    const cycle = config.audienceTypeCycle ?? [];
    if (!brief.audienceType && num && cycle.length) notes.push(`Discovery ${num} → audience type ${(num - 1) % cycle.length + 1} (${typeKey}), as the team's series 1/4/7, 2/5/8, 3/6/9`);
    // A type with no keywords and no URLs (brokers' apps) takes none from the brief either.
    const own = type.brandKeywords || type.termTemplates?.length || type.onlyUserKeywords ? (brief.audienceKeywords ?? []).map(norm) : [];
    // Only the user's keywords: their audience keywords, else the keywords they gave for the campaign.
    const brandUser = type.brandKeywords || (type.onlyUserKeywords && !own.length) ? [...(brief.adGroupPlan ?? []).flatMap((g) => g.keywords), ...(brief.extraKeywords ?? [])].map(norm) : [];
    const city = (brief.sublocation ?? "").split(",").map((x) => x.trim()).filter(Boolean).pop()
      ?? (brief.locations ?? []).find((x) => !/^\d{6}$/.test(x.trim()) && !/radius/i.test(x)) ?? "";
    // {location1} = the project's area (first part of the sublocation), {location2} = the city.
    const area = (brief.sublocation ?? "").split(",").map((x) => x.trim()).filter(Boolean)[0] ?? "";
    // {typology}: "2 & 3 BHK Apartments" → "2 BHK" (the size only, the team's terms add "flats" / "apartments").
    const typ = (() => { const t = (brief.typology ?? "").trim(); const m = t.match(/(\d+(?:\.\d)?)\s*(?:&|,|and|\/|-)?[^a-z]*bhk/i); return m ? `${m[1]} BHK` : t.split(/[,&]/)[0].trim(); })();
    const vals: Record<string, string> = { project: brief.projectName ?? brief.product ?? "", builder: brief.builderName ?? brief.businessName ?? "", city, location1: area, location2: city, typology: typ };
    const fill = (t: string) => t.replace(/\{(\w+)\}/g, (_, k: string) => vals[k] ?? "");
    // A term is left out when one of its parts is unknown (no area, no typology …), never half-filled.
    const templ = type.onlyUserKeywords ? [] : (type.termTemplates ?? []).filter((t) => [...t.matchAll(/\{(\w+)\}/g)].every((m) => (vals[m[1]] ?? "").trim())).map(fill).map(norm);
    const re = type.aiTermsMatch ? new RegExp(type.aiTermsMatch, "i") : null;
    const ai = !type.onlyUserKeywords && (type.brandKeywords || re) ? ((spec.audienceSearchTerms as string[]) ?? []).map(norm).filter((t) => !re || re.test(t)) : [];
    const user = [...own, ...brandUser].filter((t) => t.length >= 2 && t.length <= 80);
    const terms = [...new Set([...user, ...templ, ...ai].filter((t) => t.length >= 2 && t.length <= 80))].slice(0, 50);
    const urlKey = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
    // Checked by the pipeline (audienceUrls.ts: opened, about the project) → only those; else the brief's + the AI's.
    const urlsIn = type.urls ? (spec.audienceUrlsChecked ? ((spec.audienceUrls as string[]) ?? []) : [...(brief.audienceUrls ?? []), ...((spec.audienceUrls as string[]) ?? [])]) : [];
    const urls = [...new Map(urlsIn.map((u) => [urlKey(u), u.trim()])).values()].filter((u) => urlKey(u).length >= 4).slice(0, 30);
    // Type 2: the list the user named (Type 2 India / Type 2 Dubai); else the landing page's location (team doc), else the ad places.
    const fromPage = type.regionFromLanding && !brief.audienceRegion ? landingCountry(research, brief.landingPageUrl) : null;
    const country = brief.audienceRegion ?? fromPage ?? adCountry(brief);
    if (type.apps) notes.push(`Broker apps: the ${country === "AE" ? "Dubai" : "India"} list (${brief.audienceRegion ? "as you said" : fromPage ? "the landing page is for " + (country === "AE" ? "Dubai" : "India") : "from the ad locations; the landing page did not say"})`);
    const apps = type.apps ? (type.apps[country] ?? type.apps.default ?? []) : [];
    // In-market by the kind of project (team docs): residential → the 4 "for sale" home segments; commercial → only
    // "Commercial Properties (For Sale)"; plots / land → none yet (Google's API has no "Residential Plots" segment).
    const kind = projectKindOf(brief);
    const inMarket = !type.inMarketResidentialOnly || kind === "residential" ? type.inMarket ?? []
      : kind === "commercial" ? type.inMarketCommercial ?? [] : type.inMarketPlots ?? [];
    if (type.inMarketResidentialOnly && kind === "commercial" && inMarket.length) notes.push(`In-market: ${inMarket.join(", ")} (commercial project, team rule)`);
    if (type.inMarketResidentialOnly && kind === "plots") notes.push(inMarket.length
      ? `In-market: ${inMarket.join(", ")} (plots / land project, team rule). used automatically when the account already has it (Google keeps it in the account once picked in Google Ads); if the build says it was not found, add it once by hand in Google Ads → the ad group's audience → Interests & detailed demographics → search "plots for sale"`
      : `No in-market segment: plots / land project (none set in Team settings → Type 2: in-market segments (plots projects)); only the broker apps are used`);
    if (type.onlyUserKeywords && !terms.length && (type.brandKeywords || type.onlyUserKeywords)) notes.push(`No audience keywords given: this type uses only your keywords. Add them (audienceKeywords) for the search part of the audience`);
    spec.audienceSearchTerms = terms; spec.audienceUrls = urls;
    spec.audienceApps = apps; spec.audienceInMarket = inMarket;
    spec.audienceType = typeKey;
    spec.audienceName = (brief.audienceName ?? brief.campaignName ?? spec.adGroupName ?? "").trim() || undefined;
    const nUser = new Set(user).size;
    notes.push(`Audience "${spec.audienceName}" (${type.label}): ${[
      terms.length && `${terms.length} search terms${nUser ? ` (${nUser} yours first)` : ""}`,
      urls.length && `${urls.length} website(s)`,
      apps.length && `${apps.length} broker apps (Type 2 ${country === "AE" ? "Dubai" : "India"} list)`,
      inMarket.length && `in-market ${inMarket.join(", ")}`,
    ].filter(Boolean).join(", ") || "nothing to add"}`);
  }

  // The brief's PIN codes that Google has as exact places are always targeted (set by code, not left to the AI).
  const pinPlaces = (research?.geoTargets ?? []).filter((g) => g.target_type === "Postal Code");
  if (pinPlaces.length && "locationIds" in spec) {
    const ids: number[] = Array.isArray(spec.locationIds) ? spec.locationIds : [];
    const add = pinPlaces.filter((g) => !ids.includes(g.criteria_id));
    if (add.length) { spec.locationIds = [...ids, ...add.map((g) => g.criteria_id)]; notes.push(`PIN codes targeted exactly: ${add.map((g) => g.name).join(", ")}`); }
  }

  const radiusKm = brief.projectRadiusKm ?? config.projectRadiusDefaultKm;
  if (config.projectRadius && radiusKm && brief.sublocation) {
    // The project's own place: "Sector 65, Gurugram" (a bare area name gets the city for the map search).
    const city = (brief.locations ?? []).find((x) => !/^\d{6}$/.test(x.trim()) && !/radius/i.test(x))?.trim();
    const address = city && !brief.sublocation.toLowerCase().includes(city.split(",")[0].toLowerCase()) ? `${brief.sublocation}, ${city}` : brief.sublocation;
    const pt = research?.projectPoint;
    spec.projectRadiusKm = radiusKm;
    if (pt) {
      // The project's exact spot (not the middle of its area).
      spec.radiusPoints = [{ lat: pt.lat, lng: pt.lng, label: pt.label || address }];
      delete spec.radiusAddresses;
      notes.push(`${radiusKm} km radius around the project's exact location${brief.projectRadiusKm ? "" : " (team default)"}: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)} from ${pt.source}. Check it on the map: https://www.google.com/maps?q=${pt.lat.toFixed(6)},${pt.lng.toFixed(6)}`);
    } else {
      spec.radiusAddresses = [address];
      notes.push(`${radiusKm} km radius around the project (${address})${brief.projectRadiusKm ? "" : " (team default)"} added to the locations. The exact spot was not found (no map on the landing page): Google places it at the area. Send the project's Google Maps link for the exact spot`);
    }
    // Exact PIN-code places stay (team: nearby PIN codes, exact, no radius); cities / regions go.
    const pinIds = new Set((research?.geoTargets ?? []).filter((g) => g.target_type === "Postal Code").map((g) => g.criteria_id));
    if (config.projectRadiusOnly && Array.isArray(spec.locationIds) && spec.locationIds.length) {
      const dropped = spec.locationIds.filter((id: number) => !pinIds.has(id));
      const names = (research?.geoTargets ?? []).filter((g) => dropped.includes(g.criteria_id)).map((g) => g.name);
      spec.locationIds = spec.locationIds.filter((id: number) => pinIds.has(id));
      if (!spec.locationIds.length) delete spec.locationIds;
      if (dropped.length) notes.push(`Cities / regions left out (team rule: only the project radius and nearby PIN codes)${names.length ? `: ${names.join(", ")}` : ""}`);
    }
    if (config.projectRadiusOnly && !pinIds.size) notes.push(`No nearby PIN codes in the brief: only the ${radiusKm} km project radius is targeted. Add the posh areas' PIN codes near the project to widen it`);
  } else if (config.projectRadiusOnly) {
    notes.push(`No project address (sublocation): the ${radiusKm ?? 10} km project radius could not be set, so the brief's places are used. Give the project's area (e.g. "Sector 65, Gurugram") for the team setup`);
  }

  if (config.firstHeadlineBrand && Array.isArray(spec.headlines)) {
    const b = (brief.builderName ?? "").trim(), p = (brief.projectName ?? "").trim();
    const name = (p.toLowerCase().startsWith(b.toLowerCase()) ? p : [b, p].filter(Boolean).join(" ")).trim();
    const has = (h: string) => [b, p].filter(Boolean).every((w) => h.toLowerCase().includes(w.toLowerCase()));
    if (name && !has(String(spec.headlines[0] ?? ""))) {
      const i = spec.headlines.findIndex((h: unknown) => has(String(h)));
      if (i > 0) spec.headlines.unshift(...spec.headlines.splice(i, 1));
      else if (name.length <= 40) { spec.headlines.unshift(name); spec.headlines = spec.headlines.slice(0, 5); }
      notes.push(`Headline 1 is the developer + project (team rule): "${spec.headlines[0]}"`);
    }
  }

  if (config.targetCpa && "biddingStrategy" in spec) {
    const currency = (brief.currency ?? "").toUpperCase();
    const amount = brief.targetCpa ?? (currency === config.targetCpa.currency.toUpperCase() ? config.targetCpa.amount : undefined);
    if (amount) {
      spec.biddingStrategy = "TARGET_CPA";
      spec.targetCpaMicros = Math.round(amount * 1_000_000);
      const t = research?.tracking as { checked?: boolean; primaryActions?: number; conversions30d?: number } | undefined;
      notes.push(`Bidding: Conversions with target CPA ${currency} ${amount}${brief.targetCpa ? " (from the brief)" : " (team default)"}`
        + (t?.checked && !t.primaryActions ? ". Warning: this account has no primary conversion action, so Google cannot learn from leads: fix tracking before switching on." : ""));
    } else notes.push(`Team target CPA is ${config.targetCpa.currency} ${config.targetCpa.amount}, but this account uses ${currency || "an unknown currency"}: check the bidding at review.`);
  }

  if (config.biddingStrategy && spec.biddingStrategy && spec.biddingStrategy !== config.biddingStrategy) {
    notes.push(`Bidding set to ${config.biddingStrategy} (team rule; the AI suggested ${spec.biddingStrategy})`);
    spec.biddingStrategy = config.biddingStrategy;
    if (config.biddingStrategy !== "TARGET_CPA") delete spec.targetCpaMicros;
  }

  if ((spec.biddingStrategy ?? config.biddingStrategy) === "MANUAL_CPC" && groups.length) {
    const currency = (brief.currency ?? "").toUpperCase();
    const focusCpc = byCurrency(focusCfg?.maxCpc, currency);
    const amount = brief.maxCpc ?? focusCpc ?? (!focusCfg && config.manualCpc && currency === config.manualCpc.currency.toUpperCase() ? config.manualCpc.amount : undefined);
    if (amount && amount > 0) {
      for (const g of groups) g.cpcBidMicros = Math.round(amount * 1_000_000);
      notes.push(`Max CPC ${currency || ""} ${amount} on every ad group${brief.maxCpc ? " (from the brief)" : focusCpc ? ` (team default for ${brief.campaignFocus === "nri" ? "NRI" : "Generic"} campaigns)` : " (team default)"}`.replace("  ", " "));
    } else if (focusCfg?.maxCpc) {
      notes.push(`No team max CPC for ${brief.campaignFocus === "nri" ? "NRI" : "Generic"} campaigns in ${currency || "this currency"} (set: ${Object.entries(focusCfg.maxCpc).map(([c, v]) => `${c} ${v}`).join(", ")}): check the max CPC at review.`);
    } else if (config.manualCpc) {
      notes.push(`Team default CPC is ${config.manualCpc.currency} ${config.manualCpc.amount}, but this account uses ${currency || "an unknown currency"}: check the max CPC at review.`);
    }
  }

  if (config.displayPaths) {
    const [p1, p2] = config.displayPaths;
    for (const g of groups) if (g.rsa) {
      if (!g.rsa.path1) g.rsa.path1 = p1;
      if (!g.rsa.path2 && p2) g.rsa.path2 = p2;
    }
  }

  if (config.sitelinkAnchors && Array.isArray(spec.sitelinks) && brief.landingPageUrl) {
    const lp = brief.landingPageUrl.split("#")[0];
    spec.sitelinks.forEach((s: any, i: number) => { if (s) s.finalUrl = `${lp}#${i + 1}`; });
    if (spec.sitelinks.length) notes.push(`Sitelinks point to the landing page sections #1-#${spec.sitelinks.length}`);
  }

  if (config.headlinePins?.length) {
    let pinned = 0;
    for (const g of groups) if (Array.isArray(g.rsa?.headlines)) {
      g.rsa.headlinePins = g.rsa.headlines.map((_: unknown, i: number) => config.headlinePins![i] ?? null);
      pinned++;
    }
    if (pinned) notes.push(`Headlines pinned by the team template: H1 + H4 at position 1, H2 + H5 at 2, H3 + H6 at 3 (${pinned} ad group(s))`);
  }

  const plan = research?.locationPlan;
  if (config.locationPresets && plan?.include.length) {
    spec.locationIds = plan.include.map((l) => l.id);
    spec.excludedLocationIds = plan.exclude.map((l) => l.id);
    notes.push(`Locations: ${plan.include.length} place(s)${plan.presets.length ? ` from the team list for ${plan.presets.join(", ")}` : ""}${plan.exclude.length ? `, ${plan.exclude.length} excluded (${plan.exclude.slice(0, 6).map((l) => l.name.split(",")[0]).join(", ")}${plan.exclude.length > 6 ? " …" : ""})` : ""}; only people in or regularly in these places`);
  }

  if (config.defaultNegatives) {
    const positives = [...groups.flatMap((g) => (g.keywords ?? []).map((k: any) => String(k?.text ?? ""))),
      ...(Array.isArray(spec.searchThemes) ? spec.searchThemes.map(String) : [])];
    const { add, skipped } = defaultNegatives(brief, positives);
    const posText = positives.join(" ").toLowerCase();
    const aiNeg: string[] = Array.isArray(spec.negativeKeywords) ? spec.negativeKeywords : [];
    // A negative that is a word of our own keywords would block them: drop it (AI ones too).
    const blocks = (n: string) => n.toLowerCase().split(/\s+/).every((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(posText));
    const keptAi = config.onlyTeamNegatives ? [] : aiNeg.filter((n) => !blocks(n));
    const merged = [...new Map([...keptAi, ...add].map((n) => [n.toLowerCase().trim(), n.trim()])).values()].filter(Boolean);
    spec.negativeKeywords = merged;
    const notAdded = [...skipped, ...(config.onlyTeamNegatives ? [] : aiNeg.filter(blocks))];
    notes.push(`Negatives: ${merged.length} (${config.onlyTeamNegatives ? "team list only" : `team default list + ${keptAi.length} from the AI`})${notAdded.length ? `. Not added because this campaign's own searches use them: ${notAdded.slice(0, 20).join(", ")}${notAdded.length > 20 ? " …" : ""}` : ""}`);
  }

  if (config.reraCallout && brief.reraNumber && Array.isArray(spec.callouts)) {
    // 8+ digits in a row is refused by Google as a phone number: then the callout says "RERA Registered" without the number.
    const longDigits = /\d{8,}/.test(brief.reraNumber);
    const c = longDigits ? "RERA Registered Project" : `RERA ${brief.reraNumber}`.slice(0, 25);
    if (longDigits) notes.push(`RERA number ${brief.reraNumber} has 8+ digits in a row, which Google refuses as a phone number in ads: the callout says "RERA Registered Project"; keep the number (and the QR where the state needs it) on the landing page`);
    if (c.length <= 25 && !spec.callouts.some((x: string) => String(x).includes(longDigits ? "RERA" : brief.reraNumber!))) {
      if (spec.callouts.length >= 12) spec.callouts[spec.callouts.length - 1] = c; else spec.callouts.push(c);
      notes.push(`RERA number added as a callout (${c})`);
    }
  }

  return { spec, notes };
}

const FILLER = new Set(["in", "at", "by", "the", "of", "near", "new"]);
const tok = (x: string) => slug(x).split("_").filter(Boolean);
/** "royal" ≈ "royale", "queen" ≈ "queens": same word when one starts with the other (4+ letters). */
const same = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** Moves brand-only keywords to their theme group (see ProcessConfig.themeSplit). Returns what moved, for the reviewer. */
export function themeSplitBrand(groups: any[], brief: Brief, builder: string, projectOnly: string, base: string): string[] {
  const bTok = builder.split("_"), pTok = projectOnly.split("_");
  const places = [brief.sublocation, ...(brief.locations ?? [])].filter((x): x is string => !!x && !/^\d+$/.test(x.trim()))
    .map((x) => x.split(",")[0]).map((x) => ({ name: slug(x), t: tok(x) })).filter((x) => x.t.length);
  const moved: string[] = [];
  // Keywords the user placed themselves stay where the user put them.
  const userKw = new Set([...(brief.adGroupPlan ?? []).flatMap((g) => g.keywords), ...(brief.extraKeywords ?? [])].map((k) => k.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()));
  const core = groups.find((g) => g.name === base) ?? groups[0];
  const byName = new Map(groups.map((g) => [g.name, g]));
  for (const g of [...groups]) {
    if (!Array.isArray(g.keywords)) continue;
    const keep: any[] = [];
    for (const k of g.keywords) {
      if (userKw.has(String(k?.text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim())) { keep.push(k); continue; }
      const words = tok(String(k?.text ?? ""));
      const hasB = bTok.every((b) => words.some((w) => same(w, b)));
      const hasP = pTok.every((p) => words.some((w) => same(w, p)));
      const place = places.find((pl) => pl.t.every((t) => words.includes(t)));
      const rest = words.filter((w) => !(bTok.some((b) => same(w, b)) || pTok.some((p) => same(w, p)) || place?.t.includes(w) || FILLER.has(w)));
      let target: string | null = null;
      if (!rest.length && (hasB || hasP)) {
        if (hasB && hasP) target = core.name;
        else if (hasB && place) target = `${builder}_${place.name}`;
        else if (hasP && place) target = `${projectOnly}_${place.name}`;
        else if (hasP) target = core.name;
      }
      if (!target || target === g.name) { keep.push(k); continue; }
      let dest = byName.get(target);
      if (!dest) {
        dest = { ...structuredClone(g), name: target, keywords: [] };
        groups.push(dest); byName.set(target, dest);
      }
      if (!dest.keywords.some((x: any) => String(x.text).toLowerCase() === String(k.text).toLowerCase())) dest.keywords.push(k);
      moved.push(`"${k.text}" → ${target}`);
    }
    g.keywords = keep;
  }
  // A group left with no keywords (all were moved) is dropped.
  for (let i = groups.length - 1; i >= 0; i--) if (Array.isArray(groups[i].keywords) && !groups[i].keywords.length) groups.splice(i, 1);
  return moved;
}

/** "₹4 Cr*" → 40000000, "₹95 Lakh" → 9500000, "Rs 1,25,00,000" → 12500000, "₹2.5 L" → 250000. Null when no amount. */
export function parseInr(text: string): number | null {
  const t = text.toLowerCase().replace(/,/g, "");
  const m = /(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lac|l|k|thousand)?\b/.exec(t.replace(/₹|rs\.?|inr/g, " "));
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult = /^cr/.test(unit) ? 1e7 : /^(lakh|lac|l$)/.test(unit) ? 1e5 : /^(k|thousand)/.test(unit) ? 1e3 : 1;
  const v = Math.round(n * mult);
  return v > 0 ? v : null;
}

/** "₹ 4 Cr*" and "4 crore" both → "4cr"; used to check an amount is really written in the sources. */
const amountKey = (text: string) => text.toLowerCase().replace(/,/g, "").replace(/₹|rs\.?|inr|\*|\s+/g, "")
  .replace(/crores?/g, "cr").replace(/lakhs?|lacs?|lac/g, "l");

function priceAndPromotion(spec: Record<string, any>, brief: Brief, research: Research | null, notes: string[]) {
  const sources = amountKey([brief.startingPrice, ...(brief.typologyPrices ?? []), brief.offers, ...(brief.usps ?? []), brief.notes, ...(research?.pageFacts ?? []).map((p) => p.text)].filter(Boolean).join(" | "));
  const url = brief.landingPageUrl;
  const inSources = (txt: string) => { const k = amountKey(txt).replace(/[^0-9.a-z]/g, ""); return !!k && /\d/.test(k) && sources.includes(k); };

  // The AI left the items out but the brief lists prices per typology: build them from the brief by code.
  if ((!Array.isArray(spec.priceItems) || spec.priceItems.length < 3) && (brief.typologyPrices?.length ?? 0) >= 3) {
    spec.priceItems = brief.typologyPrices!.map((line) => {
      const m = /(₹|rs\.?|inr)?\s*[\d.,]+\s*(crores?|cr|lakhs?|lacs?|lac|l)\b\*?/i.exec(line);
      const before = (m ? line.slice(0, m.index) : line).replace(/[-–:|]+\s*$/, "").trim();
      const bhk = /^\s*(\d+(?:\.\d)?\s*bhk(?:\s*\+\s*\w+)?)/i.exec(before);
      const header = (bhk ? bhk[1] : before).replace(/\s+/g, " ").slice(0, 25) || "Apartment";
      const description = (bhk ? before.slice(bhk[0].length) : "").replace(/^[\s,-]+/, "").slice(0, 25) || (brief.typology ?? "Apartment").slice(0, 25);
      return { header, description, priceText: m?.[0] ?? "" };
    });
    notes.push("Price items taken from the brief's price per typology.");
  }
  if (Array.isArray(spec.priceItems) && spec.priceItems.length) {
    const kept: { header: string; description: string; price: number; finalUrl: string }[] = [];
    const dropped: string[] = [];
    const seen = new Set<string>();
    for (const it of spec.priceItems as { header: string; description: string; priceText: string }[]) {
      const price = parseInr(it.priceText ?? "");
      if (!price || !inSources(it.priceText) || seen.has(it.header.toLowerCase())) { dropped.push(`${it.header} ${it.priceText}`); continue; }
      seen.add(it.header.toLowerCase());
      kept.push({ header: it.header.slice(0, 25), description: it.description.slice(0, 25), price, finalUrl: url });
    }
    if (kept.length >= 3) {
      spec.priceAsset = { items: kept.slice(0, 8) };
      notes.push(`Price asset: ${kept.map((k) => `${k.header} from ₹${k.price.toLocaleString("en-IN")}`).join("; ")}${dropped.length ? ` (left out, price not found on the landing page / official site / brief: ${dropped.join(", ")})` : ""}`);
    } else notes.push(`Price asset not added: Google needs 3 priced items and only ${kept.length} real price(s) were found on the landing page / official site / brief${dropped.length ? ` (not found: ${dropped.join(", ")})` : ""}. Add "Price per typology" to the brief (e.g. "3 BHK 2,150 sq.ft ₹4 Cr*") to get one.`);
  } else notes.push("Price asset not added: no prices per typology / size on the landing page, official site or brief.");
  delete spec.priceItems;

  const p = spec.promotion as { target: string; offerText: string; moneyOffText?: string; percentOff?: number; promoCode?: string; endDate?: string } | undefined;
  if (p) {
    const money = p.moneyOffText && inSources(p.moneyOffText) ? parseInr(p.moneyOffText) : null;
    const pct = !money && p.percentOff && sources.includes(`${p.percentOff}%`) ? p.percentOff : null;
    if (money || pct) {
      spec.promotionAsset = { target: p.target.slice(0, 20), finalUrl: url, ...(money ? { moneyOff: money } : { percentOff: pct }), ...(p.promoCode ? { promoCode: p.promoCode } : {}), ...(p.endDate ? { endDate: p.endDate } : {}) };
      notes.push(`Promotion asset: ${p.target}: ${money ? `₹${money.toLocaleString("en-IN")} off` : `${pct}% off`} (from "${p.offerText.slice(0, 80)}")`);
    } else notes.push(`Promotion asset not added: "${p.offerText.slice(0, 80)}" has no ₹ or % discount written on the landing page / official site / brief, and Google refuses a promotion without one. The offer stays in the callouts.`);
  } else notes.push("Promotion asset not added: no ₹ or % discount offer on the landing page, official site or brief (Google needs an amount). Offers like \"First come, first serve\" go in the callouts.");
  delete spec.promotion;
}

/** Index after the first run of `seq` inside `words` (fuzzy word match), or -1. */
function seqEnd(words: string[], seq: string[]): { start: number; end: number } | null {
  for (let i = 0; i + seq.length <= words.length; i++) if (seq.every((p, j) => same(words[i + j], p))) return { start: i, end: i + seq.length };
  return null;
}
const hasSeq = (words: string[], seq: string[]) => !!seqEnd(words, seq);

/**
 * Splits a brand keyword (or group name) into its name form and its theme: "l&t aravista 3 bhk price" →
 * form [l, t, aravista], theme [3, bhk, price]. Null when the project is missing or the words before it are not a
 * name (digits, filler words, more than 3 words: "3 bhk in aravista" is left where it is).
 */
function brandParts(text: string, pTok: string[]): { form: string[]; theme: string[] } | null {
  const words = tok(text);
  const at = seqEnd(words, pTok);
  if (!at) return null;
  const before = words.slice(0, at.start);
  if (before.length > 3 || before.some((w) => /\d/.test(w) || FILLER.has(w))) return null;
  return { form: words.slice(0, at.end), theme: words.slice(at.end).filter((w) => w === "new" || !FILLER.has(w)) };
}

/** Same intent when one theme's words contain the other's (possession ⊂ possession date, price ⊂ price list). */
const sameIntent = (a: string[], b: string[]) => {
  // "3bhk" = "3 bhk", "masterplan" = "master plan": the same words written together.
  if (a.map(singular).join("") === b.map(singular).join("")) return true;
  const A = new Set(a.flatMap((w) => w.split(/(?<=\d)(?=\p{L})/u)).map(singular)), B = new Set(b.flatMap((w) => w.split(/(?<=\d)(?=\p{L})/u)).map(singular));
  if (!A.size || !B.size) return A.size === B.size;
  return [...A].every((w) => B.has(w)) || [...B].every((w) => A.has(w));
};

/** See ProcessConfig.tightThemes. Mutates groups; returns what changed, for the reviewer. */
export function tightenThemes(groups: any[], brief: Brief, projectOnly: string): { moved: string[]; dupes: string[] } {
  const pTok = projectOnly.split("_");
  const userKw = new Set([...(brief.adGroupPlan ?? []).flatMap((g) => g.keywords), ...(brief.extraKeywords ?? [])].map(kwKey));
  const moved: string[] = [], dupes: string[] = [];

  // 1. Singular and plural of one keyword: keep one, the singular (the team removed the plurals).
  const best = new Map<string, { g: any; k: any }>();
  for (const g of groups) for (const k of g.keywords ?? []) {
    const key = kwSingKey(k?.text), cur = best.get(key);
    if (!cur || String(k.text).length < String(cur.k.text).length) best.set(key, { g, k });
  }
  for (const g of groups) if (Array.isArray(g.keywords)) g.keywords = g.keywords.filter((k: any) => {
    const win = best.get(kwSingKey(k?.text));
    if (!win || win.k === k) return true;
    if (kwKey(win.k.text) === kwKey(k.text)) return false; // exact duplicate (also caught by the validator)
    dupes.push(`"${k.text}" (kept "${win.k.text}")`);
    return false;
  });

  // 2. One name form + one intent per group.
  const byName = new Map(groups.map((g) => [g.name, g]));
  for (const g of [...groups]) {
    if (!Array.isArray(g.keywords)) continue;
    const ref = brandParts(String(g.name ?? "").replace(/_/g, " "), pTok);
    if (!ref) continue;
    // The group's intent: its name's theme words plus the themes of the user's own keywords in it.
    const refThemes = [ref.theme, ...g.keywords.filter((k: any) => userKw.has(kwKey(k?.text))).map((k: any) => brandParts(String(k.text), pTok)?.theme).filter(Boolean)];
    const keep: any[] = [];
    for (const k of g.keywords) {
      const kp = userKw.has(kwKey(k?.text)) ? null : brandParts(String(k?.text ?? ""), pTok);
      if (!kp) { keep.push(k); continue; }
      const fits = refThemes.some((t: string[]) => sameIntent(t, kp.theme));
      const target = slug([...kp.form, ...(fits ? ref.theme : kp.theme)].join("_")).slice(0, 100);
      if (target === slug(String(g.name)) || target === g.name) { keep.push(k); continue; }
      let dest = byName.get(target);
      if (!dest) { dest = { ...structuredClone(g), name: target, keywords: [] }; groups.push(dest); byName.set(target, dest); }
      if (!dest.keywords.some((x: any) => kwKey(x.text) === kwKey(k.text))) dest.keywords.push(k);
      moved.push(`"${k.text}" → ${target}`);
    }
    g.keywords = keep;
  }
  for (let i = groups.length - 1; i >= 0; i--) if (Array.isArray(groups[i].keywords) && !groups[i].keywords.length) groups.splice(i, 1);
  return { moved, dupes };
}
