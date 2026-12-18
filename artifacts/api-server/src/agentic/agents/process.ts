import type { Brief } from "../types.js";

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
}

export const slug = (s: string) =>
  s.normalize("NFKD").replace(/[^\w\s-]/g, " ").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");

const vertical = (b: Brief) => (b.vertical ?? "").toLowerCase().replace(/[\s-]/g, "_");

export function applyProcess(config: ProcessConfig | undefined, brief: Brief, specIn: unknown): { spec: unknown; notes: string[] } {
  if (!config || !specIn || typeof specIn !== "object") return { spec: specIn, notes: [] };
  if (config.appliesTo && vertical(brief) !== config.appliesTo) return { spec: specIn, notes: [] };
  const spec = structuredClone(specIn) as Record<string, any>;
  const notes: string[] = [];
  const builder = slug(brief.builderName ?? brief.businessName ?? "");
  const project = slug(brief.projectName ?? brief.product ?? "");
  // "zion" when the builder is already part of the product name ("Bollineni Zion") → avoid bollineni_bollineni_zion.
  const projectOnly = builder && project.startsWith(builder + "_") ? project.slice(builder.length + 1) : project;
  const base = [builder, projectOnly].filter(Boolean).join("_");

  if (config.campaignName && builder && projectOnly) {
    const name = config.campaignName.replace("{builder}", builder).replace("{project}", projectOnly);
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

  return { spec, notes };
}
