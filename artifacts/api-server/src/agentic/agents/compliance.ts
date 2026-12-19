import type { Brief } from "../types.js";
import { collect } from "./validator.js";
import { builderKnown, restrictedBuilder } from "../playbooks/presets.js";

/**
 * Deterministic policy + legal layer (trainer rules C2-C4, C8-C10, G12, M6, M11, R2-R8).
 * Runs in VALIDATE: transforms the spec where policy dictates (e.g. housing age range),
 * returns hard errors (sent back to the composer) and warnings (shown at review).
 */

/** Regions where Meta requires a Special Ad Category for housing and Google restricts housing targeting. */
const HOUSING_REGULATED = new Set([
  "US", "CA", "GB", "CH", "NO", "IS", "LI",
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT",
  "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
]);
const GOOGLE_HOUSING_REGULATED = new Set(["US", "CA"]);

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
const PHONE = /(\+?\d[\d\s().-]{7,}\d)/;
const REPEATED_PUNCT = /([!?.,*$#@])\1+/;
const ALLOWED_CAPS = new Set(["RERA", "BHK", "NRI", "EMI", "HDFC", "SBI", "ICICI", "GST", "USA", "UAE", "UK", "FAQ", "ROI", "SEO", "PPC", "CRM", "SAAS", "B2B", "B2C", "PMAX", "AI", "IT", "MAHARERA", "HRERA", "GUJRERA", "TNRERA", "KRERA"]);
const RISKY_CLAIMS = [/\b#?\s?1\b(?=\s*(rated|choice|builder|developer|brand))/i, /\bno\.?\s?1\b/i, /\bnumber one\b/i, /\bcheapest\b/i, /\blowest price\b/i,
  /\bguaranteed?\b/i, /\bassured returns?\b/i, /\b\d+(\.\d+)?\s?% (returns?|yield|roi)\b/i, /\bcheaper than\b/i, /\bbetter than\b/i, /\brera approved\b/i];

export interface ComplianceResult {
  spec: unknown;
  errors: string[];
  warnings: string[];
  derived: { specialAdCategories: string[]; specialAdCategoryCountry: string[] };
}

function isRealEstate(brief: Brief) {
  return (brief.vertical ?? "").toLowerCase().replace(/[\s-]/g, "_") === "real_estate";
}

function textFields(spec: unknown, paths: string[]) {
  return paths.flatMap((p) => collect(spec, p)).filter((x) => typeof x.value === "string") as { at: string; value: string }[];
}

export function applyCompliance(platform: string, brief: Brief, specIn: unknown): ComplianceResult {
  const spec = structuredClone(specIn) as Record<string, any>;
  const errors: string[] = [];
  const warnings: string[] = [];
  const derived = { specialAdCategories: [] as string[], specialAdCategoryCountry: [] as string[] };
  const realEstate = isRealEstate(brief);

  // ── Countries this campaign reaches (Meta: explicit codes; Google: from brief names, best effort) ──
  const metaCountries = new Set<string>([
    ...collect(spec, "adSets[].targeting.countries[]").map((x) => String(x.value)),
    ...collect(spec, "countries[]").map((x) => String(x.value)),
    ...["adSets[].targeting.cities[]", "adSets[].targeting.regions[]", "cities[]", "regions[]"]
      .flatMap((p) => collect(spec, p)).map((x) => String((x.value as { countryCode?: string })?.countryCode ?? "")).filter(Boolean),
  ]);

  // ── Google editorial policy ──
  if (platform === "google_ads") {
    const fields = textFields(spec, [
      "adGroups[].rsa.headlines[]", "adGroups[].rsa.descriptions[]", "headlines[]", "longHeadlines[]", "descriptions[]",
      "callouts[]", "sitelinks[].linkText", "sitelinks[].description1", "sitelinks[].description2", "adTexts[]",
    ]);
    for (const { at, value } of fields) {
      if (EMOJI.test(value)) errors.push(`${at}: Google does not allow emoji ("${value}")`);
      if (REPEATED_PUNCT.test(value)) errors.push(`${at}: repeated punctuation is not allowed on Google ("${value}")`);
      const noRera = brief.reraNumber ? value.split(brief.reraNumber).join(" ") : value;
      if (PHONE.test(noRera)) errors.push(`${at}: phone numbers are not allowed in Google ad text — the call asset carries the number`);
      // The RERA number and other codes with digits (PRM/KA/RERA/1251/..., P51800012345) are registrations, not shouting.
      const shouty = noRera.split(/\s+/).filter((w) => w.length >= 4 && !/\d/.test(w) && /^[A-Z]+$/.test(w.replace(/[^A-Za-z]/g, "")) && !ALLOWED_CAPS.has(w.replace(/[^A-Za-z]/g, "")));
      if (shouty.length) errors.push(`${at}: avoid all-caps words (${shouty.join(", ")}) — Google editorial policy`);
      if (/headlines|linkText|callouts/.test(at) && value.includes("!")) errors.push(`${at}: no exclamation marks in headlines/short assets on Google`);
    }
  }

  // ── Claims (both platforms) ──
  const allText = textFields(spec, [
    "adGroups[].rsa.headlines[]", "adGroups[].rsa.descriptions[]", "headlines[]", "longHeadlines[]", "descriptions[]", "callouts[]",
    "ads[].headline", "ads[].primaryText", "ads[].description", "adTitle", "adBody", "adTexts[]",
  ]);
  const proof = `${brief.offers ?? ""} ${(brief.usps ?? []).join(" ")} ${brief.notes ?? ""}`.toLowerCase();
  for (const { at, value } of allText) {
    for (const rx of RISKY_CLAIMS) {
      const m = value.match(rx);
      if (m && !proof.includes(m[0].toLowerCase())) {
        errors.push(`${at}: claim "${m[0]}" is not backed by the brief — remove it or add proof to the brief`);
      }
    }
    if (brief.competitors?.some((c) => c && value.toLowerCase().includes(c.toLowerCase()))) {
      errors.push(`${at}: competitor names are not allowed in ad copy`);
    }
  }

  // ── Team copy rules (trainer doc 19 Dec 2026), every platform ──
  const copy = textFields(spec, [
    "adGroups[].rsa.headlines[]", "adGroups[].rsa.descriptions[]", "headlines[]", "longHeadlines[]", "longHeadline", "descriptions[]", "callouts[]",
    "sitelinks[].linkText", "sitelinks[].description1", "sitelinks[].description2", "structuredSnippet.values[]",
    "ads[].headline", "ads[].primaryText", "ads[].description", "adTitle", "adBody", "adTexts[]", "adGroups[].rsa.path1", "adGroups[].rsa.path2",
  ]);
  if (realEstate) for (const { at, value } of copy) {
    const w = value.match(/\b(home|homes|house|houses)\b/i);
    if (w) errors.push(`${at}: never use the word "${w[0]}" (team rule): say apartments, flats, residences, villas or plots instead`);
  }
  // Google reads 8+ digits in a row as a phone number (PHONE_NUMBER_IN_AD_TEXT, prohibited): the whole ad is refused.
  // Seen live: RERA "PM1180002502690" was refused as phone "18000250269". Phone numbers go in call / WhatsApp assets only.
  for (const { at, value } of copy) {
    const d = value.match(/\d{8,}/);
    if (d) errors.push(`${at}: "${d[0]}" is 8+ digits in a row, which Google refuses as a phone number in ad text: leave the number out (RERA numbers belong on the landing page; say "RERA Registered" instead)`);
  }
  const blocked = restrictedBuilder(brief);
  if (blocked) {
    for (const { at, value } of copy) if (new RegExp(`\\b${blocked}\\b`, "i").test(value)) {
      errors.push(`${at}: "${blocked}" is a trademark we may not use in ad text: name the project only (keywords may still use it)`);
    }
    warnings.push(`${blocked} is on the team's trademark list: ad text, the business name and keyword insertion use the project name only.`);
  } else if (realEstate && (brief.builderName || brief.businessName) && !builderKnown(brief)) {
    warnings.push(`Builder "${brief.builderName ?? brief.businessName}" is not on the team's allowed or not-allowed trademark lists: confirm the name may be used in ads.`);
  }
  if (brief.campaignFocus === "competitor" || blocked) {
    for (const { at, value } of copy) if (/\{keyword:/i.test(value)) {
      errors.push(`${at}: no keyword insertion {KeyWord:...} ${blocked ? `(it could print the trademark "${blocked}")` : "in competitor campaigns (it would print the competitor's name)"}: write the project + location as plain text`);
    }
  }
  // P7: a price may appear only when the brief (client / landing page) gives it.
  const priceProof = `${brief.startingPrice ?? ""} ${(brief.typologyPrices ?? []).join(" ")} ${brief.offers ?? ""} ${(brief.usps ?? []).join(" ")} ${brief.notes ?? ""}`.toLowerCase().replace(/\s+/g, "");
  for (const { at, value } of copy) {
    for (const m of value.matchAll(/₹\s?[\d.,]+\s?(crores|crore|cr|lakhs|lakh|lacs|lac|l|k)?/gi)) {
      const num = m[0].replace(/[^\d.]/g, "");
      if (num && !priceProof.includes(num)) errors.push(`${at}: price "${m[0].trim()}" is not in the brief: use only the starting price given (${brief.startingPrice ?? "none given"})`);
    }
  }

  // ── Google Search team template (H1..H6, D1) for real estate ──
  if (platform === "google_ads" && realEstate && Array.isArray(spec.adGroups)) {
    const projectWords = String(brief.projectName ?? brief.product ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 1 && !String(brief.builderName ?? brief.businessName ?? "").toLowerCase().split(/\s+/).includes(w));
    // "On Request" / "Coming soon" is not a number: then pricing headlines use price-intent text and D1 needs no ₹ amount.
    const price = brief.startingPrice && /\d/.test(brief.startingPrice) ? brief.startingPrice : null;
    (spec.adGroups as { rsa?: { headlines?: string[]; descriptions?: string[] } }[]).forEach((g, i) => {
      const h = g.rsa?.headlines ?? [];
      if (h.length && projectWords.length && !projectWords.some((w) => h[0].toLowerCase().includes(w))) errors.push(`adGroups[${i}].rsa.headlines[0] (H1, pinned 1st) must be developer + project name, e.g. "${blocked ? "" : `${brief.builderName ?? brief.businessName} `}${brief.projectName ?? brief.product}"`);
      if (h.length >= 6 && ![h[2], h[5]].every((x) => /₹|price|cost/i.test(x ?? ""))) errors.push(`adGroups[${i}].rsa: H3 and H6 (pinned 3rd) must be pricing headlines${price ? ` with ${price}` : ' (no price given: price-intent text such as "Get the Price List")'}`);
      if (price && g.rsa?.descriptions?.[0] && !/₹/.test(g.rsa.descriptions[0])) errors.push(`adGroups[${i}].rsa.descriptions[0] (D1) must carry developer + project + typology + price ${price} + location`);
      // Trainer: every description names the project (not only D1); generic lines without it are refused.
      const projWords = (brief.projectName ?? brief.product ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      if (projWords.length) (g.rsa?.descriptions ?? []).forEach((d, k) => {
        if (!projWords.some((w) => d.toLowerCase().includes(w))) errors.push(`adGroups[${i}].rsa.descriptions[${k}] (D${k + 1}) must name the project "${brief.projectName ?? brief.product}" and carry a real fact from the landing page / official website`);
      });
      const dki = h.filter((x) => /\{keyword:/i.test(x)).length;
      if (dki > 1) errors.push(`adGroups[${i}].rsa.headlines: at most one {KeyWord:...} headline (H4)`);
    });
  }

  // ── Real estate ──
  if (realEstate) {
    const indiaAudience = metaCountries.size === 0 ? true : metaCountries.has("IN");
    // Trainer doc 19 Dec 2026: the RERA number is no longer forced into every description (it goes in a callout).
    // RERA Act s.11(2) still asks every advert of a registered project to show the number + RERA website: reviewer note.
    if (indiaAudience && !brief.reraNumber && !brief.reraExempt) {
      warnings.push("No RERA number in the brief. The RERA Act (s.11(2)) asks every advert of a registered project to show its RERA number and the RERA website: add it if the project is registered.");
    }
    if (brief.reraNumber) {
      warnings.push(`RERA website for this project: ${brief.reraWebsite ?? "(add reraWebsite to the brief)"}; images must carry the state RERA QR code (mandatory in Maharashtra and UP; our rule: everywhere it was issued) — confirmed at go-live.`);
    }

    if (platform === "meta_ads") {
      const regulated = [...metaCountries].filter((c) => HOUSING_REGULATED.has(c));
      if (regulated.length) {
        derived.specialAdCategories = ["HOUSING"];
        derived.specialAdCategoryCountry = regulated;
        // Housing SAC: fixed age 18-65+, no gender targeting.
        for (const { value } of collect(spec, "adSets[].targeting")) {
          const t = value as Record<string, unknown>;
          if (t.ageMin !== 18 || t.ageMax !== 65 || t.genders) warnings.push(`Housing category: age set to 18-65 and gender removed for ${regulated.join(", ")}`);
          t.ageMin = 18; t.ageMax = 65; delete t.genders;
        }
        if (typeof spec.ageMin === "number") { spec.ageMin = 18; spec.ageMax = 65; }
        warnings.push(`Meta Special Ad Category HOUSING applied (countries: ${regulated.join(", ")}). Detailed targeting is limited in this category.`);
      }
    }
    if (platform === "google_ads") {
      const names = brief.locations.map((l) => l.toLowerCase());
      if (names.some((n) => /united states|usa|canada|\bus\b|toronto|vancouver|new york/.test(n))) {
        warnings.push("Google housing policy (US/Canada): no age, gender, parental/marital status or ZIP targeting. The engine sets none; do not add them manually.");
      }
    }
  }

  // ── B7: minimum daily budgets (USD guidance; only checked for USD/INR where the conversion is known) ──
  const usdPerUnit: Record<string, number> = { USD: 1, INR: 1 / 85 };
  const rate = usdPerUnit[(brief.currency ?? "").toUpperCase()];
  if (rate && brief.dailyBudget) {
    const usd = brief.dailyBudget * rate;
    const adSets = Array.isArray(spec.adSets) ? spec.adSets.length : 1;
    const min = platform === "meta_ads" ? 5 * adSets : /display/.test(String(brief.campaignType)) ? 5 : 10;
    // Shown in the account's own currency (never USD for an INR account).
    const cur = (brief.currency ?? "").toUpperCase();
    const fmt = (n: number) => cur === "INR" ? `₹${Math.round(n).toLocaleString("en-IN")}` : `${cur} ${n.toFixed(2)}`;
    const minLocal = min / rate;
    if (usd < min) warnings.push(`B7: daily budget ${fmt(brief.dailyBudget)} is below the ~${fmt(minLocal)}/day minimum guidance for this campaign type; delivery may be very limited.`);
  }

  // ── Meta financial / investment ──
  if (platform === "meta_ads" && /(invest|securit|mutual fund|stock|trading)/i.test(`${brief.product} ${brief.notes ?? ""}`)) {
    warnings.push("Securities/investment ads in India need SEBI verification in Meta Ads Manager before they can run.");
  }

  return { spec, errors, warnings, derived };
}
