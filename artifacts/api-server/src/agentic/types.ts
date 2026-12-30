import { z } from "zod";

export const PLATFORMS = ["google_ads", "meta_ads"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const RUN_STATUSES = [
  "queued", "running", "awaiting_brain", "needs_input", "awaiting_review", "approved", "live", "applied",
  "rejected", "failed", "cancelled", "discarded",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Pipeline stages. Each is processed as one queue job. */
export const STAGES = [
  "strategize", "research", "compose", "validate", "build", "review", "go_live", "optimize", "edit", "sync", "done",
] as const;
export type Stage = (typeof STAGES)[number];

/** Tools that make spend possible. Blocked by the bridge unless the job carries an approval. */
export const GO_LIVE_TOOLS = new Set<string>([
  "google_enable_campaign", "google_enable_ad_group", "google_enable_ad",
  "meta_enable_campaign", "meta_enable_ad_set", "meta_enable_ad",
  // Google recommendations can raise budgets or switch things on: spending changes need the same approval.
  "google_apply_recommendation",
]);

/** Arguments that must be forced to PAUSED during build, whatever the spec says. */
export const FORCE_PAUSED_ARGS: Record<string, Record<string, string>> = {
  meta_create_campaign: { status: "PAUSED" },
  meta_create_ad: { status: "PAUSED" },
  google_create_youtube_campaign: { status: "PAUSED" },
};

/**
 * The user's own ad-group structure ("campaign / adset / keyword" sheet, pasted table, or a list of groups).
 * Accepts: [{name, keywords[]}], rows [{adGroup|adset|adgroup|group, keyword|keywords}], {groupName: [kw]}, or pasted text
 * (one row per line, tab / comma / | separated; with 3 columns the last two are ad group + keyword). Same-name rows merge.
 */
export function normalizeAdGroupPlan(v: unknown): unknown {
  if (v == null || v === "") return undefined;
  const out = new Map<string, Set<string>>();
  const add = (name: unknown, kw: unknown) => {
    const n = String(name ?? "").trim(); if (!n) return;
    const set = out.get(n) ?? new Set<string>(); out.set(n, set);
    const list = Array.isArray(kw) ? kw : kw == null ? [] : String(kw).split(/\n|;/);
    for (const k of list) { const t = String(typeof k === "object" && k ? (k as any).text ?? (k as any).keyword ?? "" : k).replace(/^[\["+]+|[\]"]+$/g, "").trim().toLowerCase(); if (t) set.add(t); }
  };
  if (typeof v === "string") {
    for (const line of v.split(/\r?\n/)) {
      const cols = line.split(/\t|\s*\|\s*|,(?![^\[]*\])/).map((c) => c.trim()).filter(Boolean);
      if (cols.length < 2 || /^(campaign|ad ?group|adset|ad set)$/i.test(cols[0]) && /^(adset|ad ?set|ad ?group|keywords?)$/i.test(cols[1])) continue;
      const [g, k] = cols.length >= 3 ? [cols[cols.length - 2], cols[cols.length - 1]] : [cols[0], cols[1]];
      add(g, k);
    }
  } else if (Array.isArray(v)) {
    for (const r of v) {
      if (!r || typeof r !== "object") continue;
      const o = r as Record<string, unknown>;
      add(o.name ?? o.adGroup ?? o.adgroup ?? o.ad_group ?? o.adset ?? o.adSet ?? o.ad_set ?? o.group, o.keywords ?? o.keyword ?? o.kw);
    }
  } else if (typeof v === "object") {
    for (const [g, k] of Object.entries(v as Record<string, unknown>)) add(g, k);
  } else return v;
  const groups = [...out.entries()].map(([name, set]) => ({ name, keywords: [...set] }));
  return groups.length ? groups : undefined;
}
const strList = (v: unknown) => typeof v === "string" ? v.split(/\n|,|;/).map((x) => x.trim()).filter(Boolean) : Array.isArray(v) ? v.map((x) => String(typeof x === "object" && x ? (x as any).text ?? "" : x).trim()).filter(Boolean) : v;

/** What the user (or a CSV row) submits for one campaign. */
export const BriefSchema = z.object({
  campaignType: z.string().min(1),
  adAccountId: z.string().optional(),
  businessName: z.string().min(1),
  product: z.string().min(1),
  landingPageUrl: z.string().url(),
  objective: z.string().optional(),
  dailyBudget: z.number().positive(),          // in account currency units, e.g. 1500 (INR)
  monthlyBudget: z.number().positive().optional(), // planned monthly cap; go-live preflight checks daily x 30.4 against it
  currency: z.string().optional(),
  locations: z.array(z.string()).min(1),       // human names, resolved by research
  language: z.string().optional(),
  audience: z.string().optional(),
  usps: z.array(z.string()).optional(),
  offers: z.string().optional(),
  phone: z.string().optional(),
  imageUrls: z.array(z.string().url()).optional(),
  videoUrls: z.array(z.string().url()).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  // Meta specifics
  metaPageId: z.string().optional(),
  leadFormId: z.string().optional(),
  pixelId: z.string().optional(),
  // Google specifics
  merchantCenterId: z.string().optional(),
  appId: z.string().optional(),
  appStore: z.enum(["GOOGLE_APP_STORE", "APPLE_APP_STORE"]).optional(),
  youtubeVideoUrl: z.string().url().optional(),
  // Demand Gen: "video" = the same campaign with a video ad instead of the image ad (owner, 25 Dec 2026). The engine
  // makes the videos; Google takes video ads only from YouTube, so the build asks for the YouTube links of them.
  adFormat: z.enum(["image", "video"]).optional(),
  youtubeVideoUrls: z.array(z.string().url()).max(5).optional(),
  // YouTube playbook: which of the team's YouTube campaigns (team docs 30 Dec 2026). 1 skippable = Skippable in-stream,
  // Reservation (fixed CPM); 2 infeed = In-feed only, Video views (target CPV); 3 shorts = Shorts only, Video views;
  // None given: the number in the campaign name picks it, as Demand Gen's audience types (owner, 30 Dec 2026):
  // _youtube_01 / 04 / 07 → 1, 02 / 05 / 08 → 2, 03 / 06 / 09 → 3. views = the combined Video views campaign (the default).
  youtubeFormat: z.preprocess((v) => {
    if (v == null || (typeof v === "string" && !v.trim())) return undefined;
    const t = String(v).toLowerCase();
    return /short|\b3\b/.test(t) ? "shorts" : /feed|discovery|\b2\b/.test(t) ? "infeed" : /skip|stream|reserv|cpm|\b1\b/.test(t) ? "skippable" : /view|all|combined|default/.test(t) ? "views" : undefined;
  }, z.enum(["views", "skippable", "infeed", "shorts"]).optional()),
  /** Campaign total budget (whole campaign, with an end date), in the account currency: YouTube sheets. */
  totalBudget: z.preprocess((v) => typeof v === "string" ? (v.trim() === "" ? undefined : Number(v.replace(/[^\d.]/g, ""))) : v, z.number().positive().optional()),
  // Creative assets by shape (Demand Gen / Display / PMax need them separated)
  squareImageUrls: z.array(z.string().url()).optional(),
  /** Demand Gen portrait 4:5 (960×1200) and vertical 9:16 (1080×1920) photos; the engine makes them from the project's photos when empty. */
  portraitImageUrls: z.array(z.string().url()).optional(),
  tallImageUrls: z.array(z.string().url()).optional(),
  /** Demand Gen target CPA in the account currency (team default ₹400 for INR accounts). */
  targetCpa: z.coerce.number().positive().optional(),
  logoUrl: z.string().url().optional(),
  // Vertical + compliance
  vertical: z.string().optional(),                 // e.g. "real_estate"
  // Trainer process (Google Search brand campaigns): builder + project drive the BRAND_{builder}_{project}_search naming.
  builderName: z.string().optional(),             // e.g. "Bollineni" (defaults to businessName)
  projectName: z.string().optional(),             // e.g. "Zion" (defaults to product)
  sublocation: z.string().optional(),             // e.g. "Sholinganallur" (used in headlines/keywords)
  propertyType: z.string().optional(),            // residential | commercial | plots (picks the callout/sitelink set)
  maxCpc: z.preprocess((v) => (typeof v === "string" ? (v.trim() === "" ? undefined : Number(v.replace(/[^\d.]/g, ""))) : v), z.number().positive().max(100000).optional()), // account currency
  reraNumber: z.string().optional(),
  reraWebsite: z.string().optional(),
  /** Maharashtra / UAE: the regulator's QR code picture (MahaRERA / DLD permit), printed on every creative. */
  qrCodeUrl: z.string().url().optional(),
  /** Set by the build: the creative engine's job for this campaign (its compliance check is read before building). */
  creativeJobId: z.string().max(64).optional(),
  reraExempt: z.string().optional(),
  // RERA QR code printed on the ad images/videos (TRAINER_RULES R3). Confirmed by the reviewer at go-live.
  reraQrOnImages: z.preprocess((v) => typeof v === "string" ? (v.trim() === "" ? undefined : /^(y|yes|true|1|haan|ha)$/i.test(v.trim())) : v, z.boolean().optional()),               // reason, e.g. "project has OC"
  competitors: z.array(z.string()).optional(),
  // Trainer doc 19 Dec 2026: ad copy needs price, typology, amenities and nearby places; markets and campaign focus.
  startingPrice: z.string().optional(),            // e.g. "₹1.25 Cr*" or "₹89 Lakhs*" (from the client / landing page, never invented)
  typology: z.string().optional(),                 // e.g. "2 & 3 BHK Apartments"
  amenities: z.array(z.string()).optional(),       // e.g. ["Clubhouse", "Pool", "Gym"]
  nearbyPlaces: z.array(z.string()).optional(),    // e.g. ["5 min to Hitec City", "Near Metro"]
  market: z.enum(["india", "nri", "uae"]).optional(), // nri = one NRI campaign (all NRI countries, India excluded); uae = Dubai/UAE project
  // competitor = only when the user asks (15+ competitor projects); nri = NRI places, India excluded, the team's NRI keywords;
  // generic = only keywords without the builder / project name (team message 30 Dec 2026).
  campaignFocus: z.preprocess((v) => {
    if (typeof v !== "string") return v;
    const t = v.toLowerCase();
    return /nri/.test(t) ? "nri" : /generic|non[\s_-]*brand/.test(t) ? "generic" : /comp/.test(t) ? "competitor" : /brand/.test(t) ? "brand" : t;
  }, z.enum(["brand", "competitor", "nri", "generic"]).optional()),
  officialWebsite: z.string().url().optional(),
  typologyPrices: z.array(z.string().max(80)).max(8).optional(), // "3 BHK 2,150 sq.ft ₹4 Cr*": the price asset (needs 3) uses these first    // builder's official site: the engine reads it (and the landing page) for real ad facts
  whatsappPhone: z.string().optional(),            // WhatsApp number for the message asset (defaults to phone)
  conversionTracking: z.boolean().optional(),
  // The user's own ad groups + keywords: kept exactly (names, every keyword), then improved with close theme variants.
  adGroupPlan: z.preprocess(normalizeAdGroupPlan, z.array(z.object({ name: z.string().min(1).max(100), keywords: z.array(z.string().min(1).max(80)).max(150).default([]) })).max(60).optional()),
  // Keywords the user wants without a group: the engine puts each in the ad group of its theme.
  extraKeywords: z.preprocess(strList, z.array(z.string().min(1).max(80)).max(300).optional()),
  // Only when the user says so: build only the user's keywords, no close variants added by the engine.
  onlyUserKeywords: z.preprocess((v) => typeof v === "string" ? (v.trim() === "" ? undefined : /^(y|yes|true|1|haan|ha)$/i.test(v.trim())) : v, z.boolean().optional()),
  // The user's exact campaign name (Demand Gen: also the ad group and audience name unless those are given separately).
  campaignName: z.string().min(2).max(120).optional(),
  adGroupName: z.string().min(2).max(100).optional(),
  // Demand Gen audience as the user gave it (team, 22 Dec 2026): the custom segment uses THESE first, under THIS name.
  audienceName: z.string().min(1).max(200).optional(),
  audienceKeywords: z.preprocess(strList, z.array(z.string().min(2).max(80)).max(100).optional()),
  audienceUrls: z.preprocess(strList, z.array(z.string().min(4).max(300)).max(50).optional()),
  // Demand Gen audience type (team doc "Audience for demand"): 1 brand keywords + URLs, 2 brokers' apps + in-market, 3 NRI keywords + URLs.
  audienceType: z.preprocess((v) => {
    if (v == null || (typeof v === "string" && !v.trim())) return undefined;
    const t = String(v).toLowerCase();
    return /nri|3/.test(t) ? "nri" : /broker|app|market|2/.test(t) ? "brokers" : /brand|1/.test(t) ? "brand" : t;
  }, z.enum(["brand", "brokers", "nri"]).optional()),
  // Type 2 only: which broker-app list, said by the user ("Type 2 India" / "Type 2 Dubai"). IN = India, AE = Dubai / UAE.
  audienceRegion: z.preprocess((v) => {
    if (v == null || (typeof v === "string" && !v.trim())) return undefined;
    const t = String(v).toLowerCase();
    return /dubai|uae|emirates|\bae\b/.test(t) ? "AE" : /india|\bin\b|bharat/.test(t) ? "IN" : v;
  }, z.enum(["IN", "AE"]).optional()),
  // "10 km radius of the project's location": a radius around brief.sublocation (Demand Gen / Search, on the campaign).
  projectRadiusKm: z.coerce.number().min(1).max(50).optional(),
  // The project's exact spot for that radius: a Google Maps link or "lat, lng" (the engine also finds it on the landing page).
  projectLocation: z.string().max(500).optional(),
  // Set by the engine once its creatives (photo + project name, configuration, price) are in the image lists.
  creativesMade: z.boolean().optional(),
  // Free-form notes the trainer/user wants honoured
  notes: z.string().optional(),
  // Set only when the user really wants a second campaign like one that already exists (duplicate guard).
  allowDuplicate: z.preprocess((v) => typeof v === "string" ? (v.trim() === "" ? undefined : /^(y|yes|true|1|haan|ha)$/i.test(v.trim())) : v, z.boolean().optional()),
});
export type Brief = z.infer<typeof BriefSchema>;

/**
 * The campaign's number in the team's Demand Gen series ("…_demand_05", "discovery 5", "DG 5"), from the audience name,
 * the notes or the product; null when none. Team rule: 1, 4, 7 = type 1; 2, 5, 8 = type 2; 3, 6, 9 = type 3.
 */
export function discoveryNumber(b: { campaignName?: string | null; audienceName?: string | null; notes?: string | null; product?: string | null }, extra: string[] = []): number | null {
  for (const t of [b.campaignName, b.audienceName, ...extra, b.notes, b.product]) {
    const m = String(t ?? "").match(/(?:demand|discovery|dg)[\s_-]*(?:gen[\s_-]*)?(?:type[\s_-]*)?0*(\d{1,2})(?!\d)/i);
    if (m && Number(m[1]) > 0) return Number(m[1]);
  }
  return null;
}

/** The YouTube campaign's number ("tribeca_trump_youtube_02" → 2), like discoveryNumber for Demand Gen. */
export function youtubeNumber(b: { campaignName?: string | null; adGroupName?: string | null; notes?: string | null }, extra: string[] = []): number | null {
  for (const t of [b.campaignName, b.adGroupName, ...extra, b.notes]) {
    const m = String(t ?? "").match(/(?:youtube|yt)[\s_-]*(?:type[\s_-]*)?0*(\d{1,2})(?!\d)/i);
    if (m && Number(m[1]) > 0) return Number(m[1]);
  }
  return null;
}

/** Sheets often have only "Builder" / "Project name" columns: use them for the required businessName / product. */
export function fillBriefAliases<T>(raw: T): T {
  if (!raw || typeof raw !== "object") return raw;
  const b = raw as Record<string, unknown>;
  const empty = (v: unknown) => v == null || (typeof v === "string" && v.trim() === "");
  if (empty(b.businessName) && !empty(b.builderName)) b.businessName = b.builderName;
  if (empty(b.product) && !empty(b.projectName)) b.product = b.projectName;
  // A structure sent under another common name is still the user's structure (never dropped silently).
  for (const k of ["adGroups", "adgroups", "ad_groups", "adGroupStructure", "structure", "keywordStructure", "adsets", "adSets"]) {
    if (empty(b.adGroupPlan) && !empty(b[k])) { b.adGroupPlan = b[k]; delete b[k]; }
  }
  if (empty(b.extraKeywords) && !empty(b.keywords)) { b.extraKeywords = b.keywords; delete b.keywords; }
  for (const k of ["audienceTerms", "audienceSearchTerms", "customSegmentKeywords", "segmentKeywords"]) if (empty(b.audienceKeywords) && !empty(b[k])) { b.audienceKeywords = b[k]; delete b[k]; }
  for (const k of ["urls", "audienceUrl", "competitorUrls", "segmentUrls", "websites"]) if (empty(b.audienceUrls) && !empty(b[k])) { b.audienceUrls = b[k]; delete b[k]; }
  for (const k of ["campaign", "campaign_name", "campaignTitle"]) if (empty(b.campaignName) && !empty(b[k]) && typeof b[k] === "string") { b.campaignName = b[k]; delete b[k]; }
  for (const k of ["discoveryType", "audienceKind", "demandGenType", "discovery"]) if (empty(b.audienceType) && !empty(b[k])) { b.audienceType = b[k]; delete b[k]; }
  for (const k of ["youtubeType", "youtubeAdFormat", "videoFormat", "youtubeCampaignType", "ytFormat"]) if (empty(b.youtubeFormat) && !empty(b[k])) { b.youtubeFormat = b[k]; delete b[k]; }
  for (const k of ["campaignTotal", "campaignTotalBudget", "lifetimeBudget"]) if (empty(b.totalBudget) && !empty(b[k])) { b.totalBudget = b[k]; delete b[k]; }
  for (const k of ["brokerRegion", "appRegion", "appsCountry", "brokerApps", "type2Region"]) if (empty(b.audienceRegion) && !empty(b[k])) { b.audienceRegion = b[k]; delete b[k]; }
  // "Type 2 India" / "Type 2 Dubai" in one value: the place part picks the broker-app list.
  if (empty(b.audienceRegion) && typeof b.audienceType === "string" && /india|dubai|uae/i.test(b.audienceType)) b.audienceRegion = /india/i.test(b.audienceType) ? "IN" : "AE";
  for (const k of ["radiusKm", "radius"]) if (empty(b.projectRadiusKm) && !empty(b[k])) { b.projectRadiusKm = typeof b[k] === "string" ? String(b[k]).match(/\d+(\.\d+)?/)?.[0] : b[k]; delete b[k]; }
  return raw;
}

/** A text-length or count rule applied to the spec. Paths use dots and [] for arrays. */
export interface TextRule { path: string; max: number; min?: number; }
export interface CountRule { path: string; min?: number; max?: number; }

export interface ValidationRules {
  textLimits: TextRule[];
  counts: CountRule[];
  bannedPhrases: string[];
  /** Spec paths whose values must be https URLs on the brief's domain or a subpath of it. */
  urlPaths: string[];
  /** At least one element at `path` (an array) must be ≤ max characters, e.g. Demand Gen headlines. */
  oneAtMost?: { path: string; max: number }[];
}

/**
 * One deterministic build step. `args` values may contain templates:
 *   "{{spec.campaign.name}}", "{{entities.campaignId}}", "{{item.text}}", "{{brief.phone}}"
 * A string that is exactly one template keeps the value's type (array/number/object).
 */
export interface BuildStep {
  id: string;
  title: string;
  tool: string;
  args: Record<string, unknown>;
  /** Run once per element of this array path; element is available as `item`. */
  forEach?: string;
  /** Skip unless this path is truthy / non-empty. */
  when?: string;
  /**
   * Save a value from the tool's JSON result into entities. Inside forEach the value is
   * stored at entities[key][$index] (so retries stay idempotent).
   */
  save?: { key: string; from: string; transform?: "lastSegment" };
  /** More values of the same result to keep (e.g. the asset group ID next to the campaign ID). */
  alsoSave?: { key: string; from: string; transform?: "lastSegment" }[];
  /** Failure of an optional step is logged but doesn't fail the run. */
  optional?: boolean;
  /** forEach items run 4 at a time unless this is false (for steps whose items depend on each other). */
  parallel?: boolean;
}

export interface PlaybookDefinition {
  description: string;
  status: "stable" | "beta";
  /** Which composer/spec schema to use (see agents/specs.ts). */
  specKind: string;
  requiredBriefFields: (keyof Brief)[];
  defaults: Partial<Brief> & Record<string, unknown>;
  /** Trainer process rules — injected verbatim into every agent prompt for this playbook. */
  rules: string[];
  validation: ValidationRules;
  /** Ordered steps executed during BUILD (everything paused). */
  buildSteps: BuildStep[];
  /** Steps executed during GO_LIVE (only after human approval). */
  goLiveSteps: BuildStep[];
  /** Research to run before composing. */
  research: {
    googleKeywords?: boolean;
    googleGeo?: boolean;
    metaInterests?: boolean;
    metaGeo?: boolean;
  };
}

export type Entities = Record<string, unknown>;

export interface ToolResult {
  ok: boolean;
  text: string;
  json: unknown | null;
}
