import { callTool } from "../toolBridge.js";
import type { Brief, PlaybookDefinition } from "../types.js";
import type { Strategy } from "./strategist.js";

/**
 * Researcher: no LLM. Pulls real data from the ad platforms so later agents can only
 * choose from verified options (geo IDs, keyword ideas with volumes, Meta interest IDs).
 */

export interface Research {
  geoTargets: { criteria_id: number; name: string; canonical_name?: string; country_code?: string; target_type?: string }[];
  keywordIdeas: { keyword: string; avgMonthlySearches: number; competition: string; suggestedBidMicros: number }[];
  metaInterests: { id: string; name: string; audienceSize?: number; path?: string }[];
  /** Meta location keys for the brief's places (cities / regions / countries). Optional: older runs lack it. */
  metaLocations?: { key: string; name: string; type: string; region?: string; countryCode?: string }[];
  warnings: string[];
  /** Account conversion data (B1/B2/B5), filled by the pipeline after research. */
  tracking?: import("../accountChecks.js").TrackingHealth;
}

export async function runResearch(userId: string, brief: Brief, strategy: Strategy, def: PlaybookDefinition,
  log: (msg: string, data?: unknown) => Promise<void>): Promise<Research> {
  const out: Research = { geoTargets: [], keywordIdeas: [], metaInterests: [], metaLocations: [], warnings: [] };
  const ctx = { userId, allowGoLive: false };

  if (def.research.googleGeo || def.research.googleKeywords) {
    const geo = await callTool(ctx, "google_list_geo_targets", { locationNames: brief.locations });
    await log("google_list_geo_targets", { ok: geo.ok, result: geo.json ?? geo.text });
    if (geo.ok && geo.json) {
      out.geoTargets = ((geo.json as { geo_targets?: Research["geoTargets"] }).geo_targets ?? [])
        .filter((g) => g.criteria_id)
        .map((g) => ({ ...g, criteria_id: Number(g.criteria_id) }));
    }
    if (out.geoTargets.length === 0) out.warnings.push(`No Google geo targets found for: ${brief.locations.join(", ")}`);
  }

  if (def.research.googleKeywords) {
    const kw = await callTool(ctx, "google_keyword_suggestions", {
      customerId: brief.adAccountId,
      seedKeywords: strategy.seedKeywords.slice(0, 10),
      seedUrl: brief.landingPageUrl,
      geoTargetIds: out.geoTargets.slice(0, 5).map((g) => g.criteria_id),
    });
    await log("google_keyword_suggestions", { ok: kw.ok, count: Array.isArray(kw.json) ? kw.json.length : 0 });
    if (kw.ok && Array.isArray(kw.json)) out.keywordIdeas = kw.json as Research["keywordIdeas"];
    else out.warnings.push(`Keyword Planner unavailable: ${kw.text.slice(0, 200)}`);
  }

  if (def.research.metaInterests && brief.adAccountId) {
    for (const q of strategy.interestQueries.slice(0, 6)) {
      const r = await callTool(ctx, "meta_search_targeting", { query: q, type: "interests", accountId: brief.adAccountId });
      if (r.ok && r.json) {
        const results = ((r.json as { results?: Research["metaInterests"] }).results ?? []).slice(0, 8);
        for (const i of results) if (i.id && !out.metaInterests.some((x) => x.id === i.id)) out.metaInterests.push(i);
      }
    }
    await log("meta_search_targeting", { queries: strategy.interestQueries, found: out.metaInterests.length });
  }

  // R1: target the brief's cities, not the whole country. Keys come only from Meta's location search.
  if (def.research.metaGeo && brief.adAccountId) {
    const missing: string[] = [];
    for (const place of brief.locations.slice(0, 15)) {
      const r = await callTool(ctx, "meta_search_targeting", { query: place, type: "locations", accountId: brief.adAccountId });
      const results = (r.ok && r.json ? ((r.json as { results?: NonNullable<Research["metaLocations"]> }).results ?? []) : []).slice(0, 4);
      if (!results.length) missing.push(place);
      for (const l of results) if (l.key && !out.metaLocations!.some((x) => x.key === l.key)) out.metaLocations!.push(l);
    }
    if (missing.length) out.warnings.push(`No Meta location found for: ${missing.join(", ")}`);
    await log("meta_search_targeting (locations)", { places: brief.locations, found: out.metaLocations!.length });
  }

  return out;
}
