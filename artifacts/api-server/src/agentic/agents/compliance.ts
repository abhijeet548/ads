import type { Brief } from "../types.js";
import { collect } from "./validator.js";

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

  // ── Real estate ──
  if (realEstate) {
    const indiaAudience = metaCountries.size === 0 ? true : metaCountries.has("IN");
    if (indiaAudience && !brief.reraNumber && !brief.reraExempt) {
      errors.push("Real estate in India: reraNumber is required in the brief (RERA Act s.11(2)), or set reraExempt with a reason");
    }
    if (brief.reraNumber) {
      // Every long text that a user always sees must carry the registration number.
      const mustCarry = platform === "google_ads"
        ? textFields(spec, ["adGroups[].rsa.descriptions[]", "descriptions[]"])
        : textFields(spec, ["ads[].primaryText", "adBody"]);
      for (const { at, value } of mustCarry) {
        if (!value.includes(brief.reraNumber)) errors.push(`${at}: must include the RERA number ${brief.reraNumber}`);
      }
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
