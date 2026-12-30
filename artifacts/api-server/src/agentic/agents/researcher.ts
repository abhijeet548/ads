import { resolve4 as dnsResolve } from "dns/promises";
import { fetchPublicPage } from "../../lib/safeFetch.js";
import { callTool } from "../toolBridge.js";
import type { Brief, PlaybookDefinition } from "../types.js";
import type { Strategy } from "./strategist.js";
import { locationPlan, marketOf } from "../playbooks/presets.js";
import { findProjectPoint } from "../projectPoint.js";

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
  /** The builder's official site the engine found (verified by opening it). */
  officialWebsite?: string;
  /** The project's exact spot for "X km around the project" (projectPoint.ts); missing = not found. */
  projectPoint?: import("../projectPoint.js").ProjectPoint;
  /** Account conversion data (B1/B2/B5), filled by the pipeline after research. */
  tracking?: import("../accountChecks.js").TrackingHealth;
}

export async function runResearch(userId: string, brief: Brief, strategy: Strategy, def: PlaybookDefinition,
  log: (msg: string, data?: unknown) => Promise<void>): Promise<Research> {
  const out: Research = { geoTargets: [], keywordIdeas: [], metaInterests: [], metaLocations: [], warnings: [] };
  const ctx = { userId, allowGoLive: false };
  // Exact PIN codes from Google's own postal-code list (read only, through the brief's account).
  const exactPins = async (pins: string[]) => {
    const m = new Map<string, Research["geoTargets"][number]>();
    if (!pins.length) return m;
    const r = await callTool(ctx, "google_list_geo_targets", { locationNames: [], postalCodes: [...new Set(pins)], countryCode: "IN", customerId: brief.adAccountId });
    await log("google_list_geo_targets (exact PIN codes)", r.json ?? r.text);
    for (const g of ((r.json as { geo_targets?: (Research["geoTargets"][number] & { search_term?: string })[] } | undefined)?.geo_targets ?? [])) {
      if (g.criteria_id && g.search_term) m.set(g.search_term, { ...g, criteria_id: Number(g.criteria_id) });
    }
    return m;
  };
  // Site facts + official-site search run alongside the keyword / place research (they only read public pages).
  const facts = addPageFacts(brief, out, log, strategy.officialWebsite).catch((e) => { out.warnings.push(`Ad facts not read: ${(e as Error).message.slice(0, 120)}`); });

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
    // PIN codes: only Google's exact postal-code places (team, 30 Dec 2026: no radius around PIN codes).
    const pinsOf = (l: string[]) => l.filter((x) => /^\d{6}$/.test(x.trim())).map((x) => x.trim());
    const pinHits = await exactPins([...pinsOf(plan.include), ...pinsOf(plan.exclude)]);
    const resolvePins = (l: string[]) => {
      const hits: { name: string; id: number }[] = []; const unresolved: string[] = [];
      for (const p of pinsOf(l)) {
        const g = pinHits.get(p);
        if (!g) { unresolved.push(p); continue; }
        hits.push({ name: g.canonical_name ?? g.name, id: g.criteria_id });
        if (!out.geoTargets.some((x) => x.criteria_id === g.criteria_id)) out.geoTargets.push(g);
      }
      return { hits, unresolved };
    };
    const incNames = await resolve(plan.include.filter((x) => !/^\d{6}$/.test(x.trim())));
    const excNames = await resolve(plan.exclude.filter((x) => !/^\d{6}$/.test(x.trim())));
    const incPins = resolvePins(plan.include), excPins = resolvePins(plan.exclude);
    const inc = { hits: [...incNames.hits, ...incPins.hits], unresolved: [...incNames.unresolved, ...incPins.unresolved] };
    const exc = { hits: [...excNames.hits, ...excPins.hits], unresolved: [...excNames.unresolved, ...excPins.unresolved] };
    const excluded = new Set(exc.hits.map((h) => h.id));
    out.locationPlan = { include: inc.hits.filter((h) => !excluded.has(h.id)), exclude: exc.hits, unresolved: [...inc.unresolved, ...exc.unresolved], presets: plan.presets, market: marketOf(brief) };
    await log("google_list_geo_targets (team location plan)", out.locationPlan);
    const pins = out.locationPlan.unresolved.filter((x) => /^\d{6}$/.test(x.trim()));
    const names = out.locationPlan.unresolved.filter((x) => !pins.includes(x));
    // A PIN code missing from Google's list is not targeted at all (no radius, team rule): said plainly in the review.
    if (incPins.hits.length) out.warnings.push(`PIN codes targeted exactly (Google's PIN-code places): ${incPins.hits.map((h) => h.name.split(",")[0]).join(", ")}`);
    if (pins.length) out.warnings.push(`PIN codes NOT targeted: ${pins.join(", ")}. Google Ads has no place for them (checked in Google's PIN list), and the team uses exact PIN codes only, no radius. Add the area or city name for them if needed.`);
    if (names.length) out.warnings.push(`Google did not recognise these places (left out): ${names.join(", ")}`);
    if (!out.locationPlan.include.length) out.warnings.push(`No Google geo targets found for: ${brief.locations.join(", ")}`);
  } else if (def.research.googleGeo || def.research.googleKeywords) {
    // PIN codes: Google's exact PIN-code places only (team, 30 Dec 2026: no radius). Missing ones are said, never circled.
    const pinCodes = [...new Set(brief.locations.map((x) => x.trim()).filter((x) => /^\d{6}$/.test(x)))];
    const pinHits = await exactPins(pinCodes);
    for (const g of pinHits.values()) out.geoTargets.push(g);
    if (pinHits.size) out.warnings.push(`PIN codes targeted exactly (Google's PIN-code places): ${[...pinHits.keys()].join(", ")}`);
    const pinMissing = pinCodes.filter((p) => !pinHits.has(p));
    if (pinMissing.length) out.warnings.push(`PIN codes NOT targeted: ${pinMissing.join(", ")}. Google Ads has no place for them (checked in Google's PIN list), and the team uses exact PIN codes only, no radius. Add the area or city name for them if needed.`);
    const names = brief.locations.filter((x) => !pinCodes.includes(x.trim()));
    const geo = names.length ? await callTool(ctx, "google_list_geo_targets", { locationNames: names }) : { ok: true, json: { geo_targets: [] }, text: "" };
    await log("google_list_geo_targets", { ok: geo.ok, result: geo.json ?? geo.text });
    if (geo.ok && geo.json) {
      out.geoTargets.push(...((geo.json as { geo_targets?: Research["geoTargets"] }).geo_targets ?? [])
        .filter((g) => g.criteria_id && !out.geoTargets.some((x) => x.criteria_id === Number(g.criteria_id)))
        .map((g) => ({ ...g, criteria_id: Number(g.criteria_id) })));
    }
    if (out.geoTargets.length === 0 && brief.locations.some((x) => !pinCodes.includes(x.trim()))) {
      // Free text like "10 km radius around Sector 27A, Mewla Maharajpur, Faridabad": try each part on its own,
      // the town / city (last part) first, and use the first place Google knows.
      const parts = [...new Set(brief.locations.flatMap((l) => l.replace(/^\s*\d+(\.\d+)?\s*(km|kms|kilometers?|mi|miles?)\s*(radius)?\s*(around|near|of|from)?\s*/i, "")
        .split(/[,;/|]+/).map((x) => x.trim()).filter((x) => x && !/^\d{6}$/.test(x)).reverse()))].slice(0, 20);
      if (parts.length) {
        const retry = await callTool(ctx, "google_list_geo_targets", { locationNames: parts });
        const rows = retry.ok && retry.json ? ((retry.json as { geo_targets?: (Research["geoTargets"][number] & { search_term?: string })[] }).geo_targets ?? []).filter((g) => g.criteria_id) : [];
        const first = parts.map((p) => rows.find((g) => (g.search_term ?? "").toLowerCase() === p.toLowerCase())).find(Boolean) ?? rows[0];
        if (first) {
          out.geoTargets = [{ ...first, criteria_id: Number(first.criteria_id) }];
          out.warnings.push(`Locations "${brief.locations.join(", ")}" are not Google places as written: targeting ${first.canonical_name ?? first.name} instead. Check it at review.`);
        }
      }
    }
    if (out.geoTargets.length === 0 && !pinCodes.length) out.warnings.push(`No Google geo targets found for: ${brief.locations.join(", ")}`);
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

  await facts;
  // "10 km around the project": its exact spot (map link, map on the site, the project on OpenStreetMap).
  if ((def.defaults as { process?: { projectRadius?: boolean } }).process?.projectRadius && (brief.projectName || brief.sublocation)) {
    const pt = await findProjectPoint(brief, [brief.landingPageUrl, out.officialWebsite].filter((u): u is string => !!u)).catch(() => null);
    if (pt) { out.projectPoint = pt; await log(`Project location: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)} (from ${pt.source})`); }
    else await log(`Project location not found on the map: the radius goes around the area's address`);
  }
  return out;
}

/**
 * Real facts for the descriptions (amenities, specs, location advantages, offers): the landing page and the builder's
 * official site. Google gives no API for other advertisers' ad text, so these are the sources. Also used when a
 * revision re-uses older research that has none.
 */
export async function addPageFacts(brief: Brief, out: Research, log?: (msg: string, data?: unknown) => Promise<void>, suggestedSite?: string): Promise<void> {
  // Nobody types the builder's site: find it (AI suggestion, links on the landing page, the usual domain names) and keep
  // only a page that names the builder and talks about projects.
  let official = brief.officialWebsite;
  if (!official && (brief.builderName || brief.businessName)) {
    official = (await findOfficialSite(brief, suggestedSite)) ?? undefined;
    if (official) { out.officialWebsite = official; if (log) await log(`Found the builder's official website: ${official}`); }
    else out.warnings = [...(out.warnings ?? []), `Builder's official website not found automatically: the ad facts come from the landing page only.`];
  }
  const pages = [brief.landingPageUrl, official].filter((u): u is string => !!u);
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

const PARKED = /domain (is )?for sale|buy this domain|domain parking|parked free|this domain may be for sale|hugedomains|sedo\.com|godaddy\.com\/domainsearch/i;
const REAL_ESTATE = /project|apartment|residen|real estate|realty|developer|township|villa|plot|commercial|construction|properties/i;

/** The builder's own website, verified by opening it. Null when none of the candidates is clearly the builder's. */
export async function findOfficialSite(brief: Brief, suggested?: string): Promise<string | null> {
  const name = (brief.builderName ?? brief.businessName ?? "").toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|group|developers?|builders?|realty|properties|infra(structure)?)\b\.?/g, "").trim();
  const words = name.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  if (!words.length) return null;
  const compact = words.join("");
  let landingHost = "";
  const cands: string[] = [];
  if (suggested) cands.push(suggested);
  try {
    const lp = await fetchPublicPage(brief.landingPageUrl, 500, true);
    landingHost = new URL(lp.url).hostname.replace(/^www\./, "");
    for (const m of (lp.html ?? "").matchAll(/href=["'](https?:\/\/[^"'#\s]+)["']/gi)) {
      try { const h = new URL(m[1]).hostname.replace(/^www\./, ""); if (h !== landingHost && words.some((w) => h.includes(w))) cands.push(`https://${new URL(m[1]).hostname}`); } catch { /* bad link */ }
    }
  } catch { /* landing page unreadable: guesses only */ }
  // The full name first ("Godrej Properties" → godrejproperties.com before godrej.com).
  const full = (brief.builderName ?? brief.businessName ?? "").toLowerCase().replace(/\b(pvt|private|ltd|limited|llp)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
  if (full && full !== compact) for (const tld of [".com", ".in"]) cands.push(`https://www.${full}${tld}`);
  for (const suffix of ["", "group", "developers", "realty", "builders", "properties", "infra"]) for (const tld of [".com", ".in", ".co.in"]) {
    if (cands.length < 22) cands.push(`https://www.${compact}${suffix}${tld}`);
  }
  const unique = [...new Set(cands.map((c) => c.replace(/\/$/, "")))].filter((c) => { try { return new URL(c).hostname.replace(/^www\./, "") !== landingHost; } catch { return false; } });
  // Fast check that a domain exists (c-ares, not Node's 4-slot lookup pool) so dead guesses cost no page timeouts.
  const live = await Promise.all(unique.map((u) => {
    const h = new URL(u).hostname;
    return Promise.race([
      dnsResolve(h).then((a) => a.length > 0, () => dnsResolve(h.replace(/^www\./, "")).then((a) => a.length > 0, () => false)),
      new Promise<boolean>((r) => setTimeout(() => r(false), 4000)),
    ]);
  }));
  unique.splice(0, unique.length, ...unique.filter((_, k) => live[k]));
  // Score every page that names the builder: the project on the page is the strongest sign (+4), a developer-style title
  // (+2) and a domain starting with the builder's name (+1); partner / broker / consultant wording means not the builder (-6).
  const projectWords = (brief.projectName ?? brief.product ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !words.includes(w));
  // 5 at a time, most likely first: Node looks up only 4 domain names at once, and 24 parallel lookups made real
  // sites time out (sobha.com did) while dead domains held the queue.
  const scored: ({ url: string; score: number; order: number } | null)[] = new Array(unique.length).fill(null);
  let nextIdx = 0;
  const check = async (u: string, order: number) => {
    try {
      // One more try when a real site was slow or refused for a moment (not when the domain does not exist).
      const p = await fetchPublicPage(u, 8000).catch(async (e) => {
        if (/ENOTFOUND|EAI_AGAIN|ENODATA|timeout|aborted|Only |not allowed|private/i.test(String((e as Error)?.message ?? e) + String((e as { cause?: { code?: string } })?.cause?.code ?? ""))) throw e;
        await new Promise((r) => setTimeout(r, 1000 + order * 50));
        return fetchPublicPage(u, 8000);
      });
      const t = `${p.title} ${p.text}`.toLowerCase();
      const host = new URL(p.url).hostname.replace(/^www\./, "");
      if (p.text.length < 300 || PARKED.test(t) || !words.every((w) => t.includes(w)) || !REAL_ESTATE.test(t) || host === landingHost) return null;
      let score = 0;
      const hitProject = projectWords.filter((w) => t.includes(w)).length;
      if (projectWords.length && hitProject === projectWords.length) score += 4; else if (hitProject) score += 3;
      if (words.some((w) => p.title.toLowerCase().includes(w)) && /developer|builders?|limited|ltd|group|realty|properties|real estate company|infra/i.test(p.title)) score += 2;
      if (host.startsWith(compact)) score += 1;
      if (/^[a-z0-9]+\.(com|in|co\.in)$/.test(host) && host.split(".")[0] === compact) score += 1;   // the plain brand domain (sobha.com)
      // A partner / reseller site (official sites often have a "Channel Partner" sign-up link, so that alone is not counted).
      if (/real estate partner|property consultant|property advisor|not the official|we are (an )?authori[sz]ed|authori[sz]ed (marketing|sales) partner/i.test(t)) score -= 6;
      return { url: new URL(p.url).origin, score, order };
    } catch { return null; }
  };
  await Promise.all(Array.from({ length: Math.min(5, unique.length) }, async () => {
    // Stop early on a clear match: the project is on the page and it is plainly the builder's site (score 6+).
    while (nextIdx < unique.length && !scored.some((x) => x && x.score >= 6)) { const k = nextIdx++; scored[k] = await check(unique[k], k); }
  }));
  const best = scored.filter((x): x is { url: string; score: number; order: number } => !!x && x.score >= 2).sort((x, y) => y.score - x.score || x.order - y.order)[0];
  return best?.url ?? null;
}
