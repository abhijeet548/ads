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
  /**
   * Brand theming (trainer, 19 Dec 2026): keywords made only of builder / project / location words go to their own
   * group: builder+project(+location) → core group, builder+location → {builder}_{location}, project+location →
   * {project}_{location}. Keywords with any other word (amenities, 2 bhk, price …) stay where the AI put them.
   */
  themeSplit?: boolean;
  /** Radius in km around each PIN code Google cannot target as a place (research.radiusPins). */
  pinRadiusKm?: number;
  /** Price + promotion assets from the AI's priceItems / promotion, kept only when every amount is in the sources. */
  priceAndPromotion?: boolean;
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
    // Same theme = same ad group: a second group that ends up with a used name is merged into the first (theming rule T14),
    // never kept as "<name>_2" with an overlapping theme.
    const byName = new Map<string, any>();
    const merged: string[] = [];
    for (const g of [...groups]) {
      let theme = slug(String(g.name ?? ""));
      for (const w of [base, builder, projectOnly]) if (w && (theme === w || theme.startsWith(w + "_"))) theme = theme.slice(w.length).replace(/^_/, "");
      theme = theme.replace(/^(ad_?group|group)_?\d*_?/, "").replace(/_\d+$/, "");
      const name = (theme && !["core", "brand", "main", "general", "generic"].includes(theme) ? `${base}_${theme}` : base).slice(0, 100);
      const first = byName.get(name);
      if (first && first !== g) {
        for (const k of g.keywords ?? []) if (!first.keywords.some((x: any) => String(x.text).toLowerCase() === String(k.text).toLowerCase())) first.keywords.push(k);
        groups.splice(groups.indexOf(g), 1);
        merged.push(`${g.name} → ${name}`);
        continue;
      }
      byName.set(name, g);
      g.name = name;
    }
    if (merged.length) notes.push(`Ad groups with the same theme merged: ${merged.join("; ")}`);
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

  if (config.pinRadiusKm && research?.radiusPins?.length) {
    spec.radiusPins = research.radiusPins.slice(0, 100);
    spec.radiusKm = config.pinRadiusKm;
    notes.push(`PIN codes targeted as ${config.pinRadiusKm} km radius each (Google has no PIN-code places): ${spec.radiusPins.join(", ")}`);
  }

  if (config.priceAndPromotion) priceAndPromotion(spec, brief, research ?? null, notes);

  if (config.themeSplit && builder && projectOnly && groups.length) {
    const moved = themeSplitBrand(groups, brief, builder, projectOnly, base);
    if (moved.length) notes.push(`Brand keywords re-grouped by theme (team rule T11): ${moved.slice(0, 12).join("; ")}${moved.length > 12 ? " …" : ""}`);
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

const FILLER = new Set(["in", "at", "by", "the", "of", "near", "new"]);
const tok = (x: string) => slug(x).split("_").filter(Boolean);
/** "royal" ≈ "royale", "queen" ≈ "queens": same word when one starts with the other (4+ letters). */
const same = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** Moves brand-only keywords to their theme group (see ProcessConfig.themeSplit). Returns what moved, for the reviewer. */
export function themeSplitBrand(groups: any[], brief: Brief, builder: string, projectOnly: string, base: string): string[] {
  const bTok = builder.split("_"), pTok = projectOnly.split("_");
  const places = [brief.sublocation, ...(brief.locations ?? [])].filter((x): x is string => !!x && !/^\d+$/.test(x.trim()))
    .map((x) => x.split(",")[0]).map((x) => ({ name: slug(x), t: tok(x) })).filter((x) => x.t.length);
  const moved: string[] = [];
  // Keywords the user placed themselves stay where the user put them.
  const userKw = new Set([...(brief.adGroupPlan ?? []).flatMap((g) => g.keywords), ...(brief.extraKeywords ?? [])].map((k) => k.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()));
  const core = groups.find((g) => g.name === base) ?? groups[0];
  const byName = new Map(groups.map((g) => [g.name, g]));
  for (const g of [...groups]) {
    if (!Array.isArray(g.keywords)) continue;
    const keep: any[] = [];
    for (const k of g.keywords) {
      if (userKw.has(String(k?.text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim())) { keep.push(k); continue; }
      const words = tok(String(k?.text ?? ""));
      const hasB = bTok.every((b) => words.some((w) => same(w, b)));
      const hasP = pTok.every((p) => words.some((w) => same(w, p)));
      const place = places.find((pl) => pl.t.every((t) => words.includes(t)));
      const rest = words.filter((w) => !(bTok.some((b) => same(w, b)) || pTok.some((p) => same(w, p)) || place?.t.includes(w) || FILLER.has(w)));
      let target: string | null = null;
      if (!rest.length && (hasB || hasP)) {
        if (hasB && hasP) target = core.name;
        else if (hasB && place) target = `${builder}_${place.name}`;
        else if (hasP && place) target = `${projectOnly}_${place.name}`;
        else if (hasP) target = core.name;
      }
      if (!target || target === g.name) { keep.push(k); continue; }
      let dest = byName.get(target);
      if (!dest) {
        dest = { ...structuredClone(g), name: target, keywords: [] };
        groups.push(dest); byName.set(target, dest);
      }
      if (!dest.keywords.some((x: any) => String(x.text).toLowerCase() === String(k.text).toLowerCase())) dest.keywords.push(k);
      moved.push(`"${k.text}" → ${target}`);
    }
    g.keywords = keep;
  }
  // A group left with no keywords (all were moved) is dropped.
  for (let i = groups.length - 1; i >= 0; i--) if (Array.isArray(groups[i].keywords) && !groups[i].keywords.length) groups.splice(i, 1);
  return moved;
}

/** "₹4 Cr*" → 40000000, "₹95 Lakh" → 9500000, "Rs 1,25,00,000" → 12500000, "₹2.5 L" → 250000. Null when no amount. */
export function parseInr(text: string): number | null {
  const t = text.toLowerCase().replace(/,/g, "");
  const m = /(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lac|l|k|thousand)?\b/.exec(t.replace(/₹|rs\.?|inr/g, " "));
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] ?? "";
  const mult = /^cr/.test(unit) ? 1e7 : /^(lakh|lac|l$)/.test(unit) ? 1e5 : /^(k|thousand)/.test(unit) ? 1e3 : 1;
  const v = Math.round(n * mult);
  return v > 0 ? v : null;
}

/** "₹ 4 Cr*" and "4 crore" both → "4cr"; used to check an amount is really written in the sources. */
const amountKey = (text: string) => text.toLowerCase().replace(/,/g, "").replace(/₹|rs\.?|inr|\*|\s+/g, "")
  .replace(/crores?/g, "cr").replace(/lakhs?|lacs?|lac/g, "l");

function priceAndPromotion(spec: Record<string, any>, brief: Brief, research: Research | null, notes: string[]) {
  const sources = amountKey([brief.startingPrice, ...(brief.typologyPrices ?? []), brief.offers, ...(brief.usps ?? []), brief.notes, ...(research?.pageFacts ?? []).map((p) => p.text)].filter(Boolean).join(" | "));
  const url = brief.landingPageUrl;
  const inSources = (txt: string) => { const k = amountKey(txt).replace(/[^0-9.a-z]/g, ""); return !!k && /\d/.test(k) && sources.includes(k); };

  // The AI left the items out but the brief lists prices per typology: build them from the brief by code.
  if ((!Array.isArray(spec.priceItems) || spec.priceItems.length < 3) && (brief.typologyPrices?.length ?? 0) >= 3) {
    spec.priceItems = brief.typologyPrices!.map((line) => {
      const m = /(₹|rs\.?|inr)?\s*[\d.,]+\s*(crores?|cr|lakhs?|lacs?|lac|l)\b\*?/i.exec(line);
      const before = (m ? line.slice(0, m.index) : line).replace(/[-–:|]+\s*$/, "").trim();
      const bhk = /^\s*(\d+(?:\.\d)?\s*bhk(?:\s*\+\s*\w+)?)/i.exec(before);
      const header = (bhk ? bhk[1] : before).replace(/\s+/g, " ").slice(0, 25) || "Apartment";
      const description = (bhk ? before.slice(bhk[0].length) : "").replace(/^[\s,-]+/, "").slice(0, 25) || (brief.typology ?? "Apartment").slice(0, 25);
      return { header, description, priceText: m?.[0] ?? "" };
    });
    notes.push("Price items taken from the brief's price per typology.");
  }
  if (Array.isArray(spec.priceItems) && spec.priceItems.length) {
    const kept: { header: string; description: string; price: number; finalUrl: string }[] = [];
    const dropped: string[] = [];
    const seen = new Set<string>();
    for (const it of spec.priceItems as { header: string; description: string; priceText: string }[]) {
      const price = parseInr(it.priceText ?? "");
      if (!price || !inSources(it.priceText) || seen.has(it.header.toLowerCase())) { dropped.push(`${it.header} ${it.priceText}`); continue; }
      seen.add(it.header.toLowerCase());
      kept.push({ header: it.header.slice(0, 25), description: it.description.slice(0, 25), price, finalUrl: url });
    }
    if (kept.length >= 3) {
      spec.priceAsset = { items: kept.slice(0, 8) };
      notes.push(`Price asset: ${kept.map((k) => `${k.header} from ₹${k.price.toLocaleString("en-IN")}`).join("; ")}${dropped.length ? ` (left out, price not found on the landing page / official site / brief: ${dropped.join(", ")})` : ""}`);
    } else notes.push(`Price asset not added: Google needs 3 priced items and only ${kept.length} real price(s) were found on the landing page / official site / brief${dropped.length ? ` (not found: ${dropped.join(", ")})` : ""}. Add "Price per typology" to the brief (e.g. "3 BHK 2,150 sq.ft ₹4 Cr*") to get one.`);
  } else notes.push("Price asset not added: no prices per typology / size on the landing page, official site or brief.");
  delete spec.priceItems;

  const p = spec.promotion as { target: string; offerText: string; moneyOffText?: string; percentOff?: number; promoCode?: string; endDate?: string } | undefined;
  if (p) {
    const money = p.moneyOffText && inSources(p.moneyOffText) ? parseInr(p.moneyOffText) : null;
    const pct = !money && p.percentOff && sources.includes(`${p.percentOff}%`) ? p.percentOff : null;
    if (money || pct) {
      spec.promotionAsset = { target: p.target.slice(0, 20), finalUrl: url, ...(money ? { moneyOff: money } : { percentOff: pct }), ...(p.promoCode ? { promoCode: p.promoCode } : {}), ...(p.endDate ? { endDate: p.endDate } : {}) };
      notes.push(`Promotion asset: ${p.target}: ${money ? `₹${money.toLocaleString("en-IN")} off` : `${pct}% off`} (from "${p.offerText.slice(0, 80)}")`);
    } else notes.push(`Promotion asset not added: "${p.offerText.slice(0, 80)}" has no ₹ or % discount written on the landing page / official site / brief, and Google refuses a promotion without one. The offer stays in the callouts.`);
  } else notes.push("Promotion asset not added: no ₹ or % discount offer on the landing page, official site or brief (Google needs an amount). Offers like \"First come, first serve\" go in the callouts.");
  delete spec.promotion;
}
