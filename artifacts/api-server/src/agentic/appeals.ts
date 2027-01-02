/**
 * Appeal helper (Account status → Appeals). Google lets no software file an appeal; a person does it in the suspended
 * account ("Contact Us" in the notice at the top). The panel helps:
 *  1. the person pastes Google's reason (the red notice; the API only says "suspended"),
 *  2. the panel reads the account and its landing pages (read only) and collects proof (E1, E2 …),
 *  3. the AI writes a report + appeal draft from that proof only; findings without proof are dropped by code,
 *  4. the person marks "Appeal sent"; the hourly status check marks it won when Google re-activates the account.
 * Priority list: spend in the last 90 days + the websites of every suspended account, read a few per hourly check.
 */
import { z } from "zod";
import { googleAdsFetch } from "../lib/googleGate.js";
import { domainToUnicode } from "node:url";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { getFreshGoogleAccessToken } from "../lib/googleToken.js";
import { fetchPublicPage } from "../lib/safeFetch.js";
import { accessOf, accountAllowed, platformAllowed } from "../lib/access.js";
import { claudeOnce } from "./chat/claudeCode.js";
import { complete, extractJson } from "./llm/gateway.js";

const API = "https://googleads.googleapis.com/v26";
const FACTS_PER_CHECK = 25;            // suspended accounts read per hourly check (2 small calls each)
const FACTS_MAX_AGE_MS = 7 * 86400_000;

// ───────────── Google's suspension reasons (help pages checked 28 Dec 2026) ─────────────
const OVERVIEW = "https://support.google.com/google-ads/answer/2375414";
export const REASONS: Record<string, { label: string; match: RegExp; help: string; check: string[]; documents: string[] }> = {
  circumventing: {
    label: "Circumventing systems", match: /circumvent/i, help: "https://support.google.com/adspolicy/answer/15938075",
    check: ["New accounts made for the same business, website or payment after another account was suspended", "Accounts linked by the same website, email, payment method or manager account as suspended ones", "Landing pages that show different content to Google than to people (redirects, cloaking)", "Ads or pages changed again and again to get past a disapproval"],
    documents: ["Business registration / GST certificate", "Proof you own or are authorised for the website (domain registration or builder's letter)", "List of the accounts you run for this business and why each exists"],
  },
  unacceptable: {
    label: "Unacceptable business practices", match: /unacceptable business|scam|phish|impersonat/i, help: "https://support.google.com/adspolicy/answer/15938071",
    check: ["The page or ads look like the builder's official site (name, logo, 'official') without saying who you are", "Missing business identity on the page: company name, address, phone", "Prices, offers or availability on the ads that the page or builder does not support", "Lead forms asking for more than needed, without a privacy policy"],
    documents: ["Channel partner / marketing authorisation letter from the builder", "RERA agent registration (where the state requires it)", "Business registration / GST certificate", "Photo ID of the account owner"],
  },
  misrepresentation: {
    label: "Misrepresentation", match: /misrepresent|dishonest|unreliable claim|concealment|unclear relevance/i, help: "https://support.google.com/adspolicy/answer/6020955",
    check: ["Who runs the site is not clear (channel partner vs builder)", "Claims like 'official', 'best price', 'guaranteed returns' or prices not shown on the page", "Missing contact details, address or privacy policy", "Ad text that does not match the landing page"],
    documents: ["Builder authorisation letter", "RERA project registration (number shown on the page)", "Business registration / GST certificate"],
  },
  payment: {
    label: "Billing / suspicious payment activity / unpaid balance", match: /payment|billing|unpaid|balance|chargeback|promotional code|promo code/i, help: "https://support.google.com/google-ads/answer/13704200",
    check: ["Unpaid balance in Billing", "Payment method shared with suspended accounts", "Card or bank account name different from the payments profile name", "Chargebacks requested on Google payments"],
    documents: ["Card / bank statement showing the Google Ads charges", "Photo ID matching the payments profile name", "Payments profile business details (GST, address)"],
  },
  verification: {
    label: "Advertiser verification", match: /verif/i, help: "https://support.google.com/adspolicy/answer/9703665",
    check: ["Verification not started or not finished in time", "Documents rejected (name does not match the payments profile)", "Google allows 3 tries: after 3 failed tries the account cannot appeal"],
    documents: ["Government ID or business registration exactly matching the payments profile name", "Business address proof"],
  },
  compromised: {
    label: "Compromised account", match: /compromis|hack|unauthori[sz]ed access/i, help: "https://support.google.com/google-ads/answer/2375456",
    check: ["Unknown users in Admin → Access and security", "Changes made by unknown emails (change history)", "New campaigns, ads or payment methods nobody on the team added"],
    documents: ["List of the team's real users", "Confirmation that unknown users were removed and passwords + 2-step verification reset"],
  },
  other: { label: "Other / not sure", match: /$^/, help: OVERVIEW, check: ["Read Google's notice carefully: it names the policy", "Check Admin → Policy → Account in Google Ads for details"], documents: ["Business registration / GST certificate", "Builder authorisation letter", "Photo ID of the account owner"] },
};
// ───────────── questions asked before the appeal is written (owner, 2 Jan 2027: "take inputs before making the appeal") ─────────────
export interface Ask { id: string; q: string; type: "yesno" | "text"; hint?: string }
/** Asked for every appeal. */
const ASK_COMMON: Ask[] = [
  { id: "business", q: "Which builder / brand and project(s) do the ads promote?", type: "text", hint: "e.g. ATS Kingston Heath, Noida" },
  { id: "rera", q: "RERA number(s): project and / or our agent registration", type: "text", hint: "Leave empty if you do not have them: the appeal will not invent one" },
];
/** Asked per suspension reason (what Google checks for that policy). */
const ASK: Record<string, Ask[]> = {
  circumventing: [
    { id: "otherAccounts", q: "Other Google Ads accounts for the same business, website or card: which, and why does each exist?", type: "text" },
    { id: "earlierSuspended", q: "Was another account for this business suspended before this one?", type: "yesno" },
    { id: "pagesChanged", q: "Were the ads or pages changed again and again to get past a disapproval?", type: "yesno" },
  ],
  unacceptable: [
    { id: "authLetter", q: "Do we have the builder's authorisation / channel-partner letter?", type: "yesno" },
    { id: "identityOnPage", q: "Does the page say who we are (company name, address, phone) and that we are not the builder?", type: "yesno" },
  ],
  misrepresentation: [
    { id: "authLetter", q: "Do we have the builder's authorisation / channel-partner letter?", type: "yesno" },
    { id: "claimsBacked", q: "Are prices / offers in the ads shown the same on the page or in the builder's material?", type: "yesno" },
  ],
  payment: [
    { id: "unpaid", q: "Is there an unpaid balance in Billing → Summary?", type: "yesno" },
    { id: "cardName", q: "Is the card / bank account in the same name as the payments profile?", type: "yesno" },
    { id: "chargeback", q: "Was any Google Ads charge disputed with the bank (chargeback)?", type: "yesno" },
  ],
  verification: [
    { id: "verifyStatus", q: "What does Google Ads show under Billing → Advertiser verification (not started / in review / failed, tries used)?", type: "text", hint: "The software cannot read this: copy it from Google Ads" },
    { id: "docsMatch", q: "Do the documents show exactly the payments profile name?", type: "yesno" },
  ],
  compromised: [
    { id: "unknownUsers", q: "Were there users or changes nobody on the team made?", type: "yesno" },
    { id: "secured", q: "Were unknown users removed and passwords + 2-step verification reset?", type: "yesno" },
  ],
  other: [],
};
export function questionsFor(reasonType: string): Ask[] { return [...ASK_COMMON, ...(ASK[reasonType] ?? [])]; }
/** Documents to tick, for the reason and for whose name the account runs under. */
export function documentsFor(reasonType: string, owner: { runsUnder: string; payName: string | null }): string[] {
  const base = (REASONS[reasonType] ?? REASONS.other).documents;
  if (owner.runsUnder === "client") return base.map((d) => /GST|registration|ID|address/i.test(d) ? `${d} (in the name "${owner.payName}")` : d);
  return base;
}

export function reasonOf(text: string): keyof typeof REASONS {
  for (const [k, r] of Object.entries(REASONS)) if (k !== "other" && r.match.test(text)) return k as keyof typeof REASONS;
  return "other";
}
/** Google's rules for appeals (help pages, 28 Dec 2026), shown with every report. */
export const APPEAL_RULES = [
  "File the appeal inside the suspended account: the notice at the top → Contact Us → the appeal form opens on the right.",
  "One appeal at a time, a separate appeal for each suspended account. Too many appeals for the same suspension may not be processed (Google can stop processing for 7 days).",
  "You have at least 6 months from the suspension to appeal.",
  "Do not make new accounts for the same business, website or payment while it is suspended: Google treats that as circumventing systems and suspends them too.",
  "Accounts linked by the same website, email, payment method or manager account can be suspended together: appeal the first (root) one first.",
];

// ───────────── tables ─────────────
export async function ensureAppealTables() {
  await pool.query(`
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS spend90 DOUBLE PRECISION;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS currency VARCHAR(8);
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS domains JSONB;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS facts_at TIMESTAMP;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS facts_error TEXT;
    CREATE TABLE IF NOT EXISTS account_appeals (
      id SERIAL PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, platform VARCHAR(30) NOT NULL DEFAULT 'google_ads', account_id VARCHAR(40) NOT NULL,
      name VARCHAR(300), manager_id VARCHAR(40), reason_text TEXT NOT NULL, reason_type VARCHAR(30) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'preparing', evidence JSONB, report JSONB, draft TEXT, error TEXT, notes TEXT,
      created_by VARCHAR(255), created_at TIMESTAMP NOT NULL DEFAULT NOW(), prepared_at TIMESTAMP,
      sent_by VARCHAR(255), sent_at TIMESTAMP, outcome_at TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS account_appeals_ws_idx ON account_appeals (workspace_id, account_id, id DESC);
    ALTER TABLE account_appeals ADD COLUMN IF NOT EXISTS claims TEXT;
    ALTER TABLE account_appeals ADD COLUMN IF NOT EXISTS runs_under VARCHAR(10) NOT NULL DEFAULT 'auto';
    ALTER TABLE account_appeals ADD COLUMN IF NOT EXISTS owner JSONB;
    ALTER TABLE account_appeals ADD COLUMN IF NOT EXISTS answers JSONB;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS pay_profile_id VARCHAR(40);
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS pay_profile_name VARCHAR(300);
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS pay_checked BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE IF NOT EXISTS appeal_company (
      workspace_id VARCHAR(36) PRIMARY KEY, legal_name VARCHAR(300) NOT NULL DEFAULT '', other_names TEXT NOT NULL DEFAULT '',
      gst VARCHAR(40) NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', website VARCHAR(300) NOT NULL DEFAULT '',
      phone VARCHAR(40) NOT NULL DEFAULT '', email VARCHAR(200) NOT NULL DEFAULT '', documents TEXT NOT NULL DEFAULT '',
      updated_by VARCHAR(255), updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
}

// ───────────── who the account runs under: our company or the client ─────────────
/** Our company's details for appeals (Account status → Appeals → Our company details). Empty until the team fills them. */
export interface Company { legalName: string; otherNames: string; gst: string; address: string; website: string; phone: string; email: string; documents: string }
const EMPTY_COMPANY: Company = { legalName: "", otherNames: "", gst: "", address: "", website: "", phone: "", email: "", documents: "" };
export async function getCompany(workspaceId: string): Promise<Company & { updatedBy?: string | null; updatedAt?: string | null }> {
  const { rows } = await pool.query(`SELECT legal_name AS "legalName", other_names AS "otherNames", gst, address, website, phone, email, documents, updated_by AS "updatedBy", updated_at AS "updatedAt" FROM appeal_company WHERE workspace_id = $1`, [workspaceId]);
  return rows[0] ?? { ...EMPTY_COMPANY };
}
export async function saveCompany(workspaceId: string, by: string, x: Partial<Company>): Promise<Company> {
  const v: Company = { ...EMPTY_COMPANY };
  const max: Record<keyof Company, number> = { legalName: 300, otherNames: 600, gst: 40, address: 600, website: 300, phone: 40, email: 200, documents: 1500 };
  for (const k of Object.keys(max) as (keyof Company)[]) v[k] = String(x[k] ?? "").trim().slice(0, max[k]);
  await pool.query(`INSERT INTO appeal_company (workspace_id, legal_name, other_names, gst, address, website, phone, email, documents, updated_by, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW()) ON CONFLICT (workspace_id) DO UPDATE SET legal_name=$2, other_names=$3, gst=$4, address=$5, website=$6, phone=$7, email=$8, documents=$9, updated_by=$10, updated_at=NOW()`,
    [workspaceId, v.legalName, v.otherNames, v.gst, v.address, v.website, v.phone, v.email, v.documents, by]);
  return v;
}
/** Names compared without case, dots, "pvt ltd / private limited / llp / opc" and spaces. */
const normName = (n: string) => n.toLowerCase().replace(/&/g, " and ").replace(/\b(pvt|private|ltd|limited|llp|opc|inc|co|company|the)\b/g, " ").replace(/[^a-z0-9]+/g, "");
export interface Owner { runsUnder: "agency" | "client" | "unknown"; chosen: "auto" | "agency" | "client"; detected: "agency" | "client" | "unknown"; payName: string | null; why: string; warning: string | null }
/** Google checks that the appeal and the documents are in the name of the payments profile (advertiser verification). */
export function decideOwner(payName: string | null, company: Company, chosen: "auto" | "agency" | "client"): Owner {
  const ours = [company.legalName, ...company.otherNames.split(/[,\n]/)].map((x) => x.trim()).filter((x) => normName(x).length >= 3);
  const p = payName ? normName(payName) : "";
  let detected: Owner["detected"] = "unknown", why: string;
  if (!payName) why = "Google did not show the payments profile name of this account";
  else if (!ours.length) why = `Payments profile: "${payName}". Our company details are not filled in (Appeals → Our company details), so the panel cannot tell if this is us`;
  else if (ours.some((o) => { const n = normName(o); return p.includes(n) || n.includes(p); })) { detected = "agency"; why = `Payments profile "${payName}" is our company`; }
  else { detected = "client"; why = `Payments profile "${payName}" is not our company (${ours[0]}): a client's account`; }
  const runsUnder = chosen === "auto" ? detected : chosen;
  let warning: string | null = null;
  if (chosen !== "auto" && detected !== "unknown" && chosen !== detected)
    warning = `You chose "${chosen === "agency" ? "our company" : "the client"}", but the account's payments profile is "${payName}" (${detected === "agency" ? "our company" : "not our company"}). Google checks the appeal and the documents against the payments profile name: use documents in the name "${payName}", or correct the choice.`;
  if (runsUnder === "unknown") warning = warning ?? `Not clear whose name this account runs under (${why}). Choose "Our company" or "The client" and prepare again, so the appeal and the documents are in the right name.`;
  return { runsUnder, chosen, detected, payName, why, warning };
}

// ───────────── Google reads ─────────────
async function googleCtx(workspaceId: string) {
  const { rows } = await pool.query(`SELECT user_id AS "userId", access_token AS "accessToken", refresh_token AS "refreshToken", token_expires_at AS "tokenExpiresAt"
    FROM connected_accounts WHERE user_id = $1 AND platform = 'google_ads' LIMIT 1`, [workspaceId]);
  if (!rows[0]) throw new Error("Google Ads is not connected.");
  const tok = await getFreshGoogleAccessToken(rows[0]);
  if (!tok) throw new Error("The Google login needs a reconnect (Ad accounts page).");
  return async (cid: string, login: string | null, query: string): Promise<any[]> => {
    const r = await googleAdsFetch(`${API}/customers/${cid}/googleAds:search`, { method: "POST",
      headers: { Authorization: `Bearer ${tok}`, "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "", "Content-Type": "application/json", ...(login ? { "login-customer-id": login } : {}) },
      body: JSON.stringify({ query }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.details?.[0]?.errors?.[0]?.message ?? j?.error?.message ?? `Google answered ${r.status}`);
    return j.results ?? [];
  };
}
const day = (d: Date) => d.toISOString().slice(0, 10);
const domainOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

/** Spend (last 90 days, account currency) and websites of suspended accounts, a few per call (from the hourly check). */
export async function refreshSuspendedFacts(workspaceId: string, limit = FACTS_PER_CHECK): Promise<number> {
  const { rows } = await pool.query<{ account_id: string; manager_id: string | null }>(
    `SELECT account_id, manager_id FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads' AND status = 'SUSPENDED'
       AND (facts_at IS NULL OR facts_at < NOW() - make_interval(secs => $3) OR NOT pay_checked) ORDER BY facts_at NULLS FIRST LIMIT $2`, [workspaceId, limit, FACTS_MAX_AGE_MS / 1000]);
  if (!rows.length) return 0;
  const q = await googleCtx(workspaceId);
  const to = new Date(), from = new Date(Date.now() - 90 * 86400_000);
  let n = 0;
  for (const r of rows) {
    try {
      const [cur, cost, ads, bill] = await Promise.all([
        q(r.account_id, r.manager_id, `SELECT customer.currency_code FROM customer`),
        q(r.account_id, r.manager_id, `SELECT segments.date, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${day(from)}' AND '${day(to)}'`),
        q(r.account_id, r.manager_id, `SELECT ad_group_ad.ad.final_urls FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' LIMIT 1000`),
        q(r.account_id, r.manager_id, `SELECT billing_setup.status, billing_setup.payments_account_info.payments_profile_id, billing_setup.payments_account_info.payments_profile_name FROM billing_setup`).catch(() => []),
      ]);
      const pay = (bill.find((b: any) => b.billingSetup?.status === "APPROVED") ?? bill[0])?.billingSetup?.paymentsAccountInfo;
      const spend = cost.reduce((a, x) => a + Number(x.metrics?.costMicros ?? 0), 0) / 1e6;
      const currency = cur[0]?.customer?.currencyCode ?? null;
      const domains = [...new Set(ads.flatMap((x) => (x.adGroupAd?.ad?.finalUrls ?? []) as string[]).map(domainOf).filter(Boolean))].slice(0, 20);
      await pool.query(`UPDATE ad_account_status SET spend90 = $3, currency = COALESCE($4, currency), domains = $5, pay_profile_id = $6, pay_profile_name = $7, pay_checked = TRUE, facts_at = NOW(), facts_error = NULL WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2`,
        [workspaceId, r.account_id, Math.round(spend), currency, JSON.stringify(domains), pay?.paymentsProfileId ?? null, pay?.paymentsProfileName ?? null]);
      n++;
    } catch (e) {
      // Not readable now: try again next week (keeps calls low); the list says "not read".
      await pool.query(`UPDATE ad_account_status SET facts_at = NOW(), pay_checked = TRUE, facts_error = $3 WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2`, [workspaceId, r.account_id, (e as Error).message.slice(0, 300)]);
      logger.warn({ id: r.account_id, err: (e as Error).message.slice(0, 200) }, "appeal facts: account not readable");
    }
  }
  return n;
}

// ───────────── proof collection (one account, on click) ─────────────
interface Evidence { id: string; kind: string; source: string; url?: string; text: string }

async function collectEvidence(workspaceId: string, accountId: string, managerId: string | null, chosen: "auto" | "agency" | "client" = "auto"): Promise<{ evidence: Evidence[]; problems: string[]; owner: Owner }> {
  const q = await googleCtx(workspaceId);
  const ev: Evidence[] = []; const problems: string[] = [];
  const add = (e: Omit<Evidence, "id">) => { ev.push({ id: `E${ev.length + 1}`, ...e, text: e.text.slice(0, 600) }); };
  const safe = async (label: string, f: () => Promise<any[]>) => { try { return await f(); } catch (e) { problems.push(`${label}: ${(e as Error).message.slice(0, 160)}`); return []; } };

  const [ads, assets, changes, cust] = await Promise.all([
    safe("ads", () => q(accountId, managerId, `SELECT campaign.name, campaign.status, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.policy_topic_entries FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' LIMIT 300`)),
    safe("assets", () => q(accountId, managerId, `SELECT asset.id, asset.type, asset.name, asset.policy_summary.approval_status, asset.policy_summary.policy_topic_entries FROM asset WHERE asset.policy_summary.approval_status IN ('DISAPPROVED', 'APPROVED_LIMITED') LIMIT 50`)),
    safe("change history", () => q(accountId, managerId, `SELECT change_event.change_date_time, change_event.change_resource_type, change_event.user_email, change_event.client_type, change_event.resource_change_operation FROM change_event WHERE change_event.change_date_time >= '${day(new Date(Date.now() - 29 * 86400_000))}' AND change_event.change_date_time <= '${day(new Date(Date.now() + 86400_000))}' ORDER BY change_event.change_date_time DESC LIMIT 200`)),
    safe("account", () => q(accountId, managerId, `SELECT customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status FROM customer`)),
  ]);
  const [bill, users, mgrs, kws] = await Promise.all([
    safe("billing", () => q(accountId, managerId, `SELECT billing_setup.status, billing_setup.start_date_time, billing_setup.payments_account_info.payments_account_name, billing_setup.payments_account_info.payments_profile_id, billing_setup.payments_account_info.payments_profile_name FROM billing_setup`)),
    safe("users", () => q(accountId, managerId, `SELECT customer_user_access.email_address, customer_user_access.access_role, customer_user_access.inviter_user_email_address, customer_user_access.access_creation_date_time FROM customer_user_access`)),
    safe("manager links", () => q(accountId, managerId, `SELECT customer_manager_link.manager_customer, customer_manager_link.status FROM customer_manager_link`)),
    safe("keywords", () => q(accountId, managerId, `SELECT campaign.name, ad_group_criterion.keyword.text, ad_group_criterion.approval_status, ad_group_criterion.policy_summary.policy_topic_entries FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.approval_status IN ('DISAPPROVED', 'APPROVED_LIMITED') LIMIT 50`)),
  ]);
  const c = cust[0]?.customer;
  if (c) add({ kind: "account", source: `Account ${accountId}`, text: `Name "${c.descriptiveName ?? ""}", currency ${c.currencyCode ?? "?"}, time zone ${c.timeZone ?? "?"}, status ${c.status}` });
  else add({ kind: "account", source: `Account ${accountId}`, text: `Google does not let the panel read this account: ${problems.find((p) => p.startsWith("account"))?.replace(/^account: /, "") ?? "no answer"}. Status in the MCC list: suspended.` });

  // Who pays = whose name the account runs under (Google checks the appeal + documents against this name).
  const pay = (bill.find((b) => b.billingSetup?.status === "APPROVED") ?? bill[0])?.billingSetup;
  const company = await getCompany(workspaceId);
  const owner = decideOwner(pay?.paymentsAccountInfo?.paymentsProfileName ?? null, company, chosen);
  if (bill.length) add({ kind: "billing", source: `Billing of account ${accountId}`, text: bill.slice(0, 3).map((b) => { const i = b.billingSetup.paymentsAccountInfo ?? {}; return `Billing setup ${String(b.billingSetup.status).toLowerCase()} since ${String(b.billingSetup.startDateTime ?? "?").slice(0, 10)}: payments profile "${i.paymentsProfileName ?? "?"}" (profile ${i.paymentsProfileId ?? "?"}), payments account "${i.paymentsAccountName ?? "?"}"`; }).join("; ") + ". Unpaid balances and card details are not shown to software: check Billing → Summary." });
  else if (!problems.some((p) => p.startsWith("billing"))) add({ kind: "billing", source: `Billing of account ${accountId}`, text: "No billing setup on the account." });
  add({ kind: "owner", source: "Whose name the account runs under", text: `${owner.why}. Appeal written for: ${owner.runsUnder === "agency" ? `our company${company.legalName ? ` (${company.legalName})` : ""}` : owner.runsUnder === "client" ? `the client (${owner.payName})` : "not decided"}${owner.warning ? `. WARNING: ${owner.warning}` : ""}` });
  if (owner.runsUnder === "agency" && company.legalName) add({ kind: "company", source: "Our company details (Appeals → Our company details)", url: company.website || undefined, text: [`Legal name ${company.legalName}`, company.gst && `GST ${company.gst}`, company.address && `Address ${company.address}`, company.phone && `Phone ${company.phone}`, company.email && `Email ${company.email}`, company.website && `Website ${company.website}`].filter(Boolean).join(". ") });
  if (users.length) add({ kind: "users", source: `Users with access to account ${accountId} (${users.length})`, text: users.slice(0, 15).map((u) => { const a = u.customerUserAccess; return `${a.emailAddress ?? "?"} (${String(a.accessRole ?? "").toLowerCase()}, added ${String(a.accessCreationDateTime ?? "?").slice(0, 10)}${a.inviterUserEmailAddress ? ` by ${a.inviterUserEmailAddress}` : ""})`; }).join("; ") });
  if (mgrs.length) add({ kind: "managers", source: "Manager accounts linked to this account", text: mgrs.map((m) => `${String(m.customerManagerLink.managerCustomer ?? "").replace("customers/", "")} (${String(m.customerManagerLink.status ?? "").toLowerCase()})`).join(", ") });
  for (const k of kws.slice(0, 10)) {
    const c = k.adGroupCriterion;
    add({ kind: "keyword_policy", source: `Keyword "${c.keyword?.text ?? ""}" in campaign "${k.campaign?.name ?? ""}"`, text: `Google: ${String(c.approvalStatus).toLowerCase().replace(/_/g, " ")} — ${(c.policySummary?.policyTopicEntries ?? []).map((t: any) => t.topic).join(", ") || "no topic given"}` });
  }
  const payId = pay?.paymentsAccountInfo?.paymentsProfileId;
  if (payId) {
    const { rows: same } = await pool.query<{ account_id: string; changed_at: Date; since_first_check: boolean }>(
      `SELECT account_id, changed_at, since_first_check FROM ad_account_status WHERE workspace_id = $1 AND status = 'SUSPENDED' AND account_id <> $2 AND pay_profile_id = $3`, [workspaceId, accountId, payId]);
    const { rows: checked } = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ad_account_status WHERE workspace_id = $1 AND status = 'SUSPENDED' AND pay_checked`, [workspaceId]);
    add({ kind: "related_payment", source: `Other suspended accounts with the same payments profile ${payId}`, text: same.length ? `${same.length}: ${same.slice(0, 10).map((r) => `${r.account_id}${r.since_first_check ? " (suspended before checks began)" : ` (suspended ${day(r.changed_at)})`}`).join(", ")}` : `None (payments profile read for ${checked[0]?.n ?? 0} suspended accounts so far; the rest are read a few per hour)` });
  }

  // Ads: policy problems first (each its own proof), then a sample of ad texts (max 12) so the AI sees the claims.
  const urls = new Set<string>();
  const bad = ads.filter((a) => a.adGroupAd?.policySummary?.approvalStatus && a.adGroupAd.policySummary.approvalStatus !== "APPROVED");
  for (const a of bad.slice(0, 15)) {
    const ps = a.adGroupAd.policySummary;
    const topics = (ps.policyTopicEntries ?? []).map((t: any) => `${t.topic}${t.type ? ` (${String(t.type).toLowerCase()})` : ""}`).join(", ");
    add({ kind: "ad_policy", source: `Ad ${a.adGroupAd.ad.id} in campaign "${a.campaign?.name ?? ""}"`, text: `Google: ${String(ps.approvalStatus).toLowerCase().replace(/_/g, " ")}${topics ? ` — ${topics}` : ""}` });
  }
  for (const a of ads) for (const u of (a.adGroupAd?.ad?.finalUrls ?? []) as string[]) urls.add(u);
  const texts = ads.filter((a) => a.adGroupAd?.ad?.responsiveSearchAd).slice(0, 12);
  for (const a of texts) {
    const rsa = a.adGroupAd.ad.responsiveSearchAd;
    const h = (rsa.headlines ?? []).map((x: any) => x.text).filter(Boolean), d = (rsa.descriptions ?? []).map((x: any) => x.text).filter(Boolean);
    add({ kind: "ad_text", source: `Ad ${a.adGroupAd.ad.id} in campaign "${a.campaign?.name ?? ""}"`, url: (a.adGroupAd.ad.finalUrls ?? [])[0], text: `Headlines: ${h.join(" | ")}. Descriptions: ${d.join(" | ")}` });
  }
  if (!ads.length && !problems.some((p) => p.startsWith("ads"))) add({ kind: "ads", source: `Account ${accountId}`, text: "The account has no ads (not removed)." });
  for (const a of assets.slice(0, 15)) {
    const ps = a.asset?.policySummary;
    add({ kind: "asset_policy", source: `Asset ${a.asset?.id} (${String(a.asset?.type ?? "").toLowerCase()}${a.asset?.name ? ` "${a.asset.name}"` : ""})`, text: `Google: ${String(ps?.approvalStatus ?? "").toLowerCase().replace(/_/g, " ")} — ${(ps?.policyTopicEntries ?? []).map((t: any) => t.topic).join(", ")}` });
  }
  // Change history: who changed what (last 30 days), summarised per person + source.
  if (changes.length) {
    const by = new Map<string, number>();
    for (const x of changes) { const ce = x.changeEvent; const k = `${ce.userEmail ?? "unknown"} via ${String(ce.clientType ?? "").toLowerCase().replace(/_/g, " ")}`; by.set(k, (by.get(k) ?? 0) + 1); }
    add({ kind: "changes", source: `Change history, last 30 days (${changes.length} changes)`, text: [...by].map(([k, n]) => `${n}× ${k}`).join("; ") + `. Latest: ${changes[0].changeEvent.changeDateTime} ${String(changes[0].changeEvent.changeResourceType).toLowerCase()} ${String(changes[0].changeEvent.resourceChangeOperation).toLowerCase()}` });
  } else if (!problems.some((p) => p.startsWith("change"))) add({ kind: "changes", source: "Change history, last 30 days", text: "No changes in the last 30 days." });

  // Landing pages: one per website (max 4), read like a visitor; facts found by simple checks, quoted.
  const perDomain = new Map<string, string>();
  for (const u of urls) { const d = domainOf(u); if (d && !perDomain.has(d)) perDomain.set(d, u); }
  for (const [d, u] of [...perDomain].slice(0, 4)) {
    try {
      const p = await fetchPublicPage(u, 60_000, true);
      const t = p.text, html = p.html ?? "";
      const rera = t.match(/\b(?:maha)?rera\b[^\n]{0,40}?([A-Z]{1,6}[A-Z0-9\/\-]{6,})/i)?.[0];
      const phone = t.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/)?.[0];
      const privacy = /privacy/i.test(html);
      const partner = t.match(/[^.\n]{0,60}(channel partner|authori[sz]ed (?:marketing )?partner|marketing partner|disclaimer)[^.\n]{0,80}/i)?.[0];
      const official = t.match(/[^.\n]{0,40}\bofficial (?:site|website|page)\b[^.\n]{0,40}/i)?.[0];
      const shown = domainToUnicode(d);
      add({ kind: "page", source: `Landing page ${d}${shown !== d ? ` (shows in the browser as "${shown}")` : ""}`, url: p.url, text: [
        `Title "${p.title}"`, p.url.startsWith("https") ? "https" : "NOT https",
        rera ? `RERA text: "${rera.trim()}"` : "No RERA number found on the page",
        phone ? `Phone shown: ${phone}` : "No phone number found",
        privacy ? "Privacy policy link present" : "No privacy policy link found",
        partner ? `Says: "${partner.trim()}"` : "No channel-partner / disclaimer line found",
        official ? `Claims: "${official.trim()}"` : "",
      ].filter(Boolean).join(". ") });
    } catch (e) {
      add({ kind: "page", source: `Landing page ${d}${domainToUnicode(d) !== d ? ` (shows in the browser as "${domainToUnicode(d)}")` : ""}`, url: u, text: `Could not open the page: ${(e as Error).message.slice(0, 120)}` });
    }
  }
  // Related suspended accounts: same website (from the hourly facts) and same MCC suspended within 2 days.
  const doms = [...perDomain.keys()];
  if (doms.length) {
    const { rows } = await pool.query<{ account_id: string; name: string | null; changed_at: Date; since_first_check: boolean }>(
      `SELECT account_id, name, changed_at, since_first_check FROM ad_account_status WHERE workspace_id = $1 AND status = 'SUSPENDED' AND account_id <> $2 AND domains ?| $3::text[]`, [workspaceId, accountId, doms]);
    add({ kind: "related", source: "Other suspended accounts with the same website", text: rows.length ? `${rows.length}: ${rows.slice(0, 10).map((r) => `${r.account_id}${r.since_first_check ? " (suspended before checks began)" : ` (suspended ${day(r.changed_at)})`}`).join(", ")}` : "None found (websites of all suspended accounts are read a few per hour; the list may still be filling)." });
  }
  return { evidence: ev, problems, owner };
}

// ───────────── AI report ─────────────
const ReportSchema = z.object({
  summary: z.string().min(10).max(800),
  likelyCause: z.object({ text: z.string().min(5).max(600), confidence: z.enum(["likely", "possible", "unclear"]), evidence: z.array(z.string()).default([]) }),
  findings: z.array(z.object({ text: z.string().min(5).max(400), severity: z.enum(["high", "medium", "low"]), evidence: z.array(z.string()).min(1) })).max(15),
  fixes: z.array(z.object({ text: z.string().min(5).max(400), evidence: z.array(z.string()).default([]) })).max(12),
  documents: z.array(z.string().min(3).max(200)).max(10),
  // Every point of Google's reason and of what the team said, checked against the account (proof).
  tally: z.array(z.object({ claim: z.string().min(3).max(300), from: z.enum(["google", "team"]), verdict: z.enum(["matches", "contradicts", "not_shown"]), evidence: z.array(z.string()).default([]), note: z.string().max(400).default("") })).min(1).max(20),
  draft: z.string().min(150).max(2000),
});
type Report = z.infer<typeof ReportSchema>;

/** Code checks: every proof id exists, the draft names no URL, phone or ID that is not in the proof. */
function checkReport(r: Report, ev: Evidence[], teamClaims: boolean): { report: Report; errors: string[]; dropped: number } {
  const ids = new Set(ev.map((e) => e.id));
  const all = ev.map((e) => `${e.source} ${e.url ?? ""} ${e.text}`).join(" ").toLowerCase();
  const allDigits = all.replace(/[\s\-\/]/g, "");
  const findings = r.findings.map((f) => ({ ...f, evidence: f.evidence.filter((x) => ids.has(x)) })).filter((f) => f.evidence.length);
  const dropped = r.findings.length - findings.length;
  const errors: string[] = [];
  const tally = r.tally.map((t) => {
    const evidence = t.evidence.filter((x) => ids.has(x));
    if ((t.verdict === "matches" || t.verdict === "contradicts") && !evidence.length) return { ...t, evidence, verdict: "not_shown" as const, note: `${t.note ? `${t.note} ` : ""}(no proof given, so not counted as shown)`.trim() };
    return { ...t, evidence };
  });
  if (!tally.some((t) => t.from === "google")) errors.push("tally: check Google's reason against the account too (from: \"google\")");
  if (teamClaims && !tally.some((t) => t.from === "team")) errors.push("tally: check each point the team said (from: \"team\") against the account");
  for (const u of r.draft.match(/https?:\/\/[^\s)]+|www\.[^\s)]+/gi) ?? []) if (!all.includes(domainOf(u.startsWith("http") ? u : `https://${u}`))) errors.push(`draft: the link ${u} is not in the proof; remove it`);
  for (const n of r.draft.match(/\d[\d\s\-\/]{5,}\d/g) ?? []) if (!allDigits.includes(n.replace(/[\s\-\/]/g, "").toLowerCase())) errors.push(`draft: the number "${n}" is not in the proof; remove it or use a placeholder like [RERA number]`);
  return { report: { ...r, tally, findings, likelyCause: { ...r.likelyCause, evidence: r.likelyCause.evidence.filter((x) => ids.has(x)) }, fixes: r.fixes.map((f) => ({ ...f, evidence: f.evidence.filter((x) => ids.has(x)) })) }, errors, dropped };
}

const SYSTEM = `You are a Google Ads policy expert helping an Indian real-estate digital agency (channel partner for builders) prepare an appeal for a suspended Google Ads account.
You get: the suspension reason the team copied from Google's notice, Google's policy checklist for that reason, and PROOF items (E1, E2 …) the panel read from the account and its landing pages.
Rules:
- Use only the PROOF. Every finding must list the proof ids it rests on. Never invent facts, URLs, phone numbers, RERA numbers, dates or names.
- If the proof does not show the cause, say so (confidence "unclear") and say what the team should check in Google Ads.
- Fixes: concrete, small steps the team can do before appealing (page text, ad text, account users, billing).
- documents: only those that fit this reason.
- FIXES MADE lists what the panel already changed on the landing pages (real changes, checked): the draft may say these were done. Do not list them again under fixes.
- tally: check the claims, do not trust them. Split Google's reason (from "google") and what the team said (from "team") into single points and check each against the PROOF: "matches" (proof shows it, list the ids), "contradicts" (proof shows the opposite, list the ids and say what the account really shows), "not_shown" (the account cannot show it, e.g. documents, authorisation, unpaid balance: say what the team must check or attach). The team can be wrong or hopeful: believe the account, not the words.
- draft: never state a "contradicts" point; state a "not_shown" point only as something the team will prove with a document, or leave it out. Do not claim that ads or pages follow the policy when the proof shows a disapproval or a missing item that is not fixed.
- OWNER says whose name the account runs under (Google checks the appeal and the documents against the payments profile name). Agency: write as our company, use its details from the "company" proof, say we run the ads as the builder's authorised channel partner, documents in our company's name. Client: write in the client's name as shown in the payments profile (we manage the account for them through our manager account, with their permission), documents in exactly that name (the client's ID / GST / business proof). Not decided: use [advertiser name] placeholders and put "decide whose name the account runs under" first in fixes.
- draft: the appeal text for Google's form, in simple professional English, 120-250 words, first person plural ("we"), polite, honest, no promises Google will not believe, no blame. Write it as if the fixes listed are done (the team sends it only after doing them). Use placeholders in square brackets for facts not in the proof (e.g. [RERA number], [builder name]).
Reply with ONE JSON object: {"summary": string, "likelyCause": {"text": string, "confidence": "likely"|"possible"|"unclear", "evidence": [ids]}, "findings": [{"text": string, "severity": "high"|"medium"|"low", "evidence": [ids]}], "fixes": [{"text": string, "evidence": [ids]}], "documents": [string], "tally": [{"claim": string, "from": "google"|"team", "verdict": "matches"|"contradicts"|"not_shown", "evidence": [ids], "note": string}], "draft": string}`;

async function askAi(people: { actorId: string; email: string }[], workspaceId: string, prompt: string): Promise<{ text: string; via: string }> {
  const cc = await claudeOnce(people, SYSTEM, prompt).catch(() => null);
  if (cc) return { text: cc, via: "Claude Code" };
  const r = await complete({ userId: workspaceId, tier: "strategy", system: SYSTEM, messages: [{ role: "user", content: prompt }], maxTokens: 4000 });
  return { text: r.text, via: "AI key" };
}

async function writeReport(appealId: number, workspaceId: string, people: { actorId: string; email: string }[]) {
  const { rows } = await pool.query(`SELECT a.*, s.manager_id AS mgr FROM account_appeals a LEFT JOIN ad_account_status s ON s.workspace_id = a.workspace_id AND s.platform = a.platform AND s.account_id = a.account_id WHERE a.id = $1`, [appealId]);
  const a = rows[0]; if (!a) return;
  try {
    const chosen = (["agency", "client"].includes(a.runs_under) ? a.runs_under : "auto") as "auto" | "agency" | "client";
    const { evidence, problems, owner } = await collectEvidence(workspaceId, a.account_id, a.mgr ?? a.manager_id, chosen);
    await pool.query(`UPDATE account_appeals SET evidence = $2, owner = $3, updated_at = NOW() WHERE id = $1`, [appealId, JSON.stringify({ items: evidence, problems }), JSON.stringify(owner)]);
    const company = owner.runsUnder === "agency" ? await getCompany(workspaceId) : null;
    const claims = String(a.claims ?? "").trim();
    const answers: Answers = a.answers ?? { values: {}, docs: [] };
    const qs = questionsFor(a.reason_type);
    const answered = qs.filter((x) => answers.values?.[x.id]);
    // Text answers (builder, project, RERA numbers…) become proof items marked as the team's word, so the appeal may use
    // them (and the number check lets them through); the tally still compares them with the account.
    for (const x of answered) evidence.push({ id: `E${evidence.length + 1}`, kind: "team_answer", source: `Team's answer (not checked against the account): ${x.q}`, text: answers.values[x.id].slice(0, 600) });
    const docsAll = documentsFor(a.reason_type, owner);
    const docsMissing = docsAll.filter((d) => !(answers.docs ?? []).includes(d));
    if (answered.length) await pool.query(`UPDATE account_appeals SET evidence = $2 WHERE id = $1`, [appealId, JSON.stringify({ items: evidence, problems })]);
    const reason = REASONS[a.reason_type] ?? REASONS.other;
    let prompt = `Suspension reason (copied from Google's notice): """${String(a.reason_text).slice(0, 1500)}"""
Google policy: ${reason.label}. Checklist for this policy:\n- ${reason.check.join("\n- ")}
Documents usually asked for this policy:\n- ${reason.documents.join("\n- ")}
Account: ${a.account_id}${a.name ? ` (${a.name})` : ""}.
OWNER: ${owner.runsUnder === "agency" ? `our company${company?.legalName ? ` "${company.legalName}"` : " (details not filled in: use [company name] placeholders)"}${company?.documents ? `. Documents our company has: ${company.documents}` : ""}` : owner.runsUnder === "client" ? `the client, payments profile "${owner.payName}"` : "not decided"}. ${owner.why}.${owner.warning ? ` WARNING: ${owner.warning}` : ""}
WHAT THE TEAM SAYS (check it, do not trust it): ${claims ? `"""${claims.slice(0, 2000)}"""` : "nothing added"}
TEAM'S ANSWERS (their word, check each against the PROOF in the tally, from "team"):\n${qs.map((x) => `- ${x.q} → ${answers.values?.[x.id] ?? "not answered (use a [placeholder] or leave it out)"}`).join("\n")}
DOCUMENTS THE TEAM HAS (the appeal may say these are attached): ${(answers.docs ?? []).length ? answers.docs.join("; ") : "none ticked"}
DOCUMENTS NOT READY (never say they are attached; list getting them in fixes if Google will want them): ${docsMissing.length ? docsMissing.join("; ") : "none"}
PROOF:\n${evidence.map((e) => `${e.id} [${e.kind}] ${e.source}${e.url ? ` <${e.url}>` : ""}: ${e.text}`).join("\n")}
${problems.length ? `Not readable: ${problems.join("; ")}` : ""}${a.fix?.state === "done" && a.fix.done?.length ? `
FIXES MADE on the landing pages by the panel (done and checked):\n- ${a.fix.done.join("\n- ")}${a.fix.human?.length ? `\nStill to do by a person (not done yet):\n- ${a.fix.human.join("\n- ")}` : ""}` : ""}`;
    let last: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const { text, via } = await askAi(people, workspaceId, prompt);
      let parsed: Report | null = null;
      try { const p = ReportSchema.safeParse(extractJson(text)); if (p.success) parsed = p.data; else last = p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`); } catch (e) { last = [`not JSON: ${(e as Error).message}`]; }
      if (parsed) {
        const c = checkReport(parsed, evidence, !!claims);
        if (!c.errors.length) {
          await pool.query(`UPDATE account_appeals SET status = 'ready', report = $2, draft = $3, error = NULL, prepared_at = NOW(), updated_at = NOW() WHERE id = $1`,
            [appealId, JSON.stringify({ ...c.report, droppedFindings: c.dropped, via }), c.report.draft]);
          return;
        }
        last = c.errors;
      }
      prompt += `\n\nYour previous answer failed the checks. Fix all and reply with the full JSON only:\n- ${last.join("\n- ")}`;
    }
    throw new Error(`The AI answer kept failing the checks: ${last.slice(0, 3).join("; ")}`);
  } catch (e) {
    await pool.query(`UPDATE account_appeals SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1`, [appealId, (e as Error).message.slice(0, 1000)]);
    logger.warn({ appealId, err: (e as Error).message.slice(0, 300) }, "appeal report failed");
  }
}

/** After the one-click page fix: the proof is read again and the report + appeal text are written again. */
export async function rewriteReport(appealId: number) {
  const { rows } = await pool.query(`SELECT a.workspace_id, a.created_by, u.email AS owner_email FROM account_appeals a LEFT JOIN users u ON u.id = a.workspace_id WHERE a.id = $1`, [appealId]);
  const a = rows[0]; if (!a) return;
  await pool.query(`UPDATE account_appeals SET status = 'preparing', updated_at = NOW() WHERE id = $1 AND status IN ('ready','failed')`, [appealId]);
  const people = [{ actorId: a.workspace_id, email: a.owner_email ?? a.created_by ?? "" }];
  running.add(appealId);
  await writeReport(appealId, a.workspace_id, people).finally(() => running.delete(appealId));
}

/** Only known questions, short values; documents only from the offered list. */
export interface Answers { values: Record<string, string>; docs: string[] }
function cleanAnswers(reasonType: string, x: unknown): Answers {
  const o = (x && typeof x === "object" ? x : {}) as { values?: Record<string, unknown>; docs?: unknown };
  const values: Record<string, string> = {};
  for (const a of questionsFor(reasonType)) {
    const v = String(o.values?.[a.id] ?? "").trim().slice(0, 600);
    if (!v) continue;
    if (a.type === "yesno" && !["yes", "no", "not sure"].includes(v)) continue;
    values[a.id] = v;
  }
  const docs = Array.isArray(o.docs) ? [...new Set(o.docs.map((d) => String(d).trim().slice(0, 200)).filter(Boolean))].slice(0, 15) : [];
  return { values, docs };
}

/** Prepare the report again with a new choice of whose name the account runs under and / or new points from the team. */
export async function redoAppeal(workspaceId: string, actor: { actorId: string; email: string }, appealId: number, x: { claims?: string; runsUnder?: string; answers?: unknown }): Promise<{ error?: string }> {
  const { rows } = await pool.query(`SELECT account_id, status, reason_type FROM account_appeals WHERE id = $1 AND workspace_id = $2`, [appealId, workspaceId]);
  if (!rows[0]) return { error: "Appeal not found." };
  if (!(await canSee(actor.actorId, rows[0].account_id))) return { error: "You do not have access to this account." };
  if (!["ready", "failed"].includes(rows[0].status)) return { error: `It can be prepared again only before it is sent (now: ${rows[0].status}).` };
  if (running.has(appealId)) return { error: "It is being prepared right now." };
  const runsUnder = ["agency", "client"].includes(String(x.runsUnder)) ? String(x.runsUnder) : "auto";
  await pool.query(`UPDATE account_appeals SET claims = $2, runs_under = $3, answers = COALESCE($4::jsonb, answers), updated_at = NOW() WHERE id = $1`,
    [appealId, String(x.claims ?? "").trim().slice(0, 3000) || null, runsUnder, x.answers === undefined ? null : JSON.stringify(cleanAnswers(rows[0].reason_type, x.answers))]);
  void rewriteReport(appealId);
  return {};
}

/** Google (help page): too many appeals for the same suspension may not be processed for 7 days → one appeal at a time,
 *  and a new one only 7 days after the last one was sent. */
const RESEND_DAYS = 7;
async function sendLock(workspaceId: string, accountId: string): Promise<{ lastSentAt: Date | null; nextSendAt: Date | null; waitingId: number | null }> {
  const { rows } = await pool.query(`SELECT MAX(sent_at) AS last, MAX(id) FILTER (WHERE status = 'sent') AS waiting FROM account_appeals WHERE workspace_id = $1 AND account_id = $2`, [workspaceId, accountId]);
  const last = rows[0]?.last ? new Date(rows[0].last) : null;
  const next = last ? new Date(+last + RESEND_DAYS * 86400_000) : null;
  return { lastSentAt: last, nextSendAt: next && +next > Date.now() ? next : null, waitingId: rows[0]?.waiting ?? null };
}
const dayText = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

// ───────────── API ─────────────
const running = new Set<number>();
async function canSee(actorId: string, accountId: string) {
  const access = await accessOf(actorId);
  return access.full || (platformAllowed(access, "google_ads") && accountAllowed(access, "google_ads", accountId));
}

/** Step 1 of "Prepare appeal": from the pasted reason and one read of the account, what to ask the team. Nothing is saved. */
export async function appealIntake(workspaceId: string, actorId: string, accountId: string, reasonText: string) {
  const id = String(accountId).replace(/\D/g, "");
  if (!(await canSee(actorId, id))) return { error: "You do not have access to this account." };
  const text = String(reasonText ?? "").trim();
  if (text.length < 10) return { error: "Paste the reason from Google's notice (the red bar at the top of the suspended account)." };
  const { rows: s } = await pool.query(`SELECT manager_id, pay_profile_name FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2`, [workspaceId, id]);
  if (!s[0]) return { error: "This account is not in your MCCs." };
  let payName: string | null = null, readError: string | null = null;
  try {
    const q = await googleCtx(workspaceId);
    const bill = await q(id, s[0].manager_id, `SELECT billing_setup.status, billing_setup.payments_account_info.payments_profile_name FROM billing_setup`);
    payName = (bill.find((b) => b.billingSetup?.status === "APPROVED") ?? bill[0])?.billingSetup?.paymentsAccountInfo?.paymentsProfileName ?? null;
  } catch (e) { readError = (e as Error).message.slice(0, 200); payName = s[0].pay_profile_name ?? null; }
  const company = await getCompany(workspaceId);
  const owner = decideOwner(payName, company, "auto");
  const reasonType = reasonOf(text);
  const reason = REASONS[reasonType] ?? REASONS.other;
  return { reasonType, reasonLabel: reason.label, help: reason.help, owner, readError, companyFilled: !!company.legalName, companyName: company.legalName || null,
    questions: questionsFor(reasonType), documents: documentsFor(reasonType, owner) };
}

export async function startAppeal(workspaceId: string, actor: { actorId: string; email: string }, accountId: string, reasonText: string, extra: { claims?: string; runsUnder?: string; answers?: unknown } = {}): Promise<{ id?: number; error?: string }> {
  const id = String(accountId).replace(/\D/g, "");
  if (!(await canSee(actor.actorId, id))) return { error: "You do not have access to this account." };
  const text = String(reasonText ?? "").trim();
  if (text.length < 10) return { error: "Paste the reason from Google's notice (the red bar at the top of the suspended account)." };
  const { rows: s } = await pool.query(`SELECT name, status, manager_id FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2`, [workspaceId, id]);
  if (!s[0]) return { error: "This account is not in your MCCs." };
  if (s[0].status !== "SUSPENDED") return { error: `This account is not suspended (now: ${String(s[0].status).toLowerCase()}).` };
  const { rows: open } = await pool.query(`SELECT id FROM account_appeals WHERE workspace_id = $1 AND account_id = $2 AND status = 'preparing'`, [workspaceId, id]);
  if (open[0]) return { id: open[0].id };
  const lock = await sendLock(workspaceId, id);
  if (lock.waitingId) return { error: `An appeal for this account was sent on ${dayText(lock.lastSentAt!)} and is waiting for Google's answer. One appeal at a time: wait for the answer (or mark it "Google rejected it" first).` };
  const { rows: busy } = await pool.query(`SELECT COUNT(*)::int AS n FROM account_appeals WHERE workspace_id = $1 AND status = 'preparing'`, [workspaceId]);
  if ((busy[0]?.n ?? 0) >= 3) return { error: "3 reports are being prepared already. Try again in a minute." };
  const runsUnder = ["agency", "client"].includes(String(extra.runsUnder)) ? String(extra.runsUnder) : "auto";
  const { rows } = await pool.query<{ id: number }>(`INSERT INTO account_appeals (workspace_id, account_id, name, manager_id, reason_text, reason_type, created_by, claims, runs_under, answers) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [workspaceId, id, s[0].name, s[0].manager_id, text.slice(0, 4000), reasonOf(text), actor.email, String(extra.claims ?? "").trim().slice(0, 3000) || null, runsUnder, JSON.stringify(cleanAnswers(reasonOf(text), extra.answers))]);
  const appealId = rows[0].id;
  const { rows: owner } = await pool.query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [workspaceId]);
  const people = [actor, ...(owner[0] && actor.actorId !== workspaceId ? [{ actorId: workspaceId, email: owner[0].email }] : [])];
  running.add(appealId);
  void writeReport(appealId, workspaceId, people).finally(() => running.delete(appealId));
  return { id: appealId };
}

export async function markAppeal(workspaceId: string, actor: { actorId: string; email: string }, appealId: number, status: string, note?: string): Promise<{ error?: string }> {
  const { rows } = await pool.query(`SELECT account_id, status FROM account_appeals WHERE id = $1 AND workspace_id = $2`, [appealId, workspaceId]);
  if (!rows[0]) return { error: "Appeal not found." };
  if (!(await canSee(actor.actorId, rows[0].account_id))) return { error: "You do not have access to this account." };
  if (status === "note") { await pool.query(`UPDATE account_appeals SET notes = $2, updated_at = NOW() WHERE id = $1`, [appealId, String(note ?? "").slice(0, 2000)]); return {}; }
  const allowed: Record<string, string[]> = { sent: ["ready", "failed", "rejected"], rejected: ["sent"], cancelled: ["preparing", "ready", "failed", "sent"] };
  if (!allowed[status]?.includes(rows[0].status)) return { error: `Cannot mark "${status}" now (it is ${rows[0].status}).` };
  if (status === "sent") {
    const lock = await sendLock(workspaceId, rows[0].account_id);
    if (lock.nextSendAt) return { error: `An appeal for this account was already sent on ${dayText(lock.lastSentAt!)}. Google may not look at another one for 7 days: send it on or after ${dayText(lock.nextSendAt)}.` };
  }
  if (status === "sent") await pool.query(`UPDATE account_appeals SET status = 'sent', sent_by = $2, sent_at = NOW(), outcome_at = NULL, updated_at = NOW() WHERE id = $1`, [appealId, actor.email]);
  else await pool.query(`UPDATE account_appeals SET status = $2, outcome_at = CASE WHEN $2 = 'rejected' THEN NOW() ELSE outcome_at END, updated_at = NOW() WHERE id = $1`, [appealId, status]);
  return {};
}

/** Called by the hourly status check: accounts active again. A sent appeal becomes "won". */
export async function appealOutcomes(workspaceId: string, activeAgain: string[]) {
  if (!activeAgain.length) return;
  await pool.query(`UPDATE account_appeals SET status = 'won', outcome_at = NOW(), updated_at = NOW() WHERE workspace_id = $1 AND account_id = ANY($2::text[]) AND status = 'sent'`, [workspaceId, activeAgain]);
  await pool.query(`UPDATE account_appeals SET status = 'active_again', outcome_at = NOW(), updated_at = NOW() WHERE workspace_id = $1 AND account_id = ANY($2::text[]) AND status IN ('preparing','ready','failed')`, [workspaceId, activeAgain]);
}

/** Priority list (suspended accounts + their latest appeal) and the period counts. */
export async function appealsFor(workspaceId: string, actorId: string, fromIso?: string, toIso?: string) {
  const access = await accessOf(actorId);
  const ok = (id: string) => access.full || (platformAllowed(access, "google_ads") && accountAllowed(access, "google_ads", id));
  const from = fromIso && !isNaN(Date.parse(fromIso)) ? new Date(fromIso) : new Date(Date.now() - 30 * 86400_000);
  const to = toIso && !isNaN(Date.parse(toIso)) ? new Date(toIso) : new Date();
  const [{ rows: susp }, { rows: appeals }, used] = await Promise.all([
    pool.query(`SELECT account_id, name, manager_id, manager_name, changed_at, since_first_check, spend90, currency, domains, facts_at, facts_error FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads' AND status = 'SUSPENDED'`, [workspaceId]),
    pool.query(`SELECT DISTINCT ON (account_id) id, account_id, name, manager_id, status, reason_type, created_by, created_at, sent_by, sent_at, outcome_at, fix->>'state' AS fix_state,
      (SELECT MAX(sent_at) FROM account_appeals b WHERE b.workspace_id = account_appeals.workspace_id AND b.account_id = account_appeals.account_id) AS last_sent
      FROM account_appeals WHERE workspace_id = $1 ORDER BY account_id, id DESC`, [workspaceId]),
    pool.query<{ a: string }>(`SELECT DISTINCT regexp_replace(ad_account_id, '-', '', 'g') AS a FROM agent_runs WHERE user_id = $1 AND platform = 'google_ads' AND ad_account_id IS NOT NULL AND status <> 'discarded'`, [workspaceId]).then((r) => new Set(r.rows.map((x) => x.a))),
  ]);
  const latest = new Map(appeals.map((a: any) => [a.account_id, a]));
  // Same-website groups: the root = the earliest known suspension (accounts suspended before checks began are unknown).
  const byDomain = new Map<string, any[]>();
  for (const s of susp) for (const d of (s.domains ?? []) as string[]) { if (!byDomain.has(d)) byDomain.set(d, []); byDomain.get(d)!.push(s); }
  const list = susp.filter((s: any) => ok(s.account_id)).map((s: any) => {
    const group = new Map<string, any>();
    for (const d of (s.domains ?? []) as string[]) for (const o of byDomain.get(d) ?? []) if (o.account_id !== s.account_id) group.set(o.account_id, o);
    const members = [s, ...group.values()];
    const known = members.filter((m) => !m.since_first_check).sort((a, b) => +a.changed_at - +b.changed_at);
    const root = group.size ? (known[0]?.account_id ?? null) : null;
    const a: any = latest.get(s.account_id);
    return {
      accountId: s.account_id, name: s.name, managerId: s.manager_id, managerName: s.manager_name,
      suspendedAt: s.since_first_check ? null : s.changed_at.toISOString(), suspendedBefore: s.since_first_check ? s.changed_at.toISOString() : null,
      spend90: s.facts_at && !s.facts_error ? s.spend90 : null, currency: s.currency, factsRead: !!s.facts_at, factsError: s.facts_error ?? null, domains: s.domains ?? [],
      sameSite: group.size, sameSiteIds: [...group.keys()].slice(0, 20), root, rootUnknown: group.size > 0 && !root, inUse: used.has(s.account_id),
      appeal: a ? { id: a.id, status: a.status, reasonType: a.reason_type, createdBy: a.created_by, createdAt: a.created_at, sentBy: a.sent_by, sentAt: a.sent_at, outcomeAt: a.outcome_at,
        fixState: a.fix_state ?? null, nextSendAt: a.last_sent && +new Date(a.last_sent) + RESEND_DAYS * 86400_000 > Date.now() ? new Date(+new Date(a.last_sent) + RESEND_DAYS * 86400_000).toISOString() : null } : null,
    };
  });
  // In use first, then accounts with spend; amounts compared only within one currency (no made-up exchange rate),
  // the currency most suspended accounts use first.
  const curN = new Map<string, number>();
  for (const s of susp) if (s.currency) curN.set(s.currency, (curN.get(s.currency) ?? 0) + 1);
  const curRank = (c: string | null) => (c ? -(curN.get(c) ?? 0) : 1);
  list.sort((x: any, y: any) => Number(y.inUse) - Number(x.inUse) || Number((y.spend90 ?? 0) > 0) - Number((x.spend90 ?? 0) > 0)
    || curRank(x.currency) - curRank(y.currency) || (y.spend90 ?? -1) - (x.spend90 ?? -1));
  // Period counts (appeals the person may see).
  const { rows: per } = await pool.query(`SELECT account_id, status, created_at, sent_at, outcome_at FROM account_appeals WHERE workspace_id = $1 AND (created_at BETWEEN $2 AND $3 OR sent_at BETWEEN $2 AND $3 OR outcome_at BETWEEN $2 AND $3)`, [workspaceId, from, to]);
  const mine = per.filter((p: any) => ok(p.account_id));
  const inP = (d: Date | null) => !!d && d >= from && d <= to;
  const won = mine.filter((p: any) => p.status === "won" && inP(p.outcome_at));
  const days = won.filter((p: any) => p.sent_at).map((p: any) => (+p.outcome_at - +p.sent_at) / 86400_000);
  // Appeals no longer listed (account active again / cancelled), for the history.
  const others = appeals.filter((a: any) => ok(a.account_id) && !susp.some((s: any) => s.account_id === a.account_id)).map((a: any) => ({ id: a.id, accountId: a.account_id, name: a.name, status: a.status, sentAt: a.sent_at, outcomeAt: a.outcome_at, createdAt: a.created_at, managerId: a.manager_id }));
  return {
    from: from.toISOString(), to: to.toISOString(), suspended: list, history: others,
    counts: { prepared: mine.filter((p: any) => inP(p.created_at)).length, sent: mine.filter((p: any) => inP(p.sent_at)).length, won: won.length,
      rejected: mine.filter((p: any) => p.status === "rejected" && inP(p.outcome_at)).length, avgDaysToWin: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null },
    factsPending: susp.filter((s: any) => !s.facts_at).length,
    rules: APPEAL_RULES, overview: OVERVIEW,
  };
}

export async function appealDetail(workspaceId: string, actorId: string, appealId: number) {
  const { rows } = await pool.query(`SELECT * FROM account_appeals WHERE id = $1 AND workspace_id = $2`, [appealId, workspaceId]);
  const a = rows[0];
  if (!a || !(await canSee(actorId, a.account_id))) return null;
  const reason = REASONS[a.reason_type] ?? REASONS.other;
  const lock = await sendLock(workspaceId, a.account_id);
  return {
    claims: a.claims ?? null, runsUnder: a.runs_under ?? "auto", owner: a.owner ?? null,
    answers: a.answers ?? { values: {}, docs: [] }, questions: questionsFor(a.reason_type), documentsOffered: documentsFor(a.reason_type, a.owner ?? { runsUnder: "unknown", payName: null }),
    fix: a.fix ?? null, nextSendAt: lock.nextSendAt?.toISOString() ?? null, lastSentAt: lock.lastSentAt?.toISOString() ?? null,
    id: a.id, accountId: a.account_id, name: a.name, status: a.status, reasonText: a.reason_text, reasonType: a.reason_type, reasonLabel: reason.label,
    help: reason.help, overview: OVERVIEW, checklist: reason.check, rules: APPEAL_RULES,
    evidence: a.evidence?.items ?? [], unreadable: a.evidence?.problems ?? [], report: a.report, draft: a.draft, error: a.error, notes: a.notes,
    createdBy: a.created_by, createdAt: a.created_at, preparedAt: a.prepared_at, sentBy: a.sent_by, sentAt: a.sent_at, outcomeAt: a.outcome_at,
  };
}
