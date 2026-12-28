import { z } from "zod";

/**
 * Campaign specs: the ONLY thing the Copywriter/Composer agent produces.
 * Budgets, account IDs, URLs from the brief and all created IDs are filled by code,
 * never by the model. Structural limits live here; trainer-tunable limits live in playbooks.
 */

const matchType = z.enum(["BROAD", "PHRASE", "EXACT"]);
const countryCode = z.string().regex(/^[A-Z]{2}$/, "must be a 2-letter ISO country code, e.g. IN");
/** A Meta city/region picked from research.metaLocations (key + the country it is in, for housing rules). */
const metaPlace = z.object({ key: z.string().min(1), name: z.string(), countryCode: countryCode, radiusKm: z.number().min(1).max(80).optional() });
const hasPlace = (g: { countries?: unknown[]; cities?: unknown[]; regions?: unknown[] }) => !!(g.countries?.length || g.cities?.length || g.regions?.length);
const PLACE_MSG = "target countries, or cities/regions from research.metaLocations";

// Search-style assets (sitelinks, callouts, snippet, negatives, price, promotion): Search and Performance Max (team doc).
const searchAssets = {
  sitelinks: z.array(z.object({
    linkText: z.string(), finalUrl: z.string().url(),
    description1: z.string().optional(), description2: z.string().optional(),
  })).max(8).default([]),
  callouts: z.array(z.string()).max(12).default([]),
  structuredSnippet: z.object({ header: z.string(), values: z.array(z.string()).min(3).max(10) }).optional(),
  negativeKeywords: z.array(z.string()).max(1500).default([]),
  excludedLocationIds: z.array(z.number().int()).optional(), // set by the engine from the team location plan
  // Price asset items, prices copied exactly from the landing page / official site / brief; code checks and converts them.
  priceItems: z.array(z.object({ header: z.string().max(25), description: z.string().max(25), priceText: z.string().max(30) })).max(8).optional(),
  // Promotion asset: only with a real ₹ or % discount written in the sources (Google refuses one without an amount).
  promotion: z.object({
    target: z.string().max(20), offerText: z.string().max(160),
    moneyOffText: z.string().max(30).optional(), percentOff: z.number().positive().max(100).optional(),
    promoCode: z.string().max(15).optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).optional(),
};

export const SPEC_SCHEMAS = {
  google_search: z.object({
    campaignName: z.string().min(3).max(120),
    biddingStrategy: z.enum(["MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "TARGET_CPA", "MANUAL_CPC"]),
    targetCpaMicros: z.number().int().positive().optional(),
    locationIds: z.array(z.number().int()).min(1),
    adGroups: z.array(z.object({
      name: z.string().min(2).max(100),
      cpcBidMicros: z.number().int().positive(),
      // Trainer doc 19 Dec 2026: no fixed cap on ad groups or keywords (Google's own limits are far higher).
      keywords: z.array(z.object({ text: z.string().min(1).max(80), matchType })).min(1).max(150),
      rsa: z.object({
        headlines: z.array(z.string()).min(3).max(15),
        descriptions: z.array(z.string()).min(2).max(4),
        path1: z.string().max(15).optional(),
        path2: z.string().max(15).optional(),
        headlinePins: z.array(z.union([z.number().int().min(1).max(3), z.null()])).optional(), // set by the engine
      }),
    })).min(1).max(60),
    ...searchAssets,
  }),

  google_pmax: z.object({
    campaignName: z.string().min(3).max(120),
    locationIds: z.array(z.number().int()).default([]),   // the team location plan / PIN radius may set the places
    headlines: z.array(z.string()).min(3).max(15),
    longHeadlines: z.array(z.string()).min(1).max(5),
    descriptions: z.array(z.string()).min(2).max(5),
    searchThemes: z.array(z.string().max(80)).max(50).default([]),
    // Team doc "Performance campaign" (28 Dec 2026): Search's assets and negatives + Discovery's audience.
    ...searchAssets,
    audienceSearchTerms: z.array(z.string().min(2).max(80)).max(50).default([]),
    audienceUrls: z.array(z.string().min(4).max(200)).max(20).default([]),
  }),

  google_display: z.object({
    campaignName: z.string().min(3).max(120),
    biddingStrategy: z.enum(["MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "MANUAL_CPM"]),
    locationIds: z.array(z.number().int()).min(1),
    adGroupName: z.string().min(2).max(100),
    cpcBidMicros: z.number().int().positive(),
    headlines: z.array(z.string()).min(1).max(5),
    longHeadline: z.string(),
    descriptions: z.array(z.string()).min(1).max(5),
  }),

  google_demandgen: z.object({
    campaignName: z.string().min(3).max(120),
    biddingStrategy: z.enum(["MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "TARGET_CPA"]),
    targetCpaMicros: z.number().int().positive().optional(),
    locationIds: z.array(z.number().int()).default([]),   // may be empty when PIN / project radius targeting covers the area
    adGroupName: z.string().min(2).max(100),
    adName: z.string().min(2).max(100),
    headlines: z.array(z.string()).min(1).max(5),
    descriptions: z.array(z.string()).min(1).max(5),
    callToActionText: z.string().max(10).optional(),
    // Team (22 Dec 2026): campaign sitelinks and an audience (custom segment) on every Demand Gen campaign.
    sitelinks: z.array(z.object({ linkText: z.string().max(25), finalUrl: z.string().url(), description1: z.string().max(35).optional(), description2: z.string().max(35).optional() })).max(8).default([]),
    audienceSearchTerms: z.array(z.string().min(2).max(80)).max(50).default([]),
    audienceUrls: z.array(z.string().min(4).max(200)).max(20).default([]),
  }),

  google_video: z.object({
    campaignName: z.string().min(3).max(120),
    biddingStrategy: z.enum(["MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "TARGET_CPA"]),
    targetCpaMicros: z.number().int().positive().optional(),
    locationIds: z.array(z.number().int()).min(1),
    adGroupName: z.string().min(2).max(100),
    adName: z.string().min(2).max(100),
    headlines: z.array(z.string()).min(1).max(5),
    longHeadlines: z.array(z.string()).min(1).max(5),
    descriptions: z.array(z.string()).min(1).max(5),
  }),

  google_shopping: z.object({
    campaignName: z.string().min(3).max(120),
    countryOfSale: countryCode,
    bidStrategy: z.enum(["TARGET_ROAS", "MAXIMIZE_CONVERSION_VALUE", "MANUAL_CPC"]),
  }),

  google_app: z.object({
    campaignName: z.string().min(3).max(120),
    adTexts: z.array(z.string()).min(1).max(4),
  }),

  meta_standard: z.object({
    campaignName: z.string().min(3).max(120),
    adSets: z.array(z.object({
      name: z.string().min(2).max(100),
      targeting: z.object({
        countries: z.array(countryCode).min(1).optional(),
        cities: z.array(metaPlace).max(250).optional(),
        regions: z.array(metaPlace).max(50).optional(),
        ageMin: z.number().int().min(13).max(65),
        ageMax: z.number().int().min(18).max(65),
        genders: z.array(z.union([z.literal(1), z.literal(2)])).optional(),
        interests: z.array(z.object({ id: z.string(), name: z.string() })).max(25).optional(),
      }).refine(hasPlace, PLACE_MSG),
    })).min(1).max(5),
    ads: z.array(z.object({
      name: z.string().min(2).max(100),
      adSetIndex: z.number().int().min(0),
      imageIndex: z.number().int().min(0),
      headline: z.string(),
      primaryText: z.string(),
      description: z.string().optional(),
      callToAction: z.enum(["LEARN_MORE", "SIGN_UP", "GET_QUOTE", "CONTACT_US", "DOWNLOAD"]),
    })).min(1).max(20),
  }),

  meta_leads: z.object({
    campaignName: z.string().min(3).max(120),
    adSetName: z.string().min(2).max(100),
    adName: z.string().min(2).max(100),
    adTitle: z.string(),
    adBody: z.string(),
    countries: z.array(countryCode).min(1).optional(),
    cities: z.array(metaPlace).max(250).optional(),
    regions: z.array(metaPlace).max(50).optional(),
    ageMin: z.number().int().min(18).max(65),
    ageMax: z.number().int().min(18).max(65),
  }).refine(hasPlace, PLACE_MSG),
} as const;

export type SpecKind = keyof typeof SPEC_SCHEMAS;

export function isSpecKind(k: string): k is SpecKind {
  return k in SPEC_SCHEMAS;
}

/** Plain-language description of each spec shape for the composer prompt. */
export const SPEC_GUIDE: Record<SpecKind, string> = {
  google_search: `{
  "campaignName": string,
  "biddingStrategy": "MAXIMIZE_CLICKS" | "MAXIMIZE_CONVERSIONS" | "TARGET_CPA" | "MANUAL_CPC",
  "targetCpaMicros"?: integer (only with TARGET_CPA),
  "locationIds": integer[]  // ONLY criteria_id values from research.geoTargets
  "adGroups": [{ "name", "cpcBidMicros": integer, "keywords": [{ "text", "matchType": "BROAD"|"PHRASE"|"EXACT" }],   // one theme each, as many as the themes need
                 "rsa": { "headlines": string[] (12-15, in the team order H1..H12 then theme headlines), "descriptions": string[] (4, order D1..D4), "path1"?, "path2"? } }],
  "sitelinks": [{ "linkText", "finalUrl", "description1"?, "description2"? }],
  "callouts": string[],
  "structuredSnippet"?: { "header": one of "Amenities","Brands","Courses","Degree programs","Destinations","Featured hotels","Insurance coverage","Models","Neighborhoods","Service catalog","Shows","Styles","Types", "values": string[] },
  "negativeKeywords": string[],
  "priceItems"?: [{ "header" (≤25, e.g. "3 BHK Apartment"), "description" (≤25, e.g. "2,150 sq.ft"), "priceText" (the price EXACTLY as written in research.pageFacts or the brief, e.g. "₹4 Cr*") }]   // 3-8 items, one per typology / size; only real prices
  "promotion"?: { "target" (≤20, e.g. "Cocoa 3 BHK"), "offerText" (the offer as the source words it), "moneyOffText"? (e.g. "₹2 Lakh" exactly as written) | "percentOff"? (number), "promoCode"?, "endDate"? (YYYY-MM-DD) }   // only when the sources state a ₹ or % discount
}`,
  google_pmax: `{
  "campaignName", "locationIds": integer[] (from research.geoTargets only),
  "headlines": string[] (12-15, ≤30, like the Search campaign: H1 developer + project, typology, price, location, USPs, offer, call to action),
  "longHeadlines": string[] (5, ≤90), "descriptions": string[] (5, ≤90, the first ≤60; like Search D1-D4: developer + project + typology + price + location, amenities, location, offer / call to action),
  "searchThemes": string[] (up to 50, ≤80 each: the Search keywords — project name forms, builder + project, project + location / typology / price / floor plan, "<typology> in <area>"),
  "sitelinks": [{ "linkText" (≤25), "finalUrl" (the landing page, may end in #section), "description1"? (≤35), "description2"? (≤35) }] (4-6, as Search),
  "callouts": string[] (10-12, ≤25), "structuredSnippet"?: { "header": "Amenities"|"Neighborhoods"|"Types"|…, "values": string[] (≤25 each) },
  "negativeKeywords": string[],
  "priceItems"?: [{ "header" (≤25), "description" (≤25), "priceText" (EXACTLY as in research.pageFacts or the brief) }], "promotion"?: { … as Search, only a real ₹ / % offer },
  "audienceSearchTerms": string[] (15-30, as Discovery: this project's name forms, nearby competing projects, "<typology> in <area>"), "audienceUrls"?: string[] (real URLs from research only)
}`,
  google_display: `{ "campaignName", "biddingStrategy": "MAXIMIZE_CLICKS"|"MAXIMIZE_CONVERSIONS"|"MANUAL_CPM", "locationIds": integer[] (from research.geoTargets only), "adGroupName", "cpcBidMicros": integer, "headlines": string[] (1-5, ≤30), "longHeadline": string (≤90), "descriptions": string[] (1-5, ≤90) }`,
  google_demandgen: `{ "campaignName", "biddingStrategy": "MAXIMIZE_CLICKS"|"MAXIMIZE_CONVERSIONS"|"TARGET_CPA", "targetCpaMicros"?, "locationIds": integer[] (from research.geoTargets only), "adGroupName", "adName", "headlines": string[] (1-5, ≤40, at least one ≤30), "descriptions": string[] (1-5, ≤90), "sitelinks": [{ "linkText" (≤25), "finalUrl" (the landing page, may end in #section), "description1"? (≤35), "description2"? (≤35) }] (4-6), "audienceSearchTerms": string[] (15-30 things the right buyers search on Google: this project's name forms, nearby competing projects, typology + area, e.g. "3 bhk flats in sector 86 gurgaon"), "audienceUrls"?: string[] (property portal / competitor project pages they browse, only real URLs from research) }`,
  google_video: `{ "campaignName", "biddingStrategy": "MAXIMIZE_CLICKS"|"MAXIMIZE_CONVERSIONS"|"TARGET_CPA", "targetCpaMicros"?, "locationIds": integer[] (from research.geoTargets only), "adGroupName", "adName", "headlines": string[] (1-5, ≤40), "longHeadlines": string[] (1-5, ≤90), "descriptions": string[] (1-5, ≤90) }`,
  google_shopping: `{ "campaignName", "countryOfSale": "IN"|"US"|..., "bidStrategy": "TARGET_ROAS"|"MAXIMIZE_CONVERSION_VALUE"|"MANUAL_CPC" }`,
  google_app: `{ "campaignName", "adTexts": string[] (1-4) }`,
  meta_standard: `{
  "campaignName",
  "adSets": [{ "name", "targeting": {
      "cities"?: [{ "key", "name", "countryCode", "radiusKm"? }], "regions"?: [{ "key", "name", "countryCode" }] // ONLY items from research.metaLocations; use these whenever the brief names cities or states
      "countries"?: ["IN"] // only when the brief targets a whole country
      "ageMin", "ageMax", "genders"?: [1|2], "interests"?: [{ "id", "name" }] // ONLY items from research.metaInterests } }],
  "ads": [{ "name", "adSetIndex": index into adSets, "imageIndex": index into brief.imageUrls, "headline", "primaryText", "description"?, "callToAction": "LEARN_MORE"|"SIGN_UP"|"GET_QUOTE"|"CONTACT_US"|"DOWNLOAD" }]
}`,
  meta_leads: `{ "campaignName", "adSetName", "adName", "adTitle", "adBody",
  "cities"?: [{ "key", "name", "countryCode", "radiusKm"? }], "regions"?: [{ "key", "name", "countryCode" }] // ONLY from research.metaLocations; use whenever the brief names cities or states
  "countries"?: ["IN"] // only when the brief targets a whole country
  "ageMin", "ageMax" }`,
};
