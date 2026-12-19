import type { Brief } from "../types.js";
import type { Research } from "./researcher.js";
import { defaultNegatives } from "../playbooks/presets.js";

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
  /** Target the team location presets resolved in research (city sets, NRI list, Dubai include/exclude). */
  locationPresets?: boolean;
  /** Put the RERA number in a callout when the brief has one (descriptions no longer must carry it). */
  reraCallout?: boolean;
  /** Name for competitor campaigns (brief.campaignFocus = competitor). */
  competitorCampaignName?: string;
}

export const slug = (s: string) =>
  s.normalize("NFKD").replace(/[^\w\s-]/g, " ").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");

const vertical = (b: Brief) => (b.vertical ?? "").toLowerCase().replace(/[\s-]/g, "_");

export function applyProcess(config: ProcessConfig | undefined, brief: Brief, specIn: unknown, research?: Research | null): { spec: unknown; notes: string[] } {
  if (!config || !specIn || typeof specIn !== "object") return { spec: specIn, notes: [] };
  if (config.appliesTo && vertical(brief) !== config.appliesTo) return { spec: specIn, notes: [] };
  const spec = structuredClone(specIn) as Record<string, any>;
  const notes: string[] = [];
  const builder = slug(brief.builderName ?? brief.businessName ?? "");
  const project = slug(brief.projectName ?? brief.product ?? "");
  // "zion" when the builder is already part of the product name ("Bollineni Zion") → avoid bollineni_bollineni_zion.
  const projectOnly = builder && project.startsWith(builder + "_") ? project.slice(builder.length + 1) : project;
  const base = [builder, projectOnly].filter(Boolean).join("_");

  const nameFormat = brief.campaignFocus === "competitor" ? (config.competitorCampaignName ?? config.campaignName) : config.campaignName;
  if (nameFormat && builder && projectOnly) {
    const name = nameFormat.replace("{builder}", builder).replace("{project}", projectOnly);
    if (spec.campaignName !== name) { spec.campaignName = name; notes.push(`Campaign named by the team format: ${name}`); }
  }

  const groups: any[] = Array.isArray(spec.adGroups) ? spec.adGroups : [];

  if (config.adGroupPrefix && base && groups.length) {
    const used = new Set<string>();
    for (const g of groups) {
      let theme = slug(String(g.name ?? ""));
      for (const w of [base, builder, projectOnly]) if (w && (theme === w || theme.startsWith(w + "_"))) theme = theme.slice(w.length).replace(/^_/, "");
      theme = theme.replace(/^(ad_?group|group)_?\d*_?/, "");
      let name = theme && !["core", "brand", "main", "general", "generic"].includes(theme) ? `${base}_${theme}` : base;
      for (let i = 2; used.has(name); i++) name = `${name.replace(/_\d+$/, "")}_${i}`;
      used.add(name);
      g.name = name.slice(0, 100);
    }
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

  if (config.biddingStrategy && spec.biddingStrategy && spec.biddingStrategy !== config.biddingStrategy) {
    notes.push(`Bidding set to ${config.biddingStrategy} (team rule; the AI suggested ${spec.biddingStrategy})`);
    spec.biddingStrategy = config.biddingStrategy;
    if (config.biddingStrategy !== "TARGET_CPA") delete spec.targetCpaMicros;
  }

  if ((spec.biddingStrategy ?? config.biddingStrategy) === "MANUAL_CPC" && groups.length) {
    const currency = (brief.currency ?? "").toUpperCase();
    const amount = brief.maxCpc ?? (config.manualCpc && currency === config.manualCpc.currency.toUpperCase() ? config.manualCpc.amount : undefined);
    if (amount && amount > 0) {
      for (const g of groups) g.cpcBidMicros = Math.round(amount * 1_000_000);
      notes.push(`Max CPC ${currency || ""} ${amount} on every ad group${brief.maxCpc ? " (from the brief)" : " (team default)"}`.replace("  ", " "));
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
    const positives = groups.flatMap((g) => (g.keywords ?? []).map((k: any) => String(k?.text ?? "")));
    const { add, skipped } = defaultNegatives(brief, positives);
    const posText = positives.join(" ").toLowerCase();
    const aiNeg: string[] = Array.isArray(spec.negativeKeywords) ? spec.negativeKeywords : [];
    // A negative that is a word of our own keywords would block them: drop it (AI ones too).
    const blocks = (n: string) => n.toLowerCase().split(/\s+/).every((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(posText));
    const keptAi = aiNeg.filter((n) => !blocks(n));
    const merged = [...new Map([...keptAi, ...add].map((n) => [n.toLowerCase().trim(), n.trim()])).values()].filter(Boolean);
    spec.negativeKeywords = merged;
    notes.push(`Negatives: ${merged.length} (team default list + ${keptAi.length} from the AI). Not added because this campaign's own searches use them: ${[...skipped, ...aiNeg.filter(blocks)].slice(0, 20).join(", ")}${skipped.length > 20 ? " …" : ""}`);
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
