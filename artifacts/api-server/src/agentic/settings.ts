/**
 * Team settings (Campaigns → Settings → Team settings): every setting the team may change, in plain words.
 *
 * - Playbook settings are kept as the team's CHANGES on top of the best (system) playbook: on save the panel makes the
 *   workspace's own playbook version = latest system version + these changes, and makes it again whenever a newer system
 *   version is seeded (so improvements in code still arrive). Runs keep the version they started with.
 * - Shared team lists (negatives, city locations, builders …) live in presets.ts; the team's lists replace them in memory.
 * - "Reset to best" removes the team's changes: the system playbooks and the built-in lists apply again.
 * Saving or resetting needs the admin's password (checked in routes/agentic.ts).
 */
import { db, agentPlaybooks, platformSettings } from "@workspace/db";
import { and, desc, eq, isNull, like } from "drizzle-orm";
import { DEFAULT_PLAYBOOKS } from "./playbooks/defaults.js";
import * as P from "./playbooks/presets.js";
import { checkPlaybookDefinition, savePlaybookVersion } from "./playbooks/store.js";
import { DG_CTAS } from "../mcp/tools/google.js";
import type { PlaybookDefinition } from "./types.js";
import { logger } from "../lib/logger.js";

type Kind = "number" | "text" | "list" | "toggle" | "choice";
interface Target { playbook: string; path: string }
export interface SettingDef {
  id: string; group: string; label: string; help?: string; kind: Kind;
  unit?: string; choices?: string[]; min?: number; max?: number; maxItems?: number;
  /** Where the value lives in playbooks (one setting may feed several, e.g. the audience of Discovery, YouTube and PMax). */
  targets?: Target[];
  /** Or: a shared team list in presets.ts (the live array; changed in place). */
  list?: string[];
}

const pb = (playbook: string, path: string): Target => ({ playbook, path });
const G = {
  neg: "Negative keywords",
  search: "Search campaigns",
  places: "Locations",
  builders: "Builder names in ads",
  dg: "Demand Gen (Discovery) campaigns",
  aud: "Audience (Demand Gen, YouTube, Performance Max)",
  yt: "YouTube campaigns",
  pmax: "Performance Max campaigns",
  tgt: "Age, gender and devices (YouTube + Performance Max)",
  display: "Display campaigns",
  rules: "Campaign process notes (per campaign type)",
};
const TGT = (path: string) => ["google_video", "google_pmax"].map((k) => pb(k, `defaults.targeting.${path}`));
const AUD_TARGETS = (path: string) => ["google_demandgen", "google_video", "google_pmax"].map((k) => pb(k, `defaults.process.audienceTypes.${path}`));
const CHANNELS: [string, string][] = [["youtubeInFeed", "YouTube in-feed"], ["youtubeInStream", "YouTube in-stream"], ["youtubeShorts", "YouTube Shorts"], ["discover", "Discover"], ["gmail", "Gmail"], ["maps", "Google Maps"], ["display", "Display Network"]];

export const SETTINGS: SettingDef[] = ([
  // Negatives
  { id: "neg.team", group: G.neg, kind: "list", list: P.NEGATIVES_TEAM, maxItems: 500, label: "Team negative keywords (Search and Performance Max)", help: "Searches we never want, one per line. Added to every Search and Performance Max campaign (phrase match). A word our own keywords use is skipped automatically." },

  // Search
  { id: "search.cpc", group: G.search, kind: "number", unit: "₹", min: 1, max: 5000, targets: [pb("google_search", "defaults.process.manualCpc.amount")], label: "Max CPC per ad group", help: "Highest amount paid for one click (Manual CPC), for ₹ accounts. A brief's own max CPC wins." },
  { id: "search.match", group: G.search, kind: "choice", choices: ["PHRASE", "EXACT", "BROAD"], targets: [pb("google_search", "defaults.process.keywordMatchType")], label: "Keyword match type", help: "PHRASE = the search contains the keyword's words in order (team default)." },
  { id: "search.name", group: G.search, kind: "text", targets: [pb("google_search", "defaults.process.campaignName")], label: "Campaign name format", help: "{builder} and {project} are filled in, e.g. BRAND_{builder}_{project}_search." },
  { id: "search.compName", group: G.search, kind: "text", targets: [pb("google_search", "defaults.process.competitorCampaignName")], label: "Competitor campaign name format", help: "Used only when a competitor campaign is asked for." },
  { id: "search.nri.name", group: G.search, kind: "text", targets: [pb("google_search", "defaults.process.focus.nri.campaignName")], label: "NRI campaign name format", help: "Used when a NRI Search campaign is asked for." },
  { id: "search.nri.budget.inr", group: G.search, kind: "number", unit: "₹ / day", min: 1, max: 1000000, targets: [pb("google_search", "defaults.process.focus.nri.dailyBudget.INR")], label: "NRI campaign daily budget (India, INR accounts)", help: "Used when the brief gives no budget." },
  { id: "search.nri.cpc.inr", group: G.search, kind: "number", unit: "₹", min: 0.01, max: 5000, targets: [pb("google_search", "defaults.process.focus.nri.maxCpc.INR")], label: "NRI campaign max CPC (India, INR accounts)", help: "Used when the brief gives no max CPC." },
  { id: "search.nri.budget.aed", group: G.search, kind: "number", unit: "AED / day", min: 1, max: 1000000, targets: [pb("google_search", "defaults.process.focus.nri.dailyBudget.AED")], label: "NRI campaign daily budget (Dubai, AED accounts)", help: "Used when the brief gives no budget." },
  { id: "search.nri.cpc.aed", group: G.search, kind: "number", unit: "AED", min: 0.01, max: 5000, targets: [pb("google_search", "defaults.process.focus.nri.maxCpc.AED")], label: "NRI campaign max CPC (Dubai, AED accounts)", help: "Used when the brief gives no max CPC." },
  { id: "search.generic.name", group: G.search, kind: "text", targets: [pb("google_search", "defaults.process.focus.generic.campaignName")], label: "Generic campaign name format", help: "Used when a Generic Search campaign is asked for." },
  { id: "search.generic.budget.inr", group: G.search, kind: "number", unit: "₹ / day", min: 1, max: 1000000, targets: [pb("google_search", "defaults.process.focus.generic.dailyBudget.INR")], label: "Generic campaign daily budget (India, INR accounts)", help: "Used when the brief gives no budget." },
  { id: "search.generic.cpc.inr", group: G.search, kind: "number", unit: "₹", min: 0.01, max: 5000, targets: [pb("google_search", "defaults.process.focus.generic.maxCpc.INR")], label: "Generic campaign max CPC (India, INR accounts)", help: "Used when the brief gives no max CPC." },
  { id: "search.generic.budget.aed", group: G.search, kind: "number", unit: "AED / day", min: 1, max: 1000000, targets: [pb("google_search", "defaults.process.focus.generic.dailyBudget.AED")], label: "Generic campaign daily budget (Dubai, AED accounts)", help: "Used when the brief gives no budget." },
  { id: "search.generic.cpc.aed", group: G.search, kind: "number", unit: "AED", min: 0.01, max: 5000, targets: [pb("google_search", "defaults.process.focus.generic.maxCpc.AED")], label: "Generic campaign max CPC (Dubai, AED accounts)", help: "Used when the brief gives no max CPC." },
  { id: "search.nri.keywords", group: G.search, kind: "list", maxItems: 300, targets: [pb("google_search", "defaults.process.focus.nri.keywordLines")], label: "NRI campaign keywords (ad group | keyword)", help: "One line each, e.g. {builder}_{location2} | {builder} {location1}. {project}, {builder}, {location1} (the area), {location2} (the city), {typology} are filled in; a line with an unknown part is left out." },
  { id: "search.paths", group: G.search, kind: "list", maxItems: 2, targets: [pb("google_search", "defaults.process.displayPaths")], label: "Display URL paths (2)", help: "The two words shown after the website in the ad, e.g. site-visit and enquire-now (max 15 characters each)." },
  { id: "search.bid.mobile", group: G.search, kind: "number", unit: "%", min: -100, max: 900, targets: [pb("google_search", "buildSteps[id=campaign].args.deviceBids.mobile")], label: "Mobile bid change", help: "+10 = bid 10% more on mobiles." },
  { id: "search.bid.desktop", group: G.search, kind: "number", unit: "%", min: -100, max: 900, targets: [pb("google_search", "buildSteps[id=campaign].args.deviceBids.desktop")], label: "Computer bid change" },
  { id: "search.bid.tablet", group: G.search, kind: "number", unit: "%", min: -100, max: 900, targets: [pb("google_search", "buildSteps[id=campaign].args.deviceBids.tablet")], label: "Tablet bid change", help: "-90 = bid 90% less on tablets." },

  // Locations
  ...P.CITY_LOCATIONS.map((c): SettingDef => ({ id: `places.city.${c.label.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`, group: G.places, kind: "list", list: c.names, maxItems: 100, label: `Places for ${c.label} projects`, help: "Google place names, one per line, as Google writes them (e.g. \"Gurugram, Haryana, India\")." })),
  { id: "places.nri", group: G.places, kind: "list", list: P.NRI_LOCATIONS, maxItems: 200, label: "NRI countries", help: "Countries added for NRI campaigns." },
  { id: "places.dubai.in", group: G.places, kind: "list", list: P.DUBAI_INCLUDE, maxItems: 200, label: "Dubai projects: places to include" },
  { id: "places.dubai.out", group: G.places, kind: "list", list: P.DUBAI_EXCLUDE, maxItems: 200, label: "Dubai projects: places to exclude" },

  // Builders
  { id: "builders.restricted", group: G.builders, kind: "list", list: P.RESTRICTED_BUILDERS, maxItems: 300, label: "Builders never named in ad text", help: "Trademark complaints: their name is kept out of headlines and descriptions (keywords may still use it)." },
  { id: "builders.allowed", group: G.builders, kind: "list", list: P.ALLOWED_BUILDERS, maxItems: 1000, label: "Builders confirmed OK to name in ads", help: "A builder on neither list gets a note for the reviewer." },

  // Demand Gen
  { id: "dg.cpa", group: G.dg, kind: "number", unit: "₹", min: 1, max: 100000, targets: [pb("google_demandgen", "defaults.process.targetCpa.amount")], label: "Target cost per lead (target CPA)", help: "Bidding aims at this cost per lead, for ₹ accounts. A brief's own target CPA wins." },
  { id: "dg.radius", group: G.dg, kind: "number", unit: "km", min: 1, max: 65, targets: [pb("google_demandgen", "defaults.process.projectRadiusDefaultKm"), pb("google_video", "defaults.process.projectRadiusDefaultKm")], label: "Radius around the project", help: "Also used by YouTube campaigns." },
  { id: "dg.creatives", group: G.dg, kind: "number", min: 0, max: 8, targets: [pb("google_demandgen", "defaults.demandGen.creatives")], label: "Designed creatives to make", help: "Pictures with the project's name, configuration, price and location. 0 = only plain photos." },
  { id: "dg.perShape", group: G.dg, kind: "number", min: 1, max: 5, targets: [pb("google_demandgen", "defaults.demandGen.imagesPerShape")], label: "Images per size in the ad", help: "1 = 4 images in the ad (one per size)." },
  { id: "dg.button", group: G.dg, kind: "text", max: 25, targets: [pb("google_demandgen", "defaults.demandGen.creativeCta"), pb("google_video", "defaults.demandGen.creativeCta"), pb("google_pmax", "defaults.demandGen.creativeCta")], label: "Button text printed on creatives and videos", help: "e.g. Book a Site Visit." },
  { id: "dg.smallPrint", group: G.dg, kind: "text", max: 40, targets: [pb("google_demandgen", "defaults.demandGen.creativeDisclaimer"), pb("google_video", "defaults.demandGen.creativeDisclaimer"), pb("google_pmax", "defaults.demandGen.creativeDisclaimer")], label: "Small print on creatives", help: "e.g. Artistic impression (the RERA number is added when given)." },
  { id: "dg.cta", group: G.dg, kind: "choice", choices: DG_CTAS, targets: [pb("google_demandgen", "defaults.demandGen.adCta"), pb("google_video", "defaults.demandGen.adCta")], label: "Google's call-to-action button on the ad", help: "Also used by YouTube video ads." },
  ...CHANNELS.map(([k, name]): SettingDef => ({ id: `dg.ch.${k}`, group: G.dg, kind: "toggle", targets: [pb("google_demandgen", `defaults.demandGen.channels.${k}`)], label: `Show on ${name}` })),
  { id: "dg.goal", group: G.dg, kind: "toggle", targets: [pb("google_demandgen", "defaults.demandGen.leadFormGoal")], label: "Goal only 'Submit lead forms'", help: "The campaign counts only lead-form conversions." },
  { id: "dg.viewThrough", group: G.dg, kind: "toggle", targets: [pb("google_demandgen", "defaults.demandGen.viewThrough")], label: "Include view-through conversions" },

  // Audience
  { id: "aud.brokers.in", group: G.aud, kind: "list", maxItems: 100, targets: AUD_TARGETS("brokers.apps.IN"), label: "Type 2: broker / property apps (India)", help: "Android app IDs, e.g. com.timesgroup.magicbricks." },
  { id: "aud.brokers.ae", group: G.aud, kind: "list", maxItems: 100, targets: AUD_TARGETS("brokers.apps.AE"), label: "Type 2: broker / property apps (Dubai)" },
  { id: "aud.brokers.inMarket", group: G.aud, kind: "list", maxItems: 5, targets: AUD_TARGETS("brokers.inMarket"), label: "Type 2: in-market segments (residential)", help: "Google's segment names, e.g. Apartments (For Sale)." },
  { id: "aud.brokers.inMarketPlots", group: G.aud, kind: "list", maxItems: 5, targets: AUD_TARGETS("brokers.inMarketPlots"), label: "Type 2: in-market segments (plots projects)", help: "Used instead of the residential ones when the project is plots / land. e.g. Residential Plots (in Google Ads: Interests & detailed demographics → search \"plots for sale\"). If Google's API does not find a name, the review says to add it by hand." },
  { id: "aud.brokers.inMarketCommercial", group: G.aud, kind: "list", maxItems: 5, targets: AUD_TARGETS("brokers.inMarketCommercial"), label: "Type 2: in-market segments (commercial projects)", help: "Used instead of the residential ones when the project is shops / offices / SCO. Google's segment names, e.g. Commercial Properties (For Sale)." },
  { id: "aud.nri.terms", group: G.aud, kind: "list", maxItems: 50, targets: AUD_TARGETS("nri.termTemplates"), label: "Type 3: NRI search terms", help: "Used after your own NRI keywords. {project}, {builder}, {typology} (e.g. 3 BHK), {location1} (the project's area, e.g. Kokapet) and {location2} or {city} (the city) are filled in; a term with an unknown part is left out." },

  // YouTube
  { id: "yt.cpv", group: G.yt, kind: "number", unit: "₹", min: 0.01, max: 100, targets: [pb("google_video", "defaults.videoTypes.views.targetCpv")], label: "Video views (combined): target cost per view" },
  { id: "yt.days", group: G.yt, kind: "number", unit: "days", min: 1, max: 365, targets: [pb("google_video", "defaults.videoTypes.views.durationDays")], label: "Video views (combined): campaign runs for", help: "Team doc: the end date is 2 weeks (14 days) after the start. The panel's campaign gets the same end date." },
  { id: "yt.related", group: G.yt, kind: "number", min: 0, max: 5, targets: [pb("google_video", "defaults.videoTypes.views.relatedVideoCount")], label: "Video views (combined): related videos from the same channel", help: "How many other videos from the ad video's own YouTube channel the sheet lists (team doc: 2)." },
  { id: "yt.paths", group: G.yt, kind: "list", maxItems: 2, targets: [pb("google_video", "defaults.videoTypes.views.displayPaths")], label: "YouTube: display URL paths (2)", help: "The two words shown after the website in the video ad, e.g. contact-us and enquire-now (max 15 characters each)." },
  { id: "yt.topics", group: G.yt, kind: "list", maxItems: 30, targets: [pb("google_video", "defaults.videoTypes.views.topics")], label: "Video views (combined): topics" },
  { id: "yt.audience", group: G.yt, kind: "list", maxItems: 20, targets: [pb("google_video", "defaults.videoTypes.views.audienceGroups")], label: "Video views (combined): audience groups" },
  ...CHANNELS.slice(0, 3).map(([k, name]): SettingDef => ({ id: `yt.ch.${k}`, group: G.yt, kind: "toggle", targets: [pb("google_video", `defaults.videoTypes.views.channels.${k}`)], label: `Video views (combined): show on ${name}` })),
  { id: "yt.skip.frequency", group: G.yt, kind: "text", targets: [pb("google_video", "defaults.videoTypes.skippable.campaignGroup")], label: "YouTube 1 Skippable: campaign group step", help: "What the sheet says for the campaign group, e.g. the weekly frequency target (team doc: Weekly 3)." },
  { id: "yt.skip.topics.res", group: G.yt, kind: "list", maxItems: 10, targets: [pb("google_video", "defaults.videoTypes.skippable.topicsByKind.residential")], label: "YouTube 1 Skippable: topics (residential)", help: "Google's topic names (Content → Topics), 4-5 of them." },
  { id: "yt.skip.topics.com", group: G.yt, kind: "list", maxItems: 10, targets: [pb("google_video", "defaults.videoTypes.skippable.topicsByKind.commercial")], label: "YouTube 1 Skippable: topics (commercial)" },
  { id: "yt.skip.topics.plots", group: G.yt, kind: "list", maxItems: 10, targets: [pb("google_video", "defaults.videoTypes.skippable.topicsByKind.plots")], label: "YouTube 1 Skippable: topics (plots)" },
  { id: "yt.skip.im.res", group: G.yt, kind: "list", maxItems: 5, targets: [pb("google_video", "defaults.videoTypes.skippable.inMarketByKind.residential")], label: "YouTube 1 Skippable: in-market (residential)", help: "Google's in-market segment names." },
  { id: "yt.skip.im.com", group: G.yt, kind: "list", maxItems: 5, targets: [pb("google_video", "defaults.videoTypes.skippable.inMarketByKind.commercial")], label: "YouTube 1 Skippable: in-market (commercial)" },
  { id: "yt.skip.im.plots", group: G.yt, kind: "list", maxItems: 5, targets: [pb("google_video", "defaults.videoTypes.skippable.inMarketByKind.plots")], label: "YouTube 1 Skippable: in-market (plots)", help: "Google's segment names as shown in Google Ads, e.g. Residential Plots (In-market: other; search \"plots for sale\")." },
  { id: "yt.infeed.cpv", group: G.yt, kind: "number", unit: "₹", min: 0.1, max: 100, targets: [pb("google_video", "defaults.videoTypes.infeed.targetCpv")], label: "YouTube 2 In-feed: target CPV bid" },
  { id: "yt.infeed.total", group: G.yt, kind: "number", unit: "₹ total", min: 1, max: 10000000, targets: [pb("google_video", "defaults.videoTypes.infeed.totalBudget")], label: "YouTube 2 In-feed: campaign total budget", help: "Used when the brief gives no total budget." },
  { id: "yt.shorts.cpv", group: G.yt, kind: "number", unit: "₹", min: 0.1, max: 100, targets: [pb("google_video", "defaults.videoTypes.shorts.targetCpv")], label: "YouTube 3 Shorts: target CPV bid" },
  { id: "yt.shorts.total", group: G.yt, kind: "number", unit: "₹ total", min: 1, max: 10000000, targets: [pb("google_video", "defaults.videoTypes.shorts.totalBudget")], label: "YouTube 3 Shorts: campaign total budget", help: "Used when the brief gives no total budget." },

  // Performance Max
  // Team doc "Performance and youtube age group and devices setting" (30 Dec 2026).
  { id: "tgt.ageMin", group: G.tgt, kind: "number", min: 18, max: 65, targets: TGT("ageMin"), label: "Age from", help: "Google's age steps: 18, 25, 35, 45, 55, 65." },
  { id: "tgt.ageMax", group: G.tgt, kind: "number", min: 24, max: 99, targets: TGT("ageMax"), label: "Age to", help: "24, 34, 44, 54, 64, or 99 for 65 and over." },
  { id: "tgt.ageUnknown", group: G.tgt, kind: "toggle", targets: TGT("includeUnknownAge"), label: "Also age Unknown" },
  { id: "tgt.genders", group: G.tgt, kind: "list", maxItems: 2, targets: TGT("genders"), label: "Genders", help: "Female, Male." },
  { id: "tgt.genderUnknown", group: G.tgt, kind: "toggle", targets: TGT("includeUnknownGender"), label: "Also gender Unknown" },
  { id: "tgt.devices", group: G.tgt, kind: "list", maxItems: 4, targets: TGT("devices"), label: "Devices", help: "Computers, Mobile phones, Tablets, TV screens: the ones not listed are switched off." },
  { id: "tgt.os", group: G.tgt, kind: "list", maxItems: 20, targets: TGT("operatingSystems"), label: "Operating systems", help: "e.g. Android 17.0+, iOS 26.0+, MacOS. Performance Max: Google's API does not take these, so the review lists them to tick in Google Ads." },
  { id: "tgt.models", group: G.tgt, kind: "list", maxItems: 300, targets: TGT("deviceModels"), label: "Device models", help: "As Google Ads shows them, e.g. PIXEL 9, Galaxy S24 (SM-S921B), iPhone 17 Pro. Names Google's API lists only by code (iPhones) and all models on Performance Max are listed in the review to tick by hand." },
  { id: "pmax.budget", group: G.pmax, kind: "number", unit: "₹ / day", min: 1, max: 1000000, targets: [pb("google_pmax", "defaults.briefDefaults.dailyBudget")], label: "Daily budget when the brief gives none" },
  { id: "pmax.perShape", group: G.pmax, kind: "number", min: 1, max: 6, targets: [pb("google_pmax", "defaults.demandGen.imagesPerShape")], label: "Images per size" },
  { id: "pmax.goal", group: G.pmax, kind: "toggle", targets: [pb("google_pmax", "defaults.pmax.leadFormGoal")], label: "Goal only 'Submit lead forms'" },

  // Display
  { id: "display.placements", group: G.display, kind: "list", maxItems: 500, targets: [pb("google_display", "defaults.display.placements")], label: "Websites to show on" },
  { id: "display.channels", group: G.display, kind: "list", maxItems: 200, targets: [pb("google_display", "defaults.display.youtubeChannels")], label: "YouTube channels to show on" },
  { id: "display.apps", group: G.display, kind: "list", maxItems: 500, targets: [pb("google_display", "defaults.display.mobileApps")], label: "Apps to show on" },
  { id: "display.excluded", group: G.display, kind: "list", maxItems: 5000, targets: [pb("google_display", "defaults.display.excludedPlacements")], label: "Sites never to show on" },
  { id: "display.appCats", group: G.display, kind: "list", maxItems: 100, targets: [pb("google_display", "defaults.display.excludedAppCategories")], label: "App categories never to show on" },
  { id: "display.android", group: G.display, kind: "number", min: 1, max: 30, targets: [pb("google_display", "defaults.display.minAndroidVersion")], label: "Lowest Android version" },
  { id: "display.ios", group: G.display, kind: "number", min: 1, max: 30, targets: [pb("google_display", "defaults.display.minIosVersion")], label: "Lowest iOS version" },

  // Rules per campaign type
  ...DEFAULT_PLAYBOOKS.map((p): SettingDef => ({ id: `rules.${p.key}`, group: G.rules, kind: "list", maxItems: 200, targets: [pb(p.key, "rules")], label: p.name, help: "Process notes the AI reads when it writes this campaign type (part of its playbook). Business facts, brand voice and client preferences go in AI rules & memory. The engine still enforces the settings above." })),
] as SettingDef[]).filter((s) => s.list || (s.targets ?? []).every((t) => getAt(defaultDef(t.playbook), t.path) !== undefined));

// ───────────── paths ─────────────

function defaultDef(key: string): PlaybookDefinition | undefined {
  return DEFAULT_PLAYBOOKS.find((p) => p.key === key)?.definition;
}
function tokens(path: string): string[] { return path.match(/[^.[\]]+|\[[^\]]+\]/g) ?? []; }
function step(cur: any, tok: string): any {
  const sel = tok.match(/^\[id=(.+)\]$/);
  if (sel) return Array.isArray(cur) ? cur.find((x) => x?.id === sel[1]) : undefined;
  return cur?.[tok];
}
export function getAt(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const t of tokens(path)) { if (cur == null) return undefined; cur = step(cur, t); }
  return cur;
}
function setAt(obj: any, path: string, value: unknown): boolean {
  const ts = tokens(path);
  let cur = obj;
  for (const t of ts.slice(0, -1)) { const nxt = step(cur, t); if (nxt == null || typeof nxt !== "object") return false; cur = nxt; }
  cur[ts[ts.length - 1]] = structuredClone(value);
  return true;
}

// ───────────── values ─────────────

const PRESET_DEFAULTS = new Map(SETTINGS.filter((s) => s.list).map((s) => [s.id, [...s.list!]]));

export function defaultValue(s: SettingDef): unknown {
  if (s.list) return PRESET_DEFAULTS.get(s.id);
  const t = s.targets![0];
  return getAt(defaultDef(t.playbook), t.path);
}

/** Checks and cleans a value; returns an error in plain words or the clean value. */
export function cleanValue(s: SettingDef, v: unknown): { value?: unknown; error?: string } {
  if (s.kind === "number") {
    const n = typeof v === "string" ? Number(v.replace(/[₹,%\s]/g, "")) : Number(v);
    if (!Number.isFinite(n)) return { error: `${s.label}: write a number` };
    if (s.min !== undefined && n < s.min) return { error: `${s.label}: at least ${s.min}` };
    if (s.max !== undefined && n > s.max) return { error: `${s.label}: at most ${s.max}` };
    return { value: n };
  }
  if (s.kind === "toggle") return { value: v === true || v === "true" };
  if (s.kind === "choice") return s.choices?.includes(String(v)) ? { value: String(v) } : { error: `${s.label}: pick one of the list` };
  if (s.kind === "text") {
    const t = String(v ?? "").trim();
    if (!t) return { error: `${s.label}: cannot be empty` };
    if (s.max && t.length > s.max) return { error: `${s.label}: at most ${s.max} characters` };
    return { value: t.slice(0, 500) };
  }
  const arr = (Array.isArray(v) ? v : String(v ?? "").split("\n")).map((x) => String(x).trim()).filter(Boolean);
  const uniq = [...new Map(arr.map((x) => [x.toLowerCase(), x])).values()];
  if (s.maxItems && uniq.length > s.maxItems) return { error: `${s.label}: at most ${s.maxItems} lines` };
  if (!uniq.length && !s.id.startsWith("neg.")) return { error: `${s.label}: needs at least one line` };
  return { value: uniq };
}

// ───────────── storage ─────────────

interface Stored { values: Record<string, unknown>; applied: Record<string, number>; updatedAt?: string; by?: string }
const keyOf = (ws: string) => `team_settings:${ws}`;

async function load(ws: string): Promise<Stored> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, keyOf(ws))).limit(1);
  try { const s = row ? JSON.parse(row.value) : null; return { values: s?.values ?? {}, applied: s?.applied ?? {}, updatedAt: s?.updatedAt, by: s?.by }; } catch { return { values: {}, applied: {} }; }
}
async function store(ws: string, s: Stored): Promise<void> {
  const value = JSON.stringify(s);
  await db.insert(platformSettings).values({ key: keyOf(ws), value }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
}

/** The team lists in memory = the saved ones, else the built-in best ones. */
function applyLists(values: Record<string, unknown>): void {
  for (const s of SETTINGS) if (s.list) {
    const v = (values[s.id] as string[] | undefined) ?? PRESET_DEFAULTS.get(s.id)!;
    s.list.splice(0, s.list.length, ...v);
  }
}

/** Workspace playbook versions = latest system version + the team's changes (only for playbooks with changes). */
async function materialize(ws: string, st: Stored): Promise<string[]> {
  const errors: string[] = [];
  for (const p of DEFAULT_PLAYBOOKS) {
    const mine = SETTINGS.filter((s) => s.targets?.some((t) => t.playbook === p.key) && st.values[s.id] !== undefined);
    if (!mine.length) {
      if (st.applied[p.key] !== undefined) {
        await db.update(agentPlaybooks).set({ isActive: false }).where(and(eq(agentPlaybooks.key, p.key), eq(agentPlaybooks.ownerUserId, ws)));
        delete st.applied[p.key];
      }
      continue;
    }
    const [sys] = await db.select().from(agentPlaybooks).where(and(eq(agentPlaybooks.key, p.key), isNull(agentPlaybooks.ownerUserId))).orderBy(desc(agentPlaybooks.version)).limit(1);
    if (!sys) continue;
    const def = structuredClone(sys.definition) as PlaybookDefinition;
    for (const s of mine) for (const t of s.targets!.filter((x) => x.playbook === p.key)) {
      if (!setAt(def, t.path, st.values[s.id])) errors.push(`${s.label}: this setting no longer exists in ${p.name}`);
    }
    const bad = checkPlaybookDefinition(def);
    if (bad.length) { errors.push(`${p.name}: ${bad.join("; ")}`); continue; }
    await db.update(agentPlaybooks).set({ isActive: false }).where(and(eq(agentPlaybooks.key, p.key), eq(agentPlaybooks.ownerUserId, ws)));
    await savePlaybookVersion(ws, p.key, def);
    st.applied[p.key] = sys.version;
  }
  return errors;
}

// ───────────── API ─────────────

export async function readSettings(ws: string) {
  const st = await load(ws);
  const groups = new Map<string, unknown[]>();
  for (const s of SETTINGS) {
    const def = defaultValue(s);
    const value = st.values[s.id] ?? def;
    if (!groups.has(s.group)) groups.set(s.group, []);
    groups.get(s.group)!.push({ id: s.id, label: s.label, help: s.help, kind: s.kind, unit: s.unit, choices: s.choices, min: s.min, max: s.max, value, defaultValue: def, changed: st.values[s.id] !== undefined });
  }
  return { groups: [...groups].map(([name, items]) => ({ name, items })), changedCount: Object.keys(st.values).length, updatedAt: st.updatedAt ?? null };
}

/** Saves changes ({id: value}); a value equal to the best one removes the change. */
export async function saveSettings(ws: string, actorEmail: string, changes: Record<string, unknown>): Promise<{ saved: number; errors: string[] }> {
  const st = await load(ws);
  const errors: string[] = []; let saved = 0;
  for (const [id, raw] of Object.entries(changes ?? {})) {
    const s = SETTINGS.find((x) => x.id === id);
    if (!s) { errors.push(`Unknown setting ${id}`); continue; }
    const c = cleanValue(s, raw);
    if (c.error) { errors.push(c.error); continue; }
    if (JSON.stringify(c.value) === JSON.stringify(defaultValue(s))) delete st.values[id]; else st.values[id] = c.value;
    saved++;
  }
  if (errors.length) return { saved: 0, errors };
  errors.push(...await materialize(ws, st));
  st.updatedAt = new Date().toISOString(); st.by = actorEmail;
  await store(ws, st);
  applyLists(st.values);
  return { saved, errors };
}

/** Back to the best settings: all of them, or only the given ones. */
export async function resetSettings(ws: string, actorEmail: string, ids?: string[]): Promise<{ reset: number; errors: string[] }> {
  const st = await load(ws);
  const list = ids?.length ? ids.filter((id) => id in st.values) : Object.keys(st.values);
  for (const id of list) delete st.values[id];
  const errors = await materialize(ws, st);
  st.updatedAt = new Date().toISOString(); st.by = actorEmail;
  await store(ws, st);
  applyLists(st.values);
  return { reset: list.length, errors };
}

/** At start (and before each run): team lists into memory; playbooks re-made on a newer system version. */
export async function syncTeamSettings(opts: { rematerialize?: boolean } = {}): Promise<void> {
  const rows = await db.select().from(platformSettings).where(like(platformSettings.key, "team_settings:%"));
  const all = rows.map((r) => { try { return { ws: r.key.slice("team_settings:".length), st: JSON.parse(r.value) as Stored, at: r.updatedAt }; } catch { return null; } }).filter(Boolean) as { ws: string; st: Stored; at: Date }[];
  // One team in practice: the latest saved lists apply.
  const latest = all.sort((a, b) => +b.at - +a.at)[0];
  applyLists(latest?.st.values ?? {});
  if (!opts.rematerialize) return;
  for (const { ws, st } of all) {
    st.values ??= {}; st.applied ??= {};
    const stale = await Promise.all(Object.entries(st.applied).map(async ([key, v]) => {
      const [sys] = await db.select({ version: agentPlaybooks.version }).from(agentPlaybooks).where(and(eq(agentPlaybooks.key, key), isNull(agentPlaybooks.ownerUserId))).orderBy(desc(agentPlaybooks.version)).limit(1);
      return sys && sys.version !== v;
    }));
    if (stale.some(Boolean)) {
      const errs = await materialize(ws, st);
      await store(ws, st);
      if (errs.length) logger.warn({ ws, errs }, "Team settings: some changes could not be applied to the new playbook versions");
      else logger.info({ ws }, "Team settings applied to the new playbook versions");
    }
  }
}
