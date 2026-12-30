import type { BuildStep, PlaybookDefinition } from "../types.js";
import { NRI_KEYWORD_LINES } from "../searchFocus.js";
import { DISPLAY_DEFAULTS } from "./presets.js";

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
  "P2: Brand campaigns are built from the project's own site / landing page only; never generic SEO keywords. Competitor campaigns are a separate campaign, made only when the user asks (rule C1).",
  "P3: Trainer rules and the client's saved skills override defaults.",
  "P5: Everything is created PAUSED. Never propose enabling anything — go-live, rebuilds and optimizations each need human approval.",
  "P6: Never write an ID. IDs come only from platform results and research data.",
  "P7: Show the starting price whenever the brief has it (brief.startingPrice, from the client or the landing page), written exactly as given — price is a key click driver. Never invent prices, discounts, awards, rankings or possession dates that are not in the brief.",
  "P10: If a required image, video or logo is missing (not uploaded for this project and not on its landing page), say so in risks; never substitute another project's or an internet photo.",
  "P11: Never change a live budget without approval.",
];

const REAL_ESTATE_RULES = [
  "Real estate (brief.vertical = real_estate) — R1: India-only campaigns target the specific city, INR, Leads objective by default.",
  "R2: The RERA number is NOT required in every description (team decision 19 Dec 2026); when the brief has it the engine adds it as a callout. The reviewer is reminded that the RERA Act (s.11(2)) expects it on adverts.",
  "R3: Images must carry the project's RERA QR code where the state requires it.",
  "R4: Age 25-60 only for India-only audiences; never for US, Canada or Europe audiences (housing rules).",
  "R5: NRI = ONE campaign (brief.market = nri) on the team's NRI country and city list, with India excluded (engine). Indian campaigns reach only people in the Indian places targeted, so NRI users never see them.",
  "R6: Use the client's audience list as Search observation and as the PMax signal with property-buyer interests; exclude converted leads once that list exists.",
  "R7: Preferred calls to action: Book Site Visit, Get Brochure, Get Quote, Learn More.",
  "R8: Never say \"RERA approved\", \"guaranteed possession\" or similar without the registration and the developer's written commitment.",
  "R9: Never use the words home, homes, house or houses anywhere (headlines, descriptions, callouts, sitelinks, snippets): say apartments, flats, residences, villas or plots.",
  "R10: Builders on the team trademark list (Brigade, Damac, DLF, Godrej, Lodha, Mahindra, Prestige, Provident, Rustomjee, Sobha, Trident) are never named in ad text, the business name or keyword insertion: use the project name. Keywords may still use them.",
];

const GOOGLE_RULES = [
  ...PROCESS_RULES,
  "B1: Search campaigns use MANUAL CPC only (the engine enforces it); switching to other bidding later is a manual job for the team. Other campaign types: new account or under 30 conversions in 30 days → MAXIMIZE_CLICKS; 30+ a month → MAXIMIZE_CONVERSIONS or TARGET_CPA at or slightly above historical CPA; e-commerce with a return target → TARGET_ROAS; conversion bidding only when brief.conversionTracking is true. State the choice and the reason in risks so the reviewer sees it.",
  "B10: Device adjustments apply only with Manual CPC or Maximize Clicks; Smart Bidding ignores them except -100%.",
  "G2: RSA headlines max 30 characters, descriptions max 90, paths 15. Write complete thoughts that fit — never cut a word.",
  "G3: 12-15 unique headlines and 4 descriptions per ad group in the team template order (T3/T4); the ad group's theme words appear in at least 2 headlines. Aim for Ad strength Good/Excellent and Quality Score 7+: tight themes, the keyword in the headlines, copy that matches the landing page, catchy and specific (price, typology, location, offer).",
  "G6: One intent per ad group. Prefer PHRASE and EXACT; BROAD only in discovery ad groups.",
  "G7: Negatives: the engine adds the team's default list for the market (India or UAE), minus words this campaign's own searches use. Add project-specific ones too (rent, resale, jobs, other projects' and other cities' names).",
  "G8/G9/G10: Every possible asset: sitelinks 4-8 (text 25, descriptions 35) to the landing page; callouts 10-12 (25 chars); ALWAYS a structured snippet (approved header such as Amenities or Types, 3-10 values). The engine adds the call asset, the WhatsApp message asset (brief.whatsappPhone or phone), business name, square logo and project photos. Lead form and price assets: the team adds them in Google Ads.",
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
// PIN codes are targeted as Google's exact PIN-code places (research → locationIds); never a radius (team, 30 Dec 2026).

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
  "T1 Structure: one brand Search campaign per project. One theme per ad group: core (builder + project), location / sub-location, each BHK typology, price, launch price, payment plan, floor plan, master plan, amenities, specifications, possession date, construction status, launch date, booking, site visit, best offers, RERA number, reviews. No fixed maximum of ad groups or keywords. If the user gave keywords or ad groups in the chat, follow them exactly. Keywords YOU add sit in the group whose theme they match (Quality Score); the engine then splits them by name form and intent (T15). Name ad groups by theme only (e.g. \"amenities\"); the engine names them builder_project_theme.",
  "T2 Keywords: 3+ per theme ad group where the theme has them (brand groups from T11 may hold 1-2), built from the project name + the theme, e.g. \"bollineni zion amenities\", \"zion amenities\", \"bollineni zion sholinganallur amenities\" (the engine puts each name form in its own group, T15). All PHRASE match (the engine enforces it). Core group: \"builder project\", \"project\", \"project location\".",
  "T3 Headlines, max 30 chars, in THIS order (the engine pins H1+H4 to position 1, H2+H5 to 2, H3+H6 to 3): H1 Developer + Project (\"Bollineni Zion\"); H2 Typology (\"Luxury 2 & 3 BHK Apartments\"); H3 Pricing (\"Starting Price ₹1.2 Cr*\"); H4 Project + Location as keyword insertion (\"{KeyWord:Zion Sholinganallur}\", default text ≤ 30; plain text in competitor campaigns and for trademark-listed builders); H5 Typology, another wording; H6 Pricing, another wording (\"Starting From ₹1.2 Cr*\"); H7 Developer + Project + Location; H8 Project + Typology; H9 Developer + Project (another wording); H10 Typology + Pricing; H11 Project type (\"Premium Gated Community\"); H12 Project + Location. Then up to 3 headlines for the ad group's theme or a CTA. Without a price in the brief, H3/H6/H10 use price-intent text with no number (\"Get the Price List\").",
  "T4 Descriptions (4, max 90 chars) in this order: D1 Developer + Project + Typology + Pricing + Location; D2 the project's amenities (brief.amenities / landing page); D3 the location details; D4 the surroundings (nearby schools, offices, metro, malls — brief.nearbyPlaces / landing page).",
  "T5 Sitelinks (at least 4, target 6) by property type. Residential: Pricing / Costing (Complete Cost, All Inclusive Prices / Detailed Breakup, Payment Plan), E-Brochure (Plans, Pricing, Amenities / Download Brochure), Floor Plans (Area Clarity, Room Sizes / Living Area Size), Project Overview (Plans, Elevations, Location Map / E-Book Download). Plots: Plot Layout. Commercial: Floor Spaces. The engine points them to the landing page sections #1, #2, #3 ….",
  "T6 Callouts: 10-12 (max 25 chars) for the property type, e.g. Premium Apartments, Prime Location, World Class Amenities, Spacious Rooms, Book a Site Visit, Easy Payment Plan. Only what is true for this project (rule P7). The engine adds the RERA number as a callout when the brief has it.",
  "T7 Settings (engine): Search network only, Display off, location option \"People in, or who show interest in, your targeted locations\" (Google's recommended), audience segments as Observation, AI Max off, campaign goal = Submit lead form (website) only, device bids desktop +5%, mobile +10%, tablet -90%. Display paths site-visit / enquire-now.",
  "T12 Price + promotion assets: priceItems = one item per typology / size with its price copied exactly from research.pageFacts or the brief (\"3 BHK Apartment\" / \"2,150 sq.ft\" / \"₹4 Cr*\"); Google needs 3-8, code checks each price is in the sources. promotion = any offer the sources state with a ₹ or % discount (e.g. \"₹2 Lakh off on booking\"); offers with no amount (first come first serve, booking open, zero brokerage) go in callouts, because Google refuses a promotion without a discount.",
  "T15 Tight theming (team sheet, 22 Dec 2026; engine applies it): one search intent per ad group. Each name form of the brand is its own group: builder + project (l&t_aravista_price = \"l&t aravista price\", \"l&t aravista price list\"), project only (aravista_price = \"aravista price\"), other spellings or forms (lnt_aravista, l&t_realty_aravista). A keyword stays in a group only when its theme words contain the group's or the other way round (possession / possession date, rera / rera number, site visit / visit, booking / booking amount); any other modifier gets its own group (cost, clubhouse, swimming pool, unit plan, site plan, layout plan, new launch, construction update, address, sector). Singular and plural of the same keyword are kept once, singular. The user's own keywords never move. Ad group names keep the builder as written (l&t, not l_t).",
  "T11 Brand theming (engine re-checks it): keywords naming the builder AND the project (with or without the location) share the core group builder_project; builder + location (no project) is its own group builder_location; project + location (no builder) its own group project_location. Example: vaibhavlaxmi_queens_royale = \"vaibhavlaxmi queens royale\", \"vaibhavlaxmi queens royale chembur\"; vaibhavlaxmi_chembur = \"vaibhavlaxmi chembur\"; queens_royale_chembur = \"queens royale chembur\". Never put these 4 in one ad group.",
  "T8 Bidding (engine): Manual CPC only, max CPC ₹63 per ad group for INR accounts unless the brief gives maxCpc.",
  "T9 Brand assets (engine): business name (the builder; the project for trademark-listed builders), square logo and project photos WITHOUT text. Photos come from this project's panel uploads or, when none, from the project's own landing page (taken automatically; the reviewer checks no text and the RERA QR where needed). Never photos from elsewhere on the internet or from another project. Missing → say so in risks.",
  "T10 Not copied from the manual process on purpose: the 0.01 budget trick (campaigns are created PAUSED with the real budget and you switch them on in Google Ads), and BROAD match before switching to phrase (keywords are created as PHRASE directly).",
  "L1 Locations (engine): the team list for the city (Delhi, Noida, Gurgaon, Pune, Mumbai, Bangalore, Chennai, Lucknow, Hyderabad, Kerala, Himachal, Goa, Nagpur, Jaipur, Zirakpur/Punjab), the NRI list (brief.market = nri) or Dubai's include/exclude lists (brief.market = uae), plus the brief's own places. Add up to 25 more in the strategy's extraLocations: nearby cities buyers come from, posh areas and their pin codes.",
  "N1 NRI campaign (brief.campaignFocus = nri, named NRI_{builder}_{project}_search): the engine targets the NRI countries with India excluded and gives the team's NRI keyword sheet as brief.adGroupPlan (use exactly those groups and keywords). Ads (T3 headline order incl. the pricing headlines H3 + H6), assets and settings exactly as the brand campaign; ad text may also speak to NRI buyers (e.g. \"NRI Friendly Payment Plan\") only where the sources support it.",
  "G1 Generic campaign (brief.campaignFocus = generic, named GENERIC_{builder}_{project}_search): ONLY generic keywords, never the builder's or the project's name (the engine removes any that has them): typology + area / city (\"3 bhk flats in kokapet\", \"luxury apartments hyderabad\"), new launch / new / upcoming projects in the area, flats / apartments for sale in the area, ready to move or under construction as the sources say, price band in the area when the brief gives the price. One theme per ad group (T15). Ads, assets and settings as the brand campaign (the ads still show OUR project).",
  "C1 Competitor campaign (brief.campaignFocus = competitor) ONLY when the user asks: at least 15 competing projects within ~8 km with similar price, construction status and typology, one ad group per competitor project; competitor names only in keywords, the ad text always shows OUR project; no keyword insertion anywhere.",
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
      headlinePins: [1, 2, 3, 1, 2, 3], themeSplit: true, tightThemes: true, priceAndPromotion: true,
      // Team list 24 Dec 2026 (presets.ts NEGATIVES_TEAM) and nothing else.
      defaultNegatives: true, onlyTeamNegatives: true,
      locationPresets: true,
      reraCallout: true,
      competitorCampaignName: "COMP_{builder}_{project}_search",
      // Team message 30 Dec 2026: two more Search campaigns per project. Budget / max CPC by the account's currency,
      // used when the brief gives none (India = INR accounts, Dubai = AED accounts).
      focus: {
        nri: { campaignName: "NRI_{builder}_{project}_search", dailyBudget: { INR: 1000, AED: 100 }, maxCpc: { INR: 65, AED: 3 }, keywordLines: NRI_KEYWORD_LINES },
        generic: { campaignName: "GENERIC_{builder}_{project}_search", dailyBudget: { INR: 700, AED: 25 }, maxCpc: { INR: 13, AED: 2 } },
      },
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
      { path: "adGroups[].rsa.headlines", min: 12 },
      { path: "adGroups[].rsa.descriptions", min: 4 },
      { path: "adGroups[].keywords", min: 1 },
      { path: "sitelinks", min: 4 },
      { path: "callouts", min: 10, max: 12 },
      { path: "structuredSnippet.values", min: 3 },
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
        // T7: people in or interested in the places, audiences as observation, AI Max off, goal = Submit lead form (website),
        // device bids desktop +5% / mobile +10% / tablet -90%.
        presenceOrInterest: true, audienceObservation: true, aiMax: false, leadFormGoal: true,
        deviceBids: { desktop: 5, mobile: 10, tablet: -90 },
      },
      save: { key: "campaignId", from: "campaign_id" },
    },
    googleCampaignLocations,
    {
      id: "location_exclusions", title: "Exclude locations", tool: "google_set_location_targeting", when: "spec.excludedLocationIds", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", locations: "{{spec.excludedLocationIds}}", type: "LOCATION_EXCLUSION" },
    },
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
        path1: "{{item.rsa.path1}}", path2: "{{item.rsa.path2}}", headlinePins: "{{item.rsa.headlinePins}}",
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
      id: "price", title: "Add price asset", tool: "google_create_price_extension", when: "spec.priceAsset", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", type: "PRODUCT_TIERS", priceQualifier: "FROM", language: "en", items: "{{spec.priceAsset.items}}" },
    },
    {
      id: "promotion", title: "Add promotion asset", tool: "google_create_promotion_extension", when: "spec.promotionAsset", optional: true,
      args: {
        customerId: G, campaignId: "{{entities.campaignId}}", promotionTarget: "{{spec.promotionAsset.target}}", finalUrl: "{{spec.promotionAsset.finalUrl}}",
        moneyOff: "{{spec.promotionAsset.moneyOff}}", percentOff: "{{spec.promotionAsset.percentOff}}", promotionCode: "{{spec.promotionAsset.promoCode}}", endDate: "{{spec.promotionAsset.endDate}}",
      },
    },
    {
      id: "call", title: "Add call asset", tool: "google_add_call_extension", when: "brief.phone", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", phoneNumber: "{{brief.phone}}", countryCode: "{{defaults.phoneCountryCode}}" },
    },
    {
      id: "whatsapp", title: "Add WhatsApp message asset", tool: "google_add_message_extension", when: "derived.whatsappPhone", optional: true,
      args: {
        customerId: G, campaignId: "{{entities.campaignId}}", phoneNumber: "{{derived.whatsappPhone}}", countryCode: "{{defaults.phoneCountryCode}}",
        provider: "WHATSAPP", messageText: "Hi, I am interested in {{derived.projectLabel}}. Please share details.", extensionText: "Chat on WhatsApp",
      },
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

const googleDisplay: PlaybookDefinition = {
  description: "Display: campaign + geo + display ad group + responsive display ad from landscape, square and logo images.",
  status: "stable",
  specKind: "google_display",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "imageUrls", "squareImageUrls", "logoUrl"],
  defaults: {
    process: { locationPresets: true },
    // Team display targeting (trainer doc 19 Dec 2026); edit the lists here or in Campaigns → Settings → Playbooks.
    display: { ...DISPLAY_DEFAULTS, placements: DISPLAY_DEFAULTS.placements, excludedPlacements: DISPLAY_DEFAULTS.excludedPlacements },
  },
  rules: [
    ...GOOGLE_RULES,
    "Display: 5 short headlines (≤30), 1 long headline (≤90), up to 5 descriptions (≤90); images must be landscape 1.91:1 and square 1:1 plus a square logo.",
    "D1 Targeting (engine): shows only on the team's news / finance sites, 13 YouTube channels and listed apps (optimized targeting off); excludes the team's junk-site list and app categories (games, utilities, education, shopping, finance, health…); English; TV screens excluded; Android 14+ and iOS 17+; only people in or regularly in the targeted places.",
  ],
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
    {
      id: "location_exclusions", title: "Exclude locations", tool: "google_set_location_targeting", when: "spec.excludedLocationIds", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", locations: "{{spec.excludedLocationIds}}", type: "LOCATION_EXCLUSION" },
    },
    {
      id: "display_targeting", title: "Set team display targeting", tool: "google_set_display_targeting", optional: true,
      args: {
        customerId: G, campaignId: "{{entities.campaignId}}", adGroupId: "{{entities.adGroupId}}",
        placements: "{{defaults.display.placements}}", youtubeChannels: "{{defaults.display.youtubeChannels}}", mobileApps: "{{defaults.display.mobileApps}}",
        excludedPlacements: "{{defaults.display.excludedPlacements}}", excludedAppCategories: "{{defaults.display.excludedAppCategories}}",
        languages: "{{defaults.display.languages}}", excludeTv: "{{defaults.display.excludeTv}}", presenceOnly: "{{defaults.display.presenceOnly}}",
        minAndroidVersion: "{{defaults.display.minAndroidVersion}}", minIosVersion: "{{defaults.display.minIosVersion}}",
      },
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
  description: "Demand Gen (YouTube in-feed, Discover, Gmail, Maps): campaign (target CPA, goal Submit lead forms, view-through on, campaign-level locations, Presence) → photos in 4 shapes → ad group (team channels) → audience → multi-asset image ad → sitelinks.",
  status: "stable",
  specKind: "google_demandgen",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations", "logoUrl"],
  defaults: {
    // Team review of bhumika_the_icon (22 Dec 2026). Edit here or in Campaigns → Settings → Playbooks.
    process: {
      appliesTo: "real_estate", firstHeadlineBrand: true, targetCpa: { amount: 400, currency: "INR" }, audienceFromBrief: true, projectRadius: true,
      // Team doc "all changes discovery" (24 Dec 2026): only a 10 km radius around the project + nearby posh-area PIN codes (no city);
      // every Discovery campaign of the same project has the same ad copy.
      projectRadiusDefaultKm: 10, projectRadiusOnly: true, sameCopyPerProject: true,
      // Team doc "Audience for demand" (22 Dec 2026): brief.audienceType picks one per campaign (default brand).
      // Team (22 Dec 2026): Discovery 1, 4, 7 = type 1; 2, 5, 8 = type 2; 3, 6, 9 = type 3 (each campaign gets its own new audience, same content).
      audienceTypeCycle: ["brand", "brokers", "nri"],
      exactNames: true,
      audienceTypes: {
        // Team doc "audience final 24 dec": keywords only as the user gives them, URLs found by the engine, no interests / in-market.
        brand: { label: "Type 1: your keywords + project URLs", onlyUserKeywords: true, urls: true },
        brokers: {
          label: "Type 2: broker apps only (India or Dubai list by the landing page) + in-market homes for sale (residential), Commercial Properties (For Sale) (commercial) or Residential Plots (plots)",
          // Team doc 24 Dec: residential projects get exactly these four; others only the apps.
          inMarket: ["New Houses (For Sale)", "New Apartments (For Sale)", "Houses (For Sale)", "Apartments (For Sale)"],
          inMarketResidentialOnly: true,
          // Team doc 28 Dec: commercial projects (shops, offices, SCO …) get only this one.
          inMarketCommercial: ["Commercial Properties (For Sale)"],
          // Team screenshot 30 Dec 2026: plots / land projects get "Residential Plots" (In-market: other in Google Ads). Google's API does not
          // list it (checked: 818 in-market segments, none for plots), so the build adds it when Google finds it and else the review says to add it by hand.
          inMarketPlots: ["Residential Plots"],
          // "Type 2 India" / "Type 2 Dubai" (brief.audienceRegion) wins; else the landing page's location; else the ad places.
          regionFromLanding: true,
          apps: {
          IN: [
            "com.divum.MoneyControl",
            "com.businessstandard.bs",
            "com.commonfloor",
            "com.timesgroup.magicbricks",
            "com.htmedia.mint",
            "com.ndtv.ndtvprofit",
            "com.nnacres.app",
            "com.realestateindia.com",
            "com.financialexpress.android",
            "com.nobroker.app",
            "com.sq.yrd.squareyards",
            "com.et.reader.activities",
            "com.proptiger.brokerapp",
            "com.network18.cnbctv18",
            "com.locon.housing",
            "com.ht.news",
            "com.businesstoday",
            "com.mobstac.thehindubusinessline",
            "com.et.market",
            "com.etrealty",
            "com.mobstac.thehindu",
            "com.july.ndtv",
            "com.ettelecom",
            "com.indianexpress.android",
            "com.toi.epaper",
            "com.etcfo",
          ],
          AE: [
            "com.bayut.bayutapp",
            "ae.propertyfinder.propertyfinder",
            "com.dubizzle.horizontal",
            "com.famproperties.property_trends",
            "ae.gov.dubailand.selfregistration",
            "ae.gov.dubailand.rdc",
            "com.bayut.bayutpro",
            "com.bayut.bayuteg",
            "com.bayut.bayutsaapp",
            "com.bayut.bayutoman",
            "com.bayut.bayutbh",
            "com.bayut.bayutkw",
            "ae.propertyfinder.expert",
            "com.lookmyproperty.finder",
            "realestate.metropolitan",
            "com.threefiveeight.adda.drivenProperties",
            "com.gulfnews.newsapp",
            "com.khaleejtimes",
            "com.the.national",
            "com.itpmedia.abgpc",
            "com.magzter.gilfbusiness",
            "prosys.zawya.com",
            "wam.ae.wns",
            "com.magzter.whatsondubai",
            "com.highload.FirstPost",
            "com.businessstandard.bs",
            "com.et.reader.activities",
            "com.ettelecom",
            "com.etauto",
            "com.etciso",
            "com.et.epaper",
            "com.etretail",
            "com.etrealty",
            "com.etpharma",
            "com.etcfo",
            "com.etinfra",
            "com.htmedia.mint",
            "com.divum.MoneyControl",
            "com.financialexpress.android",
            "com.network18.cnbctv18",
            "com.nw18.cnbctv18ctv",
            "com.ndtv.ndtvprofit",
            "com.businesstoday",
            "com.magzter.indiatoday.businesstoday",
            "com.thomsonreuters.reuters",
            "com.bloomberg.android.anywhere",
            "com.bloomberg.android.plus",
            "com.cnbc.client",
            "com.cnbcarabia",
            "com.ft.news",
            "com.shoaibrasool.iftexpoapp",
            "com.nytimes.android",
            "com.fusionmedia.investing",
            "com.tradingview.tradingviewapp",
            "com.marketwatch",
            "com.yahoo.mobile.client.android.finance",
            "com.freerange360.mpp.businessinsider",
            "com.forbes.forbesreader.android",
            "hu.forbes.liveapp",
            "com.ati.primeplayer.au.forbes.prod",
            "com.maz.forbesmagazine",
            "com.forbesmiddleeastevents.ahapp",
            "com.mobstac.thehindubusinessline",
            "com.mobstac.thehindu",
            "com.timesofindia.nera",
            "com.indiatoday",
            "com.indiatoday.tv",
            "com.magzter.indiatoday",
            "com.manoramaonline.week",
            "com.woktheweek",
          ],
          },
        },
        nri: {
          // Team sheet "nri.csv" (30 Dec 2026): your NRI keywords first, then these terms filled with the project
          // ({location1} = the project's area, {location2} = the city); no AI terms, no interests / in-market. URLs by the engine.
          label: "Type 3: your NRI keywords + the team's NRI terms + project URLs", urls: true,
          termTemplates: [
            "{project} {location2}", "{project} {location1}", "{location2} {builder} apartments", "{location1} {builder} apartments",
            "{builder} {typology} flats {location2}", "{builder} {typology} flats {location1}", "{builder} apartments for sale {location2}",
            "{builder} apartments for sale {location1}", "{builder} {project} apartments for sale", "{builder} {location1}", "{builder} {location2}",
            "{builder} group {location2}", "{builder} group {location1}", "{builder} homes {location2}", "{builder} homes {location1}",
            "{builder} {location2} project", "{builder} {location1} project", "{builder} new apartments {location2}",
            "{builder} new apartments {location1}", "{builder} new project {location2}", "{builder} new project {location1}",
            "{builder} project {location2}", "{builder} project {location1}", "{builder} properties {location2}", "{builder} properties {location1}",
            "{builder} property {location2}", "{builder} property {location1}", "{builder} residential apartments {location1}",
            "{builder} residential apartments {location2}", "{builder} residential for sale {location1}",
            "{builder} residential for sale {location2}", "{builder} upcoming launch project {location2}",
            "{builder} upcoming launch project {location1}", "{builder} residential projects in {location2}",
            "{builder} residential projects in {location1}", "{builder} {location1} new launch {location2}", "{builder} new launch {location1}",
            "upcoming {builder} flats {location2}", "upcoming {builder} flats {location1}", "{builder} housing projects {location2}",
            "{builder} housing projects {location1}",
          ],
        },
      },
    },
    demandGen: {
      // 4 creatives (project photo + name, configuration, price, location, call to action) in every shape, before the plain photos.
      creatives: 4,
      // Team (24 Dec 2026): never more than 4 images in the ad: the best creative in each of the 4 sizes.
      imagesPerShape: 1,
      // Printed on every creative: the button text and the very small line (RERA number / website added when given).
      creativeCta: "Book a Site Visit",
      // Team (26 Dec 2026): the ad's call-to-action button is "Contact us" (image and video ads).
      adCta: "Contact us",
      creativeDisclaimer: "Artistic impression",
      campaignLevelLocations: true,
      presenceOnly: true,
      // Team doc "all changes discovery" (24 Dec 2026): goal only "Submit lead forms (account default)", view-through on.
      leadFormGoal: true,
      viewThrough: true,
      // "Let me choose" (team screenshot 24 Dec 2026, 3:20 PM; replaces the morning doc): YouTube in-feed, Discover, Gmail, Maps.
      // Not in-stream, Shorts or the Display Network.
      channels: { youtubeInFeed: true, youtubeInStream: false, youtubeShorts: false, discover: true, gmail: true, maps: true, display: false },
    },
  },
  rules: [
    ...GOOGLE_RULES,
    "Demand Gen: visual, scroll-stopping copy. Up to 5 headlines of 40 characters with at least one of 30 or fewer; up to 5 descriptions of 90.",
    "DG1 Headline 1 is the developer + project name (\"Bhumika The Icon\"); the engine enforces it. Then typology / price, location, offer or USP, call to action. Descriptions: D1 developer + project + typology + price + location, then amenities, location advantages, offer; facts only from the brief and research.pageFacts.",
    "DG2 Bidding (engine): Conversions with target CPA ₹400 for INR accounts unless the brief gives targetCpa.",
    "DG23 Video ads (brief.adFormat \"video\"): the same campaign, ad group, audience (types 1-3) and text; the ad is a video ad instead of the image ad. The engine makes the videos (16:9, 1:1, 9:16, about 14 s) from the project's photos, logo and facts (and the QR / RERA line where mandatory); Google takes them only from YouTube, so the build stops and asks for their YouTube links (Unlisted) before anything is created.",
    "DG24 Call-to-action button on the ad (engine): \"Contact us\" on image and video ads (playbook defaults.demandGen.adCta).",
    "DG3 Locations (engine): set on the campaign, not the ad group, with Presence (people in or regularly in the places). Channels (engine): YouTube in-feed, Discover, Gmail and Maps (no in-stream, Shorts or Display). Conversion goal (engine): only Submit lead forms (account default); view-through conversions on.",
    "DG4 Audience by brief.audienceType (team doc \"Audience for demand\"; the engine builds it): brand (type 1, default) = the user's keywords first, then your audienceSearchTerms (15-30: project name forms, nearby competing projects of similar price and typology, \"<typology> in <area>\") + the project's URLs + in-market Residential Properties; brokers (type 2) = brokers' / property apps + in-market Apartments (For Sale) and Houses (For Sale), no keywords; nri (type 3) = NRI-intent audienceSearchTerms (\"<project> nri\", \"nri investment in <city>\", \"property in <city> for nri\"; only NRI terms are kept) + the project's URLs. Segment = \"people who searched for these terms\" + \"browse these websites\" + \"use these apps\", attached to the ad group under brief.audienceName.",
    "DG8 Creatives (engine): premium design (gold serif name, city, pin + location, configuration, price box, button, gold frame), measured so no text is ever cut; the ad gets 4 images only, one per size (1.91:1, 1:1, 4:5, 9:16), from the project's own photos, with the project name, developer, configuration, starting price, location and \"Book a Site Visit\", taken only from the brief (typology, startingPrice, sublocation). The reviewer checks the text is right.",
    "DG9 Locations (engine): a 10 km radius around the project's exact location (its map link / the map on its site; else brief.sublocation; brief.projectRadiusKm changes the size) plus the nearby posh-area PIN codes from the brief as a 5 km radius each; no city. All on the campaign.",
    "DG10 Business name on the ad = the project name (engine). Several Discovery campaigns of one project use the same ad copy: the engine copies the first one's headlines and descriptions.",
    "DG5 Sitelinks: 4-6 on the campaign (Price List, Floor Plans, Site Visit, Location, Payment Plan, Brochure …), each pointing to the landing page (#1, #2 … sections allowed).",
    "DG6 Photos (engine): every photo is cropped to Google's sizes 1200×628, 1200×1200, 960×1200 (4:5) and 1080×1920 (9:16) from the project's own photos; the reviewer checks no text on them and the RERA QR where needed.",
  ],
  research: { googleGeo: true },
  validation: {
    textLimits: [{ path: "headlines[]", max: 40 }, { path: "descriptions[]", max: 90 }, { path: "callToActionText", max: 10 },
      { path: "sitelinks[].linkText", max: 25 }, { path: "sitelinks[].description1", max: 35 }, { path: "sitelinks[].description2", max: 35 }],
    counts: [{ path: "headlines", min: 3 }, { path: "descriptions", min: 2 }, { path: "sitelinks", min: 4 }],
    oneAtMost: [{ path: "headlines", max: 30 }],
    bannedPhrases: ["click here", "guaranteed results"],
    urlPaths: ["sitelinks[].finalUrl"],
  },
  buildSteps: [
    {
      id: "campaign", title: "Create Demand Gen campaign", tool: "google_create_demandgen_campaign",
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}",
        biddingStrategy: "{{spec.biddingStrategy}}", targetCpaMicros: "{{spec.targetCpaMicros}}",
        campaignLevelLocations: "{{defaults.demandGen.campaignLevelLocations}}", presenceOnly: "{{defaults.demandGen.presenceOnly}}",
        leadFormGoal: "{{defaults.demandGen.leadFormGoal}}", viewThrough: "{{defaults.demandGen.viewThrough}}",
      },
      save: { key: "campaignId", from: "campaign_id" },
    },
    {
      id: "locations", title: "Set locations on the campaign", tool: "google_set_location_targeting", when: "spec.locationIds",
      args: { customerId: G, campaignId: "{{entities.campaignId}}", locations: "{{spec.locationIds}}", type: "LOCATION" },
    },
    {
      // Required here: with no city in the locations (team rule), a missing radius would leave the campaign with no place at all.
      id: "project_radius", title: "Add radius around the project", tool: "google_add_radius_targets", when: "spec.projectRadiusKm",
      args: { customerId: G, campaignId: "{{entities.campaignId}}", points: "{{spec.radiusPoints}}", addresses: "{{spec.radiusAddresses}}", countryCode: "IN", radiusKm: "{{spec.projectRadiusKm}}" },
    },
    ...googleImageUploads,
    {
      id: "upload_portrait", title: "Upload portrait 4:5 images", tool: "google_upload_asset", forEach: "brief.portraitImageUrls", when: "brief.portraitImageUrls", optional: true,
      args: { customerId: G, imageUrl: "{{item}}", assetName: "{{spec.campaignName}} portrait {{$index}}", type: "IMAGE" },
      save: { key: "portraitAssets", from: "asset_resource_name" },
    },
    {
      id: "upload_tall", title: "Upload vertical 9:16 images", tool: "google_upload_asset", forEach: "brief.tallImageUrls", when: "brief.tallImageUrls", optional: true,
      args: { customerId: G, imageUrl: "{{item}}", assetName: "{{spec.campaignName}} vertical {{$index}}", type: "IMAGE" },
      save: { key: "tallAssets", from: "asset_resource_name" },
    },
    {
      id: "ad_group", title: "Create Demand Gen ad group (team channels)", tool: "google_create_demandgen_ad_group",
      args: {
        customerId: G, campaignId: "{{entities.campaignId}}", adGroupName: "{{spec.adGroupName}}", channels: "{{defaults.demandGen.channels}}",
        locationIds: "{{spec.locationIds}}", campaignLevelLocations: "{{defaults.demandGen.campaignLevelLocations}}",
      },
      save: { key: "adGroupId", from: "ad_group_id" },
    },
    {
      id: "audience", title: "Create and attach the audience", tool: "google_create_demandgen_audience", when: "spec.audienceName", optional: true,
      args: {
        customerId: G, adGroupId: "{{entities.adGroupId}}", audienceName: "{{spec.audienceName}}",
        searchTerms: "{{spec.audienceSearchTerms}}", urls: "{{spec.audienceUrls}}", apps: "{{spec.audienceApps}}", inMarket: "{{spec.audienceInMarket}}",
      },
      save: { key: "audience", from: "audience_resource_name" },
    },
    {
      id: "image_ad", title: "Create Demand Gen image ad", tool: "google_create_demandgen_image_ad", when: "!brief.youtubeVideoUrls",
      args: {
        customerId: G, adGroupId: "{{entities.adGroupId}}", adName: "{{spec.adName}}", finalUrl: "{{brief.landingPageUrl}}",
        businessName: "{{derived.projectName25}}", headlines: "{{spec.headlines}}", descriptions: "{{spec.descriptions}}",
        marketingImageAssets: "{{entities.landscapeAssets}}", squareMarketingImageAssets: "{{entities.squareAssets}}",
        portraitMarketingImageAssets: "{{entities.portraitAssets}}", tallPortraitMarketingImageAssets: "{{entities.tallAssets}}",
        logoImageAssets: ["{{entities.logoAsset}}"], callToActionText: "{{defaults.demandGen.adCta}}",
      },
      save: { key: "adResource", from: "ad_resource_name" },
    },
    {
      // Video version of the same campaign (brief.adFormat "video"): the engine's videos, uploaded to YouTube by the user.
      id: "video_ad", title: "Create Demand Gen video ad", tool: "google_create_demandgen_video_ad", when: "brief.youtubeVideoUrls",
      args: {
        customerId: G, adGroupId: "{{entities.adGroupId}}", adName: "{{spec.adName}}", finalUrl: "{{brief.landingPageUrl}}",
        businessName: "{{derived.projectName25}}", youtubeVideos: "{{brief.youtubeVideoUrls}}", headlines: "{{spec.headlines}}",
        longHeadlines: "{{spec.descriptions}}", descriptions: "{{spec.descriptions}}", logoImageAssets: ["{{entities.logoAsset}}"],
        callToActionText: "{{defaults.demandGen.adCta}}",
      },
      save: { key: "adResource", from: "ad_resource_name" },
    },
    {
      id: "sitelinks", title: "Add sitelinks", tool: "google_add_sitelinks", when: "spec.sitelinks", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", sitelinks: "{{spec.sitelinks}}" },
    },
  ],
  goLiveSteps: googleEnable,
};

// Team doc "Performance campaign" (28 Dec 2026): "This campaign is combination of search and discovery". Objective Leads
// (Submit lead forms), Maximize conversions, the asset group renamed, 12-15 headlines / 5 long headlines / 5 descriptions,
// images + logo, sitelinks, message and all assets, keywords (search themes) and negatives like Search, the audience like
// Discovery, locations like Search, ₹200 a day.
const dgDefaults = googleDemandGen.defaults as Record<string, any>;
// Team doc "Performance and youtube age group and devices setting" (30 Dec 2026): every YouTube and Performance Max
// campaign shows only to these people and devices. The build sets what Google's API allows per campaign type and lists
// the rest to tick by hand (Performance Max: operating systems + device models). Changeable in Team settings.
const TEAM_TARGETING = {
  ageMin: 35, ageMax: 54, includeUnknownAge: false,
  genders: ["Female", "Male"], includeUnknownGender: false,
  devices: ["Computers", "Mobile phones"],
  operatingSystems: ["Android 17.0+", "iOS 26.0+", "MacOS"],
  deviceModels: [
    "PIXEL 9", "PIXEL 9A", "PIXEL 9 PRO", "PIXEL 9 PRO XL", "Galaxy S24 (SC-51E)", "Galaxy S24 (SM-S921B)", "Galaxy S24 (SM-S921N)",
    "Galaxy S24 (SM-S921U)", "Galaxy S24 (SM-S921U1)", "Galaxy S24 (SM-S921W)", "Galaxy S24+ (SM-S926B)", "Galaxy S24+ (SM-S926N)",
    "Galaxy S24+ (SM-S926U)", "Galaxy S24+ (SM-S926U1)", "Galaxy S24 FE (SM-S721B)", "Galaxy S24 FE (SM-S721N)", "Galaxy S24 FE (SM-S721U)",
    "Galaxy S24 FE (SM-S721W)", "Galaxy S24 Ultra (SM-S9280)", "Galaxy S24 Ultra (SM-S928B)", "Galaxy S24 Ultra (SM-S928N)",
    "Galaxy S24 Ultra (SM-S928U)", "Galaxy S24 Ultra (SM-S928U1)", "Galaxy S24 Ultra (SM-S928W)", "Galaxy S25 (SC-51F)", "Galaxy S25 (SM-S931B)",
    "Galaxy S25 (SM-S931N)", "Galaxy S25 (SM-S931U)", "Galaxy S25 (SM-S931U1)", "Galaxy S25 (SM-S931W)", "Galaxy S25 (SM-S931Z)",
    "Galaxy S25+ (SM-S936B)", "Galaxy S25+ (SM-S936N)", "Galaxy S25+ (SM-S936U)", "Galaxy S25+ (SM-S936U1)", "Galaxy S25 Edge (SM-S937B)",
    "Galaxy S25 Edge (SM-S937N)", "Galaxy S25 Edge (SM-S937U)", "Galaxy S25 FE (SM-S731B)", "Galaxy S25 FE (SM-S731U1)", "Galaxy S25 FE (SM-S731W)",
    "Galaxy S25 Ultra (SM-S938B)", "Galaxy S25 Ultra (SM-S938N)", "Galaxy S25 Ultra (SM-S938U)", "Galaxy S25 Ultra (SM-S938U1)",
    "Galaxy S25 Ultra (SM-S938W)", "Galaxy S26 (SM-S942B)", "Galaxy S26 (SM-S942N)", "Galaxy S26 (SM-S942U)", "Galaxy S26+ (SM-S947B)",
    "Galaxy S26+ (SM-S947N)", "Galaxy S26+ (SM-S947U)", "Galaxy S26 Ultra (SM-S948B)", "Galaxy S26 Ultra (SM-S948N)", "Galaxy S26 Ultra (SM-S948U)",
    "Galaxy S26 Ultra (SM-S948U1)", "iPhone 17", "iPhone 17 Air", "iPhone 17 Pro", "iPhone 17 Pro Max", "iPhone 18 Pro", "iPhone 18 Pro Max",
    "iPhone Duo",
  ],
};
const targetingStep = {
  id: "targeting", title: "Set age, gender and devices (team settings)", tool: "google_set_demographics_devices", optional: true,
  args: {
    customerId: "{{brief.adAccountId}}", campaignId: "{{entities.campaignId}}",
    ageMin: "{{defaults.targeting.ageMin}}", ageMax: "{{defaults.targeting.ageMax}}", includeUnknownAge: "{{defaults.targeting.includeUnknownAge}}",
    genders: "{{defaults.targeting.genders}}", includeUnknownGender: "{{defaults.targeting.includeUnknownGender}}",
    devices: "{{defaults.targeting.devices}}", operatingSystems: "{{defaults.targeting.operatingSystems}}", deviceModels: "{{defaults.targeting.deviceModels}}",
  },
};

const googlePmax: PlaybookDefinition = {
  description: "Performance Max (team doc: Search + Discovery): creatives + photos in 3 shapes → campaign (Leads: Submit lead forms, Maximize conversions) + asset group named as the campaign (12-15 headlines, 5 long headlines, 5 descriptions, images, logo) → locations as Search → search themes → audience signal as Discovery → sitelinks, callouts, snippet, price, promotion, call, WhatsApp → negatives.",
  status: "stable",
  specKind: "google_pmax",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations"],
  defaults: {
    phoneCountryCode: "IN",
    // Team doc: "campaign ka budget 200rs hona chahiye" (used when the brief gives no budget).
    briefDefaults: { dailyBudget: 200 },
    pmax: { leadFormGoal: true },
    targeting: TEAM_TARGETING,
    process: {
      appliesTo: "real_estate", firstHeadlineBrand: true, exactNames: true,
      // Like Search: locations, PIN radius, sitelink anchors, price / promotion, RERA callout, the team negatives only.
      locationPresets: true, sitelinkAnchors: true, priceAndPromotion: true, reraCallout: true,
      defaultNegatives: true, onlyTeamNegatives: true,
      // Like Discovery: the audience types (brand / brokers / NRI) from the brief.
      audienceFromBrief: true, audienceTypes: dgDefaults.process.audienceTypes,
    },
    // Creatives as Discovery (the creative engine), first in each shape, then the project's photos.
    demandGen: { creatives: dgDefaults.demandGen.creatives, creativeCta: dgDefaults.demandGen.creativeCta, creativeDisclaimer: dgDefaults.demandGen.creativeDisclaimer, imagesPerShape: 5 },
  },
  rules: [
    ...GOOGLE_RULES,
    "PM1 Performance Max (team doc 28 Dec 2026) = Search + Discovery. Objective Leads with only 'Submit lead forms (account default)'; bidding Maximize conversions (engine). Asset group name = campaign name (engine).",
    "PM2 Text like the Search campaign: 12-15 headlines (≤30) in the team order (H1 developer + project, typology, price, location, USPs, offer, call to action), 5 long headlines (≤90), 5 descriptions (≤90, the first ≤60) like D1-D4 (developer + project + typology + price + location; amenities; location; offer / call to action). Facts only from the brief and research.pageFacts.",
    "PM3 Assets like Search: 4-6 sitelinks to the landing page (#sections allowed), 10-12 callouts, a structured snippet, price and promotion only from real prices / offers, call and WhatsApp when the brief has them; negatives = the team list (engine).",
    "PM4 Search themes = the Search keywords (up to 50): project name forms, builder + project, project + location / typology / price / floor plan, typology + area. Audience signal like Discovery: audienceSearchTerms 15-30 and real audienceUrls (engine builds the custom segment by the audience type).",
    "PM5 Images (engine): the creative engine's creatives (project name, configuration, price, location) first in landscape 1.91:1, square 1:1 and portrait 4:5, then the project's photos; logo square. Locations like Search (team lists, PIN radius); ₹200 a day unless the brief says otherwise.",
  ],
  research: { googleKeywords: true, googleGeo: true },
  validation: {
    textLimits: [
      { path: "headlines[]", max: 30 },
      { path: "longHeadlines[]", max: 90 },
      { path: "descriptions[]", max: 90 },
      { path: "sitelinks[].linkText", max: 25 }, { path: "sitelinks[].description1", max: 35 }, { path: "sitelinks[].description2", max: 35 },
      { path: "callouts[]", max: 25 }, { path: "structuredSnippet.values[]", max: 25 }, { path: "searchThemes[]", max: 80 },
    ],
    counts: [
      { path: "headlines", min: 12, max: 15 }, { path: "longHeadlines", min: 5, max: 5 }, { path: "descriptions", min: 5, max: 5 },
      { path: "sitelinks", min: 4 }, { path: "callouts", min: 4, max: 12 }, { path: "searchThemes", min: 5 },
    ],
    oneAtMost: [{ path: "descriptions", max: 60 }],
    bannedPhrases: ["click here", "guaranteed results", "best in the world"],
    urlPaths: ["sitelinks[].finalUrl"],
  },
  buildSteps: [
    ...googleImageUploads.slice(0, 2),
    {
      id: "upload_portrait", title: "Upload portrait 4:5 images", tool: "google_upload_asset", forEach: "brief.portraitImageUrls", when: "brief.portraitImageUrls", optional: true,
      args: { customerId: G, imageUrl: "{{item}}", assetName: "{{spec.campaignName}} portrait {{$index}}", type: "IMAGE" },
      save: { key: "portraitAssets", from: "asset_resource_name" },
    },
    googleImageUploads[2],
    {
      id: "campaign", title: "Create Performance Max campaign + asset group", tool: "google_create_pmax_campaign",
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudgetMicros: "{{derived.dailyBudgetMicros}}",
        finalUrl: "{{brief.landingPageUrl}}", headlines: "{{spec.headlines}}", longHeadlines: "{{spec.longHeadlines}}",
        descriptions: "{{spec.descriptions}}", businessName: "{{derived.businessName25}}",
        landscapeImageAssets: "{{entities.landscapeAssets}}", squareImageAssets: "{{entities.squareAssets}}", portraitImageAssets: "{{entities.portraitAssets}}",
        logoAssets: ["{{entities.logoAsset}}"], assetGroupName: "{{spec.campaignName}}", leadFormGoal: "{{defaults.pmax.leadFormGoal}}",
      },
      save: { key: "campaignId", from: "campaign_id" },
      alsoSave: [{ key: "assetGroupId", from: "asset_group_id" }],
    },
    { ...googleCampaignLocations, when: "spec.locationIds" },
    ...googleSearch.buildSteps.filter((st) => st.id === "location_exclusions"),
    targetingStep,
    {
      id: "search_themes", title: "Add search themes (keywords)", tool: "google_add_pmax_search_themes", when: "spec.searchThemes", optional: true,
      args: { customerId: G, campaignId: "{{entities.campaignId}}", themes: "{{spec.searchThemes}}" },
    },
    {
      id: "audience", title: "Add the audience signal (as Discovery)", tool: "google_create_demandgen_audience", when: "spec.audienceName", optional: true,
      args: {
        customerId: G, assetGroupId: "{{entities.assetGroupId}}", audienceName: "{{spec.audienceName}}",
        searchTerms: "{{spec.audienceSearchTerms}}", urls: "{{spec.audienceUrls}}", apps: "{{spec.audienceApps}}", inMarket: "{{spec.audienceInMarket}}",
      },
      save: { key: "audience", from: "audience_resource_name" },
    },
    ...googleSearch.buildSteps.filter((st) => ["sitelinks", "callouts", "snippets", "price", "promotion", "call", "whatsapp", "negatives"].includes(st.id)),
  ],
  goLiveSteps: googleEnable,
};

// Team doc "Creating Youtube Campaign" (26 Dec 2026): a YouTube Video views campaign (goal Video views, Target CPV,
// in-stream + in-feed + Shorts, video partners off, related videos, ad group named as the campaign, audience + custom
// segment, keywords, topics, placements, CPV bid). Google lets no software create Video campaigns (API and Ads
// scripts: "Video campaigns cannot be created"), so the panel builds the closest one it can, a Demand Gen video
// campaign shown only on YouTube (PAUSED), and writes the step-by-step sheet for the Video views campaign itself.
const googleVideo: PlaybookDefinition = {
  description: "YouTube campaign (team docs): Demand Gen video campaign on YouTube only, on the chosen format (in-stream, in-feed and / or Shorts) → logo → ad group named as the campaign → audience (custom segment) → video ad (\"Contact us\") → the setup sheet for the team's YouTube campaign (1 Skippable reservation; 2 In-feed; 3 Shorts, picked by the campaign's number as Demand Gen's audience types; else the combined Video views campaign), which only Google Ads itself can create.",
  status: "stable",
  specKind: "google_demandgen",
  requiredBriefFields: ["adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations"],
  defaults: {
    // Same team process as Demand Gen (names, audience types 1-3, project radius, PIN radius), but: views, not leads.
    process: { ...dgDefaults.process, targetCpa: undefined, biddingStrategy: "MAXIMIZE_CLICKS",
      // Owner (30 Dec 2026): a numbered YouTube campaign follows its number, as Demand Gen's audience types: YouTube 1, 4, 7 = 1 Skippable;
      // 2, 5, 8 = 2 In-feed; 3, 6, 9 = 3 Shorts. A type the user names wins; neither = the combined Video views campaign (₹0.40 a view, ₹500 a day).
      youtubeFormat: "views", youtubeFormatCycle: ["skippable", "infeed", "shorts"] },
    targeting: TEAM_TARGETING,
    demandGen: {
      ...dgDefaults.demandGen,
      // The ad is always a video ad: the engine makes the videos when no YouTube link is given.
      adFormat: "video",
      // Clicks bidding: no lead-form goal or view-through setting.
      leadFormGoal: false,
      viewThrough: false,
      // Doc step 3: skippable in-stream, in-feed and Shorts; step 5: no Display / video partners.
      channels: { youtubeInFeed: true, youtubeInStream: true, youtubeShorts: true, discover: false, gmail: false, maps: false, display: false },
    },
    // The team's YouTube campaigns (Google Ads screens only; Google lets no software create them): what each sheet tells
    // the team to choose. brief.youtubeFormat picks one (process.youtubeFormat when none is given). channels = where the
    // Demand Gen stand-in built by the panel shows. Values from the team docs; changeable in Team settings.
    videoTypes: {
      // Team doc "Creating Youtube Campaign" (26 Dec 2026), steps and order from the final doc "Youtube Ads final" (30 Dec 2026):
      // Auction → Video views, Campaign total with "Ends in 2 weeks", 2 related videos from the ad video's own channel,
      // audience and its custom search terms named as the campaign, display paths contact-us / enquire-now.
      views: {
        label: "Video views (combined: skippable in-stream + in-feed + Shorts), the default",
        goal: "YouTube reach, views, and engagements → Continue",
        adFormats: ["Skippable in-stream ads", "In-feed ads", "Shorts ads"],
        languages: "All languages",
        bidStrategy: "Target CPV",
        targetCpv: 0.4,
        // Owner (30 Dec 2026): the default campaign at ₹0.40 per view and ₹500 a day. Final doc: a Campaign total that
        // ends in 2 weeks, so the total is the day budget × 14 unless the brief gives a total.
        dailyBudget: 500,
        budgetType: "total",
        durationDays: 14,
        buy: "Auction",
        relatedFromChannel: true, relatedVideoCount: 2,
        displayPaths: ["contact-us", "enquire-now"],
        networks: "YouTube only: Google TV off, Video partners on the Google Display Network off",
        keepSame: "Frequency capping: none; Ad schedule: all day; Third-party measurement: none",
        relatedVideos: true, keywords: true, placements: true,
        topics: ["Real Estate", "Real Estate Listings", "Residential Sales", "Property Development", "Home Financing"],
        audienceGroups: [
          "Real estate buyers: in-market Residential Properties (For Sale)",
          "Luxury buyers: premium-property interests",
          "Property investors: property investment interests",
          "Custom segment: people searching the project and property terms (made by the panel, below)",
          "Remarketing: previous website visitors (if the account has the list)",
          "YouTube audience: previous video viewers and channel engagers (if the channel is linked)",
        ],
        channels: { youtubeInFeed: true, youtubeInStream: true, youtubeShorts: true, discover: false, gmail: false, maps: false, display: false },
      },
      // Team doc "Youtube 1 skippable ads" (30 Dec 2026).
      skippable: {
        label: "YouTube 1: Skippable in-stream (Reservation, fixed CPM)",
        goal: "YouTube reach, views, and engagements",
        buy: "Reservation (a fixed number of impressions at a fixed CPM)",
        reachWay: "Standard reach",
        adFormats: ["Skippable in-stream ads"],
        campaignGroup: "Video campaign group → Create campaign group → name it as the campaign → Reach and frequency: on → Set a campaign group frequency target → Weekly 3",
        languages: "All languages",
        bidStrategy: "Fixed CPM (Google's quote for this reservation; nothing to type)",
        budgetType: "total",
        networks: "YouTube, Google TV and Video partners on the Google Display Network: all ticked",
        demographics: "Parental status and Household income: everything ticked except Unknown (age and gender: the team's, above)",
        topicsByKind: {
          residential: ["Real Estate", "Real Estate Listings", "Residential Sales", "New Homes & Custom Homes", "Home Financing"],
          commercial: ["Real Estate", "Real Estate Listings", "Commercial Properties", "Property Development", "Commercial Lending"],
          plots: ["Real Estate", "Real Estate Listings", "Lots & Land", "Property Development", "Home Financing"],
        },
        inMarketByKind: {
          residential: ["Residential Properties (For Sale)"],
          commercial: ["Commercial Properties (For Sale)"],
          // Team screenshot 30 Dec 2026: Google Ads → Interests & detailed demographics → "plots for sale" → Residential Plots (In-market: other).
          plots: ["Residential Plots"],
        },
        reservationTerms: true,
        channels: { youtubeInFeed: false, youtubeInStream: true, youtubeShorts: false, discover: false, gmail: false, maps: false, display: false },
      },
      // Team doc "Youtube 2 In-feed" (30 Dec 2026).
      infeed: {
        label: "YouTube 2: In-feed only (Video views, target CPV)",
        goal: "YouTube reach, views, and engagements → buy: Auction → goal Video views → campaign type Video",
        adFormats: ["In-feed ads"],
        campaignGroup: "Video campaign group → Select group → + New video campaign group → name it as the campaign → Reach and frequency: on → Increase campaign group reach",
        languages: "All languages",
        bidStrategy: "Target CPV",
        targetCpv: 5,
        budgetType: "total",
        totalBudget: 500,
        networks: "Keep as Google shows (YouTube, Video partners on the Google Display Network)",
        relatedVideos: true, discoveryAudience: true,
        channels: { youtubeInFeed: true, youtubeInStream: false, youtubeShorts: false, discover: false, gmail: false, maps: false, display: false },
      },
      // Team doc "Youtube 3 Shorts" (30 Dec 2026): as In-feed, Shorts only, plus the project's keywords.
      shorts: {
        label: "YouTube 3: Shorts only (Video views, target CPV)",
        goal: "YouTube reach, views, and engagements → buy: Auction → goal Video views → campaign type Video",
        adFormats: ["Shorts ads"],
        campaignGroup: "Video campaign group → Select group → + New video campaign group → name it as the campaign → Reach and frequency: on → Increase campaign group reach",
        languages: "All languages",
        bidStrategy: "Target CPV",
        targetCpv: 5,
        budgetType: "total",
        totalBudget: 500,
        networks: "Keep as Google shows (YouTube, Video partners on the Google Display Network)",
        relatedVideos: true, discoveryAudience: true, keywords: true,
        channels: { youtubeInFeed: false, youtubeInStream: false, youtubeShorts: true, discover: false, gmail: false, maps: false, display: false },
      },
    },
  },
  rules: [
    ...googleDemandGen.rules.filter((r) => !/^DG2 |^DG3 |^DG8 |^DG6 /.test(r)),
    "YT1 YouTube campaign (team doc 26 Dec 2026): Google does not let the API or scripts create Video (Video views, Target CPV) campaigns. The panel builds a Demand Gen video campaign shown only on YouTube (skippable in-stream, in-feed, Shorts; no Discover, Gmail, Maps, Display), PAUSED, with Maximize clicks, and writes the step-by-step sheet for the Video views campaign (goal, formats, locations, budget, Target CPV, networks, related videos, ad group name = campaign name, audience, keywords, topics, placements, CPV bid) for the team to create in Google Ads.",
    "YT2 Ad group name = campaign name (engine). The ad is a video ad from the YouTube links (brief.youtubeVideoUrls); without them the engine makes the videos and the build asks for their YouTube links. Locations on the campaign with Presence (engine).",
    "YT4 The team's three YouTube campaigns (team docs 30 Dec 2026), picked by brief.youtubeFormat, else by the campaign's number as Demand Gen's audience types (YouTube 1, 4, 7 = 1; 2, 5, 8 = 2; 3, 6, 9 = 3): 1 skippable = Skippable in-stream only, bought by Reservation (fixed CPM, Standard reach), campaign group frequency target 3 a week, YouTube + Google TV + video partners, demographics without Unknown, 4-5 topics and the in-market segment by project kind; 2 infeed = In-feed only, Video views, campaign group 'Increase reach', campaign total ₹500 with an end date, related videos, the Discovery audience, target CPV ₹5; 3 shorts = as 2 with Shorts only and the project's keywords. Campaign group and ad group named as the campaign. None of these can be made by software: the sheet lists the steps; the Demand Gen stand-in shows on the same YouTube format only. No type and no number = the combined Video views campaign (YT1) at target CPV ₹0.40 and ₹500 a day (owner, 30 Dec 2026).",
    "YT6 Final team doc \"Youtube Ads final\" (30 Dec 2026), for the Video views sheet and the panel's build: buy Auction → goal Video views; all three ad formats; locations added in bulk; All languages; Target CPV; Campaign total budget that ends in 2 weeks (the panel's campaign gets the same end date, counted from the build day; the total = day budget × 14 unless the brief gives one); 2 related videos from the ad video's own YouTube channel (read by the panel); age 35-54, Female + Male, devices, OS and models as TGT1; ad group, audience and its custom search terms all named as the campaign; keywords; video; display paths contact-us / enquire-now; long headline, description, business name; logo and sitelinks. Everything stays PAUSED.",
    "YT3 Keywords, placements and the custom segment come from audienceSearchTerms (the project's names, nearby competing projects, typology + area) and audienceUrls (the project's own pages and portal pages); only real URLs from research.",
  ],
  research: googleDemandGen.research,
  validation: { ...googleDemandGen.validation, counts: googleDemandGen.validation.counts.filter((c) => c.path !== "sitelinks") },
  buildSteps: [
    ...googleDemandGen.buildSteps.filter((st) => st.id === "campaign").map((st) => ({
      ...st, args: { ...st.args, durationDays: "{{defaults.videoTypes[spec.youtubeFormat].durationDays}}" },
    })),
    ...googleDemandGen.buildSteps.filter((st) => ["locations", "project_radius"].includes(st.id)),
    ...googleImageUploads.filter((st) => st.id === "upload_logo"),
    ...googleDemandGen.buildSteps.filter((st) => st.id === "ad_group").map((st) => ({
      ...st, title: "Create ad group (YouTube only), named as the campaign", args: { ...st.args, adGroupName: "{{spec.campaignName}}", channels: "{{defaults.videoTypes[spec.youtubeFormat].channels}}" },
    })),
    targetingStep,
    ...googleDemandGen.buildSteps.filter((st) => st.id === "audience").map((st) => ({
      // Final doc: the audience (custom search terms) is named as the campaign.
      ...st, when: "spec.campaignName", args: { ...st.args, audienceName: "{{spec.campaignName}}", ageMin: "{{defaults.targeting.ageMin}}", ageMax: "{{defaults.targeting.ageMax}}", includeUnknownAge: "{{defaults.targeting.includeUnknownAge}}",
        genders: "{{defaults.targeting.genders}}", includeUnknownGender: "{{defaults.targeting.includeUnknownGender}}" },
    })),
    ...googleDemandGen.buildSteps.filter((st) => st.id === "video_ad").map((st) => ({
      ...st, args: { ...st.args, displayPaths: "{{defaults.videoTypes[spec.youtubeFormat].displayPaths}}" },
    })),
    ...googleDemandGen.buildSteps.filter((st) => st.id === "sitelinks"),
    {
      id: "video_views_plan", title: "Write the YouTube campaign sheet (for Google Ads)", tool: "google_video_views_plan", optional: true,
      args: {
        customerId: G, campaignName: "{{spec.campaignName}}", dailyBudget: "{{brief.dailyBudget}}", currency: "{{brief.currency}}",
        locations: "{{brief.locations}}", locationIds: "{{spec.locationIds}}", projectRadiusKm: "{{spec.projectRadiusKm}}", 
        finalUrl: "{{brief.landingPageUrl}}", youtubeVideos: "{{brief.youtubeVideoUrls}}",
        relatedVideoSearches: ["{{brief.projectName}} {{brief.builderName}}", "{{brief.projectName}} {{brief.sublocation}}", "{{brief.sublocation}} property"],
        audienceName: "{{spec.campaignName}}", keywords: "{{spec.audienceSearchTerms}}", placements: "{{spec.audienceUrls}}",
        displayPaths: "{{defaults.videoTypes[spec.youtubeFormat].displayPaths}}", longHeadlines: "{{spec.descriptions}}", descriptions: "{{spec.descriptions}}",
        businessName: "{{derived.projectName25}}", sitelinks: "{{spec.sitelinks}}",
        keywordFallback: ["{{brief.projectName}}", "{{brief.builderName}} {{brief.projectName}}", "{{brief.projectName}} {{brief.sublocation}}", "{{brief.typology}} in {{brief.sublocation}}"],
        format: "{{spec.youtubeFormat}}", type: "{{defaults.videoTypes[spec.youtubeFormat]}}", projectKind: "{{spec.projectKind}}",
        totalBudget: "{{brief.totalBudget}}", startDate: "{{brief.startDate}}", endDate: "{{brief.endDate}}",
        audienceInMarket: "{{spec.audienceInMarket}}", audienceApps: "{{spec.audienceApps}}", audienceType: "{{defaults.process.audienceTypes[spec.audienceType].label}}",
        callToActionText: "{{defaults.demandGen.adCta}}", targeting: "{{defaults.targeting}}",
      },
      save: { key: "videoViewsPlan", from: "plan" },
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
