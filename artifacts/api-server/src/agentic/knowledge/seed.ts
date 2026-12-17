/**
 * Starter knowledge datasets (approved). Everything added later arrives as a weekly proposal
 * and needs trainer approval (see knowledge/learner.ts).
 */
export interface SeedItem { dataset: string; scope: string; title: string; content: string; source: string; data?: unknown }

export const DATASETS: { key: string; name: string; purpose: string }[] = [
  { key: "platform_policies", name: "Platform policies & law", purpose: "Google/Meta ad policies and legal rules (RERA, ASCI, SEBI) the agents must respect." },
  { key: "format_specs", name: "Format specs", purpose: "Character, count and asset limits per ad format, from official docs." },
  { key: "copy_patterns", name: "Copy patterns", purpose: "Proven headline/description/primary-text structures per vertical and objective." },
  { key: "keyword_library", name: "Keyword & negative library", purpose: "Seed keywords, match-type guidance and standard negatives per vertical." },
  { key: "audience_library", name: "Audience library", purpose: "Meta interest search terms and Google audience themes per vertical." },
  { key: "benchmarks", name: "Benchmarks", purpose: "Typical CTR/CPC/CVR/CPA ranges by industry for optimizer judgement." },
  { key: "performance_learnings", name: "Account learnings", purpose: "What worked or failed in your own accounts, learned weekly." },
  { key: "api_versions", name: "Platform API versions", purpose: "Current API versions and sunset dates so integrations never silently break." },
  { key: "reviewer_feedback", name: "Reviewer feedback", purpose: "Patterns from your review notes and rejections, turned into rules." },
];

const G = "https://support.google.com/";
export const SEED_KNOWLEDGE: SeedItem[] = [
  // ── platform_policies
  { dataset: "platform_policies", scope: "google_ads", title: "Google editorial standards",
    content: "No emoji or non-standard symbols; no gimmicky capitalisation (FREE); no repeated punctuation (!!); no exclamation mark in headlines; no phone numbers in ad text (use a call asset); no unnecessary repetition across assets.",
    source: `${G}adspolicy/answer/6021546` },
  { dataset: "platform_policies", scope: "google_ads", title: "Google housing targeting (US/Canada)",
    content: "Housing ads aimed at the US or Canada cannot target by age, gender, parental status, marital status or ZIP/postal code (Canadian FSA is allowed).",
    source: `${G}adspolicy/answer/16701755` },
  { dataset: "platform_policies", scope: "meta_ads", title: "Meta Special Ad Category: Housing",
    content: "Property ads reaching the US, Canada and regulated European countries must declare HOUSING with special_ad_category_country. Age is fixed 18-65+, gender targeting is removed and detailed targeting is limited.",
    source: "https://developers.facebook.com/documentation/ads-commerce/marketing-api/audiences/special-ad-category" },
  { dataset: "platform_policies", scope: "meta_ads", title: "Meta personal attributes",
    content: "Copy must not assert or imply personal attributes (health, finances, religion, etc.). Write \"Find a home near your office\", not \"Are you struggling to find a home?\".",
    source: "https://transparency.meta.com/policies/ad-standards/" },
  { dataset: "platform_policies", scope: "vertical:real_estate", title: "RERA advertising (India)",
    content: "Every project ad shows the RERA registration number and the state RERA website (s.11(2)). Several states also require the project QR code on creatives. No advertising of unregistered projects (s.3).",
    source: "https://rera.ap.gov.in/RERA/Views/AdvertisementGuidelines.aspx" },
  { dataset: "platform_policies", scope: "all", title: "Claims and comparisons (ASCI)",
    content: "Superlatives (#1, best, cheapest), guaranteed outcomes, investment returns and comparisons with named competitors need documented proof in the brief; otherwise they are removed.",
    source: "ASCI Code (ascionline.in)" },

  // ── format_specs
  { dataset: "format_specs", scope: "google_ads", title: "Responsive search ad",
    content: "Up to 15 headlines (30 chars) and 4 descriptions (90 chars); paths 15 chars. Sitelink text 25, descriptions 35. Callouts 25. Snippet values 25.",
    source: "Google Ads Help: responsive search ads" },
  { dataset: "format_specs", scope: "google_ads", title: "Performance Max asset group",
    content: "3-15 headlines (30), 1-5 long headlines (90), 2-5 descriptions (90, one ≤60), business name 25; ≥1 landscape 1.91:1, ≥1 square, ≥1 square logo; 20 images max; up to 50 search themes of 80 chars.",
    source: `${G}google-ads/answer/14767319` },
  { dataset: "format_specs", scope: "google_ads", title: "Demand Gen image ad",
    content: "1-5 headlines (40, at least one ≤30), 1-5 descriptions (90), business name 25, square logo required, landscape 1.91:1 and/or square 1:1 images (portrait 4:5 optional), 20 images max, 5 MB per image, logo 150 KB.",
    source: `${G}google-ads/answer/17091672` },
  { dataset: "format_specs", scope: "meta_ads", title: "Meta single image ad",
    content: "Headline 40 chars, primary text visible up to ~125 chars before truncation, description 30. Image 1080x1080 (1:1) or 1080x1350 (4:5); 9:16 for Stories/Reels.",
    source: "https://www.facebook.com/business/ads-guide" },

  // ── copy_patterns
  { dataset: "copy_patterns", scope: "vertical:real_estate", title: "Real estate search headlines",
    content: "Cover: [Config] in [Locality] (\"3 BHK in Baner\"), price anchor if given (\"From ₹1.2 Cr\"), possession status, top 2 amenities, brand/project name, CTA (Book Site Visit, Get Brochure). Descriptions: lead with the strongest USP, then proof (RERA no., developer track record), then CTA.",
    source: "system" },
  { dataset: "copy_patterns", scope: "vertical:real_estate", title: "Real estate Meta primary text",
    content: "Line 1: location + configuration hook. Lines 2-4: three checkmark bullets (amenities, connectivity, offer). Last line: CTA + RERA number. Use project renders; avoid stock family photos.",
    source: "system" },
  { dataset: "copy_patterns", scope: "all", title: "Angle testing",
    content: "Give each ad in an ad set a distinct angle: benefit, offer/urgency, social proof, problem-solution. Never test two variables in one ad.",
    source: "system" },

  // ── keyword_library
  { dataset: "keyword_library", scope: "vertical:real_estate", title: "Real estate negatives",
    content: "rent, rental, pg, hostel, jobs, careers, salary, resale (unless resale project), plot (if apartments), commercial (if residential), interior, loan only, 1 rk (if not offered), olx, nobroker, magicbricks login.",
    source: "system" },
  { dataset: "keyword_library", scope: "vertical:real_estate", title: "Real estate keyword structure",
    content: "Ad groups by intent: [config]+[locality] (\"3 bhk flats in baner\"), project name/brand, \"new launch [city]\", \"ready to move [locality]\", NRI terms (\"property in pune for nri\") in NRI campaigns only. Phrase/Exact first.",
    source: "system" },

  // ── audience_library
  { dataset: "audience_library", scope: "vertical:real_estate", title: "Real estate audience signals",
    content: "Meta interest searches: real estate investing, home loans, luxury homes, property, interior design, Housing.com / 99acres users (as interests where available). Google: in-market Residential Properties, Real Estate; custom segment from competitor project names and portal URLs; client remarketing list as signal.",
    source: "system" },

  // ── benchmarks
  { dataset: "benchmarks", scope: "vertical:real_estate", title: "Real estate benchmarks (indicative)",
    content: "Google Search CTR ~3.7%, CVR ~2.5%; Meta CTR ~1.25%. Treat as starting points; account history overrides after 30 days.",
    source: "existing utilities tool" },

  // ── api_versions
  { dataset: "api_versions", scope: "google_ads", title: "Google Ads API",
    content: "Use v26 (released 14 Oct 2026; minor releases twice monthly). v20 sunset June 2026, v21 Aug 2026, v22 Oct 2026, v23 sunsets Feb 2027.",
    source: "https://developers.google.com/google-ads/api/docs/sunset-dates", data: { current: "v26" } },
  { dataset: "api_versions", scope: "meta_ads", title: "Meta Marketing API",
    content: "Code uses v25.0 (Feb 2026, still supported); v26.0 released 29 Jul 2026. v21.0 is removed 21 Jan 2027.",
    source: "https://developers.facebook.com/blog/post/2026/07/29/introducing-graph-api-v26-and-marketing-api-v26/", data: { current: "v25.0", latest: "v26.0" } },
];
