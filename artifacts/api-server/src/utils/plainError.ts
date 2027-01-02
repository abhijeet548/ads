/**
 * Turns raw ad-platform / API error text into plain English for non-technical users:
 * what happened, and what to do. The raw text is kept separately as "technical details".
 *
 * Used for anything a person reads (Factory reviewer flags, run errors, audit log, chat tool errors).
 * Add a rule here instead of writing a custom message at each call site.
 */

export interface PlainError {
  /** One or two sentences, no jargon. */
  plain: string;
  /** What the user can do about it (omitted when nothing is needed). */
  action?: string;
  /** The original text, for support / debugging. */
  technical: string;
}

type Rule = { test: RegExp; plain: string; action?: string; fallback?: boolean };

// Order matters: the first match wins. Keep sentences short and free of API words.
const RULES: Rule[] = [
  // Step-specific notes first (their raw text can contain words other rules match on).
  { test: /Keyword Planner|generateKeywordIdeas|oneof field 'seed'/i,
    plain: "Google's keyword research tool could not be used for this run, so keyword search volumes were skipped. The campaign still uses the brief's keywords.",
    action: "Nothing needed. Rebuild if you want fresh keyword ideas." },
  // ── Connection / login ──
  { test: /invalid_grant|UNAUTHENTICATED|\(#190\)|authentication failed|token (has )?expired|OAuth token/i,
    plain: "The connection to this ad account has expired or was revoked.",
    action: "Open Connections and reconnect the account, then try again." },
  { test: /subcode 1404078|temporarily blocked|\(#368\)/i,
    plain: "Meta has temporarily blocked the connected Facebook profile from creating ads. This is a Meta restriction, not a problem with the panel.",
    action: "Check Meta Business Support Home → Account quality for that profile. It usually lifts by itself within hours to a few days." },
  { test: /pages_manage_ads|pages_read_engagement|leads_retrieval|Invalid Scopes|missing (the )?permission|OAuth scope/i,
    plain: "The Meta connection is missing a permission needed for this (for example lead forms).",
    action: "Add the permission in the Meta app, then reconnect Meta in Connections." },
  { test: /USER_PERMISSION_DENIED|doesn't have permission to access customer|PERMISSION_DENIED|\(#200\)|\(#10\)|access denied/i,
    plain: "The connected login does not have permission to do this in that ad account.",
    action: "Make sure the connected Google/Meta login has Admin or Standard access to this ad account (or its manager account), then reconnect." },
  { test: /DEVELOPER_TOKEN_NOT_APPROVED|DEVELOPER_TOKEN_PROHIBITED/i,
    plain: "Google has not yet approved the panel's API access for live accounts.",
    action: "Apply for Standard access in Google Ads API Center. Test accounts still work meanwhile." },

  // ── Account state / billing ──
  { test: /CUSTOMER_NOT_ENABLED|CANNOT_OPERATE_ON_SERVING_ACCOUNT|ACCOUNT_PAUSED|account (is )?(disabled|suspended|closed|cancel)/i,
    plain: "This ad account is not active (suspended, cancelled or not set up yet).",
    action: "Open the ad account in Google Ads / Meta Ads Manager and fix the account status or billing." },
  { test: /payment method|NO_BILLING|BILLING_SETUP|funding source|insufficient (funds|balance)/i,
    plain: "The ad account has no working payment method.",
    action: "Add or fix billing in the ad account. Campaigns can still be built PAUSED until then." },

  // ── Campaign content ──
  { test: /DUPLICATE_CAMPAIGN_NAME|DUPLICATE_NAME|name is already (assigned|used|taken)/i,
    plain: "A campaign with the same name already exists in this ad account.",
    action: "Use a different name (the Factory now adds “v2”, “v3” automatically)." },
  { test: /NOT_ENOUGH_[A-Z_]*ASSET|NOT_ENOUGH_HEADLINE|NOT_ENOUGH_DESCRIPTION|minimum number of/i,
    plain: "Google needs more headlines, descriptions or images for this campaign type.",
    action: "Add more text or images to the brief and rebuild." },
  { test: /TOO_LONG|too long|exceeds (the )?(maximum|max) length|STRING_LENGTH/i,
    plain: "Some ad text is longer than the platform allows.",
    action: "Shorten the headlines or descriptions and try again." },
  { test: /POLICY_FINDING|policy violation|policyFinding|disapproved|PROHIBITED_|editorial/i,
    plain: "The ad text or landing page breaks an advertising policy (for example banned words, claims or symbols).",
    action: "Rewrite the flagged text (avoid guarantees, ALL CAPS, repeated punctuation) and rebuild." },
  { test: /DESTINATION_NOT_WORKING|DESTINATION_ERROR|INVALID_URL|URL_ERROR|landing page|final url/i,
    plain: "The landing page link could not be used: it may be broken, slow, or not allowed.",
    action: "Open the website link yourself to check it loads, then try again." },
  { test: /ASPECT_RATIO|IMAGE_TOO_SMALL|IMAGE_ERROR|MEDIA_FILE|image (is )?too small|Failed to download image|unsupported image/i,
    plain: "One of the images has the wrong size or shape, or could not be downloaded.",
    action: "Use images of 1200×628 (wide), 1200×1200 (square) and a square logo, from a public link." },
  { test: /youtube|VIDEO_NOT_FOUND|video (is )?(private|unavailable)/i,
    plain: "The YouTube video could not be used (it may be private, deleted or the link is wrong).",
    action: "Set the video to Public or Unlisted and check the link." },
  { test: /AMOUNT_TOO_SMALL|budget (is )?too (low|small)|minimum (daily )?budget/i,
    plain: "The budget is below the platform's minimum.",
    action: "Increase the daily budget and try again." },
  { test: /bidding|BIDDING_STRATEGY|TARGET_CPA|TARGET_ROAS|conversion tracking|CONVERSION_TRACKING/i,
    plain: "The chosen bidding method needs conversion tracking data this account doesn't have yet.",
    action: "Use “Maximise clicks” or manual CPC until conversion tracking has data." },
  { test: /geo|location|LOCATION_|No Google geo targets|No Meta location/i,
    plain: "One of the locations could not be found on the ad platform.",
    action: "Check the spelling of the city or area, or use a larger nearby city." },
  { test: /METRIC_ACCESS_DENIED|allowlist/i,
    plain: "Google only gives this report (such as competitor data) to approved API users.",
    action: "Nothing to do; the panel shows your own data instead." },

  // ── Limits / outages / network ──
  { test: /Retry in\s+\d{3,}\d\s*seconds|Retry in\s+([3-9]\d\d)\s*seconds/i,
    plain: "Google Ads says the panel's API connection has used its limit for today.",
    action: "Google opens it again the next day (Pacific time). The panel already sends calls slowly (Campaigns → Settings → Google Ads connection). For more each day, ask Google for Standard access for the developer token." },
  { test: /rate limit|RESOURCE_EXHAUSTED|QUOTA|too many (calls|requests)|\(#(4|17|80004)\)|status\s*\(?429/i,
    plain: "The ad platform is limiting how fast we can send requests.",
    action: "The panel already waited and tried again a few times. Wait a minute and try again; if it keeps happening, lower the speed in Campaigns → Settings → Google Ads connection." },
  { test: /Service Unavailable|temporarily unavailable|INTERNAL_ERROR|status\s*\(?5\d\d|\b50[234]\b|DEADLINE_EXCEEDED/i,
    plain: "The ad platform had a temporary problem on its side.",
    action: "Try again in a few minutes." },
  { test: /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|socket hang up|network/i,
    plain: "The panel could not reach the ad platform (network problem).",
    action: "Try again in a minute." },
  { test: /not found|NOT_FOUND|does not exist|\b404\b/i,
    plain: "Something this step needed (an ad group, asset or campaign) no longer exists on the ad platform. It may have been deleted there.",
    action: "Check the campaign in the ad platform, or rebuild it." },
  // Our own request was malformed: not the user's fault.
  { test: /Unknown name|Invalid JSON payload|INVALID_ARGUMENT|oneof|Invalid value|\(#100\)|Invalid parameter|Bad Request/i,
    plain: "The panel sent the ad platform a request it didn't accept. This is a panel problem, not something you did.",
    action: "Retry once; if it fails again, share the technical details with support.", fallback: true },
];

/** The raw platform text inside a translated message (machines, e.g. the healer and retry logic, must read this). */
export function technicalPart(text: string): string {
  const i = String(text ?? "").lastIndexOf("Technical details: ");
  return i >= 0 ? text.slice(i + "Technical details: ".length) : String(text ?? "");
}

/** Quick check: does this text look like a raw technical error worth translating? */
export function looksTechnical(text: string): boolean {
  return /API error|error \(?\d{3}\)?|\[\{|"[a-zA-Z]+Error"|\(#\d+\)|subcode|[A-Z]{3,}_[A-Z_]{3,}|Raw error|Exception|ECONN|fetch failed/.test(text);
}

export function explainError(text: string): PlainError | null {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  // Already translated by formatApiError ("<Platform>: plain\nWhat to do: …\n\nTechnical details: raw"): keep it.
  const done = raw.match(/^([\s\S]*?)(?:\nWhat to do: ([\s\S]*?))?\n\nTechnical details: ([\s\S]*)$/);
  if (done) {
    const prefix = raw.slice(0, Math.max(0, raw.indexOf(done[1]))); // e.g. "Create search campaign failed: "
    return { plain: (prefix + done[1]).trim(), action: done[2]?.trim(), technical: done[3].trim() };
  }
  // Meta often includes a human sentence (error_user_msg) after " — "; prefer it when nothing more specific matches.
  for (const r of RULES) if (!r.fallback && r.test.test(raw)) return { plain: r.plain, action: r.action, technical: raw };
  // Meta's own human sentence (error_user_title — error_user_msg) beats our generic fallback.
  const metaMsg = raw.match(/subcode \d+ — ([^—\n]{4,}) — ([^\n]{8,})/);
  if (metaMsg) return { plain: `Meta says: ${metaMsg[1].trim()}. ${metaMsg[2].trim()}`, technical: raw };
  for (const r of RULES) if (r.fallback && r.test.test(raw)) return { plain: r.plain, action: r.action, technical: raw };
  if (looksTechnical(raw)) {
    return { plain: "The ad platform returned an error for this step.", action: "Retry once; if it fails again, share the technical details with support.", technical: raw };
  }
  return null;
}

/** Plain sentence (plain + action) for places that can only show one string. */
export function plainText(text: string, prefix?: string): string {
  const e = explainError(text);
  if (!e) return text;
  return `${prefix ? `${prefix}: ` : ""}${e.plain}${e.action ? ` ${e.action}` : ""}`;
}
