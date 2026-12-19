import { fetchPublicPage } from "../../lib/safeFetch.js";
import { callTool } from "../toolBridge.js";
import type { Brief, PlaybookDefinition } from "../types.js";
import type { Strategy } from "./strategist.js";
import { locationPlan, marketOf } from "../playbooks/presets.js";

/**
 * Researcher: no LLM. Pulls real data from the ad platforms so later agents can only
 * choose from verified options (geo IDs, keyword ideas with volumes, Meta interest IDs).
 */

export interface Research {
  /** Team location presets resolved to Google IDs (agents/process.ts forces them into the spec). */
  locationPlan?: { include: { name: string; id: number }[]; exclude: { name: string; id: number }[]; unresolved: string[]; presets: string[]; market: string };
  geoTargets: { criteria_id: number; name: string; canonical_name?: string; country_code?: string; target_type?: string }[];
  keywordIdeas: { keyword: string; avgMonthlySearches: number; competition: string; suggestedBidMicros: number }[];
  metaInterests: { id: string; name: string; audienceSize?: number; path?: string }[];
  /** Meta location keys for the brief's places (cities / regions / countries). Optional: older runs lack it. */
  metaLocations?: { key: string; name: string; type: string; region?: string; countryCode?: string }[];
  warnings: string[];
  /** Real facts for the ad text: readable text of the landing page and the official website (optional: older runs lack it). */
  pageFacts?: { url: string; title: string; text: string }[];
  /** Account conversion data (B1/B2/B5), filled by the pipeline after research. */
  tracking?: import("../accountChecks.js").TrackingHealth;
}

export async function runResearch(userId: string, brief: Brief, strategy: Strategy, def: PlaybookDefinition,
  log: (msg: string, data?: unknown) => Promise<void>): Promise<Research> {
  const out: Research = { geoTargets: [], keywordIdeas: [], metaInterests: [], metaLocations: [], warnings: [] };
  const ctx = { userId, allowGoLive: false };

  if ((def.research.googleGeo || def.research.googleKeywords) && (def.defaults as { process?: { locationPresets?: boolean } }).process?.locationPresets) {
    // Team presets (city sets, one NRI list, Dubai include/exclude) + the strategist's extra places, each resolved by Google.
    const plan = locationPlan(brief, strategy.extraLocations ?? []);
    const resolve = async (names: string[]) => {
      const hits: { name: string; id: number }[] = []; const unresolved: string[] = [];
      for (let i = 0; i < names.length; i += 20) {
        const batch = names.slice(i, i + 20);
        const r = await callTool(ctx, "google_list_geo_targets", { locationNames: batch });
        const rows = r.ok && r.json ? ((r.json as { geo_targets?: (Research["geoTargets"][number] & { search_term?: string })[] }).geo_targets ?? []) : [];
        for (const name of batch) {
          const cands = rows.filter((g) => g.criteria_id && (g.search_term ?? "").toLowerCase() === name.toLowerCase());
          // Prefer the candidate whose full name matches the most words of what we asked for (e.g. "Georgia, United States").
          const words = name.toLowerCase().split(/[\s,]+/).filter(Boolean);
          const score = (g: { canonical_name?: string; name: string }) => words.filter((w) => (g.canonical_name ?? g.name).toLowerCase().includes(w)).length;
          const best = cands.sort((a, b) => score(b) - score(a))[0];
          if (best) {
            hits.push({ name: best.canonical_name ?? best.name, id: Number(best.criteria_id) });
            if (!out.geoTargets.some((g) => g.criteria_id === Number(best.criteria_id))) out.geoTargets.push({ ...best, criteria_id: Number(best.criteria_id) });
          } else unresolved.push(name);
        }
      }
      return { hits: [...new Map(hits.map((h) => [h.id, h])).values()], unresolved };
    };
    const inc = await resolve(plan.include);
    const exc = await resolve(plan.exclude);
    const excluded = new Set(exc.hits.map((h) => h.id));
    out.locationPlan = { include: inc.hits.filter((h) => !excluded.has(h.id)), exclude: exc.hits, unresolved: [...inc.unresolved, ...exc.unresolved], presets: plan.presets, market: marketOf(brief) };
    await log("google_list_geo_targets (team location plan)", out.locationPlan);
    const pins = out.locationPlan.unresolved.filter((x) => /^\d{6}$/.test(x.trim()));
    const names = out.locationPlan.unresolved.filter((x) => !pins.includes(x));
    // Google Ads has no Indian PIN-code places (checked in its place list), so PIN codes can never be targeted.
    if (pins.length) out.warnings.push(`PIN codes ${pins.join(", ")}: Google Ads cannot target Indian PIN codes, so they were left out. The ads cover the city / sector places instead; for a tighter area add a radius (e.g. 5-10 km around the project) in Google Ads → Locations.`);
    if (names.length) out.warnings.push(`Google did not recognise these places (left out): ${names.join(", ")}`);
    if (!out.locationPlan.include.length) out.warnings.push(`No Google geo targets found for: ${brief.locations.join(", ")}`);
  } else if (def.research.googleGeo || def.research.googleKeywords) {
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

  await addPageFacts(brief, out, log);
  return out;
}

/**
 * Real facts for the descriptions (amenities, specs, location advantages, offers): the landing page and the builder's
 * official site. Google gives no API for other advertisers' ad text, so these are the sources. Also used when a
 * revision re-uses older research that has none.
 */
export async function addPageFacts(brief: Brief, out: Research, log?: (msg: string, data?: unknown) => Promise<void>): Promise<void> {
  const pages = [brief.landingPageUrl, brief.officialWebsite].filter((u): u is string => !!u);
  out.pageFacts = (await Promise.all(pages.map(async (u) => {
    try { const p = await fetchPublicPage(u, 6000); return { url: p.url, title: p.title, text: decodeEntities(p.text).replace(/-->|<!--/g, " ").replace(/\s+/g, " ").trim() }; }
    catch (e) { out.warnings = [...(out.warnings ?? []), `Could not read ${u} for ad facts: ${(e as Error).message.slice(0, 120)}`]; return null; }
  }))).filter((x): x is { url: string; title: string; text: string } => !!x && x.text.length > 80);
  if (out.pageFacts.length && log) await log(`Read ${out.pageFacts.map((p) => new URL(p.url).hostname).join(" + ")} for ad facts (${out.pageFacts.reduce((a, p) => a + p.text.length, 0)} characters)`);
}

/** "&amp;" → "&", "&#9990;" → its character, "&bull;" → "•" (page text for the AI). */
function decodeEntities(t: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", bull: "•", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "...", rupee: "₹" };
  return t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m);
}
