import type { Brief } from "../types.js";

/**
 * Team presets from the trainer doc "changes in the playbook" (19 Dec 2026): default negative keywords,
 * location sets per city / NRI / Dubai, trademark-restricted builders and display placements.
 * Applied by CODE (agents/process.ts, agents/researcher.ts, compliance.ts) so the AI cannot forget them.
 * Corrections we made to the doc are marked "CORRECTED" with the reason (also listed in docs/TRAINER_RULES.md).
 */

/**
 * Default negatives for Search (team list, 24 Dec 2026: "for now replace them with these"), India and Dubai alike.
 * The older doc lists are kept below (NEGATIVES_INDIA_DOC / NEGATIVES_UAE_DOC) to switch back to.
 */
export const NEGATIVES_TEAM: string[] = [
  "affordable", "career", "charges", "companies", "interior", "issues", "job", "latest", "layout", "legal", "limited", "list",
  "logo", "ltd", "maintenance", "metro", "model", "pdf", "photos", "private", "pvt", "railway", "reddit", "rent", "rental",
  "resale", "station", "video", "videos", "walkthrough",
];

export const NEGATIVES_INDIA_DOC: string[] = [
  "metro station", "pvt ltd", "private limited", "walkthrough video", "maintenance charges", "legal issues", "resale", "photos",
  "railway", "career", "job", "logo", "model", "rental", "list", "layout", "latest", "affordable", "pdf", "companies", "videos",
  "interior", "walkthrough", "reddit", "bin", "biryani", "bleaching", "blu", "blue", "boat", "bridge", "british", "brixham",
  "bronte", "buchen", "bungah", "byui", "cafe", "cake", "calatrava", "california", "camp", "can", "canal", "caratlane",
  "carnation", "carolina", "carpet", "carrefour", "cartoon", "center", "centre", "charlestown", "cheap", "check", "cheese", "chef",
  "chrysanthemum", "church", "cinnamon", "classifieds", "closing", "coastal", "code", "coimbatore", "colaba", "columbia",
  "community", "condominium", "constructions", "contracting", "contractor", "conway", "country", "course", "coursetia", "court",
  "covr", "creek", "crick", "cruise", "current", "customer", "daffodil", "daisy", "dallas", "damage", "dams", "dart", "dcdccu",
  "deira", "delay", "delivery", "deloitte", "deposit", "der", "development", "dew", "dewflower", "diani", "died", "difference",
  "directory", "discounted", "distinction", "documentry", "dog", "dolphin", "door", "dosari", "dr", "draught", "dream", "drink",
  "drive", "driven", "dudhwala", "dwarka", "dxb", "eagle", "ecos", "edificio", "edinburgh", "eleuthera", "elizabeth",
  "employments", "empty", "enterprises", "entry", "equipment", "escape", "euro", "europe", "fall", "famous", "fc", "fee", "fertig",
  "fertigstellung", "financial", "finder", "finished", "fiora", "fixed", "floating", "flower", "folks", "food", "forest", "form",
  "formed", "fortimo", "fraud", "full", "fund", "furnished", "garnet", "gate", "general", "geneva", "george", "global",
  "gohabitech", "handover", "happened", "hashmi", "heights", "heysham", "hilton", "hindi", "horsforth", "hostel", "hq", "hyatt",
  "hyper", "id", "ideas", "illegal", "important", "imt", "ingleside", "inn", "instagram", "interview", "ipoh", "iris", "islamabad",
  "island", "ita", "jakkur", "jamaica", "jayanagar", "jenna", "john", "joint", "jolla", "kalba", "karachi", "katihar", "kaufen",
  "kochi", "kreek", "krick", "krik", "kuehne", "llc", "last", "length", "lifestyle", "liwa", "lodge", "login", "looks", "love",
  "maidawas", "malls", "maltby", "management", "manager", "manila", "mankhool", "many", "marko", "mavrovich", "may", "mbl",
  "meaning", "mep", "mere", "metropolitan", "meydan", "miami", "michigan", "mmi", "modern", "modular", "mohammed", "monthly",
  "mooresville", "mosque", "most", "move", "mövenpick", "much", "munich", "nagel", "name", "names", "naseem", "nazimabad", "nbar",
  "nearby", "nearest", "negombo", "number", "oaks", "oasis", "odisha", "offices", "okada", "om101", "open", "opening",
  "opportunities", "origin", "out", "ouverture", "overlake", "own", "owns", "palau", "palladian", "panathur", "panchkula",
  "parking", "parkway", "parkways", "pattaya", "pearl", "penang", "penh", "percentage", "permit", "pezula", "phnom", "photoshoot",
  "phu", "phuket", "pik", "png", "polluted", "portal", "portland", "postal", "presidential", "prezzo", "prix", "process",
  "questions", "quran", "qureshi", "radisson", "rak", "rangan", "rashid", "rating", "reach", "ready", "reception", "recruitment",
  "regency", "registration", "relax", "rentals", "report", "reservation", "resort", "restaurants", "results", "rexburg", "ride",
  "river", "rizwan", "rolla", "rooftop", "room", "rooms", "rosea", "rotana", "route", "row", "royal", "rupees", "safe", "saffron",
  "saint", "sajan", "salary", "sales", "san", "sand", "sandakan", "scarborough", "sea", "seahorse", "select", "senopati",
  "senosta", "sentosa", "serviced", "shaikh", "springfield", "staff", "star", "super", "surf", "surfing", "sustainable", "sway",
  "swiss", "sydney", "taj", "takepart", "tanjung", "taupo", "tci", "tecom", "tennis", "tge", "thani", "thrissur", "through",
  "tinh", "torre", "tracy", "trailer", "tree", "trend", "tripadvisor", "tulip", "tutor", "twitter", "una", "unit", "uniti",
  "unnamed", "updates", "v3", "vallarta", "vendita", "venture", "vienna", "view", "views", "vistas", "waco", "wake", "walk",
  "wann", "want", "ward", "warda", "wayzata", "webcam", "website", "west", "westport", "when", "who", "will", "winchester", "wird",
  "work", "world", "yacht", "yanbu", "yasser", "years", "zafran", "zimmer", "zip", "zomato", "zoom"
];

export const NEGATIVES_UAE_DOC: string[] = [
  "monte carlo", "google map", "workshop", "malta", "violet", "ibiza", "brookfield", "casablanca", "claret", "brava", "akoya",
  "oxygen", "basswood", "trixis", "amargo", "janusia", "juniper", "mulberry", "prestige", "primrose", "sycamore", "construction",
  "lagoons", "mykonos", "santorini", "cavalli", "portofino", "trump", "utopia", "where", "aquilegia", "artesia", "camelia",
  "costa", "scegc", "silver", "valencia", "2020", "2021", "3408", "26x7", "6th", "aashram", "about", "academy", "accommodation",
  "acheter", "actual", "adamus", "affitto", "africa", "airbnb", "aktuell", "allies", "almas", "althea", "ambani", "ambassador",
  "amber", "amethyst", "anees", "antonio", "aquamarine", "architect", "area", "arena", "aruba", "aspire", "aster", "average",
  "azalea", "bin", "biryani", "bleaching", "blu", "blue", "boat", "bridge", "british", "brixham", "bronte", "buchen", "bungah",
  "byui", "cafe", "cake", "calatrava", "california", "camp", "can", "canal", "caratlane", "carnation", "carolina", "carpet",
  "carrefour", "cartoon", "center", "centre", "charlestown", "cheap", "check", "cheese", "chef", "chrysanthemum", "church",
  "cinnamon", "classifieds", "closing", "coastal", "code", "coimbatore", "colaba", "columbia", "community", "condominium",
  "constructions", "contracting", "contractor", "conway", "country", "course", "coursetia", "court", "covr", "creek", "crick",
  "cruise", "current", "customer", "daffodil", "daisy", "dallas", "damage", "dams", "dart", "dcdccu", "deira", "delay", "delivery",
  "deloitte", "deposit", "der", "development", "dew", "dewflower", "diani", "died", "difference", "directory", "discounted",
  "distinction", "documentry", "dog", "dolphin", "door", "dosari", "dr", "draught", "dream", "drink", "drive", "driven",
  "dudhwala", "dwarka", "dxb"
];

/**
 * CORRECTED: words in the doc lists that real buyers of THIS project type in, so as negatives they would block our
 * own best searches ("<project> ready to move", "<project> contact number", "<project> website", "<project> plot layout",
 * "how much is <project>", "<project> sales office", "<project> handover date", "dxb" = Dubai). Never added.
 */
export const NEGATIVE_NEVER = new Set([
  "ready", "move", "much", "number", "sales", "website", "handover", "delivery", "open", "when", "will",
  "nearby", "nearest", "view", "views", "unit", "furnished", "check", "can", "registration", "rupees", "process",
  "current", "dxb", "area", "where", "possession", "price", "booking", "brochure", "floor", "site", "visit",
]);

/** City presets (India). Keys are matched against the brief's locations. Names are resolved to Google geo IDs by research. */
export const CITY_LOCATIONS: { match: RegExp; label: string; names: string[] }[] = [
  { match: /\bgreater noida\b|\bnoida\b/i, label: "Noida", names: ["Delhi, India", "New Delhi, Delhi, India", "Noida, Uttar Pradesh, India", "Greater Noida, Uttar Pradesh, India", "Ghaziabad, Uttar Pradesh, India"] },
  { match: /\bgurgaon\b|\bgurugram\b/i, label: "Gurgaon", names: ["Delhi, India", "New Delhi, Delhi, India", "Gurugram, Haryana, India", "Faridabad, Haryana, India"] },
  { match: /\bnew delhi\b|\bdelhi\b|\bncr\b/i, label: "Delhi", names: ["Delhi, India", "New Delhi, Delhi, India", "Faridabad, Haryana, India", "Ghaziabad, Uttar Pradesh, India", "Gurugram, Haryana, India", "Noida, Uttar Pradesh, India", "Greater Noida, Uttar Pradesh, India"] },
  { match: /\bpune\b/i, label: "Pune", names: ["Pune, Maharashtra, India"] },
  { match: /\bmumbai\b|\bthane\b|\bnavi mumbai\b|\bpanvel\b|\bkalyan\b|\bdombivli\b/i, label: "Mumbai", names: ["Mumbai, Maharashtra, India", "Navi Mumbai, Maharashtra, India", "Thane, Maharashtra, India", "Panvel, Maharashtra, India", "Kalyan, Maharashtra, India", "Dombivli, Maharashtra, India"] },
  { match: /\bbangalore\b|\bbengaluru\b/i, label: "Bangalore", names: ["Bengaluru, Karnataka, India"] },
  { match: /\bchennai\b/i, label: "Chennai", names: ["Chennai, Tamil Nadu, India"] },
  { match: /\blucknow\b/i, label: "Lucknow", names: ["Lucknow, Uttar Pradesh, India", "Lucknow Division, Uttar Pradesh, India", "Lakhimpur, Uttar Pradesh, India", "Sitapur, Uttar Pradesh, India", "Hardoi, Uttar Pradesh, India"] },
  { match: /\bhyderabad\b|\bsecunderabad\b/i, label: "Hyderabad", names: ["Hyderabad, Telangana, India"] },
  { match: /\bkerala\b|\bkochi\b|\bcochin\b|\bkozhikode\b|\bcalicut\b|\bthiruvananthapuram\b|\btrivandrum\b/i, label: "Kerala", names: ["Kerala, India", "Kochi, Kerala, India", "Kozhikode, Kerala, India", "Thiruvananthapuram, Kerala, India"] },
  { match: /\bhimachal\b|\bshimla\b|\bkasauli\b|\bmashobra\b/i, label: "Himachal Pradesh", names: ["Himachal Pradesh, India", "Kasauli, Himachal Pradesh, India", "Mashobra, Himachal Pradesh, India", "Shimla, Himachal Pradesh, India"] },
  { match: /\bgoa\b/i, label: "Goa", names: ["Goa, India"] },
  // As given by the team: Nagpur projects also target Delhi NCR, Pune and Mumbai buyers.
  { match: /\bnagpur\b/i, label: "Nagpur", names: ["Nagpur, Maharashtra, India", "Delhi, India", "New Delhi, Delhi, India", "Faridabad, Haryana, India", "Ghaziabad, Uttar Pradesh, India", "Gurugram, Haryana, India", "Noida, Uttar Pradesh, India", "Greater Noida, Uttar Pradesh, India", "Pune, Maharashtra, India", "Mumbai, Maharashtra, India", "Navi Mumbai, Maharashtra, India", "Thane, Maharashtra, India", "Panvel, Maharashtra, India", "Kalyan, Maharashtra, India", "Dombivli, Maharashtra, India"] },
  { match: /\bjaipur\b/i, label: "Jaipur", names: ["Jaipur, Rajasthan, India"] },
  { match: /\bzirakpur\b|\bpunjab\b|\bmohali\b|\bchandigarh\b|\bpanchkula\b|\bdera ?bassi\b|\bamritsar\b/i, label: "Zirakpur / Punjab", names: ["Punjab, India", "Chandigarh, India", "Amritsar, Punjab, India", "Mohali, Punjab, India", "Panchkula, Haryana, India", "Dera Bassi, Punjab, India"] },
];

/** One NRI campaign with all these places (the doc's list); India is excluded in it. */
export const NRI_LOCATIONS: string[] = [
  "Australia", "Austria", "Bahrain", "Belgium", "Canada", "Colombia", "Denmark", "Finland", "France", "Germany", "Greece", "Hong Kong",
  "Hungary", "Indonesia", "Ireland", "Italy", "Japan", "Kuwait", "Malaysia", "Maldives", "Mauritius", "Mexico", "Oman", "Netherlands",
  "New Zealand", "Philippines", "Poland", "Portugal", "Qatar", "Romania", "Russia", "Singapore", "Spain", "Sweden", "Switzerland", "Thailand",
  "United Kingdom", "United States", "United Arab Emirates", "Saudi Arabia",
  "Abu Dhabi, United Arab Emirates", "Dubai, United Arab Emirates", "Sharjah, United Arab Emirates",
  "Doha, Qatar", "Riyadh, Saudi Arabia", "Muscat Governorate, Oman", "Kuala Lumpur, Malaysia", "Bangkok, Thailand", "Phuket, Thailand",
  "Jakarta, Indonesia", "Hong Kong Island, Hong Kong",
  "Sydney, New South Wales, Australia", "Melbourne, Victoria, Australia", "Brisbane, Queensland, Australia", "Adelaide, South Australia, Australia", "Perth, Western Australia, Australia",
  "Auckland, New Zealand", "Vienna, Austria", "Zurich, Switzerland", "Geneva, Switzerland", "Barcelona, Spain", "Helsinki, Finland",
  "Amsterdam, Netherlands", "Rotterdam, Netherlands", "The Hague, Netherlands", "Stockholm, Sweden", "Dublin, Ireland", "Naples, Italy",
  "London, England, United Kingdom", "Manchester, England, United Kingdom", "Coventry, England, United Kingdom", "Durham, England, United Kingdom",
  "Burnley, England, United Kingdom", "Cambridgeshire, England, United Kingdom", "Edinburgh, Scotland, United Kingdom", "Glasgow, Scotland, United Kingdom",
  "Toronto, Ontario, Canada", "British Columbia, Canada", "Ontario, Canada",
  "New York, New York, United States", "San Francisco, California, United States", "San Jose, California, United States", "Santa Clara, California, United States",
  "Los Angeles, California, United States", "Irvine, California, United States", "Mountain View, California, United States", "Redwood City, California, United States",
  "Seattle, Washington, United States", "Bellevue, Washington, United States", "Redmond, Washington, United States", "Chicago, Illinois, United States",
  "Dallas, Texas, United States", "Houston, Texas, United States", "Plano, Texas, United States", "Austin, Texas, United States", "San Antonio, Texas, United States",
  "Atlanta, Georgia, United States", "Boston, Massachusetts, United States", "Philadelphia, Pennsylvania, United States", "Pittsburgh, Pennsylvania, United States",
  "Detroit, Michigan, United States", "Denver, Colorado, United States", "Miami, Florida, United States", "Orlando, Florida, United States", "Tampa, Florida, United States",
  "Charlotte, North Carolina, United States", "Minneapolis, Minnesota, United States", "Phoenix, Arizona, United States", "Scottsdale, Arizona, United States",
  "Las Vegas, Nevada, United States", "Portland, Oregon, United States", "Washington, District of Columbia, United States", "New Jersey, United States",
];

/**
 * Dubai / UAE projects (doc "dubai mein include / exclude").
 * CORRECTED: the doc includes Cape Town but excludes all of Western Cape (Cape Town is inside it, so the exclusion would win
 * and Cape Town could never be reached). We keep Cape Town and drop the Western Cape exclusion.
 */
export const DUBAI_INCLUDE: string[] = [
  "United Arab Emirates", "Dubai, United Arab Emirates", "Abu Dhabi, United Arab Emirates", "Ras Al Khaimah, United Arab Emirates",
  "Dubai Marina, Dubai, United Arab Emirates", "Dubai Silicon Oasis, Dubai, United Arab Emirates", "Dubai Festival City, Dubai, United Arab Emirates",
  "Dubai Sports City, Dubai, United Arab Emirates", "Dubai Investments Park, Dubai, United Arab Emirates",
  "United Kingdom", "United States", "Canada", "Australia", "Germany", "France", "Netherlands", "Switzerland", "Singapore", "China",
  "San Francisco, California, United States", "Dallas, Texas, United States", "Miami, Florida, United States", "Chicago, Illinois, United States",
  "Cape Town, Western Cape, South Africa",
];
export const DUBAI_EXCLUDE: string[] = [
  "India", "Italy", "Qatar", "Central African Republic", "Algeria", "Iraq", "Lebanon", "Senegal", "Yemen", "Oman", "Saudi Arabia", "Morocco",
  "Kuwait", "Libya", "Bahrain", "Turkey", "Jordan", "KwaZulu-Natal, South Africa", "Johannesburg, Gauteng, South Africa", "Gauteng, South Africa",
  "Punjab, Pakistan", "Sharjah, United Arab Emirates", "Umm Al Quwain, United Arab Emirates",
];

/** Builders whose names must NOT appear in ad text (trademark complaints). Keywords may still use them. */
export const RESTRICTED_BUILDERS = ["Brigade", "Damac", "DLF", "Godrej", "Lodha", "Mahindra", "Prestige", "Provident", "Rustomjee", "Sobha", "Trident"];
/** Builders the team confirmed can be named in ads. Anything on neither list gets a reviewer note. */
export const ALLOWED_BUILDERS = [
  "4S", "Abhee", "Abhinandan", "ACE", "AIPL", "Amberstone", "Ampa", "Anugrah", "Arihant", "Arkade", "Arvind", "Ashiana", "Assetz", "Auricas", "Baya",
  "Bestech", "Bhartiya City", "Binghatti", "BPTP", "Central Park", "Century", "CKPC", "Conscient", "CRC", "Cybercity", "Danube", "DNB", "DRA", "Elan",
  "Eldeco", "Experion", "Ganga", "Gaur", "GHD", "Goyal", "Group 108", "GYGY", "Jashn", "Kalpataru", "Krisumi", "L&T", "M3M", "Majestique", "Mana",
  "Skanda", "Maximus City", "Migsun", "Nambiar", "NBR", "Nimbus", "Nirala Estate", "Nova", "Omaxe", "Organo", "Paras", "Piramal", "Poojitha",
  "Prateek", "Pristine", "Purvankara", "Puravankara", "Pyramid", "Raheja", "Ramky", "Regency", "Reportage", "Rishita", "ROF", "Roots", "Sattva", "Shriram",
  "Signature", "Sikka", "Smartworld", "SPJ", "SS", "Sunteck", "Trehan", "Trendsquare", "Tribeca", "Trinity", "Tulip", "Unity", "Urbanrise", "Whiteland", "Zak",
];

const norm = (s: unknown) => String(s ?? "").toLowerCase();
const wordIn = (name: string, text: string) => new RegExp(`(^|[^a-z0-9])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(text.toLowerCase());

/** The builder of this brief when it is on the restricted list (e.g. "Godrej"), else null. */
export function restrictedBuilder(brief: Partial<Brief>): string | null {
  const text = [brief.builderName, brief.businessName, brief.projectName, brief.product].map(norm).join(" ");
  return RESTRICTED_BUILDERS.find((b) => wordIn(b, text)) ?? null;
}
export function builderKnown(brief: Partial<Brief>): boolean {
  const text = [brief.builderName, brief.businessName].map(norm).join(" ");
  return [...RESTRICTED_BUILDERS, ...ALLOWED_BUILDERS].some((b) => wordIn(b, text));
}

export type Market = "india" | "nri" | "uae";
const UAE_RX = /\b(dubai|uae|united arab emirates|abu dhabi|sharjah|ras al khaimah|ajman)\b/i;
/** india (default), nri (one campaign for all NRI places) or uae (a Dubai/UAE project). */
export function marketOf(brief: Partial<Brief>): Market {
  const m = norm((brief as { market?: string }).market);
  if (m === "nri" || m === "uae" || m === "india") return m;
  const locs = (brief.locations ?? []).join(" ");
  if (/\bnri\b/i.test(locs)) return "nri";
  if (UAE_RX.test(locs)) return "uae";
  return "india";
}

/** Places to target and exclude, by market and city presets. Brief places are always kept (pin codes, sub-areas). */
export function locationPlan(brief: Partial<Brief>, extra: string[] = []): { include: string[]; exclude: string[]; presets: string[] } {
  const market = marketOf(brief);
  const own = (brief.locations ?? []).filter((l) => !/^\s*nri\s*$/i.test(l));
  const include: string[] = [];
  const exclude: string[] = [];
  const presets: string[] = [];
  if (market === "nri") { include.push(...NRI_LOCATIONS); exclude.push("India"); presets.push("NRI"); }
  else if (market === "uae") { include.push(...DUBAI_INCLUDE); exclude.push(...DUBAI_EXCLUDE); presets.push("Dubai"); }
  else {
    const text = own.join(" | ");
    for (const c of CITY_LOCATIONS) if (c.match.test(text)) {
      include.push(...c.names); presets.push(c.label);
      if (c.label === "Noida" || c.label === "Gurgaon") break; // more specific than "Delhi"
    }
  }
  const uniq = (a: string[]) => [...new Map(a.map((x) => [x.toLowerCase().trim(), x.trim()])).values()].filter(Boolean);
  return { include: uniq([...own, ...include, ...extra]), exclude: uniq(exclude), presets };
}

/**
 * Default negatives for the market, minus words that would block this campaign's own searches:
 * anything in its keywords, builder / project / sub-location / location names, plus NEGATIVE_NEVER.
 */
export function defaultNegatives(brief: Partial<Brief>, positiveTexts: string[]): { add: string[]; skipped: string[] } {
  const list = NEGATIVES_TEAM;
  const own = [
    ...positiveTexts, brief.builderName, brief.businessName, brief.projectName, brief.product, brief.sublocation,
    ...(brief.locations ?? []),
  ].map(norm).join(" ");
  const add: string[] = [];
  const skipped: string[] = [];
  for (const w of list) {
    const parts = w.split(/\s+/);
    if (NEGATIVE_NEVER.has(w) || parts.some((p) => wordIn(p, own))) skipped.push(w);
    else add.push(w);
  }
  return { add, skipped };
}

// ───────────── Display defaults (doc "display campaigns") ─────────────
export const DISPLAY_DEFAULTS = {
  languages: ["en"],
  excludeTv: true,
  presenceOnly: true,
  minAndroidVersion: 14,
  minIosVersion: 17,
  placements: [
    "m.moneycontrol.com", "www.news18.com", "www.moneycontrol.com", "www.india.com", "bharat.republicworld.com", "zeenews.india.com", "www.news24.com",
    "fintrakk.com", "www.safalniveshak.com", "www.business-standard.com", "www.msn.com/en-in", "www.ndtv.com/business", "www.livemint.com",
    "news24online.com", "economictimes.indiatimes.com/markets", "www.ndtv.com", "english.newsnationtv.com/live-tv", "www.indiatimes.com",
    "www.relakhs.com", "www.newsnationtv.com", "timesofindia.indiatimes.com", "www.bemoneyaware.com/blog", "www.abplive.com", "www.cnbc.com/finance",
    "www.nseindia.com", "moneygyaan.com", "www.thequint.com", "finance.yahoo.com/news", "www.screener.in", "www.indiatvnews.com", "ibn7.in",
    "www.news18.com/cnn-news.html", "www.goodreturns.in", "www.euronews.com", "www.moneytap.com", "moneyexcel.com", "www.investing.com",
    "www.investopedia.com", "in.news.yahoo.com", "zoom.us", "www.apnaplan.com", "www.bloombergquint.com", "taxguru.in", "www.timesnownews.com",
    "ddnews.gov.in", "www.cashoverflow.in", "economictimes.indiatimes.com/et-now", "edition.cnn.com", "www.basunivesh.com", "indianexpress.com",
    "www.sudarshannews.in", "www.olx.in/real-estate_c3/q-commercial-shop", "www.republicworld.com", "www.indiatoday.in", "www.foxnews.com",
    "www.valueresearchonline.com", "www.aajtak.in", "www.zeebiz.com/live-tv", "rstv.nic.in", "www.bseindia.com", "www.onemint.com",
    "finance.yahoo.com", "news.google.com", "www.forbes.com", "www.medicalnewstoday.com",
  ],
  youtubeChannels: [
    "UCKifUl3ND-f9y52-HVMBAzw", "UCGpWLVEy0nXHrsi1OChsDHg", "UCE8lDzN8Wp1_uSA819fIOrw", "UCFcOuryUPO6YFi8tDnBhvAg", "UC54bSAgX-yeLaweaUIVmdaA",
    "UCyR2KRHYlUnZPt2HNnFl3WQ", "UC2J3bc25AAwMprbMk4o4jsg", "UCPrKtf2TNUljR8nMOM5ghYg", "UCw6LqV2KUUaidW912nS2Izw", "UCRtEWt48CRchY1X_5CWSrPw",
    "UCIO3R_HyzhZoClQPz8kYmvw", "UCZclXYJ5oI-d36J3wbpHhbA", "UCNqBY4bm_Lbr7RokOFAS8Qw",
  ],
  /** "1-<id>" = Apple App Store, "2-<package>" = Google Play (Google Ads app id format). */
  mobileApps: [
    "1-448142450", "2-com.truecaller", "1-377869410", "2-com.forestvpn.prxoyfree.speed", "2-com.mylocationfind",
    "2-com.wave.keyboard.theme.diamondanimatedkeyboard", "2-com.bettertec.ravo.app", "2-com.fast.cleaner.cpu.cool.powerful",
  ],
  excludedAppCategories: [
    "Apple App Store > Utilities", "Google Play > Health & Fitness", "Google Play > Games > Racing", "Google Play > Family", "Apple App Store > Shopping",
    "Google Play > Medical", "Google Play > Education", "Google Play > Shopping", "Google Play > Simulation", "Google Play > Games > Casino",
    "Google Play > Entertainment", "Apple App Store > Education", "Apple App Store > Games", "Google Play > Tools", "Google Play > Finance",
  ],
  excludedPlacements: [] as string[], // filled below (long list)
};
DISPLAY_DEFAULTS.excludedPlacements = `black-satta.com sattakingrecords.com instamod.net najox.com hot-satta.in amarujala.com entersgame.com rhino-news.com sattakingfast.net
sattaking-ghaziabad.com newzmenia.com onmohub.com vidmateapp.win bombgames.net happy-lifehacks.com sattashop.com abcalphagame.com satnanews.net liveworksheets.com
soidc.com satta-king.com prabhatkhabar.com cricbuzz.com hippofunnygame.com satta-king.online feedure.com scorenga.com urlocean.in mytechnicalvoice.com
satta-company.com supereasygame.com prabhasakshi.com learncbse.in nba24hnews.com hippoobox.com premiumebooks.xyz kaisekareinhindime.com thenewzthing.com vivo.com
jansatta.com yad.com sarkariresult.com gbapps.net myrationcard.in tv9telugu.com hogatoga.com h5scene.com techymedies.com codecomets.com pmmodiyojanaye.in sppvip.com
wowdare.xyz onlinesattaking.in atmegame.com viklangshaadi.com quizzop.com drtoptech.com satta-king.in tips-and-tricks.co handresearch.com cinemamovie.in
articlesvally.com zestradar.com zisgames.com 24x7sattaking.mobi pinkvilla.com wowcoolwow.com financialexpress.com hindisahayta.in machine-liker.com oneindia.com
812games.com cleverst.com mycutebaby.in bhagirathexp.in ruogame.com lymini.com mediafire.com satta-king-up.com sportskeeda.com sattasport.com ibloggs.com
sarkariyojnaa.com huyenbi.net paliwalwani.com taptapking.com hindisoftonic.com dailyindia.in koimoi.com indeedfinance.com youtube.com youngreviews.com gamezop.com
yrgamer.com sudarshannews.in satta-king-fast.net ludigames.com searchom.com newstracklive.com servicewebly.com insfree.net newsbytesapp.com resultsatta.xyz
technologyworlds.xyz reviewmentor.com news9live.com mytaprana.in bgsbuniversity.org mentmag.com curvefoot.com tengame.net theprint.in softmany.com accuweather.com
sattakingy.in hoopgame.net reoranjantech.com jankari00.com navbharattimes.com aifreegame.com shaalaa.com topperlearning.com itinsideronline.com heyfriend.in
thehansindia.com apnnewz.club autocarindia.com sattabaazar.in palogames.com uptapgames.com russian-dating.com tinygames123.com nowfastanswer.com an1.com thisday.app
sxprojects.net blacksattakings.com itbusinessinsider.com bluewamods.com satta-king.org patrika.com mealsan.com indiaresults.com thewire.in yoshare.net
khabarbharattak.com sarkarihindistatus.in webdunia.com pikashow.tv aabbgames.com punjabkesari.in bollywoodhungama.com blogspot.com lolzz.me gangsofgamer.com
educationhouse.in baby4y.com blacksattamd.net telegraphindia.com sarkarisavera.com intelligenceinsoftware.com dob5.com qureka.com onlineforms.in haribhoomi.com
friendsforever.world jobkaka.com ibabyinfo.com webhostingtips.club sattarani.com storysaver.net buzztribe.news news18.com rewariyasat.com rojgar.live ibc24.in
aajtak.in shortpedia.com yiv.com gamepix.com vipsattaking.com indiatoday.in apkiz.com tcp24.news satta-king-black.com indiatimes.com sizzlfy.com timesofhimachal.in
jeevarajtamil.com lookjoys.com 3fungames.com yojanaschemehindi.com mama.tv theliberalworld.com gamemonetize.co tipstricks247.com intoday.in gamemaster.fun
satta-master.in kongutimes.com hostfamilyanswers.com abplive.com aajtakhd.com aiwigame.com senthil.name seeziskids.com indiatv.in intersgames.com softgoza.com
haryanaekhabar.com lottery-sambad.co.in ucnewshindi.com satta-xpress.com ba-bamail.com taboolanews.com sattakingking.com akingsatta.in kivitu.com kikibom.com
sanskrit.fun pmmodiyojanaa.in ufreegames.com heatfeed.com tv9hindi.com contactbhaiya.com yupcard.com gamesky.fun deccanherald.com newspointapp.com yof.com
usanewstoday.club instafinsta.com lokogitibangla.in india.com gameskite.com`.split(/\s+/).filter(Boolean);

/**
 * CORRECTED: the doc puts some sites on BOTH lists (news18.com, india.com, indiatimes.com, abplive.com, aajtak.in,
 * indiatoday.in, sudarshannews.in): an exclusion always wins and also blocks sub-sites, so Times of India, Economic Times
 * and Zee News could never run. It also excludes youtube.com while targeting 13 YouTube channels.
 * Because the ad group targets only the listed placements, the include is clearly meant: we drop those exclusions.
 */
const hostOf = (u: string) => u.replace(/^https?:\/\//, "").replace(/^(www|m)\./, "").split("/")[0].toLowerCase();
const includedHosts = DISPLAY_DEFAULTS.placements.map(hostOf);
export const DISPLAY_CONFLICTS = DISPLAY_DEFAULTS.excludedPlacements.filter((e) =>
  e === "youtube.com" || includedHosts.some((h) => h === e || h.endsWith(`.${e}`)));
DISPLAY_DEFAULTS.excludedPlacements = DISPLAY_DEFAULTS.excludedPlacements.filter((e) => !DISPLAY_CONFLICTS.includes(e));

/**
 * Team doc "conversion tag" (30 Dec 2026): the lead conversion every account needs (Goals → + Create conversion action →
 * Conversions on a website → Submit lead form → Install an event snippet). Name = the project's name. Value 1 in the
 * account's own currency, the same for every conversion; count One; windows 90 / 3 / 1 days; data-driven; primary.
 * Google's default engaged-view window is 3 days (as in the doc), so it is not sent.
 */
export const TEAM_LEAD_CONVERSION = {
  category: "SUBMIT_LEAD_FORM",
  type: "WEBPAGE",
  primaryForGoal: true,
  countingType: "ONE_PER_CLICK",
  defaultValue: 1,
  alwaysUseDefaultValue: true,
  clickThroughLookbackWindowDays: 90,
  viewThroughLookbackWindowDays: 1,
  attributionModel: "GOOGLE_SEARCH_ATTRIBUTION_DATA_DRIVEN",
} as const;
