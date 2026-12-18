import type { BuildStep, PlaybookDefinition } from "../types.js";

/**
 * System default playbooks — the starting "trainer process" for every campaign type.
 * Trainers edit copies of these in the UI (Campaign Factory → Playbooks); edits are versioned.
 *
 * Template scope available to steps: brief, spec, entities, derived, defaults, item, $index.
 */

const G = "{{brief.adAccountId}}"; // Google customerId: required in every Google playbook (rule P1: never fall back to a default account)

/** Trainer rules approved on 17 Dec 2026 (doc "Digital Rubix — Trainer Rules for Approval", all rows Approve). IDs match the doc. */
const PROCESS_RULES = [
  "P1/P8: Work from the connected account's status and currency; paused or zero-balance accounts can be built on, suspended or cancelled cannot.",
  "P2: Base every campaign on the brand site and its 3-5 closest competitors; never use generic SEO keywords.",
  "P3: Trainer rules and the client's saved skills override defaults.",
  "P5: Everything is created PAUSED. Never propose enabling anything — go-live, rebuilds and optimizations each need human approval.",
  "P6: Never write an ID. IDs come only from platform results and research data.",
  "P7: No claims (prices, discounts, awards, rankings, possession dates) that are not in the brief.",
  "P10: If a required image, video or logo is missing, say so in risks; do not substitute.",
  "P11: Never change a live budget without approval.",
];

const REAL_ESTATE_RULES = [
  "Real estate (brief.vertical = real_estate) — R1: India-only campaigns target the specific city, INR, Leads objective by default.",
  "R2: Every Indian project ad shows the RERA number (in every description / primary text) and the state RERA website is in the brief.",
  "R3: Images must carry the project's RERA QR code where the state requires it.",
  "R4: Age 25-60 only for India-only audiences; never for US, Canada or Europe audiences (housing rules).",
  "R5: NRI campaigns are one campaign per region (UAE, Singapore, UK, Canada, Australia).",
  "R6: Use the client's audience list as Search observation and as the PMax signal with property-buyer interests; exclude converted leads once that list exists.",
  "R7: Preferred calls to action: Book Site Visit, Get Brochure, Get Quote, Learn More.",
  "R8: Never say \"RERA approved\", \"guaranteed possession\" or similar without the registration and the developer's written commitment.",
];

const GOOGLE_RULES = [
  ...PROCESS_RULES,
  "B1: New account or fewer than 30 conversions in 30 days → MAXIMIZE_CLICKS. B2: 30+ conversions a month → MAXIMIZE_CONVERSIONS or TARGET_CPA at or slightly above historical CPA (B2B: start 20% above). B3: e-commerce with a return target → TARGET_ROAS. B4: brand-term campaigns → MANUAL_CPC or MAXIMIZE_CLICKS. Use conversion bidding only when brief.conversionTracking is true. State the choice and the reason in risks so the reviewer sees it.",
  "B10: Device adjustments apply only with Manual CPC or Maximize Clicks; Smart Bidding ignores them except -100%.",
  "G2: RSA headlines max 30 characters, descriptions max 90, paths 15. Write complete thoughts that fit — never cut a word.",
  "G3/G4/G5: At least 10 unique headlines and 4 descriptions per RSA; brand name in at least 2 headlines, a call to action in at least 2; each ad group's top 3-5 keyword themes appear in its headlines.",
  "G6: One intent per ad group. Prefer PHRASE and EXACT; BROAD only in discovery ad groups.",
  "G7: At least 5 negatives covering jobs, free, DIY and off-intent terms unless the brief says otherwise.",
  "G8/G9/G10: Sitelinks (text 25, descriptions 35) to real pages on the brief's domain, at least 4, target 8; callouts 25 chars, at least 4, target 8; structured snippet with an approved header and 3-10 values.",
  "G12: Google editorial — no emoji, no ALL-CAPS words, no repeated punctuation, no exclamation in headlines, no phone numbers in ad text (the call asset carries the number).",
  "G13/C10: Competitor names only in keywords when the strategy calls for it, never in ad copy; no comparative or superlative claims without proof in the brief.",
  ...REAL_ESTATE_RULES,
];

const META_RULES = [
  ...PROCESS_RULES,
  "M1: Location targeting — when the brief names cities or states, target them with cities/regions from research.metaLocations (key, name, countryCode copied exactly); use countries only for country-wide briefs. Never widen a city brief to a whole country.",
  "M2: Headline max 40 characters; keep primary text under 125 characters so it isn't truncated. M3: emojis and line breaks are fine; no bold or HTML.",
  "M4: 2-3 ads per ad set, each testing a different angle (benefit, offer, proof) when enough images exist.",
  "M5: Interests only from research.metaInterests (exact id + name), treated as suggestions; Advantage+ Audience is the default and broad audiences are preferred for conversion goals.",
  "M6: Property ads reaching the US, Canada or Europe run in Special Ad Category HOUSING (age 18-65, no gender, limited detailed targeting) — the engine sets it; do not fight it.",
  "M7: No copy that asserts personal attributes (\"Are you overweight?\", \"Struggling with debt?\").",
  "M8/M9: Lead ads need a lead form; lead with the offer and give a reason to submit. Sales campaigns need a Pixel and optimize for Purchase unless the trainer changes the event.",
  "M11: No promised investment returns or rental yields without documented figures in the brief.",
  "C10: No competitor names and no comparative or superlative claims without proof in the brief.",
  ...REAL_ESTATE_RULES,
];

const googleCampaignLocations: BuildStep = {
  id: "locations", title: "Set location targeting", tool: "google_set_location_targeting",
  args: { customerId: G, campaignId: "{{entities.campaignId}}", locations: "{{spec.locationIds}}" },
};

/** Upload brief images to Google as image assets: landscape (imageUrls), square (squareImageUrls), logo (logoUrl). */
const googleImageUploads: BuildStep[] = [
  {
    id: "upload_landscape", title: "Upload landscape images", tool: "google_upload_asset", forEach: "brief.imageUrls", when: "brief.imageUrls",
    args: { customerId: G, imageUrl: "{{item}}", assetName: "{{spec.campaignName}} landscape {{$index}}", type: "IMAGE" },
    save: { key: "landscapeAssets", from: "asset_resource_name" },
  },
  {
    id: "upload_square", title: "Upload square images", tool: "google_upload_asset", forEach: "brief.squareImageUrls", when: "brief.squareImageUrls",
    args: { customerId: G, imageUrl: "{{item}}", assetName: "{{spec.campaignName}} square {{$index}}", type: "IMAGE" },
    save: { key: "squareAssets", from: "asset_resource_name" },
  },
  {
    id: "upload_logo", title: "Upload logo", tool: "google_upload_asset",
    args: { customerId: G, imageUrl: "{{brief.logoUrl}}", assetName: "{{spec.campaignName}} logo", type: "IMAGE" },
    save: { key: "logoAsset", from: "asset_resource_name" },
  },
];

const googleEnable: BuildStep[] = [{
  id: "enable_campaign", title: "Enable campaign", tool: "google_enable_campaign",
  args: { customerId: G, campaignId: "{{entities.campaignId}}" },
}];

const metaEnableAll: BuildStep[] = [
  { id: "enable_ads", title: "Enable ads", tool: "meta_enable_ad", forEach: "entities.adIds", args: { adId: "{{item}}" } },
  { id: "enable_ad_sets", title: "Enable ad sets", tool: "meta_enable_ad_set", forEach: "entities.adSetIds", args: { adSetId: "{{item}}" } },
  { id: "enable_campaign", title: "Enable campaign", tool: "meta_enable_campaign", args: { campaignId: "{{entities.campaignId}}" } },
];

const noText = { textLimits: [], counts: [], bannedPhrases: [], urlPaths: [] };

// ───────────────────────────── Google ─────────────────────────────

/** Team process for Google Search brand campaigns ("Google campaign creation step by step", trainer doc 18 Dec 2026), checked and corrected. */
const SEARCH_PROCESS_RULES = [
  "T1 Structure: one brand Search campaign per project. Ad groups = one theme each (max 20): core (builder + project), location / sub-location, each BHK typology, price, launch price, payment plan, floor plan, master plan, amenities, specifications, possession date, construction status, launch date, booking, site visit, best offers, RERA number, reviews. Name ad groups by theme only (e.g. \"amenities\"); the engine names them builder_project_theme.",
  "T2 Keywords: 3+ per ad group, built from the project name + the theme, e.g. \"bollineni zion amenities\", \"zion amenities\", \"bollineni zion sholinganallur amenities\". All PHRASE match (the engine enforces it). Core group: \"builder project\", \"project\", \"project location\".",
  "T3 Headlines (10-15, max 30 chars): builder + project; project + sub-location; project + city; BHK typology (\"Luxury 2 & 3 BHK Apartments\"); starting price only if the brief has it (\"Starting ₹89 Lakhs*\"); CTAs (Book a Site Visit, Enquire Now); one headline that matches the ad group theme. At most one {KeyWord:Default} headline, default text ≤ 30 chars.",
  "T4 Descriptions (4, max 90 chars): offer + typology + price (if in brief); project + location; design / amenities; size range or Vastu only if in the brief. Each carries the RERA number (rule R2).",
  "T5 Sitelinks (at least 4, target 6) by property type. Residential: Pricing / Costing (Complete Cost, All Inclusive Prices / Detailed Breakup, Payment Plan), E-Brochure (Plans, Pricing, Amenities / Download Brochure), Floor Plans (Area Clarity, Room Sizes / Living Area Size), Project Overview (Plans, Elevations, Location Map / E-Book Download). Plots: Plot Layout. Commercial: Floor Spaces. The engine points them to the landing page sections #1, #2, #3 ….",
  "T6 Callouts: 10 (max 25 chars) for the property type, e.g. Premium Apartments, Prime Location, World Class Amenities, Spacious Rooms, Book a Site Visit. Only what is true for this project (rule P7).",
  "T7 Settings (engine): Search only, Display Network off, location = the brief's city (include), audiences in observation only, AI Max off, account conversion goals (lead form submissions). Display paths site-visit / enquire-now.",
  "T8 Bidding (engine): Manual CPC with max CPC ₹63 per ad group for INR accounts unless the brief gives maxCpc.",
  "T9 Brand assets (engine): business name (builder), square logo and project photos WITHOUT text are attached when the brief has them. Never use photos found on the internet or from another project: only this project's uploaded images (wrong-project or copyrighted images are a policy and legal risk). Missing → say so in risks.",
  "T10 Not copied from the manual process on purpose: the 0.01 budget trick (campaigns are created PAUSED with the real budget and you switch them on in Google Ads), and BROAD match before switching to phrase (keywords are created as PHRASE directly).",
];

const googleSearch: PlaybookDefinition = {
  description: "Google Search: keyword research → themed ad groups → RSAs → assets (sitelinks, callouts, snippets, call) → negatives.",
  status: "stable",
  specKind: "google_search",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations"],
  defaults: {
    phoneCountryCode: "IN", minAdGroups: 2,
    // Trainer process, applied by code after the AI (agents/process.ts). Edit here or in Campaigns → Settings → Playbooks.
    process: {
      appliesTo: "real_estate",
      campaignName: "BRAND_{builder}_{project}_search",
      adGroupPrefix: true,
      keywordMatchType: "PHRASE",
      biddingStrategy: "MANUAL_CPC",
      manualCpc: { amount: 63, currency: "INR" },
      displayPaths: ["site-visit", "enquire-now"],
      sitelinkAnchors: true,
    },
  },
  rules: [...GOOGLE_RULES, ...SEARCH_PROCESS_RULES],
  research: { googleKeywords: true, googleGeo: true },
  validation: {
    textLimits: [
      { path: "adGroups[].rsa.headlines[]", max: 30 },
      { path: "adGroups[].rsa.descriptions[]", max: 90 },
      { path: "adGroups[].keywords[].text", max: 80 },
      { path: "sitelinks[].linkText", max: 25 },
      { path: "sitelinks[].description1", max: 35 },
      { path: "sitelinks[].description2", max: 35 },
      { path: "callouts[]", max: 25 },
      { path: "structuredSnippet.values[]", max: 25 },
    ],
    counts: [
      { path: "adGroups[].rsa.headlines", min: 10 },
      { path: "adGroups[].rsa.descriptions", min: 4 },
      { path: "adGroups[].keywords", min: 3 },
      { path: "sitelinks", min: 4 },
      { path: "callouts", min: 4 },
      { path: "negativeKeywords", min: 5 },
    ],
    bannedPhrases: ["click here", "guaranteed results", "best in the world"],
    urlPaths: ["sitelinks[].finalUrl"],
  },
  buildSteps: [
    {
      id: "campaign", title: "Create search campaign", tool: "google_create_search_campaign",
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}",
        biddingStrategy: "{{spec.biddingStrategy}}", targetCpaMicros: "{{spec.targetCpaMicros}}",
        startDate: "{{brief.startDate}}", endDate: "{{brief.endDate}}",
      },
      save: { key: "campaignId", from: "campaign_id" },
    },
    googleCampaignLocations,
    {
      id: "ad_groups", title: "Create ad groups", tool: "google_create_ad_group", forEach: "spec.adGroups",
      args: { customerId: G, campaignId: "{{entities.campaignId}}", adGroupName: "{{item.name}}", cpcBidMicros: "{{item.cpcBidMicros}}" },
      save: { key: "adGroupIds", from: "ad_group_id" },
    },
    {
      id: "keywords", title: "Add keywords", tool: "google_add_keywords", forEach: "spec.adGroups",
      args: { customerId: G, adGroupId: "{{entities.adGroupIds[$index]}}", keywords: "{{item.keywords}}" },
    },
    {
      id: "rsas", title: "Create responsive search ads", tool: "google_create_rsa", forEach: "spec.adGroups",
      args: {
        customerId: G, adGroupId: "{{entities.adGroupIds[$index]}}", finalUrl: "{{brief.landingPageUrl}}",
        headlines: "{{item.rsa.headlines}}", descriptions: "{{item.rsa.descriptions}}",
        path1: "{{item.rsa.path1}}", path2: "{{item.rsa.path2}}",
      },
      save: { key: "adIds", from: "ad_id" },
    },
    {
      id: "sitelinks", title: "Add sitelinks", tool: "google_add_sitelinks", when: "spec.sitelinks", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", sitelinks: "{{spec.sitelinks}}" },
    },
    {
      id: "callouts", title: "Add callouts", tool: "google_add_callout_extensions", when: "spec.callouts", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", callouts: "{{spec.callouts}}" },
    },
    {
      id: "snippets", title: "Add structured snippet", tool: "google_add_structured_snippets", when: "spec.structuredSnippet", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", header: "{{spec.structuredSnippet.header}}", values: "{{spec.structuredSnippet.values}}" },
    },
    {
      id: "call", title: "Add call asset", tool: "google_add_call_extension", when: "brief.phone", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", phoneNumber: "{{brief.phone}}", countryCode: "{{defaults.phoneCountryCode}}" },
    },
    {
      id: "negatives", title: "Add negative keywords", tool: "google_add_negative_keywords", when: "spec.negativeKeywords", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", keywords: "{{spec.negativeKeywords}}", matchType: "PHRASE" },
    },
    // T9: business name, logo and this project's own photos (only from the brief / panel uploads, never found online).
    { ...googleImageUploads[1], optional: true },
    { ...googleImageUploads[0], optional: true },
    { ...googleImageUploads[2], when: "brief.logoUrl", optional: true },
    {
      id: "brand_assets", title: "Add business name, logo and images", tool: "google_add_campaign_brand_assets", optional: true,
      args: {
        customerId: G, campaignId: "{{entities.campaignId}}", businessName: "{{derived.brandName25}}",
        logoAssetResourceName: "{{entities.logoAsset}}",
        imageAssetResourceNames: "{{entities.squareAssets}}", landscapeAssetResourceNames: "{{entities.landscapeAssets}}",
      },
    },
  ],
  goLiveSteps: googleEnable,
};

const googlePmax: PlaybookDefinition = {
  description: "Performance Max: images uploaded, then campaign + complete asset group (text, images, logo) in one atomic request, geo targeting and search themes.",
  status: "stable",
  specKind: "google_pmax",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "imageUrls", "squareImageUrls", "logoUrl"],
  defaults: {},
  rules: [...GOOGLE_RULES, "PMax: write 5+ headlines (≤30 chars), 1-5 long headlines (≤90 chars) and 4+ descriptions (≤90 chars, first one ≤60). Search themes = high-intent phrases from research. Bidding is Maximize conversions (a conversion action must exist)."],
  research: { googleKeywords: true, googleGeo: true },
  validation: {
    textLimits: [
      { path: "headlines[]", max: 30 },
      { path: "longHeadlines[]", max: 90 },
      { path: "descriptions[]", max: 90 },
      { path: "descriptions[0]", max: 60 },
    ],
    counts: [{ path: "headlines", min: 5 }, { path: "longHeadlines", min: 1 }, { path: "descriptions", min: 4 }],
    bannedPhrases: ["click here", "guaranteed results"],
    urlPaths: [],
  },
  buildSteps: [
    ...googleImageUploads,
    {
      id: "campaign", title: "Create Performance Max campaign + asset group", tool: "google_create_pmax_campaign",
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}",
        finalUrl: "{{brief.landingPageUrl}}", headlines: "{{spec.headlines}}", longHeadlines: "{{spec.longHeadlines}}",
        descriptions: "{{spec.descriptions}}", businessName: "{{derived.businessName25}}",
        landscapeImageAssets: "{{entities.landscapeAssets}}", squareImageAssets: "{{entities.squareAssets}}", logoAssets: ["{{entities.logoAsset}}"],
      },
      save: { key: "campaignId", from: "campaign_id" },
    },
    googleCampaignLocations,
    {
      id: "search_themes", title: "Add search themes", tool: "google_add_pmax_search_themes", when: "spec.searchThemes", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", themes: "{{spec.searchThemes}}" },
    },
  ],
  goLiveSteps: googleEnable,
};

const googleDisplay: PlaybookDefinition = {
  description: "Display: campaign + geo + display ad group + responsive display ad from landscape, square and logo images.",
  status: "stable",
  specKind: "google_display",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "imageUrls", "squareImageUrls", "logoUrl"],
  defaults: {},
  rules: [...GOOGLE_RULES, "Display: 5 short headlines (≤30), 1 long headline (≤90), up to 5 descriptions (≤90); images must be landscape 1.91:1 and square 1:1 plus a square logo."],
  research: { googleGeo: true },
  validation: {
    textLimits: [{ path: "headlines[]", max: 30 }, { path: "longHeadline", max: 90 }, { path: "descriptions[]", max: 90 }],
    counts: [{ path: "headlines", min: 3 }, { path: "descriptions", min: 2 }],
    bannedPhrases: ["click here", "guaranteed results"],
    urlPaths: [],
  },
  buildSteps: [
    {
      id: "campaign", title: "Create display campaign", tool: "google_create_display_campaign",
      args: { customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}", biddingStrategy: "{{spec.biddingStrategy}}" },
      save: { key: "campaignId", from: "campaign_id" },
    },
    googleCampaignLocations,
    {
      id: "ad_group", title: "Create display ad group", tool: "google_create_ad_group",
      args: { customerId: G, campaignId: "{{entities.campaignId}}", adGroupName: "{{spec.adGroupName}}", cpcBidMicros: "{{spec.cpcBidMicros}}", adGroupType: "DISPLAY_STANDARD" },
      save: { key: "adGroupId", from: "ad_group_id" },
    },
    ...googleImageUploads,
    {
      id: "rda", title: "Create responsive display ad", tool: "google_create_responsive_display_ad",
      args: {
        customerId: G, adGroupId: "{{entities.adGroupId}}", headlines: "{{spec.headlines}}", longHeadline: "{{spec.longHeadline}}",
        descriptions: "{{spec.descriptions}}", businessName: "{{derived.businessName25}}", finalUrl: "{{brief.landingPageUrl}}",
        imageAssetIds: "{{entities.landscapeAssets}}", squareImageAssetIds: "{{entities.squareAssets}}", logoAssetIds: ["{{entities.logoAsset}}"],
      },
      save: { key: "adResource", from: "resource_name" },
    },
  ],
  goLiveSteps: googleEnable,
};

const googleDemandGen: PlaybookDefinition = {
  description: "Demand Gen (YouTube, Discover, Gmail): campaign → image uploads → ad group with locations → multi-asset image ad.",
  status: "stable",
  specKind: "google_demandgen",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "logoUrl"],
  defaults: {},
  rules: [
    ...GOOGLE_RULES,
    "Demand Gen: visual, scroll-stopping copy. Up to 5 headlines of 40 characters with at least one of 30 or fewer; up to 5 descriptions of 90.",
    "Needs a square logo and at least one landscape (1.91:1) or square (1:1) image; provide 3 of each ratio when available.",
    "Default bidding Maximize Clicks; Target CPA / Maximize Conversions only with conversion tracking (brief.conversionTracking).",
  ],
  research: { googleGeo: true },
  validation: {
    textLimits: [{ path: "headlines[]", max: 40 }, { path: "descriptions[]", max: 90 }, { path: "callToActionText", max: 10 }],
    counts: [{ path: "headlines", min: 3 }, { path: "descriptions", min: 2 }],
    oneAtMost: [{ path: "headlines", max: 30 }],
    bannedPhrases: ["click here", "guaranteed results"],
    urlPaths: [],
  },
  buildSteps: [
    {
      id: "campaign", title: "Create Demand Gen campaign", tool: "google_create_demandgen_campaign",
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}",
        biddingStrategy: "{{spec.biddingStrategy}}", targetCpaMicros: "{{spec.targetCpaMicros}}",
      },
      save: { key: "campaignId", from: "campaign_id" },
    },
    ...googleImageUploads,
    {
      id: "ad_group", title: "Create Demand Gen ad group with locations", tool: "google_create_demandgen_ad_group",
      args: { customerId: G, campaignId: "{{entities.campaignId}}", adGroupName: "{{spec.adGroupName}}", locationIds: "{{spec.locationIds}}" },
      save: { key: "adGroupId", from: "ad_group_id" },
    },
    {
      id: "image_ad", title: "Create Demand Gen image ad", tool: "google_create_demandgen_image_ad",
      args: {
        customerId: G, adGroupId: "{{entities.adGroupId}}", adName: "{{spec.adName}}", finalUrl: "{{brief.landingPageUrl}}",
        businessName: "{{derived.businessName25}}", headlines: "{{spec.headlines}}", descriptions: "{{spec.descriptions}}",
        marketingImageAssets: "{{entities.landscapeAssets}}", squareMarketingImageAssets: "{{entities.squareAssets}}",
        logoImageAssets: ["{{entities.logoAsset}}"], callToActionText: "{{spec.callToActionText}}",
      },
      save: { key: "adResource", from: "ad_resource_name" },
    },
  ],
  goLiveSteps: googleEnable,
};

const googleVideo: PlaybookDefinition = {
  description: "YouTube video via Demand Gen (Google merged Video Action into Demand Gen): campaign → logo upload → ad group with locations → Demand Gen video ad.",
  status: "stable",
  specKind: "google_video",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "youtubeVideoUrl", "logoUrl"],
  defaults: {},
  rules: [
    ...GOOGLE_RULES,
    "Video (Demand Gen): up to 5 headlines (≤40), up to 5 long headlines (≤90) and up to 5 descriptions (≤90). The video must be public or unlisted on YouTube; a square logo is required.",
    "Default bidding Maximize Clicks; Target CPA / Maximize Conversions only with conversion tracking (brief.conversionTracking).",
  ],
  research: { googleGeo: true },
  validation: {
    textLimits: [{ path: "headlines[]", max: 40 }, { path: "longHeadlines[]", max: 90 }, { path: "descriptions[]", max: 90 }],
    counts: [{ path: "headlines", min: 1 }, { path: "longHeadlines", min: 1 }, { path: "descriptions", min: 1 }],
    bannedPhrases: ["click here", "guaranteed results"],
    urlPaths: [],
  },
  buildSteps: [
    {
      id: "campaign", title: "Create Demand Gen campaign", tool: "google_create_demandgen_campaign",
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}",
        biddingStrategy: "{{spec.biddingStrategy}}", targetCpaMicros: "{{spec.targetCpaMicros}}",
      },
      save: { key: "campaignId", from: "campaign_id" },
    },
    {
      id: "upload_logo", title: "Upload logo", tool: "google_upload_asset",
      args: { customerId: G, imageUrl: "{{brief.logoUrl}}", assetName: "{{spec.campaignName}} logo", type: "IMAGE" },
      save: { key: "logoAsset", from: "asset_resource_name" },
    },
    {
      id: "ad_group", title: "Create Demand Gen ad group with locations", tool: "google_create_demandgen_ad_group",
      args: { customerId: G, campaignId: "{{entities.campaignId}}", adGroupName: "{{spec.adGroupName}}", locationIds: "{{spec.locationIds}}" },
      save: { key: "adGroupId", from: "ad_group_id" },
    },
    {
      id: "video_ad", title: "Create Demand Gen video ad", tool: "google_create_demandgen_video_ad",
      args: {
        customerId: G, adGroupId: "{{entities.adGroupId}}", adName: "{{spec.adName}}", finalUrl: "{{brief.landingPageUrl}}",
        businessName: "{{derived.businessName25}}", youtubeVideos: ["{{brief.youtubeVideoUrl}}"],
        headlines: "{{spec.headlines}}", longHeadlines: "{{spec.longHeadlines}}", descriptions: "{{spec.descriptions}}",
        logoImageAssets: ["{{entities.logoAsset}}"],
      },
      save: { key: "adResource", from: "ad_resource_name" },
    },
  ],
  goLiveSteps: googleEnable,
};

const googleShopping: PlaybookDefinition = {
  description: "Standard Shopping campaign linked to a Merchant Center account.",
  status: "beta",
  specKind: "google_shopping",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "merchantCenterId"],
  defaults: {},
  rules: GOOGLE_RULES,
  research: {},
  validation: noText,
  buildSteps: [{
    id: "campaign", title: "Create Shopping campaign", tool: "google_create_shopping_campaign",
    args: {
      customerId: G, campaignName: "{{spec.campaignName}}", merchantCenterId: "{{brief.merchantCenterId}}",
      dailyBudgetMicros: "{{derived.dailyBudgetMicros}}", countryOfSale: "{{spec.countryOfSale}}", bidStrategy: "{{spec.bidStrategy}}",
    },
    save: { key: "campaignId", from: "campaign_resource_name", transform: "lastSegment" },
  }],
  goLiveSteps: googleEnable,
};

const googleApp: PlaybookDefinition = {
  description: "App campaign (installs) for Google Play or App Store.",
  status: "beta",
  specKind: "google_app",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "appId", "appStore"],
  defaults: {},
  rules: GOOGLE_RULES,
  research: {},
  validation: { textLimits: [{ path: "adTexts[]", max: 25 }], counts: [], bannedPhrases: [], urlPaths: [] },
  buildSteps: [{
    id: "campaign", title: "Create App campaign", tool: "google_create_app_campaign",
    args: {
      customerId: G, campaignName: "{{spec.campaignName}}", appId: "{{brief.appId}}", appStore: "{{brief.appStore}}",
      dailyBudgetMicros: "{{derived.dailyBudgetMicros}}", adTexts: "{{spec.adTexts}}", startDate: "{{brief.startDate}}",
    },
    save: { key: "campaignId", from: "campaign_resource_name", transform: "lastSegment" },
  }],
  goLiveSteps: googleEnable,
};

// ───────────────────────────── Meta ─────────────────────────────

const META_STANDARD_VALIDATION = {
  textLimits: [
    { path: "ads[].headline", max: 40 },
    { path: "ads[].primaryText", max: 125 },
    { path: "ads[].description", max: 30 },
  ],
  counts: [{ path: "ads", min: 2 }],
  bannedPhrases: ["click here", "guaranteed results", "are you overweight", "are you struggling"],
  urlPaths: [],
};

function metaStandard(opts: {
  description: string; status: "stable" | "beta"; objective: string; optimizationGoal: string;
  conversionEvent?: string; extraRequired?: ("pixelId")[]; extraRules?: string[];
}): PlaybookDefinition {
  const A = "{{brief.adAccountId}}";
  return {
    description: opts.description,
    status: opts.status,
    specKind: "meta_standard",
    requiredBriefFields: ["adAccountId", "metaPageId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "imageUrls", ...(opts.extraRequired ?? [])],
    defaults: { metaObjective: opts.objective, optimizationGoal: opts.optimizationGoal, conversionEvent: opts.conversionEvent },
    rules: [...META_RULES, ...(opts.extraRules ?? [])],
    research: { metaInterests: true, metaGeo: true },
    validation: META_STANDARD_VALIDATION,
    buildSteps: [
      {
        id: "campaign", title: "Create campaign", tool: "meta_create_campaign",
        args: {
          accountId: A, name: "{{spec.campaignName}}", objective: "{{defaults.metaObjective}}",
          specialAdCategories: "{{derived.specialAdCategories}}", specialAdCategoryCountry: "{{derived.specialAdCategoryCountry}}",
        },
        save: { key: "campaignId", from: "campaign_id" },
      },
      {
        id: "images", title: "Upload images", tool: "meta_upload_asset", forEach: "brief.imageUrls",
        args: { accountId: A, assetUrl: "{{item}}", type: "IMAGE", name: "{{spec.campaignName}} image {{$index}}" },
        save: { key: "imageHashes", from: "image_hash" },
      },
      {
        id: "ad_sets", title: "Create ad sets", tool: "meta_create_ad_set", forEach: "spec.adSets",
        args: {
          campaignId: "{{entities.campaignId}}", name: "{{item.name}}", dailyBudget: "{{derived.metaAdSetBudgetMinor}}",
          optimizationGoal: "{{defaults.optimizationGoal}}", billingEvent: "IMPRESSIONS", targeting: "{{item.targeting}}",
          pixelId: "{{brief.pixelId}}", conversionEvent: "{{defaults.conversionEvent}}",
          startTime: "{{brief.startDate}}", endTime: "{{brief.endDate}}",
        },
        save: { key: "adSetIds", from: "ad_set_id" },
      },
      {
        id: "creatives", title: "Create ad creatives", tool: "meta_create_ad_creative", forEach: "spec.ads",
        args: {
          accountId: A, name: "{{item.name}} creative", format: "SINGLE_IMAGE",
          imageHash: "{{entities.imageHashes[item.imageIndex]}}", headline: "{{item.headline}}",
          primaryText: "{{item.primaryText}}", description: "{{item.description}}", callToAction: "{{item.callToAction}}",
          linkUrl: "{{brief.landingPageUrl}}", pageId: "{{brief.metaPageId}}",
        },
        save: { key: "creativeIds", from: "creative_id" },
      },
      {
        id: "ads", title: "Create ads", tool: "meta_create_ad", forEach: "spec.ads",
        args: {
          accountId: A, adSetId: "{{entities.adSetIds[item.adSetIndex]}}", creativeId: "{{entities.creativeIds[$index]}}", name: "{{item.name}}",
        },
        save: { key: "adIds", from: "ad_id" },
      },
    ],
    goLiveSteps: metaEnableAll,
  };
}

const metaLeads: PlaybookDefinition = {
  description: "Meta instant-form lead campaign (campaign + ad set + creative + ad in one step).",
  status: "stable",
  specKind: "meta_leads",
  requiredBriefFields: ["adAccountId", "metaPageId", "leadFormId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "imageUrls"],
  defaults: {},
  rules: [...META_RULES, "Lead ads: adBody ≤125 chars, lead with the offer, end with a clear reason to submit the form."],
  research: { metaGeo: true },
  validation: {
    textLimits: [{ path: "adTitle", max: 40 }, { path: "adBody", max: 125 }],
    counts: [], bannedPhrases: META_STANDARD_VALIDATION.bannedPhrases, urlPaths: [],
  },
  buildSteps: [
    {
      id: "image", title: "Upload image", tool: "meta_upload_asset",
      args: { accountId: "{{brief.adAccountId}}", assetUrl: "{{brief.imageUrls[0]}}", type: "IMAGE", name: "{{spec.campaignName}} image" },
      save: { key: "imageHash", from: "image_hash" },
    },
    {
      id: "lead_campaign", title: "Create lead campaign", tool: "meta_create_lead_ad_campaign",
      args: {
        accountId: "{{brief.adAccountId}}", campaignName: "{{spec.campaignName}}", adSetName: "{{spec.adSetName}}", adName: "{{spec.adName}}",
        dailyBudgetCents: "{{derived.metaBudgetMinor}}", leadFormId: "{{brief.leadFormId}}", pageId: "{{brief.metaPageId}}",
        imageHash: "{{entities.imageHash}}", adTitle: "{{spec.adTitle}}", adBody: "{{spec.adBody}}",
        geoLocations: "{{derived.metaGeoLocations}}", ageMin: "{{spec.ageMin}}", ageMax: "{{spec.ageMax}}",
        specialAdCategories: "{{derived.specialAdCategories}}", specialAdCategoryCountry: "{{derived.specialAdCategoryCountry}}",
      },
      save: { key: "leadResult", from: "" },
    },
  ],
  goLiveSteps: [
    { id: "enable_ad", title: "Enable ad", tool: "meta_enable_ad", args: { adId: "{{entities.leadResult.ad_id}}" } },
    { id: "enable_ad_set", title: "Enable ad set", tool: "meta_enable_ad_set", args: { adSetId: "{{entities.leadResult.ad_set_id}}" } },
    { id: "enable_campaign", title: "Enable campaign", tool: "meta_enable_campaign", args: { campaignId: "{{entities.leadResult.campaign_id}}" } },
  ],
};

export interface DefaultPlaybook {
  key: string; platform: "google_ads" | "meta_ads"; campaignType: string; name: string; definition: PlaybookDefinition;
}

export const DEFAULT_PLAYBOOKS: DefaultPlaybook[] = [
  { key: "google_search", platform: "google_ads", campaignType: "search", name: "Google Search", definition: googleSearch },
  { key: "google_pmax", platform: "google_ads", campaignType: "performance_max", name: "Google Performance Max", definition: googlePmax },
  { key: "google_display", platform: "google_ads", campaignType: "display", name: "Google Display", definition: googleDisplay },
  { key: "google_demandgen", platform: "google_ads", campaignType: "demand_gen", name: "Google Demand Gen", definition: googleDemandGen },
  { key: "google_video", platform: "google_ads", campaignType: "video", name: "Google YouTube / Video", definition: googleVideo },
  { key: "google_shopping", platform: "google_ads", campaignType: "shopping", name: "Google Shopping", definition: googleShopping },
  { key: "google_app", platform: "google_ads", campaignType: "app", name: "Google App", definition: googleApp },
  { key: "meta_leads", platform: "meta_ads", campaignType: "leads", name: "Meta Leads (Instant Form)", definition: metaLeads },
  {
    key: "meta_traffic", platform: "meta_ads", campaignType: "traffic", name: "Meta Traffic",
    definition: metaStandard({ description: "Meta website traffic: campaign → ad sets → image creatives → ads.", status: "stable", objective: "OUTCOME_TRAFFIC", optimizationGoal: "LINK_CLICKS" }),
  },
  {
    key: "meta_sales", platform: "meta_ads", campaignType: "sales", name: "Meta Sales / Conversions",
    definition: metaStandard({
      description: "Meta conversions with Pixel (purchase/lead events).", status: "stable",
      objective: "OUTCOME_SALES", optimizationGoal: "OFFSITE_CONVERSIONS", conversionEvent: "PURCHASE", extraRequired: ["pixelId"],
      extraRules: ["Sales: the brief must include a Pixel ID; optimize for the PURCHASE event unless the trainer changes defaults.conversionEvent."],
    }),
  },
  {
    key: "meta_awareness", platform: "meta_ads", campaignType: "awareness", name: "Meta Awareness",
    definition: metaStandard({ description: "Meta reach/awareness.", status: "beta", objective: "OUTCOME_AWARENESS", optimizationGoal: "REACH" }),
  },
  {
    key: "meta_engagement", platform: "meta_ads", campaignType: "engagement", name: "Meta Engagement",
    definition: metaStandard({ description: "Meta engagement (link-click optimized until post-engagement goal is added to tools).", status: "beta", objective: "OUTCOME_ENGAGEMENT", optimizationGoal: "LINK_CLICKS" }),
  },
  {
    key: "meta_app", platform: "meta_ads", campaignType: "app_promotion", name: "Meta App Promotion",
    definition: metaStandard({ description: "Meta app promotion (needs app promoted-object support in tools before go-live).", status: "beta", objective: "OUTCOME_APP_PROMOTION", optimizationGoal: "LINK_CLICKS" }),
  },
];
