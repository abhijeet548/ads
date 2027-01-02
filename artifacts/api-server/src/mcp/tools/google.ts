import { platformEnabled, platformOffMessage } from "../../lib/platformKeys.js";
import { googleAdsFetch } from "../../lib/googleGate.js";
import { getFreshGoogleAccessToken } from "../../lib/googleToken.js";
import { withRetry, formatApiError, isRejectedBeforeWrite, isGoogleAdsRead } from "../../utils/retry.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { logger } from "../../lib/logger.js";
import { decryptAccountTokens } from "../../lib/tokenCrypto.js";
import { accountCurrency } from "../currency.js";
import { TEAM_LEAD_CONVERSION } from "../../agentic/playbooks/presets.js";

/** Google Ads API version. v20 was sunset June 2026; keep this current (see docs/AGENTIC_ENGINE.md). */
/** Demand Gen button texts Google accepts; anything else is mapped to the nearest one, or left out (automatic). */
export const DG_CTAS = ["Learn more", "Book now", "Contact us", "Get quote", "Apply now", "Sign up", "Download", "Shop now", "Subscribe", "See more", "Visit site", "Get offer", "Call now", "Order now", "Start now", "Watch more"];
export function demandGenCta(text?: string): string | undefined {
  const t = (text ?? "").trim().toLowerCase();
  if (!t) return undefined;
  const exact = DG_CTAS.find((c) => c.toLowerCase() === t);
  if (exact) return exact;
  if (/book|visit|schedule|appointment/.test(t)) return "Book now";
  if (/enquir|inquir|contact|call back|talk|whatsapp/.test(t)) return "Contact us";
  if (/quote|price|cost/.test(t)) return "Get quote";
  if (/offer|deal/.test(t)) return "Get offer";
  if (/call/.test(t)) return "Call now";
  if (/register|sign/.test(t)) return "Sign up";
  if (/know|more|explore|discover|detail/.test(t)) return "Learn more";
  return undefined;
}

// CallToActionType values a call-to-action asset accepts (video ads).
const VIDEO_CTA_TYPES = new Set(["APPLY_NOW", "BOOK_NOW", "BUY_NOW", "CONTACT_US", "DONATE_NOW", "DOWNLOAD", "GET_QUOTE", "LEARN_MORE", "ORDER_NOW", "PLAY_NOW", "SEE_MORE", "SHOP_NOW", "SIGN_UP", "START_NOW", "SUBSCRIBE", "VISIT_SITE", "WATCH_NOW"]);
export function videoCtaType(text?: string): string | undefined {
  const raw = (text ?? "").trim();
  if (!raw) return undefined;
  const direct = raw.toUpperCase().replace(/[\s-]+/g, "_");
  if (VIDEO_CTA_TYPES.has(direct)) return direct;
  const t = demandGenCta(raw)?.toUpperCase().replace(/\s+/g, "_");
  return t && VIDEO_CTA_TYPES.has(t) ? t : undefined;
}

/** Conversion goal = only "Submit lead forms (account default)" (every origin: website + Google forms). Returns the note. */
async function leadFormGoalOnly(accessToken: string, cleanId: string, campaignId: string, loginCustomerId?: string): Promise<string> {
  try {
    const q = `SELECT campaign_conversion_goal.resource_name, campaign_conversion_goal.category, campaign_conversion_goal.origin, campaign_conversion_goal.biddable FROM campaign_conversion_goal WHERE campaign.id = ${campaignId}`;
    const rows = ((await callGoogleApi(accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: q }, loginCustomerId)) as any[])
      .flatMap((b: any) => b.results ?? []).map((r: any) => r.campaignConversionGoal);
    const isLead = (g: any) => g.category === "SUBMIT_LEAD_FORM";
    if (!rows.some(isLead)) return "Goal 'Submit lead forms': NOT set - this account has no lead-form conversion action yet; create one, then choose it under the campaign's Conversion goals";
    const operations = rows.filter((g: any) => Boolean(g.biddable) !== isLead(g)).map((g: any) => ({ update: { resourceName: g.resourceName, biddable: isLead(g) }, updateMask: "biddable" }));
    if (operations.length) await callGoogleApi(accessToken, `customers/${cleanId}/campaignConversionGoals:mutate`, "POST", { operations }, loginCustomerId);
    return "Conversion goal: only 'Submit lead forms (account default)'";
  } catch (err: any) { return `Goal 'Submit lead forms': NOT set (${String(err?.message ?? err).slice(0, 160)}) - set it in Google Ads`; }
}

export const GOOGLE_ADS_API_VERSION = process.env.GOOGLE_ADS_API_VERSION ?? "v26";

async function getGoogleAccount(userId: string) {
  if (!platformEnabled("google_ads")) return null; // app keys removed in Administration → Keys & integrations
  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")))
    .limit(1);
  if (!account) return null;
  // Refresh the ~1h access token when needed (otherwise every call fails with 401 an hour after connecting).
  const fresh = await getFreshGoogleAccessToken(account);
  const dec = decryptAccountTokens(account);
  // No default ad account: every call names its account (the person picks it in each chat). The saved id is never used.
  return { ...dec, accessToken: fresh ?? dec.accessToken, googleCustomerId: null as string | null };
}

/**
 * Finds the login-customer-id (MCC manager account ID) for a given customer ID.
 * When accessing a client account managed by an MCC, the Google Ads API requires
 * the login-customer-id header set to the MCC ID, not the client account ID.
 */
/** National number for Google's phone fields: digits only, the country code taken off (+91 98… → 98…, 098… → 98…). */
export function nationalPhone(raw: string, countryCode: string): string {
  let d = raw.replace(/[^\d]/g, "");
  const cc: Record<string, string> = { IN: "91", AE: "971", US: "1", GB: "44", SG: "65", AU: "61", CA: "1", SA: "966", QA: "974" };
  const p = cc[countryCode.toUpperCase()];
  if (p && d.startsWith(p) && d.length > p.length + 6) d = d.slice(p.length);
  if (countryCode.toUpperCase() === "IN") d = d.replace(/^0(?=\d{10}$)/, "");
  return d;
}

type Device = "MOBILE" | "TABLET" | "DESKTOP";
/** Google's fixed device criterion ids on every campaign. */
const DEVICE_CRITERION: Record<Device, number> = { MOBILE: 30001, TABLET: 30002, DESKTOP: 30000 };
/**
 * Device bid adjustment in percent (+5, -90). Google wants a multiplier: 1.05, 0.10 (0 = never on that device).
 * The device criteria already exist on a campaign, so they are updated; create is the fallback for older campaigns.
 */
async function setDeviceBid(token: string, customerId: string, campaignId: string, device: Device, pct: number, login?: string): Promise<true | string> {
  const bidModifier = Math.round((1 + pct / 100) * 100) / 100;
  const resourceName = `customers/${customerId}/campaignCriteria/${campaignId}~${DEVICE_CRITERION[device]}`;
  try {
    await callGoogleApi(token, `customers/${customerId}/campaignCriteria:mutate`, "POST", { operations: [{ update: { resourceName, bidModifier }, updateMask: "bid_modifier" }] }, login);
    return true;
  } catch (e1: any) {
    try {
      await callGoogleApi(token, `customers/${customerId}/campaignCriteria:mutate`, "POST", { operations: [{ create: { campaign: `customers/${customerId}/campaigns/${campaignId}`, device: { type: device }, bidModifier } }] }, login);
      return true;
    } catch (e2: any) { return String(e2?.message ?? e2 ?? e1); }
  }
}

export function resolveLoginCustomerId(metadata: any, customerId: string): string | undefined {
  const accounts: any[] = metadata?.customerAccounts ?? [];
  const flatten = (list: any[]): any[] =>
    list.flatMap((a) => (a.children?.length ? [a, ...flatten(a.children)] : [a]));
  const all = flatten(accounts);

  // Find the root manager — the top-level MCC account stored in metadata.
  const rootManager = accounts.find((a) => a.isManager);

  const target = all.find((a) => a.id === customerId);
  if (!target) {
    // Account not found in stored metadata (e.g. user typed a customer ID manually).
    // Fall back to the root manager so the login-customer-id header is always set.
    return rootManager?.id;
  }
  // If the target itself is a manager, use it as login-customer-id
  if (target.isManager) return customerId;
  // If it has a parent MCC, walk up to find the root manager
  if (target.parentId) {
    const parent = all.find((a) => a.id === target.parentId);
    return parent?.isManager ? parent.id : (rootManager?.id ?? target.parentId);
  }
  // Target is a direct client account — use root manager if one exists
  return rootManager?.id;
}

async function callGoogleApi(
  accessToken: string,
  path: string,
  method = "GET",
  body?: object,
  loginCustomerId?: string,
) {
  return withRetry(async () => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      // Optional since Google moved API access to Cloud projects (2026); send only when configured.
      ...(process.env.GOOGLE_ADS_DEVELOPER_TOKEN ? { "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN } : {}),
    };
    if (loginCustomerId) {
      headers["login-customer-id"] = loginCustomerId;
    }
    const res = await googleAdsFetch(`https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const rawText = await res.text();
      let detail = rawText;
      try {
        const parsed = JSON.parse(rawText);
        const errors = parsed?.error?.details?.[0]?.errors ?? parsed?.error?.details ?? [];
        if (errors.length > 0) {
          const codes = errors.map((e: any) => {
            const errorCode = e.errorCode ? JSON.stringify(e.errorCode) : "";
            const msg = e.message ?? "";
            // Capture location.fieldPathElements so we know WHICH field is invalid/missing
            const fieldPath = e.location?.fieldPathElements
              ? e.location.fieldPathElements.map((fp: any) => fp.fieldName ?? fp.index ?? "?").join(".")
              : "";
            // Policy refusals: name the policy and the exact flagged words, so the text can be fixed (not guessed).
            const topics = (e.details?.policyFindingDetails?.policyTopicEntries ?? []).map((t: any) => {
              const ev = (t.evidences ?? []).flatMap((x: any) => x.textList?.texts ?? (x.websiteList?.websites ?? []).map((w: string) => `site ${w}`) ?? []);
              return `${t.topic ?? "policy"} (${t.type ?? "?"})${ev.length ? `: "${ev.slice(0, 5).join('", "')}"` : ""}`;
            });
            const viol = e.details?.policyViolationDetails ? `policy ${e.details.policyViolationDetails.externalPolicyName ?? ""}: "${e.details.policyViolationDetails.key?.violatingText ?? ""}"` : "";
            const pol = [...topics, viol].filter(Boolean).join("; ");
            return `${errorCode}${msg ? ": " + msg : ""}${fieldPath ? " [field: " + fieldPath + "]" : ""}${pol ? ` [policy: ${pol}]` : ""}`;
          }).join("; ");
          detail = `${parsed?.error?.message ?? ""} [${codes}]`;
        } else if (parsed?.error?.message) {
          detail = parsed.error.message;
        }
      } catch (_) {}
      // Log raw error so server logs reveal the actual Google Ads error code
      logger.error({
        msg: "Google Ads API error",
        status: res.status,
        path,
        loginCustomerId,
        detail,
      });
      throw new Error(`Google Ads API error ${res.status}: ${detail}`);
    }
    return res.json() as Promise<unknown>;
    // 429s were already waited out and retried by the gate (lib/googleGate.ts); here only network blips on reads.
  }, { maxAttempts: 3, initialDelayMs: 1000, retryOn: (e: Error) => isGoogleAdsRead(method, path) && !/\b429\b/.test(e.message) && /503|timeout|network|econnreset|enotfound|fetch failed/i.test(e.message) });
}

/** 11-character YouTube video ID from a watch / youtu.be / shorts / embed URL, or the ID itself. */
export function youtubeVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}

function noAccount() {
  return { content: [{ type: "text" as const, text: platformEnabled("google_ads") ? "No Google Ads account connected. Visit your Digital Rubix dashboard to connect Google Ads." : platformOffMessage("google_ads") }], isError: true };
}

/**
 * Queries the Google Ads API to get the account's current status.
 * Returns { status, canMutate, reason } where canMutate=false means creating campaigns will fail.
 */
async function getAccountStatus(
  accessToken: string,
  cleanId: string,
  loginCustomerId: string | undefined,
): Promise<{ status: string; canMutate: boolean; reason?: string }> {
  try {
    const query = `SELECT customer.id, customer.descriptive_name, customer.status, customer.currency_code, customer.manager FROM customer LIMIT 1`;
    const data = await callGoogleApi(
      accessToken,
      `customers/${cleanId}/googleAds:searchStream`,
      "POST",
      { query },
      loginCustomerId,
    ) as any[];
    const customer = data[0]?.results?.[0]?.customer;
    if (!customer) return { status: "UNKNOWN", canMutate: false, reason: "Could not retrieve account details." };
    const status: string = customer.status ?? "UNKNOWN";
    const isManager: boolean = customer.manager === true;
    // Manager (MCC) accounts cannot have campaigns created directly in them
    if (isManager) {
      return { status, canMutate: false, reason: `Account ${cleanId} is a MANAGER (MCC) account. Campaigns can only be created in CLIENT accounts, not manager accounts. Use google_list_accounts and pass a client account's customerId.` };
    }
    // SUSPENDED and CANCELED accounts cannot have campaigns created via API
    if (status === "SUSPENDED") {
      return { status, canMutate: false, reason: `Account ${cleanId} is SUSPENDED by Google. This typically means there is an unpaid balance, policy violation, or the account was cancelled. Please log in to ads.google.com and resolve the account suspension before creating campaigns.` };
    }
    if (status === "CANCELED") {
      return { status, canMutate: false, reason: `Account ${cleanId} is permanently CANCELED and cannot accept new campaigns.` };
    }
    // PAUSED and ENABLED accounts can both have campaigns created (campaigns just won't serve if account is paused)
    return { status, canMutate: true };
  } catch (e: any) {
    // If we can't query status, the account is likely inaccessible
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("403") || msg.includes("PERMISSION_DENIED")) {
      return { status: "INACCESSIBLE", canMutate: false, reason: `No access to account ${cleanId}. Check that this account is managed under your connected MCC, or reconnect your Google Ads account.` };
    }
    // Otherwise return unknown — don't block on status-check failure
    logger.warn({ msg: "Could not check account status before campaign creation", accountId: cleanId, error: msg });
    return { status: "UNKNOWN", canMutate: true };
  }
}

export function registerGoogleAdsTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "google_list_accounts",
    "List all Google Ads accounts (MCC and client accounts) the connected Google login can reach, with their IDs. Use it to find the account the user means; every other Google tool needs that customerId (there is no default account).",
    {},
    async () => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const meta = (account.metadata as any) ?? {};
      const accounts: any[] = meta.customerAccounts ?? [];
      const flatten = (list: any[]): any[] => list.flatMap(a =>
        a.isManager
          ? [{ ...a, children: undefined }, ...(a.children ?? []).map((c: any) => ({ ...c, parentName: a.name }))]
          : [a]
      );
      const flat = flatten(accounts);

      const lines = flat.map((a: any) => {
        const type = a.isManager ? "[MCC]" : "[Client]";
        const parent = a.parentName ? ` (under ${a.parentName})` : "";
        return `${type} ${a.name} | ID: ${a.id}${parent}`;
      });

      return {
        content: [{
          type: "text" as const,
          text: accounts.length === 0
            ? "No accounts loaded. Ask the user to click Refresh on the Connections page first."
            : `Google Ads Accounts:\n\n${lines.join("\n")}\n\nPass the client account ID as customerId in the next tool call (MCC manager accounts cannot run campaigns).`,
        }],
      };
    }
  );

  server.tool(
    "google_check_account_status",
    "Check the status of a Google Ads account before performing operations. Returns account status (ENABLED, PAUSED, SUSPENDED, CANCELED), whether mutations are allowed, and actionable guidance if there is a problem. Call this first whenever a campaign creation fails or before working on an account for the first time.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
    },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT customer.id, customer.descriptive_name, customer.status, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const customer = data[0]?.results?.[0]?.customer;
        if (!customer) return { content: [{ type: "text" as const, text: `Could not retrieve account details for ${cleanId}. The account may be inaccessible.` }], isError: true };
        const status: string = customer.status ?? "UNKNOWN";
        const canMutate = status !== "SUSPENDED" && status !== "CANCELED";
        let guidance = "";
        if (status === "SUSPENDED") guidance = " → Account suspended by Google. Check unpaid balance or policy issues at ads.google.com.";
        else if (status === "CANCELED") guidance = " → Account permanently canceled. Cannot create campaigns.";
        else if (status === "PAUSED") guidance = " → Account paused (billing suspended). Campaigns can be CREATED but won't serve until account is reactivated.";
        else if (status === "ENABLED") guidance = " → Account is active. Campaign creation should work normally.";
        return { content: [{ type: "text" as const, text: JSON.stringify({ accountId: cleanId, name: customer.descriptiveName, status, canMutate, currency: customer.currencyCode, timeZone: customer.timeZone, isManager: customer.manager, guidance }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_campaigns",
    "List all Google Ads campaigns for a customer account with performance metrics",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      status: z.enum(["ENABLED", "PAUSED", "REMOVED"]).optional().describe("Filter by status"),
      nameEquals: z.array(z.string()).max(50).optional().describe("Only campaigns with exactly these names (not removed) — e.g. to check a name is free"),
      limit: z.number().int().min(1).max(2000).optional().describe("How many campaigns (default 50, biggest spend first; up to 2000 to see every campaign)"),
    },
    async ({ customerId, status, nameEquals, limit }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const conds: string[] = [];
        if (status) conds.push(`campaign.status = '${status}'`);
        if (nameEquals?.length) {
          const q = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
          conds.push(`campaign.name IN (${nameEquals.map(q).join(", ")})`, "campaign.status != 'REMOVED'");
        }
        const whereClause = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
        const query = `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign ${whereClause} ORDER BY metrics.cost_micros DESC LIMIT ${limit ?? 50}`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const campaigns = (data ?? []).flatMap((d: any) => d?.results ?? []).map((r: any) => ({
          id: r.campaign.id,
          name: r.campaign.name,
          status: r.campaign.status,
          channelType: r.campaign.advertisingChannelType,
          dailyBudgetUsd: ((r.campaignBudget?.amountMicros ?? 0) / 1_000_000).toFixed(2),
          impressions: r.metrics?.impressions ?? 0,
          clicks: r.metrics?.clicks ?? 0,
          spendUsd: ((r.metrics?.costMicros ?? 0) / 1_000_000).toFixed(2),
          conversions: r.metrics?.conversions ?? 0,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(campaigns, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_pause_campaign",
    "Pause a specific Google Ads campaign",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to pause"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/campaigns/${campaignId}`, status: "PAUSED" }, updateMask: "status" }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} paused successfully.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_enable_campaign",
    "Enable (unpause) a specific Google Ads campaign",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to enable"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/campaigns/${campaignId}`, status: "ENABLED" }, updateMask: "status" }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} enabled successfully.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_update_budget",
    "Update the daily budget for a Google Ads campaign budget",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      budgetId: z.string().describe("Campaign budget resource ID"),
      dailyBudget: z.number().positive().optional().describe("New daily budget in the AD ACCOUNT's currency (e.g. 1500 = ₹1,500/day for an INR account). Never convert to USD."),
      dailyBudgetUsd: z.number().positive().optional().describe("Deprecated alias of dailyBudget (same meaning: account currency, not USD)"),
    },
    async ({ customerId, budgetId, dailyBudget: dailyIn, dailyBudgetUsd }) => {
      const dailyBudget = dailyIn ?? dailyBudgetUsd;
      if (!dailyBudget) return { content: [{ type: "text" as const, text: "Give dailyBudget (in the ad account's currency)." }], isError: true };
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const micros = Math.round(dailyBudget * 1_000_000);
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/campaignBudgets/${budgetId}`, amountMicros: micros }, updateMask: "amount_micros" }]
        }, loginCustomerId);
        const cur = (await accountCurrency(auth.userId, "google_ads", cleanId)) ?? "(account currency)";
        return { content: [{ type: "text" as const, text: `Budget updated to ${dailyBudget.toLocaleString("en-IN")} ${cur}/day.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_performance",
    "Get performance metrics for Google Ads campaigns over a date range (startDate + endDate, or dateRange such as LAST_7_DAYS in the account's own time zone)",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      startDate: z.string().optional().describe("Start date YYYY-MM-DD"),
      endDate: z.string().optional().describe("End date YYYY-MM-DD"),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "THIS_MONTH", "LAST_MONTH"]).optional().describe("Instead of dates: same window as the account summary"),
    },
    async ({ customerId, startDate, endDate, dateRange }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        if (!dateRange && !(startDate && endDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate))) return { content: [{ type: "text" as const, text: "Give startDate and endDate (YYYY-MM-DD), or a dateRange such as LAST_7_DAYS." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, metrics.average_cpc FROM campaign WHERE ${dateRange ? `segments.date DURING ${dateRange}` : `segments.date BETWEEN '${startDate}' AND '${endDate}'`} ORDER BY metrics.cost_micros DESC`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const results = (data ?? []).flatMap((b: any) => b?.results ?? []).map((r: any) => ({
          campaign: r.campaign.name,
          impressions: r.metrics.impressions,
          clicks: r.metrics.clicks,
          spendUsd: ((r.metrics.costMicros ?? 0) / 1_000_000).toFixed(2),
          conversions: r.metrics.conversions,
          ctr: (r.metrics.ctr * 100).toFixed(2) + "%",
          avgCpcUsd: ((r.metrics.averageCpc ?? 0) / 1_000_000).toFixed(2),
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(results, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_keywords",
    "List keywords for a Google Ads ad group with performance metrics",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      adGroupId: z.string().describe("Ad group ID"),
    },
    async ({ customerId, adGroupId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.cpc_bid_micros, metrics.impressions, metrics.clicks, metrics.cost_micros FROM keyword_view WHERE ad_group.id = ${adGroupId} AND ad_group_criterion.status != 'REMOVED'`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const keywords = (data[0]?.results ?? []).map((r: any) => ({
          keyword: r.adGroupCriterion.keyword.text,
          matchType: r.adGroupCriterion.keyword.matchType,
          status: r.adGroupCriterion.status,
          bidUsd: ((r.adGroupCriterion.cpcBidMicros ?? 0) / 1_000_000).toFixed(2),
          impressions: r.metrics?.impressions ?? 0,
          clicks: r.metrics?.clicks ?? 0,
          spendUsd: ((r.metrics?.costMicros ?? 0) / 1_000_000).toFixed(2),
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(keywords, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_search_campaign",
    "Creates a new Google Search campaign from scratch. Use this when the user wants to start running Google search ads for a product, service, or business. Requires account_id, campaign_name, daily_budget_micros, and bidding_strategy. Returns campaign_id to use in subsequent ad group and keyword creation.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignName: z.string().describe("Campaign name"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros (e.g. 500000000 = $500)"),
      biddingStrategy: z.enum(["MAXIMIZE_CONVERSIONS", "TARGET_CPA", "MANUAL_CPC", "TARGET_ROAS", "MAXIMIZE_CLICKS"]).describe("Bidding strategy"),
      targetCpaMicros: z.number().optional().describe("Target CPA in micros — required if bidding_strategy = TARGET_CPA"),
      targetRoas: z.number().optional().describe("Target ROAS — required if bidding_strategy = TARGET_ROAS"),
      startDate: z.string().optional().describe("Start date YYYY-MM-DD — defaults to today"),
      endDate: z.string().optional().describe("End date YYYY-MM-DD — optional"),
      presenceOnly: z.boolean().optional().describe("Show ads only to people IN (or regularly in) the targeted places, not people searching about them from elsewhere"),
      presenceOrInterest: z.boolean().optional().describe("Google's recommended option: people in, or who show interest in, the targeted places (excluded places: people in them)"),
      deviceBids: z.object({ desktop: z.number().optional(), mobile: z.number().optional(), tablet: z.number().optional() }).optional()
        .describe("Device bid adjustments in percent, e.g. { desktop: 5, mobile: 10, tablet: -90 }"),
      audienceObservation: z.boolean().optional().describe("Audience segments as Observation (bid only), never narrowing reach"),
      aiMax: z.boolean().optional().describe("false = AI Max for Search switched off"),
      leadFormGoal: z.boolean().optional().describe("Use only the 'Submit lead form' (website) conversion goal for this campaign"),
    },
    async ({ customerId, campaignName, dailyBudgetMicros, biddingStrategy, targetCpaMicros, targetRoas, startDate, endDate, presenceOnly, presenceOrInterest, deviceBids, audienceObservation, aiMax, leadFormGoal }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);

        // Check account status BEFORE attempting any mutations
        const accountStatus = await getAccountStatus(account.accessToken, cleanId, loginCustomerId);
        if (!accountStatus.canMutate) {
          return { content: [{ type: "text" as const, text: `Cannot create campaign: ${accountStatus.reason}` }], isError: true };
        }

        const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const budgetOp = {
          create: {
            name: `${campaignName} Budget ${Date.now()}`,
            amountMicros: dailyBudgetMicros,
            deliveryMethod: "STANDARD",
            explicitlyShared: false, // Google defaults to shared; PMax/Demand Gen reject shared budgets
          }
        };
        const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", { operations: [budgetOp] }, loginCustomerId) as any;
        const budgetResourceName = budgetData.results?.[0]?.resourceName;
        if (!budgetResourceName) {
          logger.error({ msg: "Budget creation returned no resourceName", accountId: cleanId, budgetData: JSON.stringify(budgetData) });
          return { content: [{ type: "text" as const, text: `Google Ads: Budget was created but returned no resource name. Raw response: ${JSON.stringify(budgetData)}` }], isError: true };
        }

        const bidStrategy: Record<string, any> = {};
        if (biddingStrategy === "MAXIMIZE_CONVERSIONS") bidStrategy.maximizeConversions = {};
        else if (biddingStrategy === "MAXIMIZE_CLICKS") bidStrategy.targetSpend = {};
        else if (biddingStrategy === "MANUAL_CPC") bidStrategy.manualCpc = { enhancedCpcEnabled: false };
        else if (biddingStrategy === "TARGET_CPA") bidStrategy.targetCpa = { targetCpaMicros };
        else if (biddingStrategy === "TARGET_ROAS") bidStrategy.targetRoas = { targetRoas };

        const campaignOp = {
          create: {
            name: campaignName,
            advertisingChannelType: "SEARCH",
            status: "PAUSED",
            campaignBudget: budgetResourceName,
            networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: false },
            // API v26: start_date/end_date were replaced by start_date_time/end_date_time ("yyyy-MM-dd HH:mm:ss").
            ...(startDate ? { startDateTime: `${startDate} 00:00:00` } : {}),
            ...(endDate ? { endDateTime: `${endDate} 23:59:59` } : {}),
            containsEuPoliticalAdvertising: 3,
            ...bidStrategy,
          }
        };
        logger.info({ msg: "Creating Google Ads campaign", accountId: cleanId, loginCustomerId, campaignBody: JSON.stringify(campaignOp) });
        let campaignData: any;
        try {
          campaignData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", { operations: [campaignOp] }, loginCustomerId) as any;
        } catch (err) {
          // Don't leave an orphan budget behind when the campaign itself is rejected.
          await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", { operations: [{ remove: budgetResourceName }] }, loginCustomerId).catch(() => {});
          throw err;
        }
        const campaignResourceName = campaignData.results?.[0]?.resourceName;
        const campaignId = campaignResourceName?.split("/").pop();
        // Team settings, each applied on its own so one refused setting never blocks the campaign (reported back instead).
        const settings: string[] = [];
        const apply = async (label: string, fields: Record<string, unknown>, mask: string) => {
          try {
            await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST",
              { operations: [{ update: { resourceName: campaignResourceName, ...fields }, updateMask: mask }] }, loginCustomerId);
            settings.push(`${label}: done`);
          } catch (err: any) { settings.push(`${label}: NOT set (${String(err?.message ?? err).slice(0, 160)}) - set it in Google Ads`); }
        };
        if (campaignResourceName && presenceOrInterest) await apply("Location: people in, or who show interest in, the places", { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST", negativeGeoTargetType: "PRESENCE" } }, "geo_target_type_setting.positive_geo_target_type,geo_target_type_setting.negative_geo_target_type");
        else if (campaignResourceName && presenceOnly) await apply("Location: people in or regularly in the places", { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE", negativeGeoTargetType: "PRESENCE" } }, "geo_target_type_setting.positive_geo_target_type,geo_target_type_setting.negative_geo_target_type");
        if (campaignResourceName && audienceObservation) await apply("Audience segments: Observation", { targetingSetting: { targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly: true }] } }, "targeting_setting.target_restrictions");
        if (campaignResourceName && aiMax === false) await apply("AI Max: off", { aiMaxSetting: { enableAiMax: false } }, "ai_max_setting.enable_ai_max");
        if (campaignResourceName && deviceBids) for (const [name, pct] of Object.entries(deviceBids)) {
          if (typeof pct !== "number") continue;
          const r = await setDeviceBid(account.accessToken, cleanId, campaignId!, name.toUpperCase() as Device, pct, loginCustomerId);
          settings.push(`Device bid ${name} ${pct > 0 ? "+" : ""}${pct}%: ${r === true ? "done" : `NOT set (${r.slice(0, 160)}) - set it in Google Ads`}`);
        }
        if (campaignResourceName && leadFormGoal) {
          try {
            const q = `SELECT campaign_conversion_goal.resource_name, campaign_conversion_goal.category, campaign_conversion_goal.origin, campaign_conversion_goal.biddable FROM campaign_conversion_goal WHERE campaign.id = ${campaignId}`;
            const rows = ((await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: q }, loginCustomerId)) as any[])
              .flatMap((b: any) => b.results ?? []).map((r: any) => r.campaignConversionGoal);
            const isLead = (g: any) => g.category === "SUBMIT_LEAD_FORM" && g.origin === "WEBSITE";
            if (!rows.some(isLead)) settings.push("Goal 'Submit lead form (website)': NOT set - this account has no website lead-form conversion action yet; create one, then pick it under the campaign's Goals");
            else {
              const operations = rows.filter((g: any) => Boolean(g.biddable) !== isLead(g)).map((g: any) => ({ update: { resourceName: g.resourceName, biddable: isLead(g) }, updateMask: "biddable" }));
              if (operations.length) await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignConversionGoals:mutate`, "POST", { operations }, loginCustomerId);
              settings.push("Goal: campaign uses only 'Submit lead form (website)': done");
            }
          } catch (err: any) { settings.push(`Goal 'Submit lead form': NOT set (${String(err?.message ?? err).slice(0, 160)}) - set it in Google Ads`); }
        }
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, resource_name: campaignResourceName, budget_resource_name: budgetResourceName, status: "PAUSED", ...(settings.length ? { settings } : {}), message: `Search campaign "${campaignName}" created. Use google_create_ad_group next.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_display_campaign",
    "Creates a new Google Display Network campaign. Use for brand awareness or retargeting with image/banner ads. Returns campaign_id.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignName: z.string().describe("Campaign name"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros"),
      biddingStrategy: z.enum(["MAXIMIZE_CONVERSIONS", "TARGET_CPA", "MANUAL_CPM", "MAXIMIZE_CLICKS"]).describe("Bidding strategy"),
      targetCpaMicros: z.number().optional().describe("Target CPA in micros — required if biddingStrategy = TARGET_CPA"),
    },
    async ({ customerId, campaignName, dailyBudgetMicros, biddingStrategy, targetCpaMicros }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: `${campaignName} Budget ${Date.now()}`, amountMicros: dailyBudgetMicros, deliveryMethod: "STANDARD", explicitlyShared: false } }]
        }, loginCustomerId) as any;
        const budgetResourceName = budgetData.results?.[0]?.resourceName;
        const bidStrategy: Record<string, any> = {};
        if (biddingStrategy === "MAXIMIZE_CONVERSIONS") bidStrategy.maximizeConversions = {};
        else if (biddingStrategy === "MAXIMIZE_CLICKS") bidStrategy.targetSpend = {};
        else if (biddingStrategy === "TARGET_CPA") bidStrategy.targetCpa = { targetCpaMicros };
        else bidStrategy.manualCpm = {};
        const campaignData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ create: { name: campaignName, advertisingChannelType: "DISPLAY", status: "PAUSED", campaignBudget: budgetResourceName, containsEuPoliticalAdvertising: 3, ...bidStrategy } }]
        }, loginCustomerId) as any;
        const campaignId = campaignData.results?.[0]?.resourceName?.split("/").pop();
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, message: `Display campaign "${campaignName}" created successfully.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_pmax_campaign",
    "Create a PAUSED Performance Max campaign with a complete asset group in one atomic request (nothing is left behind if Google rejects it). Needs 3-15 headlines (≤30), 1-5 long headlines (≤90), 2-5 descriptions (≤90, one ≤60), a business name (≤25), and image assets from google_upload_asset: at least 1 landscape 1.91:1, 1 square 1:1 and 1 square logo.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignName: z.string().describe("Campaign name"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros"),
      targetCpaMicros: z.number().optional().describe("Optional target CPA in micros (Maximize conversions with a target)"),
      finalUrl: z.string().describe("Landing page URL"),
      headlines: z.array(z.string().max(30)).min(3).max(15).describe("3-15 headlines (max 30 chars)"),
      longHeadlines: z.array(z.string().max(90)).min(1).max(5).describe("1-5 long headlines (max 90 chars)"),
      descriptions: z.array(z.string().max(90)).min(2).max(5).describe("2-5 descriptions (max 90 chars, at least one ≤60)"),
      businessName: z.string().max(25).describe("Business name (max 25 chars)"),
      landscapeImageAssets: z.array(z.string()).min(1).max(20).describe("Asset resource names of landscape 1.91:1 images"),
      squareImageAssets: z.array(z.string()).min(1).max(20).describe("Asset resource names of square 1:1 images"),
      logoAssets: z.array(z.string()).min(1).max(5).describe("Asset resource names of square logos"),
      portraitImageAssets: z.array(z.string()).max(20).optional().describe("Asset resource names of portrait 4:5 images"),
      assetGroupName: z.string().max(256).optional().describe("Asset group name (default: '<campaign> Asset Group')"),
      leadFormGoal: z.boolean().default(false).describe("true = the campaign's conversion goal is only 'Submit lead forms (account default)'"),
    },
    async ({ customerId, campaignName, dailyBudgetMicros, targetCpaMicros, finalUrl, headlines, longHeadlines, descriptions, businessName, landscapeImageAssets, squareImageAssets, logoAssets, portraitImageAssets, assetGroupName, leadFormGoal }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      if (!descriptions.some((d) => d.length <= 60)) return { content: [{ type: "text" as const, text: "Performance Max needs at least one description of 60 characters or fewer." }], isError: true };
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const C = `customers/${cleanId}`;
        const budgetRN = `${C}/campaignBudgets/-1`, campaignRN = `${C}/campaigns/-2`, agRN = `${C}/assetGroups/-3`;
        const ops: any[] = [
          { campaignBudgetOperation: { create: { resourceName: budgetRN, name: `${campaignName} Budget ${Date.now()}`, amountMicros: dailyBudgetMicros, deliveryMethod: "STANDARD", explicitlyShared: false } } },
          { campaignOperation: { create: {
            resourceName: campaignRN, name: campaignName, advertisingChannelType: "PERFORMANCE_MAX", status: "PAUSED", campaignBudget: budgetRN,
            maximizeConversions: targetCpaMicros ? { targetCpaMicros } : {},
            // Keep business name + logo on the asset group (campaign-level brand assets are the newer alternative).
            brandGuidelinesEnabled: false,
            containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
          } } },
          { assetGroupOperation: { create: { resourceName: agRN, name: assetGroupName?.trim() || `${campaignName} Asset Group`, campaign: campaignRN, finalUrls: [finalUrl], status: "ENABLED" } } },
        ];
        const link = (asset: string, fieldType: string) => ops.push({ assetGroupAssetOperation: { create: { assetGroup: agRN, asset, fieldType } } });
        // Text assets first, in their own request (Google's PMax sample does the same: assets made in the same
        // request don't count toward the asset group's minimums). Unused text assets are harmless.
        const texts: { value: string; fieldType: string }[] = [
          ...headlines.map((value) => ({ value, fieldType: "HEADLINE" })),
          ...longHeadlines.map((value) => ({ value, fieldType: "LONG_HEADLINE" })),
          ...descriptions.map((value) => ({ value, fieldType: "DESCRIPTION" })),
          { value: businessName, fieldType: "BUSINESS_NAME" },
        ];
        const textRes = await callGoogleApi(account.accessToken, `${C}/assets:mutate`, "POST", {
          operations: texts.map((x) => ({ create: { textAsset: { text: x.value } } })),
        }, loginCustomerId) as any;
        (textRes.results ?? []).forEach((r: any, i: number) => link(r.resourceName, texts[i].fieldType));
        landscapeImageAssets.forEach((a) => link(a, "MARKETING_IMAGE"));
        squareImageAssets.forEach((a) => link(a, "SQUARE_MARKETING_IMAGE"));
        logoAssets.forEach((a) => link(a, "LOGO"));
        // Google allows 20 images per asset group in all shapes together.
        (portraitImageAssets ?? []).slice(0, Math.max(0, 20 - landscapeImageAssets.length - squareImageAssets.length)).forEach((a) => link(a, "PORTRAIT_MARKETING_IMAGE"));
        const data = await callGoogleApi(account.accessToken, `${C}/googleAds:mutate`, "POST", { mutateOperations: ops }, loginCustomerId) as any;
        const res = data.mutateOperationResponses ?? [];
        const campaignResource = res.find((r: any) => r.campaignResult)?.campaignResult?.resourceName as string | undefined;
        const assetGroupResource = res.find((r: any) => r.assetGroupResult)?.assetGroupResult?.resourceName as string | undefined;
        const settings: string[] = [];
        if (campaignResource && leadFormGoal) settings.push(await leadFormGoalOnly(account.accessToken, cleanId, campaignResource.split("/").pop()!, loginCustomerId));
        return { content: [{ type: "text" as const, text: JSON.stringify({
          campaign_id: campaignResource?.split("/").pop(), campaign_resource_name: campaignResource,
          asset_group_id: assetGroupResource?.split("/").pop(), asset_group_resource_name: assetGroupResource, status: "PAUSED",
          ...(settings.length ? { settings } : {}),
          message: `Performance Max campaign "${campaignName}" created PAUSED with ${headlines.length} headlines, ${longHeadlines.length} long headlines, ${descriptions.length} descriptions and ${landscapeImageAssets.length + squareImageAssets.length} images + ${logoAssets.length} logo.`,
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_ad_group",
    "Create an ad group inside an existing Google Ads campaign. Returns ad_group_id to use with google_create_rsa and google_add_keywords.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID"),
      adGroupName: z.string().describe("Ad group name"),
      cpcBidMicros: z.number().describe("Default max CPC bid in micros (e.g. 1000000 = $1)"),
      adGroupType: z.enum(["SEARCH_STANDARD", "DISPLAY_STANDARD"]).default("SEARCH_STANDARD"),
    },
    async ({ customerId, campaignId, adGroupName, cpcBidMicros, adGroupType }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
          operations: [{ create: { name: adGroupName, campaign: `customers/${cleanId}/campaigns/${campaignId}`, status: "ENABLED", type: adGroupType, cpcBidMicros } }]
        }, loginCustomerId) as any;
        const adGroupId = data.results?.[0]?.resourceName?.split("/").pop();
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_group_id: adGroupId, resource_name: data.results?.[0]?.resourceName, message: `Ad group "${adGroupName}" created. Use google_add_keywords and google_create_rsa next.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_rsa",
    "Creates a Responsive Search Ad inside an ad group. Use AFTER creating a campaign and ad group. Requires 3–15 headlines and 2–4 descriptions. Claude should auto-generate these from the user's landing page URL and business description.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      adGroupId: z.string().describe("Ad group ID"),
      finalUrl: z.string().describe("Landing page URL"),
      headlines: z.array(z.string()).min(3).max(15).describe("Array of 3–15 headlines (max 30 chars each)"),
      descriptions: z.array(z.string()).min(2).max(4).describe("Array of 2–4 description strings (max 90 chars each)"),
      path1: z.string().optional().describe("Display URL path 1 — max 15 chars"),
      path2: z.string().optional().describe("Display URL path 2 — max 15 chars"),
      headlinePins: z.array(z.union([z.number().int().min(1).max(3), z.null()])).optional().describe("Optional pin per headline, same order: 1, 2, 3 or null (not pinned)"),
      descriptionPins: z.array(z.union([z.number().int().min(1).max(2), z.null()])).optional().describe("Optional pin per description: 1, 2 or null"),
    },
    async ({ customerId, adGroupId, finalUrl, headlines, descriptions, path1, path2, headlinePins, descriptionPins }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const ad: Record<string, any> = {
          adGroup: `customers/${cleanId}/adGroups/${adGroupId}`,
          status: "ENABLED",
          ad: {
            finalUrls: [finalUrl],
            responsiveSearchAd: {
              // Keyword insertion ({KeyWord:Default}) is counted by its default text, so those are never cut.
              headlines: headlines.map((text: string, i: number) => ({ text: text.includes("{") ? text : text.slice(0, 30), ...(headlinePins?.[i] ? { pinnedField: `HEADLINE_${headlinePins[i]}` } : {}) })),
              descriptions: descriptions.map((text: string, i: number) => ({ text: text.includes("{") ? text : text.slice(0, 90), ...(descriptionPins?.[i] ? { pinnedField: `DESCRIPTION_${descriptionPins[i]}` } : {}) })),
              ...(path1 ? { path1: path1.slice(0, 15) } : {}),
              ...(path2 ? { path2: path2.slice(0, 15) } : {}),
            }
          }
        };
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", { operations: [{ create: ad }] }, loginCustomerId) as any;
        const adId = data.results?.[0]?.resourceName?.split("/").pop();
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_id: adId, message: `Responsive Search Ad created in ad group ${adGroupId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_keywords",
    "Add keywords to a Google Ads ad group. Supports bulk add in a single call. Match type defaults to BROAD if not specified.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      adGroupId: z.string().describe("Ad group ID"),
      keywords: z.array(z.object({
        text: z.string().describe("Keyword text"),
        matchType: z.enum(["BROAD", "PHRASE", "EXACT"]).default("BROAD"),
      })).describe("Array of keywords with match types"),
      cpcBidMicros: z.number().optional().describe("Optional keyword-level CPC bid in micros"),
    },
    async ({ customerId, adGroupId, keywords, cpcBidMicros }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const operations = keywords.map((kw: any) => ({
          create: {
            adGroup: `customers/${cleanId}/adGroups/${adGroupId}`,
            status: "ENABLED",
            keyword: { text: kw.text, matchType: kw.matchType ?? "BROAD" },
            ...(cpcBidMicros ? { cpcBidMicros } : {}),
          }
        }));
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupCriteria:mutate`, "POST", { operations }, loginCustomerId) as any;
        const criterionIds = (data.results ?? []).map((r: any) => r.resourceName?.split("~").pop());
        return { content: [{ type: "text" as const, text: JSON.stringify({ criterion_ids: criterionIds, count: criterionIds.length, message: `${criterionIds.length} keyword(s) added to ad group ${adGroupId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_upload_asset",
    "Upload an image asset to a Google Ads account for use in Display or Performance Max campaigns. Downloads image from URL and uploads it as an asset.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      imageUrl: z.string().describe("Public URL of the image to upload"),
      assetName: z.string().describe("Internal name for the asset"),
      type: z.enum(["IMAGE", "LOGO"]).default("IMAGE"),
    },
    async ({ customerId, imageUrl, assetName, type }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const imgRes = await fetch(imageUrl);
        if (!imgRes.ok) throw new Error(`Failed to download image: ${imgRes.status}`);
        const buffer = await imgRes.arrayBuffer();
        const base64 = Buffer.from(buffer).toString("base64");
        // Google Ads has no LOGO asset type: logos are IMAGE assets linked with a logo field type.
        const ct = (imgRes.headers.get("content-type") ?? "").toLowerCase();
        const mimeType = ct.includes("png") ? "IMAGE_PNG" : ct.includes("gif") ? "IMAGE_GIF" : "IMAGE_JPEG";
        void type;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", {
          operations: [{ create: { name: `${assetName} ${Date.now()}`, type: "IMAGE", imageAsset: { data: base64, mimeType } } }]
        }, loginCustomerId) as any;
        const assetResourceName = data.results?.[0]?.resourceName;
        return { content: [{ type: "text" as const, text: JSON.stringify({ asset_resource_name: assetResourceName, message: `Image asset "${assetName}" uploaded. Use this resource name in google_create_pmax_campaign.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_audience",
    "Create a remarketing audience (user list) in Google Ads for retargeting website visitors.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      audienceName: z.string().describe("Audience name"),
      description: z.string().optional().describe("Audience description"),
      membershipLifeSpan: z.number().default(30).describe("Days to keep users in the list (1–540)"),
    },
    async ({ customerId, audienceName, description, membershipLifeSpan }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/userLists:mutate`, "POST", {
          operations: [{ create: { name: audienceName, description: description ?? "", membershipLifeSpan, ruleBasedUserList: { prepopulationStatus: "REQUESTED", flexibleRuleUserList: { inclusiveRuleOperator: "AND", inclusiveOperands: [] } } } }]
        }, loginCustomerId) as any;
        const audienceId = data.results?.[0]?.resourceName?.split("/").pop();
        return { content: [{ type: "text" as const, text: JSON.stringify({ audience_id: audienceId, resource_name: data.results?.[0]?.resourceName }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_set_location_targeting",
    "Add geo targets to a Google Ads campaign. Common IDs: India=2356, US=2840, UAE=2784, Dubai=9075362, UK=2826.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID"),
      locations: z.array(z.number()).describe("Array of location criterion IDs (India=2356, US=2840, UAE=2784)"),
      type: z.enum(["LOCATION", "LOCATION_EXCLUSION"]).default("LOCATION"),
    },
    async ({ customerId, campaignId, locations, type }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const operations = locations.map((locId: number) => ({
          create: {
            campaign: `customers/${cleanId}/campaigns/${campaignId}`,
            ...(type === "LOCATION_EXCLUSION" ? { negative: true } : {}),
            location: { geoTargetConstant: `geoTargetConstants/${locId}` },
          }
        }));
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations }, loginCustomerId) as any;
        const criterionIds = (data.results ?? []).map((r: any) => r.resourceName);
        return { content: [{ type: "text" as const, text: JSON.stringify({ criterion_ids: criterionIds, message: `${locations.length} location target(s) set on campaign ${campaignId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_radius_targets",
    "Target a radius around each PIN / postal code, address (Google finds the spot) or exact point (latitude / longitude), e.g. 5 km around 122002 or 10 km around 'Sector 27A, Faridabad'. Use it for PIN codes, which Google Ads cannot target as places, and for 'X km around the project'.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID"),
      postalCodes: z.array(z.string().regex(/^[A-Za-z0-9 -]{3,10}$/)).max(100).default([]).describe("PIN / postal codes, e.g. ['122002', '122018']"),
      addresses: z.array(z.string().min(3).max(200)).max(10).default([]).describe("Addresses or areas to put a radius around, e.g. 'Sector 27A, Mewla Maharajpur, Faridabad' (the last part is the city)"),
      points: z.array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), label: z.string().max(200).optional() })).max(10).default([]).describe("Exact spots (latitude / longitude), e.g. the project's location from its map: the most exact centre for 'X km around the project'"),
      countryCode: z.string().length(2).default("IN"),
      radiusKm: z.number().min(1).max(50).default(5).describe("Radius in km around each code / address / point"),
    },
    async ({ customerId, campaignId, postalCodes, addresses, points, countryCode, radiusKm }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
      if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
      const login = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
      const done: string[] = []; const failed: string[] = [];
      for (const code of [...new Set(postalCodes.map((c) => c.trim()))]) {
        try {
          await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations: [{ create: {
            campaign: `customers/${cleanId}/campaigns/${campaignId}`,
            proximity: { address: { postalCode: code, countryCode: countryCode.toUpperCase() }, radius: radiusKm, radiusUnits: "KILOMETERS" },
          } }] }, login);
          done.push(`${code} (${radiusKm} km)`);
        } catch (e: any) { failed.push(`${code}: ${String(e?.message ?? e).slice(0, 160)}`); }
      }
      for (const a of [...new Set(addresses.map((x) => x.trim()).filter(Boolean))]) {
        const parts = a.split(",").map((x) => x.trim()).filter(Boolean);
        const pin = a.match(/\b\d{6}\b/)?.[0];
        try {
          await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations: [{ create: {
            campaign: `customers/${cleanId}/campaigns/${campaignId}`,
            proximity: { address: { streetAddress: parts.slice(0, -1).join(", ") || parts[0], cityName: parts[parts.length - 1], ...(pin ? { postalCode: pin } : {}), countryCode: countryCode.toUpperCase() }, radius: radiusKm, radiusUnits: "KILOMETERS" },
          } }] }, login);
          done.push(`${a} (${radiusKm} km)`);
        } catch (e: any) { failed.push(`${a}: ${String(e?.message ?? e).slice(0, 160)}`); }
      }
      for (const pt of points) {
        const name = pt.label ? `${pt.label} (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)})` : `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`;
        try {
          await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations: [{ create: {
            campaign: `customers/${cleanId}/campaigns/${campaignId}`,
            proximity: { geoPoint: { latitudeInMicroDegrees: Math.round(pt.lat * 1e6), longitudeInMicroDegrees: Math.round(pt.lng * 1e6) }, radius: radiusKm, radiusUnits: "KILOMETERS" },
          } }] }, login);
          done.push(`${name} (${radiusKm} km)`);
        } catch (e: any) { failed.push(`${name}: ${String(e?.message ?? e).slice(0, 160)}`); }
      }
      if (!postalCodes.length && !addresses.length && !points.length) return { content: [{ type: "text" as const, text: "Give postalCodes or addresses." }], isError: true };
      return { content: [{ type: "text" as const, text: JSON.stringify({ campaignId, done, failed }, null, 2) }], ...(done.length ? {} : { isError: true }) };
    }
  );

  server.tool(
    "google_set_device_bids",
    "Set device bid adjustments for a Google Ads campaign, in percent: +5 raises bids 5%, -90 lowers them 90% (-100 = never show on that device).",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID"),
      mobilePercent: z.number().min(-100).max(900).optional().describe("Mobile adjustment in percent, e.g. 10 = +10%"),
      tabletPercent: z.number().min(-100).max(900).optional().describe("Tablet adjustment in percent, e.g. -90 = -90%"),
      desktopPercent: z.number().min(-100).max(900).optional().describe("Desktop adjustment in percent, e.g. 5 = +5%"),
    },
    async ({ customerId, campaignId, mobilePercent, tabletPercent, desktopPercent }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const activeId = customerId ?? account.googleCustomerId ?? "";
      const cleanId = activeId.replace(/-/g, "");
      if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
      const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
      const asked = ([["MOBILE", mobilePercent], ["TABLET", tabletPercent], ["DESKTOP", desktopPercent]] as [Device, number | undefined][]).filter(([, v]) => v !== undefined) as [Device, number][];
      if (!asked.length) return { content: [{ type: "text" as const, text: "No device adjustments given." }] };
      const done: string[] = []; const failed: string[] = [];
      for (const [d, pct] of asked) {
        const r = await setDeviceBid(account.accessToken, cleanId, campaignId, d, pct, loginCustomerId);
        (r === true ? done : failed).push(r === true ? `${d.toLowerCase()} ${pct > 0 ? "+" : ""}${pct}%` : `${d.toLowerCase()}: ${r.slice(0, 200)}`);
      }
      const out = { campaignId, done, failed };
      return { content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }], ...(done.length ? {} : { isError: true }) };
    }
  );

  server.tool(
    "google_keyword_suggestions",
    "Gets keyword ideas from Google Keyword Planner based on a topic or URL. Always use this BEFORE creating a Search campaign to help the user choose the right keywords. Returns search volume and competition data.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      seedKeywords: z.array(z.string()).optional().describe("Starting keywords to generate ideas from"),
      seedUrl: z.string().optional().describe("Website URL to generate keyword ideas from"),
      languageId: z.number().default(1000).describe("Language ID: 1000=English, 1017=Hindi"),
      geoTargetIds: z.array(z.number()).optional().describe("Location IDs to scope volume data (India=2356)"),
    },
    async ({ customerId, seedKeywords, seedUrl, languageId, geoTargetIds }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const body: Record<string, any> = {
          language: `languageConstants/${languageId}`,
          geoTargetConstants: (geoTargetIds ?? [2356]).map((id: number) => `geoTargetConstants/${id}`),
          // "seed" is a oneof: keywords + URL together must use keywordAndUrlSeed.
          ...(seedKeywords?.length && seedUrl ? { keywordAndUrlSeed: { keywords: seedKeywords.slice(0, 20), url: seedUrl } }
            : seedKeywords?.length ? { keywordSeed: { keywords: seedKeywords.slice(0, 20) } }
            : seedUrl ? { urlSeed: { url: seedUrl } } : {}),
          keywordPlanNetwork: "GOOGLE_SEARCH",
        };
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}:generateKeywordIdeas`, "POST", body, loginCustomerId) as any;
        let results: any[] = data.results ?? [];
        // keywords + URL keeps only ideas the site's pages support; a thin site gives almost nothing,
        // so top up with keyword-only ideas.
        if (body.keywordAndUrlSeed && results.length < 15) {
          const { keywordAndUrlSeed: _drop, ...rest } = body;
          const more = await callGoogleApi(account.accessToken, `customers/${cleanId}:generateKeywordIdeas`, "POST",
            { ...rest, keywordSeed: { keywords: seedKeywords!.slice(0, 20) } }, loginCustomerId) as any;
          const seen = new Set(results.map((r: any) => String(r.text).toLowerCase()));
          results = results.concat((more.results ?? []).filter((r: any) => !seen.has(String(r.text).toLowerCase())));
        }
        const num = (v: unknown) => Number(v ?? 0) || 0;
        const ideas = results
          .map((r: any) => ({
            keyword: r.text,
            avgMonthlySearches: num(r.keywordIdeaMetrics?.avgMonthlySearches),
            competition: r.keywordIdeaMetrics?.competition ?? "UNKNOWN",
            suggestedBidMicros: num(r.keywordIdeaMetrics?.averageCpcMicros) || num(r.keywordIdeaMetrics?.highTopOfPageBidMicros),
            topOfPageBidLowMicros: num(r.keywordIdeaMetrics?.lowTopOfPageBidMicros),
            topOfPageBidHighMicros: num(r.keywordIdeaMetrics?.highTopOfPageBidMicros),
          }))
          .sort((x: any, y: any) => y.avgMonthlySearches - x.avgMonthlySearches)
          .slice(0, 40);
        return { content: [{ type: "text" as const, text: JSON.stringify(ideas, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_ad_groups",
    "List all ad groups under a Google Ads campaign. Needed so Claude can reference existing ad groups without the user having to remember IDs.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().optional().describe("Campaign ID to filter by — lists all if omitted"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const whereClause = campaignId ? ` WHERE campaign.id = ${campaignId}` : "";
        const query = `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.cpc_bid_micros, campaign.id, campaign.name FROM ad_group${whereClause} ORDER BY ad_group.name LIMIT 100`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const adGroups = (data[0]?.results ?? []).map((r: any) => ({
          ad_group_id: r.adGroup.id,
          name: r.adGroup.name,
          status: r.adGroup.status,
          cpc_bid_usd: ((r.adGroup.cpcBidMicros ?? 0) / 1_000_000).toFixed(2),
          campaign_id: r.campaign?.id,
          campaign_name: r.campaign?.name,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(adGroups, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_update_campaign",
    "Update a Google Ads campaign's name, status, budget, or bid strategy. Only provided fields are changed.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID"),
      name: z.string().optional().describe("New campaign name"),
      status: z.enum(["ENABLED", "PAUSED"]).optional(),
      dailyBudgetMicros: z.number().optional().describe("New daily budget in micros"),
    },
    async ({ customerId, campaignId, name, status, dailyBudgetMicros }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const updates: Record<string, any> = { resourceName: `customers/${cleanId}/campaigns/${campaignId}` };
        const masks: string[] = [];
        if (name) { updates.name = name; masks.push("name"); }
        if (status) { updates.status = status; masks.push("status"); }
        if (masks.length === 0 && !dailyBudgetMicros) return { content: [{ type: "text" as const, text: "No updates provided." }] };
        if (masks.length > 0) {
          await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
            operations: [{ update: updates, updateMask: masks.join(",") }]
          }, loginCustomerId);
        }
        if (dailyBudgetMicros) {
          const query = `SELECT campaign.campaign_budget FROM campaign WHERE campaign.id = ${campaignId}`;
          const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
          const budgetRN = budgetData[0]?.results?.[0]?.campaign?.campaignBudget;
          if (budgetRN) {
            await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
              operations: [{ update: { resourceName: budgetRN, amountMicros: dailyBudgetMicros }, updateMask: "amount_micros" }]
            }, loginCustomerId);
          }
        }
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} updated successfully.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_duplicate_campaign",
    "Duplicate an existing Google Ads campaign — copies the campaign structure with a new name. Reuses asset references.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      sourceCampaignId: z.string().describe("Campaign ID to copy from"),
      newName: z.string().describe("Name for the duplicated campaign"),
      newBudgetMicros: z.number().optional().describe("Optional budget override for the copy in micros"),
    },
    async ({ customerId, sourceCampaignId, newName, newBudgetMicros }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${sourceCampaignId}`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const source = data[0]?.results?.[0];
        if (!source) throw new Error("Source campaign not found");
        const budgetMicros = newBudgetMicros ?? source.campaignBudget?.amountMicros;
        const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: `${newName} Budget ${Date.now()}`, amountMicros: budgetMicros, deliveryMethod: "STANDARD", explicitlyShared: false } }]
        }, loginCustomerId) as any;
        const budgetRN = budgetData.results?.[0]?.resourceName;
        const biddingStrategyType: string = source.campaign?.biddingStrategyType ?? "";
        const bidStrategy: Record<string, any> = {};
        if (biddingStrategyType === "MAXIMIZE_CONVERSIONS") bidStrategy.maximizeConversions = {};
        else if (biddingStrategyType === "TARGET_CPA") bidStrategy.targetCpa = {};
        else if (biddingStrategyType === "TARGET_ROAS") bidStrategy.targetRoas = {};
        else if (biddingStrategyType === "MANUAL_CPC") bidStrategy.manualCpc = { enhancedCpcEnabled: false };
        else bidStrategy.targetSpend = {};
        const newCampaignData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ create: { name: newName, advertisingChannelType: source.campaign.advertisingChannelType, status: "PAUSED", campaignBudget: budgetRN, containsEuPoliticalAdvertising: 3, ...bidStrategy } }]
        }, loginCustomerId) as any;
        const newCampaignId = newCampaignData.results?.[0]?.resourceName?.split("/").pop();
        return { content: [{ type: "text" as const, text: JSON.stringify({ new_campaign_id: newCampaignId, message: `Campaign duplicated as "${newName}" (ID: ${newCampaignId}). Campaign is PAUSED — enable when ready.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_analyze_wasted_spend",
    "Find keywords burning budget with zero or near-zero conversions over the last 30 days. Returns a ranked list of highest-cost underperformers with recommended actions.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      minSpendMicros: z.number().optional().describe("Minimum spend threshold in micros to include (default 5000000 = $5)"),
    },
    async ({ customerId, minSpendMicros = 5_000_000 }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign.name, ad_group.name, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, metrics.cost_micros, metrics.conversions, metrics.clicks, metrics.impressions, metrics.ctr FROM keyword_view WHERE metrics.cost_micros > ${minSpendMicros} AND metrics.conversions < 0.5 AND segments.date DURING LAST_30_DAYS ORDER BY metrics.cost_micros DESC LIMIT 50`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const keywords = (data[0]?.results ?? []).map((r: any) => ({
          campaign: r.campaign?.name,
          adGroup: r.adGroup?.name,
          keyword: r.adGroupCriterion?.keyword?.text,
          matchType: r.adGroupCriterion?.keyword?.matchType,
          spendUsd: ((r.metrics?.costMicros ?? 0) / 1_000_000).toFixed(2),
          clicks: r.metrics?.clicks ?? 0,
          conversions: r.metrics?.conversions ?? 0,
          ctr: ((r.metrics?.ctr ?? 0) * 100).toFixed(2) + "%",
          recommendation: (r.metrics?.clicks ?? 0) < 5 ? "Pause — too few clicks to be useful" : "Negate or reduce bid — spending without converting",
        }));
        const totalWasted = keywords.reduce((sum: number, k: any) => sum + parseFloat(k.spendUsd), 0);
        return { content: [{ type: "text" as const, text: JSON.stringify({ total_wasted_usd: totalWasted.toFixed(2), keywords, message: `Found ${keywords.length} underperforming keywords. Total wasted spend: $${totalWasted.toFixed(2)} in last 30 days.` }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_analyze_search_terms",
    "Analyse the search terms report to find what queries triggered your ads. Identifies converting terms to add as keywords and irrelevant terms to add as negatives.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().optional().describe("Filter by specific campaign ID"),
      lookbackDays: z.number().optional().describe("Days to look back (default 30)"),
    },
    async ({ customerId, campaignId, lookbackDays = 30 }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const campaignFilter = campaignId ? ` AND campaign.id = ${campaignId}` : "";
        const period = lookbackDays === 7 ? "LAST_7_DAYS" : lookbackDays === 14 ? "LAST_14_DAYS" : "LAST_30_DAYS";
        const query = `SELECT search_term_view.search_term, campaign.name, ad_group.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, search_term_view.status FROM search_term_view WHERE segments.date DURING ${period}${campaignFilter} ORDER BY metrics.cost_micros DESC LIMIT 100`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const terms = (data[0]?.results ?? []).map((r: any) => ({
          searchTerm: r.searchTermView?.searchTerm,
          campaign: r.campaign?.name,
          adGroup: r.adGroup?.name,
          impressions: r.metrics?.impressions ?? 0,
          clicks: r.metrics?.clicks ?? 0,
          spendUsd: ((r.metrics?.costMicros ?? 0) / 1_000_000).toFixed(2),
          conversions: r.metrics?.conversions ?? 0,
          ctr: ((r.metrics?.ctr ?? 0) * 100).toFixed(2) + "%",
          status: r.searchTermView?.status,
          action: (r.metrics?.conversions ?? 0) > 0 ? "✅ Add as keyword" : (r.metrics?.clicks ?? 0) === 0 ? "❌ Add as negative" : "⚠️ Monitor",
        }));
        const negativeOpportunities = terms.filter((t: any) => t.action === "❌ Add as negative");
        const keywordOpportunities = terms.filter((t: any) => t.action === "✅ Add as keyword");
        return { content: [{ type: "text" as const, text: JSON.stringify({ total_terms: terms.length, keyword_opportunities: keywordOpportunities.length, negative_opportunities: negativeOpportunities.length, terms }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_campaign_structure",
    "Get the full structure of a campaign: ad groups, keywords, and ads. Use this for auditing or before making bulk changes.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to inspect"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agQuery = `SELECT ad_group.id, ad_group.name, ad_group.status FROM ad_group WHERE campaign.id = ${campaignId}`;
        const kwQuery = `SELECT ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.cpc_bid_micros FROM ad_group_criterion WHERE campaign.id = ${campaignId} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = false`;
        const adQuery = `SELECT ad_group.id, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.final_urls FROM ad_group_ad WHERE campaign.id = ${campaignId}`;
        const [agData, kwData, adData] = await Promise.all([
          callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: agQuery }, loginCustomerId) as Promise<any[]>,
          callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: kwQuery }, loginCustomerId) as Promise<any[]>,
          callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: adQuery }, loginCustomerId) as Promise<any[]>,
        ]);
        const adGroups = (agData[0]?.results ?? []).map((r: any) => {
          const agId = r.adGroup.id;
          const keywords = (kwData[0]?.results ?? []).filter((k: any) => k.adGroup?.id === agId).map((k: any) => ({ id: k.adGroupCriterion?.criterionId, text: k.adGroupCriterion?.keyword?.text, matchType: k.adGroupCriterion?.keyword?.matchType, status: k.adGroupCriterion?.status, bidMicros: k.adGroupCriterion?.cpcBidMicros }));
          const ads = (adData[0]?.results ?? []).filter((a: any) => a.adGroup?.id === agId).map((a: any) => ({ id: a.adGroupAd?.ad?.id, type: a.adGroupAd?.ad?.type, status: a.adGroupAd?.status, headlines: a.adGroupAd?.ad?.responsiveSearchAd?.headlines?.map((h: any) => h.text), finalUrls: a.adGroupAd?.ad?.finalUrls }));
          return { id: agId, name: r.adGroup.name, status: r.adGroup.status, keywords, ads };
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, ad_groups: adGroups }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_update_bid_strategy",
    "Change the bidding strategy on an existing campaign (e.g. switch from MANUAL_CPC to MAXIMIZE_CONVERSIONS).",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to update"),
      biddingStrategy: z.enum(["MAXIMIZE_CONVERSIONS", "MAXIMIZE_CLICKS", "TARGET_CPA", "TARGET_ROAS", "MANUAL_CPC"]).describe("New bidding strategy"),
      targetCpaMicros: z.number().optional().describe("Target CPA in micros — required if strategy is TARGET_CPA"),
      targetRoas: z.number().optional().describe("Target ROAS — required if strategy is TARGET_ROAS"),
    },
    async ({ customerId, campaignId, biddingStrategy, targetCpaMicros, targetRoas }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const bidFields: Record<string, any> = {};
        const masks: string[] = [];
        if (biddingStrategy === "MAXIMIZE_CONVERSIONS") { bidFields.maximizeConversions = {}; masks.push("maximize_conversions"); }
        else if (biddingStrategy === "MAXIMIZE_CLICKS") { bidFields.targetSpend = {}; masks.push("target_spend"); }
        else if (biddingStrategy === "MANUAL_CPC") { bidFields.manualCpc = { enhancedCpcEnabled: false }; masks.push("manual_cpc"); }
        else if (biddingStrategy === "TARGET_CPA") { bidFields.targetCpa = { targetCpaMicros }; masks.push("target_cpa"); }
        else if (biddingStrategy === "TARGET_ROAS") { bidFields.targetRoas = { targetRoas }; masks.push("target_roas"); }
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/campaigns/${campaignId}`, ...bidFields }, updateMask: masks.join(",") }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} bidding strategy updated to ${biddingStrategy}.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_negative_keywords",
    "Add negative keywords to a campaign or ad group to stop ads showing for irrelevant searches.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to add negatives to"),
      adGroupId: z.string().optional().describe("Ad group ID — if provided, negatives are added at ad group level, otherwise campaign level"),
      keywords: z.array(z.string()).describe("List of negative keyword texts"),
      matchType: z.enum(["BROAD", "PHRASE", "EXACT"]).default("PHRASE").describe("Match type for all negative keywords"),
    },
    async ({ customerId, campaignId, adGroupId, keywords, matchType }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        if (adGroupId) {
          const ops = keywords.map(kw => ({ create: { adGroup: `customers/${cleanId}/adGroups/${adGroupId}`, type: "KEYWORD", negative: true, keyword: { text: kw, matchType } } }));
          await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupCriteria:mutate`, "POST", { operations: ops }, loginCustomerId);
        } else {
          const ops = keywords.map(kw => ({ create: { campaign: `customers/${cleanId}/campaigns/${campaignId}`, type: "KEYWORD", negative: true, keyword: { text: kw, matchType } } }));
          await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations: ops }, loginCustomerId);
        }
        return { content: [{ type: "text" as const, text: `Added ${keywords.length} negative keywords (${matchType}) to ${adGroupId ? `ad group ${adGroupId}` : `campaign ${campaignId}`}.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_remove_keywords",
    "Remove (delete) keywords from an ad group.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      adGroupId: z.string().describe("Ad group ID containing the keywords"),
      criterionIds: z.array(z.string()).describe("Criterion IDs of keywords to remove (from google_list_keywords or google_get_campaign_structure)"),
    },
    async ({ customerId, adGroupId, criterionIds }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const ops = criterionIds.map(id => ({ remove: `customers/${cleanId}/adGroupCriteria/${adGroupId}~${id}` }));
        await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupCriteria:mutate`, "POST", { operations: ops }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Removed ${criterionIds.length} keyword(s) from ad group ${adGroupId}.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_update_keyword",
    "Update a keyword — change its bid, match type, or status (ENABLED/PAUSED).",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      adGroupId: z.string().describe("Ad group ID containing the keyword"),
      criterionId: z.string().describe("Criterion ID of the keyword to update"),
      cpcBidMicros: z.number().optional().describe("New CPC bid in micros"),
      status: z.enum(["ENABLED", "PAUSED"]).optional().describe("New status"),
    },
    async ({ customerId, adGroupId, criterionId, cpcBidMicros, status }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const updates: Record<string, any> = { resourceName: `customers/${cleanId}/adGroupCriteria/${adGroupId}~${criterionId}` };
        const masks: string[] = [];
        if (cpcBidMicros) { updates.cpcBidMicros = cpcBidMicros; masks.push("cpc_bid_micros"); }
        if (status) { updates.status = status; masks.push("status"); }
        await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupCriteria:mutate`, "POST", {
          operations: [{ update: updates, updateMask: masks.join(",") }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Keyword ${criterionId} in ad group ${adGroupId} updated.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_sitelinks",
    "Add sitelink extensions to a campaign to show additional links below the ad.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to add sitelinks to"),
      sitelinks: z.array(z.object({
        linkText: z.string().describe("Sitelink text (25 chars max)"),
        finalUrl: z.string().describe("Landing page URL"),
        description1: z.string().optional().describe("First description line"),
        description2: z.string().optional().describe("Second description line"),
      })).describe("Sitelinks to add"),
    },
    async ({ customerId, campaignId, sitelinks }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const assetOps = sitelinks.map(sl => ({
          create: {
            name: `Sitelink: ${sl.linkText}`,
            finalUrls: [sl.finalUrl],        // finalUrls belongs on the Asset, not SitelinkAsset
            sitelinkAsset: {
              linkText: sl.linkText,
              ...(sl.description1 ? { description1: sl.description1 } : {}),
              ...(sl.description2 ? { description2: sl.description2 } : {}),
            }
          }
        }));
        const assetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: assetOps }, loginCustomerId) as any;
        const assetResourceNames: string[] = (assetData.results ?? []).map((r: any) => r.resourceName);
        const linkOps = assetResourceNames.map(rn => ({
          create: { campaign: `customers/${cleanId}/campaigns/${campaignId}`, asset: rn, fieldType: "SITELINK" }
        }));
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", { operations: linkOps }, loginCustomerId);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Added ${sitelinks.length} sitelink(s) to campaign ${campaignId}.`, asset_resource_names: assetResourceNames }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_campaign_brand_assets",
    "Add the business name, square logo and project images to a Search campaign (campaign-level BUSINESS_NAME, BUSINESS_LOGO and AD_IMAGE assets). Upload images first with google_upload_asset and pass the asset resource names. Each part is attempted separately and reported.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID"),
      campaignId: z.string().describe("Campaign ID"),
      businessName: z.string().max(25).optional().describe("Business name, max 25 characters"),
      logoAssetResourceName: z.string().optional().describe("Image asset resource name of the square (1:1) logo"),
      imageAssetResourceNames: z.array(z.string().nullable()).max(20).optional().describe("Image asset resource names (square 1:1 or landscape 1.91:1, no text on the image)"),
      landscapeAssetResourceNames: z.array(z.string().nullable()).max(20).optional().describe("More image asset resource names (landscape 1.91:1); added the same way"),
    },
    async ({ customerId, campaignId, businessName, logoAssetResourceName, imageAssetResourceNames: imgIn, landscapeAssetResourceNames: landIn }) => {
      // A photo whose upload failed arrives as null: skip it, add the rest (one bad photo must not drop the logo and name).
      const imageAssetResourceNames = imgIn?.filter((x): x is string => !!x);
      const landscapeAssetResourceNames = landIn?.filter((x): x is string => !!x);
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const campaign = `customers/${cleanId}/campaigns/${campaignId}`;
        const done: string[] = [];
        const failed: string[] = [];
        const link = async (label: string, asset: string, fieldType: string) => {
          try {
            await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST",
              { operations: [{ create: { campaign, asset, fieldType } }] }, loginCustomerId);
            done.push(label);
          } catch (e: any) { failed.push(`${label}: ${formatApiError("Google Ads", e).slice(0, 200)}`); }
        };
        if (businessName) {
          try {
            const a = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST",
              { operations: [{ create: { name: `Business name: ${businessName}`, textAsset: { text: businessName } } }] }, loginCustomerId) as any;
            const rn = a.results?.[0]?.resourceName;
            if (rn) await link("business name", rn, "BUSINESS_NAME");
          } catch (e: any) { failed.push(`business name: ${formatApiError("Google Ads", e).slice(0, 200)}`); }
        }
        if (logoAssetResourceName && logoAssetResourceName.startsWith("customers/")) await link("logo", logoAssetResourceName, "BUSINESS_LOGO");
        const images = [...new Set([...(imageAssetResourceNames ?? []), ...(landscapeAssetResourceNames ?? [])].filter((x) => typeof x === "string" && x.startsWith("customers/")))].slice(0, 20);
        for (const [i, rn] of images.entries()) await link(`image ${i + 1}`, rn, "AD_IMAGE");
        const text = JSON.stringify({ added: done, failed, message: failed.length ? `Added ${done.length}, ${failed.length} failed (see failed).` : `Added ${done.join(", ") || "nothing"} to campaign ${campaignId}.` });
        return { content: [{ type: "text" as const, text }], isError: done.length === 0 && failed.length > 0 };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_callout_extensions",
    "Add callout extensions to a campaign — short highlights shown below the ad (e.g. 'Free Shipping', '24/7 Support').",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID"),
      callouts: z.array(z.string()).describe("Callout texts (25 chars max each)"),
    },
    async ({ customerId, campaignId, callouts }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const assetOps = callouts.map(text => ({ create: { name: `Callout: ${text}`, calloutAsset: { calloutText: text } } }));
        const assetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: assetOps }, loginCustomerId) as any;
        const assetResourceNames: string[] = (assetData.results ?? []).map((r: any) => r.resourceName);
        const linkOps = assetResourceNames.map(rn => ({ create: { campaign: `customers/${cleanId}/campaigns/${campaignId}`, asset: rn, fieldType: "CALLOUT" } }));
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", { operations: linkOps }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Added ${callouts.length} callout extension(s) to campaign ${campaignId}.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_call_extension",
    "Add a call extension (phone number) to a Google Ads campaign so your phone number appears below the ad.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to add the call extension to"),
      phoneNumber: z.string().describe("Phone number, e.g. 9326939713 (a +91 / country code is taken off; the country goes in countryCode)"),
      countryCode: z.string().default("IN").describe("Two-letter country code e.g. IN, US, AE"),
    },
    async ({ customerId, campaignId, phoneNumber: rawPhone, countryCode }) => {
      // Team rule: the number without the country code (+91), the country is set separately.
      const phoneNumber = nationalPhone(rawPhone, countryCode);
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const assetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", {
          operations: [{ create: { name: `Call: ${phoneNumber}`, type: "CALL", callAsset: { countryCode, phoneNumber } } }]
        }, loginCustomerId) as any;
        const assetRn = assetData.results?.[0]?.resourceName;
        if (!assetRn) throw new Error("No asset resource name returned");
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", {
          operations: [{ create: { campaign: `customers/${cleanId}/campaigns/${campaignId}`, asset: assetRn, fieldType: "CALL" } }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Call extension ${phoneNumber} added to campaign ${campaignId}.`, asset_resource_name: assetRn }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_message_extension",
    "Add a message asset to a Google Ads campaign so people can tap to message you on WhatsApp (default) or by SMS, with a pre-filled first message.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to add the message extension to"),
      phoneNumber: z.string().describe("Phone number to receive messages e.g. +919326939713"),
      countryCode: z.string().default("IN").describe("Two-letter country code e.g. IN, US"),
      messageText: z.string().default("I'm interested, please contact me").describe("Pre-filled SMS message text (max 100 chars)"),
      extensionText: z.string().default("Message us on WhatsApp").describe("Call-to-action text shown on the asset (max 30 chars)"),
      provider: z.enum(["WHATSAPP", "SMS"]).default("WHATSAPP").describe("WHATSAPP (default) or SMS"),
    },
    async ({ customerId, campaignId, phoneNumber, countryCode, messageText, extensionText, provider }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const digits = nationalPhone(phoneNumber, countryCode);
        const info = { countryCode, phoneNumber: digits };
        const create = (withCta: boolean) => ({ name: `${provider === "WHATSAPP" ? "WhatsApp" : "SMS"}: ${digits} ${Date.now()}`, type: "BUSINESS_MESSAGE",
          businessMessageAsset: {
            messageProvider: provider, starterMessage: messageText.slice(0, 100),
            ...(provider === "WHATSAPP" ? { whatsappInfo: info } : { smsInfo: info }),
            ...(withCta ? { callToAction: { callToActionSelection: "CONTACT_US", callToActionDescription: extensionText.slice(0, 30) } } : {}),
          } });
        // The call-to-action is optional: retry without it if Google refuses that part.
        const assetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: [{ create: create(true) }] }, loginCustomerId)
          .catch(() => callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: [{ create: create(false) }] }, loginCustomerId)) as any;
        const assetRn = assetData.results?.[0]?.resourceName;
        if (!assetRn) throw new Error("No asset resource name returned");
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", {
          operations: [{ create: { campaign: `customers/${cleanId}/campaigns/${campaignId}`, asset: assetRn, fieldType: "BUSINESS_MESSAGE" } }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `${provider === "WHATSAPP" ? "WhatsApp" : "SMS"} message asset added to campaign ${campaignId} (${digits}).`, asset_resource_name: assetRn }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_structured_snippets",
    "Add structured snippet extensions to a Google Ads campaign. Shows a list of features under a header (e.g. 'Amenities: Pool, Gym, Parking').",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to add structured snippets to"),
      header: z.string().describe("Snippet header — must be a Google-approved value like 'Amenities', 'Services', 'Types', 'Brands', 'Destinations', 'Featured Hotels', 'Courses', 'Degree Programs', 'Insurance Coverage', 'Models', 'Neighborhoods', 'Service Catalog', 'Shows', 'Styles'"),
      values: z.array(z.string()).min(3).max(10).describe("3–10 snippet values (max 25 chars each) e.g. ['Pool', 'Gym', 'Rooftop']"),
    },
    async ({ customerId, campaignId, header, values }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const assetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", {
          operations: [{ create: { name: `Snippet: ${header}`, type: "STRUCTURED_SNIPPET", structuredSnippetAsset: { header, values } } }]
        }, loginCustomerId) as any;
        const assetRn = assetData.results?.[0]?.resourceName;
        if (!assetRn) throw new Error("No asset resource name returned");
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", {
          operations: [{ create: { campaign: `customers/${cleanId}/campaigns/${campaignId}`, asset: assetRn, fieldType: "STRUCTURED_SNIPPET" } }]
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Structured snippet "${header}: ${values.join(", ")}" added to campaign ${campaignId}.`, asset_resource_name: assetRn }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_campaign_extensions",
    "List all extensions (sitelinks, callouts, call, message, structured snippets) attached to a campaign.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Campaign ID to inspect"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign.id, campaign_asset.asset, campaign_asset.field_type, campaign_asset.status, asset.name, asset.type, asset.sitelink_asset.link_text, asset.callout_asset.callout_text FROM campaign_asset WHERE campaign.id = ${campaignId}`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const extensions = (data[0]?.results ?? []).map((r: any) => ({
          assetName: r.asset?.name,
          type: r.asset?.type,
          fieldType: r.campaignAsset?.fieldType,
          status: r.campaignAsset?.status,
          sitelinkText: r.asset?.sitelinkAsset?.linkText,
          calloutText: r.asset?.calloutAsset?.calloutText,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(extensions, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_suggest_ad_content",
    "Generate headline and description suggestions for a Google Responsive Search Ad based on keywords and landing page URL. Returns 15 headlines and 4 descriptions ready to use.",
    {
      keywords: z.array(z.string()).describe("Target keywords for the ad group"),
      finalUrl: z.string().describe("Landing page URL"),
      businessDescription: z.string().optional().describe("Brief description of the business or offer"),
    },
    async ({ keywords, finalUrl, businessDescription }) => {
      const domain = (() => { try { return new URL(finalUrl).hostname.replace("www.", ""); } catch { return finalUrl; } })();
      const kwStr = keywords.slice(0, 5).join(", ");
      const headlines = [
        ...keywords.slice(0, 3).map((kw: string) => kw.length <= 30 ? kw.charAt(0).toUpperCase() + kw.slice(1) : kw.slice(0, 30)),
        `Top ${keywords[0] ?? "Solutions"} Online`,
        `Best ${keywords[0] ?? "Service"} — ${domain}`,
        `Get ${keywords[0] ?? "Results"} Today`,
        `Trusted ${keywords[0] ?? "Provider"} Near You`,
        `Fast & Reliable ${keywords[0] ?? "Service"}`,
        `${businessDescription ? businessDescription.slice(0, 25) : "Quality Service"} Guaranteed`,
        "Free Consultation Available",
        "Rated #1 By Customers",
        "Limited Time Offer",
        "Get a Free Quote Now",
        "Book Your Appointment",
        "Start Today — No Risk",
      ].slice(0, 15);
      const descriptions = [
        `Looking for ${kwStr}? We offer top-rated solutions at competitive prices. Contact us today!`,
        `${businessDescription ?? `Professional ${keywords[0] ?? "service"}`} — trusted by thousands. Get started at ${domain}.`,
        `Compare options, read reviews, and find the best ${keywords[0] ?? "service"} for your needs. Call now.`,
        `Special offers available. Experienced team, fast results. Visit ${domain} to learn more.`,
      ];
      return { content: [{ type: "text" as const, text: JSON.stringify({ headlines, descriptions, tips: ["Use at least 5 unique headlines for best RSA performance", "Include at least one keyword in a headline", "At least one headline should mention your unique value proposition"] }, null, 2) }] };
    }
  );

  server.tool(
    "google_search_audiences",
    "Search for Google Ads in-market and affinity audiences to use in ad group targeting.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      query: z.string().describe("Search term e.g. 'real estate', 'travel', 'fitness'"),
      type: z.enum(["IN_MARKET", "AFFINITY", "BOTH"]).default("BOTH").describe("Audience type"),
    },
    async ({ customerId, query, type }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const typeFilter = type === "IN_MARKET" ? "AND user_interest.taxonomy_type = 'IN_MARKET'" : type === "AFFINITY" ? "AND user_interest.taxonomy_type = 'AFFINITY'" : "";
        const gaqlQuery = `SELECT user_interest.user_interest_id, user_interest.name, user_interest.taxonomy_type FROM user_interest WHERE user_interest.name LIKE '%${query}%' ${typeFilter} LIMIT 30`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: gaqlQuery }, loginCustomerId) as any[];
        const audiences = (data[0]?.results ?? []).map((r: any) => ({
          id: r.userInterest?.userInterestId,
          name: r.userInterest?.name,
          type: r.userInterest?.taxonomyType,
          resourceName: `userInterests/${r.userInterest?.userInterestId}`,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(audiences, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_pmax_search_themes",
    "Add search themes to a Performance Max campaign to guide Google towards relevant searches.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("PMax campaign ID"),
      themes: z.array(z.string()).describe("Search theme phrases e.g. ['buy running shoes online', 'best sports footwear']"),
    },
    async ({ customerId, campaignId, themes }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT asset_group.id FROM asset_group WHERE campaign.id = ${campaignId} LIMIT 1`;
        const agData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const assetGroupId = agData[0]?.results?.[0]?.assetGroup?.id;
        if (!assetGroupId) throw new Error("No asset group found for this PMax campaign");
        const ops = themes.map(text => ({ create: { assetGroup: `customers/${cleanId}/assetGroups/${assetGroupId}`, searchTheme: { text } } }));
        await callGoogleApi(account.accessToken, `customers/${cleanId}/assetGroupSignals:mutate`, "POST", { operations: ops }, loginCustomerId);
        return { content: [{ type: "text" as const, text: `Added ${themes.length} search theme(s) to PMax campaign ${campaignId}.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_demandgen_campaign",
    "Create a Demand Gen campaign on Google (formerly Discovery) — shown on YouTube, Gmail, and Discover feed.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignName: z.string().describe("Campaign name"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros"),
      targetCpaMicros: z.number().optional().describe("Target CPA in micros"),
      biddingStrategy: z.enum(["MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "TARGET_CPA"]).default("MAXIMIZE_CLICKS").describe("Maximize Clicks needs no conversion tracking (default for new accounts). TARGET_CPA = Conversions with a target cost per conversion (targetCpaMicros)."),
      campaignLevelLocations: z.boolean().default(false).describe("true = locations and languages are set on the campaign (google_set_location_targeting), not on each ad group. Can only be chosen when the campaign is created."),
      presenceOnly: z.boolean().default(false).describe("true = show only to people in or regularly in the locations (Presence); false = Google's default (presence or interest)."),
      leadFormGoal: z.boolean().default(false).describe("true = the campaign's conversion goal is only 'Submit lead forms (account default)'; the account's other goals (calls, messages, …) are switched off for this campaign."),
      viewThrough: z.boolean().default(false).describe("true = 'Include view-through conversions' (view-through conversion optimization) is on."),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Last day the campaign runs (YYYY-MM-DD)"),
      durationDays: z.coerce.number().int().min(1).max(365).optional().describe("Or: the campaign ends this many days after today (team YouTube rule: 14 = 2 weeks)"),
    },
    async ({ customerId, campaignName, dailyBudgetMicros, targetCpaMicros, biddingStrategy, campaignLevelLocations, presenceOnly, leadFormGoal, viewThrough, endDate, durationDays }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: `${campaignName} Budget ${Date.now()}`, amountMicros: dailyBudgetMicros, deliveryMethod: "STANDARD", explicitlyShared: false } }]
        }, loginCustomerId) as any;
        const budgetRN = budgetData.results?.[0]?.resourceName;
        // Demand Gen "Conversions" goal with a target CPA = the Target CPA strategy (Google refuses
        // maximize_conversions.target_cpa_micros here: OPERATION_NOT_PERMITTED_FOR_CONTEXT, checked 22 Dec 2026).
        const bidStrategy = biddingStrategy === "TARGET_CPA" && targetCpaMicros ? { targetCpa: { targetCpaMicros } }
          : biddingStrategy === "MAXIMIZE_CONVERSIONS" || biddingStrategy === "TARGET_CPA" ? { maximizeConversions: {} } : { targetSpend: {} };
        const campaignData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ create: {
            name: campaignName, advertisingChannelType: "DEMAND_GEN", status: "PAUSED", campaignBudget: budgetRN, containsEuPoliticalAdvertising: 3, ...bidStrategy,
            ...(campaignLevelLocations ? { demandGenCampaignSettings: { upgradedTargeting: false } } : {}),
            ...(presenceOnly ? { geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE" } } : {}),
          } }]
        }, loginCustomerId) as any;
        const campaignRN = campaignData.results?.[0]?.resourceName as string | undefined;
        const campaignId = campaignRN?.split("/").pop();
        // Team settings, each on its own: a refused one never blocks the campaign (reported back instead).
        const settings: string[] = [];
        if (campaignRN && viewThrough) {
          try {
            await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST",
              { operations: [{ update: { resourceName: campaignRN, viewThroughConversionOptimizationEnabled: true }, updateMask: "view_through_conversion_optimization_enabled" }] }, loginCustomerId);
            settings.push("View-through conversion optimization: on");
          } catch (err: any) { settings.push(`View-through conversion optimization: NOT set (${String(err?.message ?? err).slice(0, 160)}) - tick 'Include view-through conversions' in Google Ads`); }
        }
        if (campaignRN && leadFormGoal) settings.push(await leadFormGoalOnly(account.accessToken, cleanId, String(campaignId), loginCustomerId));
        // Team YouTube doc (30 Dec 2026): ends 2 weeks after the start. The date is counted from today (build day, India time).
        const end = endDate ?? (durationDays ? new Date(Date.now() + 5.5 * 3600_000 + durationDays * 86400_000).toISOString().slice(0, 10) : null);
        if (campaignRN && end) {
          try {
            await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST",
              { operations: [{ update: { resourceName: campaignRN, endDateTime: `${end} 23:59:59` }, updateMask: "end_date_time" }] }, loginCustomerId);
            settings.push(`End date: ${end}${durationDays && !endDate ? ` (${durationDays} days from today; move it if you switch the campaign on later)` : ""}`);
          } catch (err: any) { settings.push(`End date ${end}: NOT set (${String(err?.message ?? err).slice(0, 160)}) - set it in Google Ads`); }
        }
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, ...(settings.length ? { settings } : {}), message: `Demand Gen campaign "${campaignName}" created. Status: PAUSED. Add creative assets to launch.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_demandgen_ad_group",
    "Create an ad group inside a Demand Gen campaign. Location targeting for Demand Gen is set on the ad group.",
    {
      customerId: z.string().optional(),
      campaignId: z.string(),
      adGroupName: z.string(),
      locationIds: z.array(z.number()).optional().describe("Geo target constant IDs from google_list_geo_targets (leave out when the campaign has campaign-level locations)"),
      channels: z.object({
        youtubeInFeed: z.boolean().optional(), youtubeInStream: z.boolean().optional(), youtubeShorts: z.boolean().optional(),
        discover: z.boolean().optional(), gmail: z.boolean().optional(), maps: z.boolean().optional(), display: z.boolean().optional(),
      }).optional().describe("Let me choose: the channels to show on (leave out = all Google channels). At least one true."),
      campaignLevelLocations: z.boolean().default(false).describe("true when the campaign was created with campaign-level locations: locationIds are then not set on the ad group."),
    },
    async ({ customerId, campaignId, adGroupName, locationIds, channels, campaignLevelLocations }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const ag = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
          operations: [{ create: {
            name: adGroupName, campaign: `customers/${cleanId}/campaigns/${campaignId}`, status: "ENABLED",
            ...(channels && Object.values(channels).some(Boolean) ? { demandGenAdGroupSettings: { channelControls: { selectedChannels: {
              youtubeInFeed: !!channels.youtubeInFeed, youtubeInStream: !!channels.youtubeInStream, youtubeShorts: !!channels.youtubeShorts,
              discover: !!channels.discover, gmail: !!channels.gmail, maps: !!channels.maps, display: !!channels.display,
            } } } } : {}),
          } }],
        }, loginCustomerId) as any;
        const adGroupRN = ag.results?.[0]?.resourceName as string | undefined;
        const adGroupId = adGroupRN?.split("/").pop();
        if (adGroupRN && locationIds?.length && !campaignLevelLocations) {
          await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupCriteria:mutate`, "POST", {
            operations: locationIds.map((id) => ({ create: { adGroup: adGroupRN, location: { geoTargetConstant: `geoTargetConstants/${id}` } } })),
          }, loginCustomerId);
        }
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_group_id: adGroupId, resource_name: adGroupRN, locations: campaignLevelLocations ? "campaign level" : locationIds?.length ?? 0, channels: channels ? Object.entries(channels).filter(([, v]) => v).map(([k]) => k) : "all" }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_demandgen_image_ad",
    "Create a Demand Gen multi-asset (image) ad. Needs uploaded image asset resource names (google_upload_asset): landscape 1.91:1 and/or square 1:1 images and a square logo.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string(),
      adName: z.string(),
      finalUrl: z.string(),
      businessName: z.string().max(25),
      headlines: z.array(z.string().max(40)).min(1).max(5),
      descriptions: z.array(z.string().max(90)).min(1).max(5),
      marketingImageAssets: z.array(z.string()).default([]).describe("Landscape 1.91:1 image asset resource names"),
      squareMarketingImageAssets: z.array(z.string()).default([]).describe("Square 1:1 image asset resource names"),
      portraitMarketingImageAssets: z.array(z.string()).default([]).describe("Portrait 4:5 (e.g. 960×1200) image asset resource names"),
      tallPortraitMarketingImageAssets: z.array(z.string()).default([]).describe("Vertical 9:16 (e.g. 1080×1920) image asset resource names"),
      logoImageAssets: z.array(z.string()).min(1).max(5),
      callToActionText: z.string().max(10).optional(),
    },
    async ({ customerId, adGroupId, adName, finalUrl, businessName, headlines, descriptions, marketingImageAssets, squareMarketingImageAssets, portraitMarketingImageAssets, tallPortraitMarketingImageAssets, logoImageAssets, callToActionText }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        if (marketingImageAssets.length + squareMarketingImageAssets.length === 0) {
          return { content: [{ type: "text" as const, text: "Demand Gen image ads need at least one landscape or square image." }], isError: true };
        }
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const cta = demandGenCta(callToActionText);
        const ad: Record<string, any> = {
          name: adName,
          finalUrls: [finalUrl],
          demandGenMultiAssetAd: {
            businessName,
            headlines: headlines.map((t) => ({ text: t })),
            descriptions: descriptions.map((t) => ({ text: t })),
            marketingImages: marketingImageAssets.slice(0, 20).map((a) => ({ asset: a })),
            squareMarketingImages: squareMarketingImageAssets.slice(0, 20).map((a) => ({ asset: a })),
            // Google allows 20 images in all four shapes together.
            ...(portraitMarketingImageAssets.length ? { portraitMarketingImages: portraitMarketingImageAssets.slice(0, Math.max(0, 20 - marketingImageAssets.length - squareMarketingImageAssets.length)).map((a) => ({ asset: a })) } : {}),
            ...(tallPortraitMarketingImageAssets.length ? { tallPortraitMarketingImages: tallPortraitMarketingImageAssets.slice(0, Math.max(0, 20 - marketingImageAssets.length - squareMarketingImageAssets.length - portraitMarketingImageAssets.length)).map((a) => ({ asset: a })) } : {}),
            logoImages: logoImageAssets.map((a) => ({ asset: a })),
            ...(cta ? { callToActionText: cta } : {}),
          },
        };
        const send = (body: any) => callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{ create: { adGroup: `customers/${cleanId}/adGroups/${adGroupId}`, status: "ENABLED", ad: body } }],
        }, loginCustomerId) as Promise<any>;
        // Google takes only its own button texts; if it still refuses, the ad is made with the automatic button.
        const res = await send(ad).catch((e: any) => {
          if (!cta || !/CALL_TO_ACTION/i.test(String(e?.message ?? e))) throw e;
          delete ad.demandGenMultiAssetAd.callToActionText;
          return send(ad);
        });
        const rn = res.results?.[0]?.resourceName as string | undefined;
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_resource_name: rn, ad_id: rn?.split("~").pop() }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_demandgen_audience",
    "Create an audience and attach it to a Demand Gen ad group, or to a Performance Max asset group as its audience signal: a custom segment of people who search these terms, browse these sites or use these apps, plus optional in-market segments found by name (e.g. 'Residential Properties'). Reach widens only through the terms you give; nothing is switched on.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      adGroupId: z.string().optional().describe("Demand Gen ad group ID"),
      assetGroupId: z.string().optional().describe("Performance Max asset group ID (the audience becomes its audience signal)"),
      audienceName: z.string().max(200).optional().describe("Name for the audience and its custom segment, e.g. the name the user gave"),
      searchTerms: z.array(z.string().min(2).max(80)).max(50).default([]).describe("What the target people search on Google (project names, competitor projects, '3 bhk flats in faridabad' …)"),
      urls: z.array(z.string().min(4).max(200)).max(50).default([]).describe("Sites the target people browse (portal or competitor pages)"),
      apps: z.array(z.string().min(3).max(150)).max(100).default([]).describe("Apps the target people use: Android package names, e.g. 'com.timesgroup.magicbricks' (text after ' - ' is dropped)"),
      inMarket: z.array(z.string().min(3).max(80)).max(5).default([]).describe("In-market segment names to add when Google has them, e.g. 'Residential Properties'"),
      ageMin: z.coerce.number().int().min(18).max(65).optional().describe("Demand Gen: only people this age and older (18, 25, 35, 45, 55, 65)"),
      ageMax: z.coerce.number().int().min(24).max(99).optional().describe("Demand Gen: only people this age and younger (24, 34, 44, 54, 64; 99 = 65+)"),
      includeUnknownAge: z.boolean().optional(),
      genders: z.array(z.string()).max(2).optional().describe("Demand Gen: only these genders (Female, Male)"),
      includeUnknownGender: z.boolean().optional(),
      segmentOnly: z.boolean().optional().describe("true = only the custom segment (Custom search terms) in the account library, attached to nothing: for YouTube Video campaigns made by hand, where the team picks it under Add saved audience"),
    },
    async ({ customerId, adGroupId, assetGroupId, audienceName: givenName, searchTerms, urls, apps, inMarket, ageMin, ageMax, includeUnknownAge, genders, includeUnknownGender, segmentOnly }) => {
      if (!adGroupId && !assetGroupId && !segmentOnly) return { content: [{ type: "text" as const, text: "Give adGroupId (Demand Gen) or assetGroupId (Performance Max), or segmentOnly for a custom segment on its own." }], isError: true };
      const audienceName = (givenName ?? "").trim() || (adGroupId ? `Demand Gen audience ${adGroupId}` : assetGroupId ? `PMax audience signal ${assetGroupId}` : "Custom segment");
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        if (adGroupId) {
          // Google allows one audience per Demand Gen ad group, and an audience cannot be removed through the API:
          // check first, so nothing is made that could not be attached.
          const has = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", {
            query: `SELECT ad_group_criterion.resource_name, ad_group_criterion.display_name FROM ad_group_criterion WHERE ad_group.id = ${adGroupId.replace(/\D/g, "")} AND ad_group_criterion.type = 'AUDIENCE' AND ad_group_criterion.status != 'REMOVED' LIMIT 1`,
          }, loginCustomerId) as any[];
          const cur = has[0]?.results?.[0]?.adGroupCriterion;
          if (cur) return { content: [{ type: "text" as const, text: `Ad group ${adGroupId} already has its audience "${cur.displayName ?? ""}" (Google allows one per Demand Gen ad group). Nothing was made. Edit that audience in Google Ads, or use a new ad group.` }], isError: true };
        }
        const segments: any[] = [];
        const found: string[] = [];
        const missing: string[] = [];
        // In-market segments by name (read only); names Google does not have are skipped.
        for (const name of inMarket) {
          const q = `SELECT user_interest.user_interest_id, user_interest.name FROM user_interest WHERE user_interest.taxonomy_type = 'IN_MARKET' AND user_interest.name LIKE '%${name.replace(/['\\%_]/g, " ").trim()}%' LIMIT 20`;
          const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: q }, loginCustomerId) as any[];
          // Exact name first; else the buyer's segment ("For Sale"), never "For Rent" unless the name asks for it.
          const all = (data[0]?.results ?? []).map((r: any) => r.userInterest).filter((u: any) => u?.userInterestId);
          const want = name.trim().toLowerCase();
          const rank = (u: any) => { const n = String(u.name ?? "").toLowerCase(); return n === want ? 0 : /for sale/.test(n) ? 1 : /rent/.test(n) && !/rent/.test(want) ? 9 : 5; };
          const hit = all.sort((a: any, b: any) => rank(a) - rank(b))[0];
          if (hit?.userInterestId && !found.includes(hit.name)) { segments.push({ userInterest: { userInterestCategory: `customers/${cleanId}/userInterests/${hit.userInterestId}` } }); found.push(hit.name); }
          else if (!hit) missing.push(name.trim());
        }
        // Google's newer segments ("In-market: other", e.g. Residential Plots) are not in user_interest: Google Ads keeps them as a
        // Google-made custom segment of the account (type PURCHASE_INTENT, the segment's own name) once someone picked it there.
        // The API cannot create those, so an account's own copy is reused; else the name stays "add by hand".
        for (const name of [...missing]) {
          const q = `SELECT custom_audience.resource_name, custom_audience.name, custom_audience.type FROM custom_audience WHERE custom_audience.status = 'ENABLED' AND custom_audience.name = '${name.replace(/['\\]/g, " ").trim()}' LIMIT 10`;
          const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: q }, loginCustomerId) as any[];
          const rows = (data[0]?.results ?? []).map((r: any) => r.customAudience).filter((c: any) => c?.resourceName);
          const hit = rows.find((c: any) => c.type === "PURCHASE_INTENT") ?? rows.find((c: any) => c.type === "INTEREST");
          if (hit) { segments.push({ customAudience: { customAudience: hit.resourceName } }); found.push(`${name.trim()} (Google's segment saved in this account)`); missing.splice(missing.indexOf(name), 1); }
        }
        const terms = [...new Set(searchTerms.map((t) => t.trim().toLowerCase()).filter(Boolean))];
        const sites = [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
        // "com.timesgroup.magicbricks - MagicBricks …" → "com.timesgroup.magicbricks"; only real package names are kept.
        const appIds = [...new Set(apps.map((a) => a.split(/\s+[-–]\s+|\s/)[0].trim()).filter((a) => /^[A-Za-z][\w]*(\.[\w]+)+$/.test(a)))];
        let customAudience: string | undefined; let usedType = "";
        if (terms.length || sites.length || appIds.length) {
          // SEARCH = "People who searched for any of these terms on Google" (+ "people who browse websites similar to" the URLs),
          // as the team sets it by hand; the name is the one the user gave (a number is added only if Google says it is taken).
          const members = [...terms.map((keyword) => ({ memberType: "KEYWORD", keyword })), ...sites.map((url) => ({ memberType: "URL", url })), ...appIds.map((app) => ({ memberType: "APP", app }))];
          const create = (name: string, type: string) => callGoogleApi(account.accessToken, `customers/${cleanId}/customAudiences:mutate`, "POST", {
            operations: [{ create: { name, type, status: "ENABLED", members } }],
          }, loginCustomerId) as Promise<any>;
          let ca: any = null; let lastErr: any = null; usedType = "";
          for (const [name, type] of [[audienceName, "SEARCH"], [`${audienceName} (${new Date().toISOString().slice(0, 10)})`, "SEARCH"], [audienceName, "AUTO"], [`${audienceName} (${Date.now() % 100000})`, "AUTO"]] as const) {
            try { ca = await create(name, type); usedType = `${type} as "${name}"`; break; } catch (e: any) { lastErr = e; }
          }
          if (!ca) throw lastErr;
          customAudience = ca.results?.[0]?.resourceName;
          if (customAudience) segments.unshift({ customAudience: { customAudience } });
        }
        // Custom segment only (YouTube Video campaigns are made by hand: Add saved audience → Custom search terms → this name).
        if (segmentOnly) {
          if (!customAudience) return { content: [{ type: "text" as const, text: "No custom segment made: give search terms or sites." }], isError: true };
          const usedName = /as "(.*)"$/.exec(usedType)?.[1] ?? audienceName;
          return { content: [{ type: "text" as const, text: JSON.stringify({ custom_audience: customAudience, audience_name: usedName, search_terms: terms.length, urls: sites.length, apps: appIds.length,
            message: `Custom segment "${usedName}" is in the account library: in Google Ads → Audience → Add saved audience → Custom search terms, search "${usedName}" and tick it.` }) }] };
        }
        if (!segments.length) return { content: [{ type: "text" as const, text: `No audience made: give search terms, sites or an in-market segment Google has.${missing.length ? ` Not found in Google's API: ${missing.join(", ")} (add by hand in Google Ads).` : ""}` }], isError: true };
        // Team (30 Dec 2026, YouTube): age and gender sit in the Demand Gen audience (Google takes them nowhere else there).
        const G2: Record<string, string> = { female: "FEMALE", male: "MALE" };
        const gs = (genders ?? []).map((g) => G2[g.trim().toLowerCase()]).filter(Boolean);
        const demo: any[] = [];
        if (adGroupId && (ageMin || ageMax)) demo.push({ age: { ageRanges: [{ minAge: ageMin ?? 18, ...(ageMax && ageMax < 65 ? { maxAge: ageMax } : {}) }], includeUndetermined: !!includeUnknownAge } });
        if (adGroupId && gs.length) demo.push({ gender: { genders: gs, includeUndetermined: !!includeUnknownGender } });
        let au: any = null; let auErr: any = null;
        for (const name of [audienceName, `${audienceName} (${new Date().toISOString().slice(0, 10)})`, `${audienceName} (${Date.now() % 100000})`]) {
          try {
            au = await callGoogleApi(account.accessToken, `customers/${cleanId}/audiences:mutate`, "POST", {
              operations: [{ create: { name, description: `Made by the campaign engine (${adGroupId ? "Demand Gen" : "Performance Max"})`, dimensions: [{ audienceSegments: { segments } }, ...demo] } }],
            }, loginCustomerId);
            break;
          } catch (e: any) { auErr = e; if (!/DUPLICATE|already|exists|NAME/i.test(String(e?.message ?? e))) break; }
        }
        if (!au) throw auErr;
        const audience = au.results?.[0]?.resourceName as string | undefined;
        if (!audience) throw new Error("Google returned no audience");
        try {
          if (adGroupId) await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupCriteria:mutate`, "POST", {
            operations: [{ create: { adGroup: `customers/${cleanId}/adGroups/${adGroupId}`, status: "ENABLED", audience: { audience } } }],
          }, loginCustomerId);
          else await callGoogleApi(account.accessToken, `customers/${cleanId}/assetGroupSignals:mutate`, "POST", {
            operations: [{ create: { assetGroup: `customers/${cleanId}/assetGroups/${assetGroupId}`, audience: { audience } } }],
          }, loginCustomerId);
        } catch (e) {
          // Not attached: take back the custom segment this call made (Google's API cannot remove an audience itself;
          // the check below keeps that from happening for the usual reason, an ad group that already has its one audience).
          if (customAudience) await callGoogleApi(account.accessToken, `customers/${cleanId}/customAudiences:mutate`, "POST", { operations: [{ remove: customAudience }] }, loginCustomerId).catch(() => {});
          throw e;
        }
        return { content: [{ type: "text" as const, text: JSON.stringify({ audience_resource_name: audience, custom_audience: customAudience ?? null, segment: usedType || null, search_terms: terms.length, urls: sites.length, apps: appIds.length, in_market: found,
          ...(demo.length ? { demographics: `${ageMin || ageMax ? `age ${ageMin ?? 18} to ${ageMax && ageMax < 65 ? ageMax : "65+"}${includeUnknownAge ? " + unknown" : ""}` : ""}${gs.length ? `${ageMin || ageMax ? ", " : ""}${gs.map((g) => g.toLowerCase()).join(" + ")}${includeUnknownGender ? " + unknown" : ""}` : ""}` } : {}),
          ...(missing.length ? { in_market_not_found: missing, to_do_by_hand: `Google's API does not offer ${missing.map((m) => `"${m}"`).join(", ")} in this account yet: add ${missing.length > 1 ? "them" : "it"} once by hand in Google Ads → this ad group's audience → Interests & detailed demographics (search for the name). After that, later campaigns in this account get ${missing.length > 1 ? "them" : "it"} automatically.` } : {}) }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_demandgen_video_ad",
    "Create a Demand Gen video ad (YouTube in-stream, Shorts, in-feed, Discover, Gmail) in a Demand Gen ad group. Takes YouTube video URLs or IDs (the video must be public or unlisted), a square logo asset from google_upload_asset, and text.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string(),
      adName: z.string(),
      finalUrl: z.string(),
      businessName: z.string().max(25),
      youtubeVideos: z.array(z.string()).min(1).max(5).describe("YouTube URLs or 11-character video IDs"),
      headlines: z.array(z.string().max(40)).min(1).max(5),
      longHeadlines: z.array(z.string().max(90)).min(1).max(5),
      descriptions: z.array(z.string().max(90)).min(1).max(5),
      logoImageAssets: z.array(z.string()).min(1).max(1).describe("Square logo asset resource name"),
      callToActionText: z.string().max(10).optional().describe("Button text, e.g. Contact us, Book now, Learn more, Get quote (Google's own list); left out = automatic"),
      displayPaths: z.array(z.string()).max(2).optional().describe("The display URL path shown after the website (team: site-visit / enquire-now), max 15 characters each"),
    },
    async ({ customerId, adGroupId, adName, finalUrl, businessName, youtubeVideos, headlines, longHeadlines, descriptions, logoImageAssets, callToActionText, displayPaths }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const ids = youtubeVideos.map(youtubeVideoId);
      const bad = youtubeVideos.filter((_, i) => !ids[i]);
      if (bad.length) return { content: [{ type: "text" as const, text: `Not a YouTube video URL or ID: ${bad.join(", ")}` }], isError: true };
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const vids = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", {
          operations: ids.map((v) => ({ create: { name: `${adName} video ${v} ${Date.now()}`, youtubeVideoAsset: { youtubeVideoId: v } } })),
        }, loginCustomerId) as any;
        const videoAssets = (vids.results ?? []).map((r: any) => r.resourceName as string);
        const ad: Record<string, any> = {
          name: adName,
          finalUrls: [finalUrl],
          demandGenVideoResponsiveAd: {
            businessName: { text: businessName },
            headlines: headlines.map((x) => ({ text: x })),
            longHeadlines: longHeadlines.map((x) => ({ text: x })),
            descriptions: descriptions.map((x) => ({ text: x })),
            videos: videoAssets.map((a: string) => ({ asset: a })),
            logoImages: logoImageAssets.map((a) => ({ asset: a })),
          },
        };
        const paths = (displayPaths ?? []).map((x) => String(x).trim().replace(/\s+/g, "-").slice(0, 15)).filter(Boolean);
        if (paths[0]) ad.demandGenVideoResponsiveAd.breadcrumb1 = paths[0];
        if (paths[1]) ad.demandGenVideoResponsiveAd.breadcrumb2 = paths[1];
        // Video ads take the button as a call-to-action asset (Google's own list, e.g. CONTACT_US).
        const ctaType = videoCtaType(callToActionText);
        let ctaUsed: string | null = null;
        if (ctaType) {
          const made = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", {
            operations: [{ create: { name: `${adName} CTA ${ctaType} ${Date.now()}`, callToActionAsset: { callToAction: ctaType } } }],
          }, loginCustomerId).catch(() => null) as any;
          const a = made?.results?.[0]?.resourceName as string | undefined;
          if (a) { ad.demandGenVideoResponsiveAd.callToActions = [{ asset: a }]; ctaUsed = ctaType; }
        }
        const send = (body: any) => callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{ create: { adGroup: `customers/${cleanId}/adGroups/${adGroupId}`, status: "ENABLED", ad: body } }],
        }, loginCustomerId) as Promise<any>;
        // If Google refuses the button, the ad is made with the automatic one.
        let pathsUsed = paths.length > 0;
        const res = await send(ad).catch((e: any) => {
          const m = String(e?.message ?? e);
          if (ctaUsed && /CALL_TO_ACTION/i.test(m)) { delete ad.demandGenVideoResponsiveAd.callToActions; ctaUsed = null; return send(ad); }
          if (pathsUsed && /breadcrumb/i.test(m)) { delete ad.demandGenVideoResponsiveAd.breadcrumb1; delete ad.demandGenVideoResponsiveAd.breadcrumb2; pathsUsed = false; return send(ad); }
          throw e;
        });
        const rn = res.results?.[0]?.resourceName as string | undefined;
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_resource_name: rn, ad_id: rn?.split("~").pop(), videos: ids, call_to_action: ctaUsed ?? "automatic", display_path: pathsUsed ? paths.join("/") : null, ...(paths.length && !pathsUsed ? { to_do_by_hand: [`Display URL path ${paths.join(" / ")} (Google refused it here)`] } : {}) }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  // Team doc "Youtube Ads final" (30 Dec 2026): related videos = other videos from the same YouTube channel as the ad's video.
  // Reads YouTube's public pages only (oEmbed for the channel, then its Videos and Shorts tabs, newest first).
  async function sameChannelVideos(adVideos: string[], want: number): Promise<{ channel?: string; channelUrl?: string; videos: string[] }> {
    const ids = adVideos.map(youtubeVideoId).filter((x): x is string => !!x);
    if (!ids.length || want < 1) return { videos: [] };
    const get = async (url: string) => { const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" }, signal: AbortSignal.timeout(15000) }); return r.ok ? r.text() : ""; };
    try {
      const o = JSON.parse(await get(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ids[0]}`)}&format=json`) || "{}");
      const channelUrl = typeof o.author_url === "string" && /^https:\/\/www\.youtube\.com\//.test(o.author_url) ? o.author_url : undefined;
      if (!channelUrl) return { videos: [] };
      const found: string[] = [];
      for (const tab of ["videos", "shorts"]) {
        const html = await get(`${channelUrl}/${tab}`).catch(() => "");
        for (const m of html.matchAll(/"videoId":"([A-Za-z0-9_-]{11})"/g)) if (!ids.includes(m[1]) && !found.includes(m[1])) found.push(m[1]);
        if (found.length >= want) break;
      }
      return { channel: String(o.author_name ?? "") || undefined, channelUrl, videos: found.slice(0, want).map((v) => `https://www.youtube.com/watch?v=${v}`) };
    } catch { return { videos: [] }; }
  }

  server.tool(
    "google_video_views_plan",
    "Write the step-by-step setup sheet for one of the team's YouTube campaigns: format views (combined Video views, target CPV), skippable (YouTube 1: Skippable in-stream, Reservation fixed CPM), infeed (YouTube 2: In-feed only, Video views) or shorts (YouTube 3: Shorts only, Video views). Google lets no API or script create Video campaigns, so the team creates it in Google Ads by following the sheet. Writes nothing in the account.",
    {
      customerId: z.string().optional().describe("The Google Ads account the sheet is for (10 digits)"),
      campaignName: z.string().min(1).max(256),
      dailyBudget: z.coerce.number().positive(),
      currency: z.string().max(5).optional(),
      format: z.enum(["views", "skippable", "infeed", "shorts"]).optional().describe("Which team YouTube campaign (default views)"),
      type: z.record(z.unknown()).optional().describe("The playbook's settings for this format (defaults.videoTypes[format]); explicit arguments win"),
      projectKind: z.enum(["residential", "commercial", "plots"]).optional(),
      totalBudget: z.coerce.number().positive().optional().describe("Campaign total budget (whole campaign) for the skippable / in-feed / Shorts sheets"),
      startDate: z.string().max(30).optional(),
      endDate: z.string().max(30).optional(),
      locations: z.array(z.string()).max(50).optional().describe("Place names on the campaign (cities / areas)"),
      locationIds: z.array(z.coerce.number()).max(50).optional().describe("The campaign's location IDs: when given as an empty list, the place names are left out (only the radius is used)"),
      projectRadiusKm: z.coerce.number().positive().optional(),
      finalUrl: z.string(),
      youtubeVideos: z.array(z.string()).max(5).optional(),
      relatedVideoSearches: z.array(z.string()).max(10).optional().describe("Searches for related videos of the project and its location"),
      audienceName: z.string().max(200).optional().describe("The custom segment already made in the account"),
      audienceType: z.string().max(300).optional().describe("The Discovery audience type in words (e.g. Type 1: your keywords + project URLs)"),
      audienceInMarket: z.array(z.string()).max(20).optional(),
      audienceApps: z.array(z.string()).max(100).optional(),
      keywords: z.array(z.string()).max(100).optional(),
      keywordFallback: z.array(z.string()).max(20).optional().describe("Keywords used when keywords is empty (project name forms)"),
      placements: z.array(z.string()).max(50).optional().describe("Websites / YouTube channels or videos"),
      topics: z.array(z.string()).max(30).optional(),
      audienceGroups: z.array(z.string()).max(20).optional(),
      goal: z.string().max(300).optional(),
      adFormats: z.array(z.string()).max(5).optional(),
      languages: z.string().max(100).optional(),
      bidStrategy: z.string().max(100).optional(),
      targetCpv: z.coerce.number().positive().optional(),
      networks: z.string().max(300).optional(),
      keepSame: z.string().max(300).optional(),
      targeting: z.record(z.unknown()).optional().describe("The team's age, gender and devices (playbook defaults.targeting)"),
      callToActionText: z.string().max(10).optional(),
      displayPaths: z.array(z.string()).max(2).optional().describe("Display URL paths shown after the website (team YouTube doc: contact-us / enquire-now)"),
      headlines: z.array(z.string()).max(5).optional(),
      longHeadlines: z.array(z.string()).max(5).optional(),
      descriptions: z.array(z.string()).max(5).optional(),
      businessName: z.string().max(25).optional(),
      sitelinks: z.array(z.object({ linkText: z.string(), finalUrl: z.string().optional() }).passthrough()).max(20).optional(),
    },
    async (args) => {
      // The playbook's values for the format, then whatever the caller gave explicitly.
      const t = (args.type ?? {}) as Record<string, any>;
      const a = { ...args } as typeof args & Record<string, any>;
      for (const [k, v] of Object.entries(t)) if (a[k] === undefined || (Array.isArray(a[k]) && !a[k].length)) a[k] = v;
      const format = a.format ?? "views";
      const kind = a.projectKind ?? "residential";
      const cur = (a.currency ?? "INR").toUpperCase();
      // ₹0.40, ₹500, ₹1,00,000: two decimals only when the amount has paise.
      const money = (n: number) => { const t = Number.isInteger(n) ? n.toLocaleString("en-IN") : n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return cur === "INR" ? `₹${t}` : `${cur} ${t}`; };
      const clean = (l?: unknown) => [...new Set((Array.isArray(l) ? l : []).map((x) => String(x).replace(/\s+/g, " ").trim()).filter((x) => x.length > 1))];
      const searches = clean(a.relatedVideoSearches).filter((q) => !/^(property)$/i.test(q));
      const videos = clean(a.youtubeVideos);
      const places = [
        // Place names only when the campaign has them (team rule may leave them out and use only the radius).
        ...((a.locationIds?.length || !a.projectRadiusKm) ? clean(a.locations).filter((x) => !/^\d{6}$/.test(x)) : []),
        ...(a.projectRadiusKm ? [`${a.projectRadiusKm} km around the project (Advanced search → Radius)`] : []),
      ];
      const kws = clean(a.keywords).length ? clean(a.keywords) : clean(a.keywordFallback).filter((k) => !/^(in|property)\b|\bin$/i.test(k));
      const steps: string[] = [];
      let n = 0;
      const add = (title: string, lines: (string | false | undefined | null)[] = []) => {
        steps.push(`${++n}. ${title}`);
        for (const l of lines) if (l) steps.push(`   - ${l}`);
      };
      const budgetStep = () => {
        if (t.budgetType === "total" || (format !== "views" && !t.budgetType)) {
          const total = a.totalBudget;
          add("Budget and dates: Campaign total", [
            total ? `Amount: ${money(total)} for the whole campaign` : "Amount: the total given for this campaign at the time of making (required)",
            `Start date: ${a.startDate ?? "the day it should start"}`,
            `End date: ${a.endDate ?? "pick the end date (required with a campaign total)"}`,
          ]);
        } else add(`Budget: Daily ${money(a.dailyBudget)}; start today, no end date`);
      };
      const placesStep = () => add("Locations: Enter another location", places.length ? places : ["the project's area"]);
      const videoStep = () => add("Video ad", [
        videos.length ? `YouTube video(s): ${videos.join(" , ")}` : "YouTube video: paste the project's video link (upload it as Unlisted first)",
        `Final URL: ${a.finalUrl}`,
        a.callToActionText && `Call to action: ${a.callToActionText}`,
      ]);
      const relatedStep = () => add("Related videos: add videos of the project and its location with the most views", [
        ...videos.map((v) => `our video: ${v}`),
        ...searches.map((q) => `find more: https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=CAM%253D (sorted by view count)`),
      ]);
      const savedAudience = a.audienceName && `Add saved audience → "${a.audienceName}" (made by the panel; Your data and custom segments → search this name)`;
      // Team doc (30 Dec 2026): age, gender and devices for every YouTube campaign.
      const tg = (a.targeting ?? {}) as Record<string, any>;
      const devicesStep = () => {
        const dev = clean(tg.devices);
        if (!dev.length && !clean(tg.operatingSystems).length && !clean(tg.deviceModels).length) return;
        const all = ["Computers", "Mobile phones", "Tablets", "TV screens"];
        add("Devices → Set specific targeting for devices", [
          ...(dev.length ? [`Tick only: ${dev.join(", ")} (${all.filter((d) => !dev.some((x) => x.toLowerCase() === d.toLowerCase())).join(", ")} off)`] : []),
          ...(clean(tg.operatingSystems).length ? [`Operating systems: only ${clean(tg.operatingSystems).map((o) => o.replace(/\+$/, " to current")).join("; ")}`] : []),
          ...(clean(tg.deviceModels).length ? [`Device models (${clean(tg.deviceModels).length}): ${clean(tg.deviceModels).join(", ")}`] : []),
        ]);
      };
      const demoStep = () => {
        if (!tg.ageMin && !tg.ageMax && !clean(tg.genders).length) return;
        add("Demographics (ad group)", [
          ...(clean(tg.genders).length ? [`Gender: ${clean(tg.genders).join(" + ")}${tg.includeUnknownGender ? " + Unknown" : " (Unknown off)"}`] : []),
          ...(tg.ageMin || tg.ageMax ? [`Age: ${tg.ageMin ?? 18} to ${Number(tg.ageMax ?? 99) >= 65 ? "65+" : tg.ageMax}${tg.includeUnknownAge ? " + Unknown" : " (Unknown off)"}`] : []),
        ]);
      };
      const finish = () => add(`Click Create campaign, then at once set the campaign to Paused${a.customerId ? ` (account ${a.customerId})` : ""}; switch it on only after the review.`);
      const cpv = a.targetCpv ?? 2;

      if (format === "skippable") {
        const topics = clean(t.topicsByKind?.[kind]).length ? clean(t.topicsByKind?.[kind]) : clean(a.topics);
        const inMarket = clean(t.inMarketByKind?.[kind]);
        add("Google Ads → New campaign → objective", [a.goal ?? "YouTube reach, views, and engagements"]);
        add("How you want to buy ads and the campaign type", [`Buy: ${t.buy ?? "Reservation"}`, "Campaign type: Video"]);
        add("Ways to reach your goal and the ad format, then Continue", [`${t.reachWay ?? "Standard reach"}: on`, ...(a.adFormats ?? ["Skippable in-stream ads"]).map((f: string) => `Ad format: ${f} (only this one)`)]);
        add(String(t.campaignGroup ?? "Video campaign group → Create campaign group → name it as the campaign"), [`Campaign group name: ${a.campaignName}`]);
        add(`Campaign name: ${a.campaignName}`);
        placesStep();
        add(`Languages: ${a.languages ?? "All languages"}`);
        add(`Bid strategy: ${a.bidStrategy ?? "Fixed CPM"}`);
        budgetStep();
        add(`Networks: ${a.networks ?? "YouTube, Google TV and Video partners: all ticked"}`);
        devicesStep();
        add(`Ad group name: ${a.campaignName} (same as the campaign name)`);
        demoStep();
        add(`Demographics: ${t.demographics ?? "everything ticked except Unknown"}`);
        add(`Topics (Content → Topics → Search): add these ${topics.length}`, topics);
        videoStep();
        add(`Audience for a ${kind} project`, [
          ...(inMarket.length ? inMarket.map((s) => `In-market: ${s} (Interests & detailed demographics → search "${kind === "plots" ? "plots for sale" : s}")`)
            : ["No in-market segment set for this kind of project (Team settings → YouTube 1 Skippable: in-market)"]),
          savedAudience,
        ]);
        if (t.reservationTerms) add("First reservation campaign in this account only: Google shows the Reservation terms; the account owner reads them and ticks I acknowledge and accept (stored once per account)");
        finish();
      } else if (format === "infeed" || format === "shorts") {
        add("Google Ads → New campaign → objective, buy, goal and type, then Continue", [a.goal ?? "YouTube reach, views, and engagements → Auction → Video views → Video"]);
        add(`Campaign name: ${a.campaignName}`);
        add(String(t.campaignGroup ?? "Video campaign group → Select group → + New video campaign group → name it as the campaign"), [`Campaign group name: ${a.campaignName}`]);
        add("Ad formats: only this one", (a.adFormats ?? [format === "shorts" ? "Shorts ads" : "In-feed ads"]).map((f: string) => `${f}: on (the others off)`));
        placesStep();
        add(`Languages: ${a.languages ?? "All languages"}`);
        add(`Bid strategy: ${a.bidStrategy ?? "Target CPV"}`);
        budgetStep();
        add(`Networks: ${a.networks ?? "keep as Google shows"}`);
        devicesStep();
        relatedStep();
        add(`Ad group name: ${a.campaignName} (same as the campaign name)`);
        demoStep();
        const disc = [
          savedAudience,
          a.audienceType && `Discovery audience: ${a.audienceType}`,
          ...clean(a.audienceInMarket).map((s) => `In-market: ${s}`),
          clean(a.audienceApps).length && `Broker apps: ${clean(a.audienceApps).length} (inside the saved audience)`,
        ].filter((x): x is string => !!x);
        add("Audience: the same as the Discovery (Demand Gen) campaign", disc.length ? disc : ["make it as in the project's Discovery campaign (custom segment of the project's searches and pages)"]);
        if (t.keywords || format === "shorts") add("Keywords (Content → Keywords): paste these, one per line", kws.length ? kws : ["the project's name, builder + project, typology + area"]);
        videoStep();
        add(`Bid: TrueView target CPV ${money(cpv)}`);
        finish();
      } else {
        // Team doc "Youtube Ads final" (30 Dec 2026), in its order.
        const days = Number(t.durationDays) || 0;
        const related = t.relatedFromChannel ? await sameChannelVideos(videos, Number(t.relatedVideoCount) || 2) : null;
        const plusDays = (iso: string | undefined, d: number) => {
          const base = iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(`${iso.slice(0, 10)}T00:00:00Z`) : new Date(Date.now() + 5.5 * 3600_000);
          return new Date(base.getTime() + d * 86400_000).toISOString().slice(0, 10);
        };
        add("Google Ads → + New campaign → objective", [a.goal ?? "YouTube reach, views, and engagements → Continue"]);
        add(`Buy: ${t.buy ?? "Auction"} → Campaign goal: Video views`);
        add(`Campaign name: ${a.campaignName}`);
        add("Ad formats: tick these", (a.adFormats ?? ["Skippable in-stream ads", "In-feed ads", "Shorts ads"]).map((f: string) => `${f}: on`));
        add("Locations: Enter another location → Advanced search → Add locations in bulk → paste, one per line → Search → Save", places.length ? places : ["the project's area"]);
        add(`Languages: ${a.languages ?? "All languages"}`);
        add(`Bid strategy: ${a.bidStrategy ?? "Target CPV"}`);
        if (t.budgetType === "total") {
          const total = a.totalBudget ?? (days && a.dailyBudget ? Math.round(a.dailyBudget * days) : undefined);
          add("Budget and dates: Campaign total", [
            total ? `Amount: ${money(total)}${a.totalBudget ? "" : ` (${money(a.dailyBudget)} a day × ${days} days)`}` : "Amount: the total given for this campaign (required)",
            `Start date: ${a.startDate ?? "today"}`,
            days && !a.endDate ? `End date: Ends in → ${days % 7 === 0 ? `${days / 7} weeks` : `${days} days`} (${plusDays(a.startDate, days)} when it starts ${a.startDate ?? "today"})` : `End date: ${a.endDate ?? "pick the end date (required with a campaign total)"}`,
          ]);
        } else budgetStep();
        if (related) add(`Related videos: + Related videos → add ${Number(t.relatedVideoCount) || 2} other videos from the same YouTube channel as the ad video`, related.videos.length
          ? [...related.videos, related.channel && `(channel: ${related.channel}, ${related.channelUrl})`]
          : [videos.length ? `open the ad video's channel and pick ${Number(t.relatedVideoCount) || 2} of its other videos (the panel could not read the channel)` : "paste the ad video link first; then pick 2 other videos from the same channel"]);
        else relatedStep();
        demoStep();
        devicesStep();
        add(`Ad group name: ${a.campaignName} (same as the campaign name)`);
        const segTerms = kws;
        add(`Audience → Audience name: ${a.campaignName} (same as the campaign name)`, [
          a.audienceName ? `Add saved audience → Custom search terms → search "${a.audienceName}" and tick it (made by the panel)` : `Add saved audience → Custom search terms → + New custom search terms → Name: ${a.campaignName}`,
          !a.audienceName && segTerms.length > 0 && `Search terms (one per line): ${segTerms.join(", ")}`,
        ]);
        add("Content → Keywords: paste these, one per line", kws.length ? kws : ["the project's name, builder + project, typology + area"]);
        if (t.topics && clean(a.topics).length && t.topicsStep) add("Topics (Content → Topics → Search): add these", clean(a.topics));
        add("Create your video ads → Your YouTube video", [videos.length ? videos.join(" , ") : "paste the project's video link (upload it to YouTube as Unlisted first)"]);
        const dp = clean(a.displayPaths).slice(0, 2);
        add("Final URL and Display URL", [`Final URL: ${a.finalUrl}`, dp.length > 0 && `Display URL paths: ${dp.join(" / ")}`]);
        add("Long headline, description and business name", [
          // The Video views ad has one long headline and one description (doc picture 20).
          clean(a.longHeadlines)[0] && `Long headline: ${clean(a.longHeadlines)[0]}`,
          (clean(a.descriptions).find((d) => d !== clean(a.longHeadlines)[0]) ?? clean(a.descriptions)[0]) && `Description: ${clean(a.descriptions).find((d) => d !== clean(a.longHeadlines)[0]) ?? clean(a.descriptions)[0]}`,
          a.businessName && `Business name: ${a.businessName}`,
          !clean(a.longHeadlines).length && "Long headline and description: from the campaign's ad text",
        ]);
        add("Logo and sitelinks", [
          "Logo: the brand's square logo (the panel uploaded it to this account)",
          ...((a.sitelinks ?? []) as any[]).slice(0, 8).map((l) => `Sitelink: ${l.linkText}${l.finalUrl ? ` → ${l.finalUrl}` : ""}`),
          !(a.sitelinks ?? []).length && "Sitelinks: add the project's sitelinks",
        ]);
        add(`Bid: TrueView target CPV ${money(cpv)}`);
        finish();
      }
      const title = String(t.label ?? (format === "views" ? "Video views" : format));
      const plan = `YouTube campaign "${a.campaignName}" (${title}): create in Google Ads (Google allows no software to create this type)\n${steps.join("\n")}`;
      return { content: [{ type: "text" as const, text: JSON.stringify({ plan, format }) }] };
    }
  );

  server.tool(
    "google_check_video_campaign",
    "Read-only check of a YouTube Video campaign made by hand in Google Ads (Google lets no software create or edit Video campaigns): compares it with the team's YouTube rules (Video views / Target CPV, campaign total ending after the set days, YouTube formats, age, gender, devices, ad group and audience named as the campaign, keywords, the video ad) and lists what is right and what to fix by hand.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignName: z.string().max(256).optional().describe("The campaign's exact name, e.g. dr_youtube_04"),
      campaignId: z.string().max(20).optional(),
    },
    async ({ customerId, campaignName, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const cleanId = (customerId ?? "").replace(/-/g, "");
      if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits). There is no default account: ask the user." }], isError: true };
      if (!campaignName && !campaignId) return { content: [{ type: "text" as const, text: "Give campaignName or campaignId." }], isError: true };
      try {
        const login = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const q = async (query: string) => ((await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, login)) as any).results ?? [];
        const where = campaignId ? `campaign.id = ${campaignId.replace(/\D/g, "")}` : `campaign.name = '${String(campaignName).replace(/['\\]/g, " ")}'`;
        const [c] = await q(`SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign.start_date_time, campaign.end_date_time, campaign.network_settings.target_youtube, campaign.network_settings.target_content_network, campaign_budget.period, campaign_budget.amount_micros, campaign_budget.total_amount_micros FROM campaign WHERE ${where} AND campaign.status != 'REMOVED' LIMIT 1`);
        if (!c) return { content: [{ type: "text" as const, text: `No campaign ${campaignName ?? campaignId} in account ${cleanId}.` }], isError: true };
        const id = c.campaign.id;
        // The team's rules: the active YouTube playbook (Team settings change them), never fixed here.
        const { getActivePlaybook } = await import("../../agentic/playbooks/store.js");
        const pb = await getActivePlaybook(auth.userId, "google_video");
        const d = ((pb?.definition as any)?.defaults ?? {}) as any;
        const tg = d.targeting ?? {}, vt = d.videoTypes?.views ?? {};
        const ok: string[] = [], fix: string[] = [];
        const check = (good: boolean, yes: string, no: string) => (good ? ok : fix).push(good ? yes : no);
        check(c.campaign.advertisingChannelType === "VIDEO", "Campaign type: Video", `Campaign type is ${c.campaign.advertisingChannelType}, not Video (make it under YouTube reach, views, and engagements → Video views)`);
        check(c.campaign.biddingStrategyType === "TARGET_CPV", "Bid strategy: Target CPV", `Bid strategy is ${c.campaign.biddingStrategyType}, not Target CPV`);
        if (vt.budgetType === "total") check(c.campaignBudget?.period === "CUSTOM_PERIOD", "Budget: campaign total", "Budget is a daily budget, not a campaign total");
        const days = Number(vt.durationDays) || 0;
        if (days) {
          const st = c.campaign.startDateTime ? new Date(c.campaign.startDateTime.slice(0, 10) + "T00:00:00Z") : null;
          const en = c.campaign.endDateTime ? new Date(c.campaign.endDateTime.slice(0, 10) + "T00:00:00Z") : null;
          const got = st && en ? Math.round((en.getTime() - st.getTime()) / 86400_000) : null;
          check(got != null && Math.abs(got - days) <= 1, `Dates: ends ${c.campaign.endDateTime?.slice(0, 10)} (${got} days)`, got == null ? `No end date (team: ends ${days} days after the start)` : `Runs ${got} days (team: ${days})`);
        }
        const ags = await q(`SELECT ad_group.id, ad_group.name FROM ad_group WHERE campaign.id = ${id} AND ad_group.status != 'REMOVED'`);
        check(ags.length > 0 && ags.every((g: any) => g.adGroup.name === c.campaign.name), "Ad group named as the campaign", `Ad group name(s) ${ags.map((g: any) => `"${g.adGroup.name}"`).join(", ") || "none"}: team names it as the campaign ("${c.campaign.name}")`);
        const crit = await q(`SELECT ad_group_criterion.type, ad_group_criterion.negative, ad_group_criterion.age_range.type, ad_group_criterion.gender.type, ad_group_criterion.keyword.text, ad_group_criterion.custom_audience.custom_audience FROM ad_group_criterion WHERE campaign.id = ${id} AND ad_group_criterion.status != 'REMOVED'`);
        const on = (type: string, field: string) => crit.filter((r: any) => r.adGroupCriterion.type === type && !r.adGroupCriterion.negative).map((r: any) => r.adGroupCriterion[field]?.type);
        // New Video campaigns can also keep age / gender inside the audience ("People with the following demographics").
        const auRows = await q(`SELECT ad_group_criterion.audience.audience FROM ad_group_criterion WHERE campaign.id = ${id} AND ad_group_criterion.type = 'AUDIENCE' AND ad_group_criterion.status != 'REMOVED'`);
        const dims: any[] = [];
        for (const r of auRows.slice(0, 3)) {
          const rn = r.adGroupCriterion?.audience?.audience;
          if (rn) dims.push(...(((await q(`SELECT audience.dimensions FROM audience WHERE audience.resource_name = '${rn}'`))[0]?.audience?.dimensions) ?? []));
        }
        const dimAge = dims.find((x) => x.age)?.age, dimGender = dims.find((x) => x.gender)?.gender;
        const AGE: Record<string, [number, number]> = { AGE_RANGE_18_24: [18, 24], AGE_RANGE_25_34: [25, 34], AGE_RANGE_35_44: [35, 44], AGE_RANGE_45_54: [45, 54], AGE_RANGE_55_64: [55, 64], AGE_RANGE_65_UP: [65, 99] };
        if (tg.ageMin || tg.ageMax) {
          const want = Object.entries(AGE).filter(([, [a, b]]) => a >= (tg.ageMin ?? 18) && b <= (tg.ageMax ?? 99)).map(([k]) => k).sort();
          const fromDim = dimAge ? Object.entries(AGE).filter(([, [a, b]]) => (dimAge.ageRanges ?? []).some((r: any) => a >= (r.minAge ?? 18) && b <= (r.maxAge ?? 99))).map(([k]) => k).concat(dimAge.includeUndetermined ? ["AGE_RANGE_UNDETERMINED"] : []) : null;
          const ages = fromDim ?? on("AGE_RANGE", "ageRange");
          const got = ages.filter((a: string) => a in AGE).sort();
          const unknown = ages.includes("AGE_RANGE_UNDETERMINED");
          check(JSON.stringify(got) === JSON.stringify(want) && unknown === !!tg.includeUnknownAge, `Age: ${tg.ageMin ?? 18} to ${tg.ageMax ?? "65+"}${tg.includeUnknownAge ? " + Unknown" : ", Unknown off"}`, `Age ticked: ${got.map((a: string) => a.replace("AGE_RANGE_", "").replace("_", "-")).join(", ") || "none"}${unknown ? " + Unknown" : ""} (team: ${tg.ageMin ?? 18} to ${tg.ageMax ?? "65+"}${tg.includeUnknownAge ? " + Unknown" : ", Unknown off"})`);
        }
        if (Array.isArray(tg.genders) && tg.genders.length) {
          const want = tg.genders.map((g: string) => g.toUpperCase()).sort();
          const gs = dimGender ? [...(dimGender.genders ?? []), ...(dimGender.includeUndetermined ? ["UNDETERMINED"] : [])] : on("GENDER", "gender");
          const got = gs.filter((g: string) => g !== "UNDETERMINED").sort();
          check(JSON.stringify(got) === JSON.stringify(want) && gs.includes("UNDETERMINED") === !!tg.includeUnknownGender, `Gender: ${tg.genders.join(" + ")}`, `Gender ticked: ${gs.join(", ") || "none"} (team: ${tg.genders.join(" + ")}${tg.includeUnknownGender ? " + Unknown" : ", Unknown off"})`);
        }
        const kws = crit.filter((r: any) => r.adGroupCriterion.type === "KEYWORD").length;
        check(kws > 0, `Keywords: ${kws}`, "No keywords (Content → Keywords)");
        const seg = crit.filter((r: any) => r.adGroupCriterion.type === "CUSTOM_AUDIENCE").length;
        check(seg > 0, "Audience: custom segment added", `No custom segment (Add saved audience → Custom search terms → "${c.campaign.name}")`);
        if (Array.isArray(tg.devices) && tg.devices.length) {
          const dev = await q(`SELECT campaign_criterion.device.type, campaign_criterion.bid_modifier FROM campaign_criterion WHERE campaign.id = ${id} AND campaign_criterion.type = 'DEVICE'`);
          const NAME: Record<string, string> = { DESKTOP: "Computers", MOBILE: "Mobile phones", TABLET: "Tablets", CONNECTED_TV: "TV screens" };
          const offList = dev.filter((r: any) => r.campaignCriterion.bidModifier === 0).map((r: any) => NAME[r.campaignCriterion.device?.type] ?? r.campaignCriterion.device?.type);
          const onList = Object.values(NAME).filter((n) => !offList.includes(n));
          const want = tg.devices.map((x: string) => x.toLowerCase()).sort();
          check(JSON.stringify(onList.map((x) => x.toLowerCase()).sort()) === JSON.stringify(want), `Devices: ${onList.join(", ")}`, `Devices on: ${onList.join(", ")} (team: only ${tg.devices.join(", ")})`);
        }
        const loc = await q(`SELECT campaign_criterion.criterion_id FROM campaign_criterion WHERE campaign.id = ${id} AND campaign_criterion.type IN ('LOCATION', 'PROXIMITY') AND campaign_criterion.negative = false`);
        check(loc.length > 0, `Locations: ${loc.length}`, "No locations");
        const ads = await q(`SELECT ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.status FROM ad_group_ad WHERE campaign.id = ${id} AND ad_group_ad.status != 'REMOVED'`);
        check(ads.length > 0, `Video ad: ${ads.length} (${[...new Set(ads.flatMap((a: any) => a.adGroupAd.ad.finalUrls ?? []))].join(", ")})`, "No video ad");
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign: c.campaign.name, id, status: c.campaign.status, right: ok, to_fix_by_hand: fix,
          note: "Read only: nothing was changed. Google lets no software edit Video campaigns, so the fixes are made in Google Ads; the panel never switches it on." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_ads",
    "List all ads (responsive search ads, display ads, etc.) in a Google Ads campaign or ad group. Shows ad copy, status, approval status, and performance metrics.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().optional().describe("Filter ads to a specific campaign"),
      adGroupId: z.string().optional().describe("Filter ads to a specific ad group"),
      includeMetrics: z.boolean().optional().describe("Include performance metrics (impressions, clicks, CTR) — default true"),
    },
    async ({ customerId, campaignId, adGroupId, includeMetrics = true }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const metricsFields = includeMetrics ? `, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.conversions, metrics.cost_micros` : "";
        let whereClause = "WHERE ad_group_ad.status != 'REMOVED'";
        if (campaignId) whereClause += ` AND campaign.id = ${campaignId}`;
        if (adGroupId) whereClause += ` AND ad_group.id = ${adGroupId}`;
        const query = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.name, ad_group_ad.status, ad_group_ad.policy_summary.approval_status, ad_group_ad.ad_strength, campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.final_urls${metricsFields} FROM ad_group_ad ${whereClause} ORDER BY ${includeMetrics ? "metrics.impressions DESC" : "ad_group_ad.ad.id DESC"} LIMIT 100`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const ads = (data.results ?? []).map((r: any) => ({
          ad_id: r.adGroupAd?.ad?.id,
          ad_name: r.adGroupAd?.ad?.name,
          ad_type: r.adGroupAd?.ad?.type,
          status: r.adGroupAd?.status,
          approval_status: r.adGroupAd?.policySummary?.approvalStatus,
          ad_strength: r.adGroupAd?.adStrength,
          campaign_id: r.campaign?.id,
          campaign_name: r.campaign?.name,
          ad_group_id: r.adGroup?.id,
          ad_group_name: r.adGroup?.name,
          headlines: r.adGroupAd?.ad?.responsiveSearchAd?.headlines?.map((h: any) => h.text) ?? [],
          descriptions: r.adGroupAd?.ad?.responsiveSearchAd?.descriptions?.map((d: any) => d.text) ?? [],
          final_urls: r.adGroupAd?.ad?.finalUrls ?? [],
          ...(includeMetrics ? {
            impressions: r.metrics?.impressions,
            clicks: r.metrics?.clicks,
            ctr: r.metrics?.ctr ? (parseFloat(r.metrics.ctr) * 100).toFixed(2) + "%" : null,
            avg_cpc: r.metrics?.averageCpc ? (parseInt(r.metrics.averageCpc) / 1_000_000).toFixed(2) : null,
            conversions: r.metrics?.conversions,
            spend: r.metrics?.costMicros ? (parseInt(r.metrics.costMicros) / 1_000_000).toFixed(2) : null,
          } : {}),
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total_ads: ads.length, ads }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_daily_stats",
    "Day-by-day spend, clicks, impressions and conversions of a whole Google Ads account (up to 90 days, in the account's own time zone and currency). Read only. Use it for trends, comparisons with the previous period, month-to-date pacing and spotting days with spend but no leads.",
    {
      customerId: z.string().describe("Google Ads customer ID (10 digits). Ask the user which account; there is no default."),
      days: z.number().int().min(1).max(90).optional().describe("How many days back, default 60"),
    },
    async ({ customerId, days = 60 }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits). There is no default account." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const d = (k: number) => new Date(Date.now() - k * 86400_000).toISOString().slice(0, 10);
        const query = `SELECT customer.time_zone, segments.date, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions FROM customer WHERE segments.date BETWEEN '${d(days + 1)}' AND '${d(-1)}'`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const rows = (data ?? []).flatMap((b: any) => b?.results ?? []);
        const timeZone: string = rows[0]?.customer?.timeZone ?? "Asia/Kolkata";
        const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        const out = rows.map((r: any) => ({
          date: r.segments?.date, spend: Number(r.metrics?.costMicros ?? 0) / 1_000_000, clicks: Number(r.metrics?.clicks ?? 0),
          impressions: Number(r.metrics?.impressions ?? 0), conversions: Number(r.metrics?.conversions ?? 0),
        })).sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));
        return { content: [{ type: "text" as const, text: JSON.stringify({ timeZone, today, currency_note: "Amounts are in the ad account's own currency.", rows: out }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_policy_issues",
    "Ads that Google disapproved or limited in campaigns that are switched on (ENABLED campaign, ad group and ad). Read only. Returns counts and up to 50 ads with campaign, ad group and the policy topics.",
    {
      customerId: z.string().describe("Google Ads customer ID (10 digits). Ask the user which account; there is no default."),
    },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits). There is no default account." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign.id, campaign.name, ad_group.name, ad_group_ad.ad.id, ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.policy_topic_entries FROM ad_group_ad WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_ad.status = 'ENABLED' AND ad_group_ad.policy_summary.approval_status IN ('DISAPPROVED', 'APPROVED_LIMITED')`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, loginCustomerId) as any[];
        const rows = (data ?? []).flatMap((b: any) => b?.results ?? []);
        const ads = rows.map((r: any) => ({
          campaign_id: r.campaign?.id, campaign: r.campaign?.name, ad_group: r.adGroup?.name, ad_id: r.adGroupAd?.ad?.id,
          approval_status: r.adGroupAd?.policySummary?.approvalStatus,
          topics: [...new Set((r.adGroupAd?.policySummary?.policyTopicEntries ?? []).map((t: any) => t.topic).filter(Boolean))],
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({
          disapproved: ads.filter((a: any) => a.approval_status === "DISAPPROVED").length,
          limited: ads.filter((a: any) => a.approval_status === "APPROVED_LIMITED").length,
          ads: ads.sort((a: any, b: any) => (a.approval_status === "DISAPPROVED" ? -1 : 1) - (b.approval_status === "DISAPPROVED" ? -1 : 1)).slice(0, 50),
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_forecast_keywords",
    "Forecast what a planned Search campaign would get (Google Keyword Planner): clicks, cost and average CPC per day, for given keywords, max CPC and locations. Read only, creates nothing.",
    {
      customerId: z.string().describe("Google Ads customer ID (10 digits) the forecast is for. Ask the user; there is no default."),
      keywords: z.array(z.object({ text: z.string(), matchType: z.enum(["EXACT", "PHRASE", "BROAD"]).optional() })).min(1).max(200),
      maxCpc: z.number().positive().describe("Max CPC bid in the account's own currency (e.g. 63 for ₹63)"),
      locationIds: z.array(z.number()).optional().describe("Geo target constant IDs, default India (2356)"),
      languageId: z.number().optional().describe("Language constant ID, default English (1000)"),
      dailyBudget: z.number().optional().describe("Planned daily budget in account currency: the answer says how much of the forecast it can buy"),
    },
    async ({ customerId, keywords, maxCpc, locationIds, languageId = 1000, dailyBudget }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits). There is no default account." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const day = (k: number) => new Date(Date.now() + k * 86400_000).toISOString().slice(0, 10);
        const DAYS = 30;
        const body = {
          campaign: {
            languageConstants: [`languageConstants/${languageId}`],
            geoTargetConstants: (locationIds?.length ? locationIds : [2356]).slice(0, 50).map((id) => `geoTargetConstants/${id}`),
            biddingStrategy: { manualCpcBiddingStrategy: { maxCpcBidMicros: String(Math.round(maxCpc * 1_000_000)) } },
            adGroups: [{ keywords: keywords.map((k) => ({ text: k.text, matchType: k.matchType ?? "PHRASE" })) }],
          },
          forecastPeriod: { startDate: day(2), endDate: day(DAYS + 1) },   // start must be in the future in the account time zone
        };
        const r = await callGoogleApi(account.accessToken, `customers/${cleanId}:generateKeywordForecastMetrics`, "POST", body, loginCustomerId) as any;
        const m = r?.campaignForecastMetrics ?? {};
        const perDay = (v: unknown) => Math.round((Number(v ?? 0) / DAYS) * 10) / 10;
        const cost = Number(m.costMicros ?? 0) / 1_000_000 / DAYS;
        const out = {
          period_days: DAYS,
          per_day: { clicks: perDay(m.clicks), cost: Math.round(cost) },
          average_cpc: m.averageCpcMicros ? Math.round(Number(m.averageCpcMicros) / 1_000_000 * 100) / 100 : null,
          ...(dailyBudget ? { budget_covers: cost > 0 ? `${Math.min(100, Math.round((dailyBudget / cost) * 100))}% of the forecast traffic` : "no forecast cost", budget_limited: cost > dailyBudget } : {}),
          currency_note: "Amounts are in the ad account's own currency. A forecast is Google's estimate, not a promise.",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(out) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_youtube_campaign",
    "RETIRED: Google merged Video Action campaigns into Demand Gen and no longer lets the API create them. For YouTube video ads use google_create_demandgen_campaign → google_create_demandgen_ad_group → google_create_demandgen_video_ad (or the Campaign Factory video playbook).",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignName: z.string().describe("Campaign name"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros (e.g. 5000000 = $5)"),
      youtubeVideoUrl: z.string().describe("YouTube video URL (e.g. https://www.youtube.com/watch?v=...)"),
      finalUrl: z.string().describe("Landing page URL users are taken to after clicking"),
      targetCpaMicros: z.number().optional().describe("Target CPA in micros — if set, uses Target CPA bidding"),
      targetLocations: z.array(z.string()).optional().describe("Location criteria names e.g. ['United States', 'India']"),
      status: z.enum(["PAUSED", "ENABLED"]).optional().describe("Initial status (default PAUSED)"),
    },
    async ({ customerId, campaignName, dailyBudgetMicros, youtubeVideoUrl, finalUrl, targetCpaMicros, targetLocations, status = "PAUSED" }) => {
      void customerId; void campaignName; void dailyBudgetMicros; void youtubeVideoUrl; void finalUrl; void targetCpaMicros; void targetLocations; void status;
      return { content: [{ type: "text" as const, text: "YouTube Video Action campaigns are retired (merged into Demand Gen). Create the video campaign with google_create_demandgen_campaign, then google_create_demandgen_ad_group (with locations), then google_create_demandgen_video_ad with the YouTube URL." }], isError: true };
    }
  );

  server.tool(
    "google_get_pmax_search_themes",
    "Get the current search themes for a Performance Max campaign. Search themes guide the campaign's AI toward your target topics.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      campaignId: z.string().describe("Performance Max campaign ID"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign_search_term_insight.category_label, metrics.clicks, metrics.impressions FROM campaign_search_term_insight WHERE campaign_search_term_insight.campaign_id = ${campaignId} AND segments.date DURING LAST_30_DAYS LIMIT 100`;
        const themeData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const themes = (themeData.results ?? []).map((r: any) => ({
          theme: r.campaignSearchTermInsight?.categoryLabel,
          clicks: r.metrics?.clicks,
          impressions: r.metrics?.impressions,
        }));
        const assetGroupQuery = `SELECT asset_group.id, asset_group.name FROM asset_group WHERE campaign.id = ${campaignId} LIMIT 20`;
        const agData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query: assetGroupQuery }, loginCustomerId) as any;
        const assetGroups = (agData.results ?? []).map((r: any) => ({ id: r.assetGroup?.id, name: r.assetGroup?.name }));
        // The search themes actually set on the asset groups (signals), not just Google's search-term categories.
        const sigData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT asset_group.id, campaign.id, asset_group_signal.search_theme.text FROM asset_group_signal WHERE campaign.id = ${campaignId} LIMIT 500`,
        }, loginCustomerId).catch(() => ({ results: [] })) as any;
        const searchThemes = (sigData.results ?? []).map((r: any) => ({ assetGroupId: r.assetGroup?.id, theme: r.assetGroupSignal?.searchTheme?.text })).filter((x: any) => x.theme);
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, search_themes: searchThemes, search_term_insights: themes, asset_groups: assetGroups }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_remove_pmax_search_themes",
    "Remove search themes from a Performance Max campaign asset group. Use google_add_pmax_search_themes to add new ones.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      assetGroupId: z.string().describe("Asset group resource name or ID (get from google_get_pmax_search_themes)"),
      campaignId: z.string().describe("Performance Max campaign ID"),
      themes: z.array(z.string()).describe("Search theme text values to remove"),
    },
    async ({ customerId, assetGroupId, campaignId, themes }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        // Only remove the search themes that were named (never audience signals or other themes).
        const query = `SELECT asset_group.id, campaign.id, asset_group_signal.resource_name, asset_group_signal.search_theme.text FROM asset_group_signal WHERE asset_group.id = ${assetGroupId} AND campaign.id = ${campaignId} LIMIT 200`;
        const signalData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const wanted = new Set(themes.map((x: string) => x.trim().toLowerCase()));
        const resourceNames = (signalData.results ?? [])
          .filter((r: any) => wanted.has(String(r.assetGroupSignal?.searchTheme?.text ?? "").trim().toLowerCase()))
          .map((r: any) => r.assetGroupSignal?.resourceName).filter(Boolean);
        if (resourceNames.length === 0) return { content: [{ type: "text" as const, text: JSON.stringify({ message: "None of these search themes are on this asset group.", themes_requested: themes }) }] };
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/assetGroupSignals:mutate`, "POST", {
          operations: resourceNames.map((rn: string) => ({ remove: rn }))
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ removed: data.results?.length ?? 0, message: `Removed ${data.results?.length ?? 0} search theme signals from asset group ${assetGroupId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_pmax_audience_signal",
    "Add an audience signal to a Performance Max campaign asset group. Audience signals help the AI focus on your ideal customers.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      assetGroupResourceName: z.string().describe("Asset group resource name e.g. customers/123/assetGroups/456"),
      audienceResourceName: z.string().optional().describe("Existing audience resource name — use google_search_audiences to find one"),
      useCustomerMatchList: z.boolean().optional().describe("Add all site visitors as a signal (uses user list)"),
      interestCategories: z.array(z.string()).optional().describe("Interest/affinity category names to target"),
    },
    async ({ customerId, assetGroupResourceName, audienceResourceName, useCustomerMatchList, interestCategories }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const operations = [];
        if (audienceResourceName) {
          operations.push({ create: { assetGroup: assetGroupResourceName, audience: { audience: audienceResourceName } } });
        }
        if (useCustomerMatchList) {
          const listQuery = `SELECT user_list.resource_name, user_list.name FROM user_list WHERE user_list.type = 'WEBSITE_VISITORS' LIMIT 1`;
          const listData = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query: listQuery }, loginCustomerId) as any;
          const listRN = listData.results?.[0]?.userList?.resourceName;
          if (listRN) {
            // PMax signals take an Audience resource; wrap the user list in one.
            const aud = await callGoogleApi(account.accessToken, `customers/${cleanId}/audiences:mutate`, "POST", {
              operations: [{ create: { name: `Signal ${listData.results?.[0]?.userList?.name ?? "list"} ${Date.now()}`, dimensions: [{ audienceSegments: { segments: [{ userList: { userList: listRN } }] } }] } }],
            }, loginCustomerId) as any;
            const audRN = aud.results?.[0]?.resourceName;
            if (audRN) operations.push({ create: { assetGroup: assetGroupResourceName, audience: { audience: audRN } } });
          }
        }
        if (!operations.length) return { content: [{ type: "text" as const, text: "Please provide at least one of: audienceResourceName, useCustomerMatchList=true, or interestCategories." }], isError: true };
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/assetGroupSignals:mutate`, "POST", { operations }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ added_signals: data.results?.length ?? 0, message: `Added ${data.results?.length ?? 0} audience signal(s) to PMax asset group.`, results: data.results }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_search_user_lists",
    "Find Google Ads remarketing / Customer Match / Combined Audience user lists by name. Returns resource names you can attach with google_attach_audience.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      query: z.string().optional().describe("Substring to match against user_list.name (case-insensitive). Omit to list all."),
      limit: z.number().min(1).max(200).default(50),
    },
    async ({ customerId, query, limit }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const where = query ? `WHERE user_list.name LIKE '%${query.replace(/'/g, "''")}%'` : "";
        const gaql = `SELECT user_list.resource_name, user_list.id, user_list.name, user_list.type, user_list.size_for_display, user_list.size_for_search, user_list.membership_status FROM user_list ${where} ORDER BY user_list.name LIMIT ${limit}`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: gaql }, loginCustomerId) as any[];
        const lists = (data[0]?.results ?? []).map((r: any) => ({
          resourceName: r.userList?.resourceName,
          id: r.userList?.id,
          name: r.userList?.name,
          type: r.userList?.type,
          sizeForDisplay: r.userList?.sizeForDisplay,
          sizeForSearch: r.userList?.sizeForSearch,
          status: r.userList?.membershipStatus,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ count: lists.length, user_lists: lists }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_attach_audience",
    "Attach a remarketing user list, Customer Match list, combined audience, or in-market segment to a Search / Display / Demand Gen / Video campaign or ad group. Use mode='observation' for Search bidding-only, 'targeting' to restrict reach, or 'exclusion' to keep converters out.",
    {
      customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default."),
      level: z.enum(["campaign", "ad_group"]).describe("Where to attach: 'campaign' (one rule for all ad groups) or 'ad_group' (per ad group)"),
      campaignId: z.string().optional().describe("Required if level='campaign'. Numeric ID or full resource name."),
      adGroupId: z.string().optional().describe("Required if level='ad_group'. Numeric ID or full resource name."),
      audienceResourceName: z.string().optional().describe("Resource name of an `audience` (e.g. customers/X/audiences/Y) — combined audiences."),
      userListResourceName: z.string().optional().describe("Resource name of a `user_list` (e.g. customers/X/userLists/Y) — remarketing or Customer Match. Find via google_search_user_lists."),
      userInterestId: z.string().optional().describe("Numeric `user_interest` ID for an in-market / affinity segment. Find via google_search_audiences."),
      mode: z.enum(["targeting", "observation", "exclusion"]).default("observation").describe("How the audience is used. For Search 'observation' is the recommended bidding-signal mode; 'exclusion' negates."),
    },
    async ({ customerId, level, campaignId, adGroupId, audienceResourceName, userListResourceName, userInterestId, mode }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const provided = [audienceResourceName, userListResourceName, userInterestId].filter(Boolean).length;
        if (provided !== 1) return { content: [{ type: "text" as const, text: "Provide exactly one of: audienceResourceName, userListResourceName, userInterestId." }], isError: true };
        if (level === "campaign" && !campaignId) return { content: [{ type: "text" as const, text: "campaignId is required when level='campaign'." }], isError: true };
        if (level === "ad_group" && !adGroupId) return { content: [{ type: "text" as const, text: "adGroupId is required when level='ad_group'." }], isError: true };

        const criterion: Record<string, any> = { negative: mode === "exclusion" };
        if (audienceResourceName) criterion.audience = { audience: audienceResourceName };
        else if (userListResourceName) criterion.userList = { userList: userListResourceName };
        else if (userInterestId) criterion.userInterest = { userInterestCategory: `userInterests/${userInterestId.replace(/^userInterests\//, "")}` };

        let endpoint: string;
        if (level === "campaign") {
          const cId = campaignId!.startsWith("customers/") ? campaignId! : `customers/${cleanId}/campaigns/${campaignId}`;
          criterion.campaign = cId;
          endpoint = `customers/${cleanId}/campaignCriteria:mutate`;
        } else {
          const agId = adGroupId!.startsWith("customers/") ? adGroupId! : `customers/${cleanId}/adGroups/${adGroupId}`;
          criterion.adGroup = agId;
          endpoint = `customers/${cleanId}/adGroupCriteria:mutate`;
        }
        const data = await callGoogleApi(account.accessToken, endpoint, "POST", { operations: [{ create: criterion }] }, loginCustomerId) as any;
        const created = data.results?.[0]?.resourceName;

        let modeNote = "";
        if (level === "ad_group" && mode !== "exclusion") {
          const agRn = (criterion.adGroup as string);
          const bidOnly = mode === "observation";
          try {
            await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
              operations: [{
                update: { resourceName: agRn, targetingSetting: { targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly }] } },
                updateMask: "targeting_setting.target_restrictions",
              }],
            }, loginCustomerId);
            modeNote = ` Ad group AUDIENCE targeting set to ${bidOnly ? "OBSERVATION (bid_only=true)" : "TARGETING (bid_only=false)"}.`;
          } catch (modeErr: any) {
            modeNote = ` (Note: criterion attached, but failed to update ad-group targeting mode: ${modeErr?.message ?? modeErr})`;
          }
        }

        return { content: [{ type: "text" as const, text: JSON.stringify({ attached: true, criterion_resource_name: created, level, mode, message: `Audience ${mode === "exclusion" ? "excluded from" : "attached to"} ${level} as ${mode}.${modeNote}` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_set_ad_group_audience_mode",
    "Switch an ad group's AUDIENCE dimension between observation (bid-only) and targeting (restrict reach). Use after attaching audiences if you need to flip the mode without re-attaching.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group numeric ID or full resource name"),
      mode: z.enum(["targeting", "observation"]).describe("'observation' = bid signals only (no reach restriction). 'targeting' = restrict to listed audiences."),
    },
    async ({ customerId, adGroupId, mode }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agRn = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const bidOnly = mode === "observation";
        await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
          operations: [{
            update: { resourceName: agRn, targetingSetting: { targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly }] } },
            updateMask: "targeting_setting.target_restrictions",
          }],
        }, loginCustomerId);
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, ad_group: agRn, mode, bid_only: bidOnly, message: `Ad group AUDIENCE dimension set to ${mode.toUpperCase()}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_campaign_audiences",
    "List all audience criteria currently attached to a campaign or ad group (user lists, combined audiences, in-market, affinity), with mode (positive/negative).",
    {
      customerId: z.string().optional(),
      campaignId: z.string().optional().describe("Campaign numeric ID — lists campaign-level audiences."),
      adGroupId: z.string().optional().describe("Ad group numeric ID — lists ad-group-level audiences (use either campaignId or adGroupId)."),
    },
    async ({ customerId, campaignId, adGroupId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        if (!campaignId && !adGroupId) return { content: [{ type: "text" as const, text: "Provide either campaignId or adGroupId." }], isError: true };
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        let gaql: string;
        if (campaignId) {
          gaql = `SELECT campaign_criterion.resource_name, campaign_criterion.type, campaign_criterion.negative, campaign_criterion.user_list.user_list, campaign_criterion.display_name, campaign_criterion.user_interest.user_interest_category FROM campaign_criterion WHERE campaign.id = ${campaignId} AND campaign_criterion.type IN ('USER_LIST','AUDIENCE','USER_INTEREST') LIMIT 200`;
        } else {
          gaql = `SELECT ad_group_criterion.resource_name, ad_group_criterion.type, ad_group_criterion.negative, ad_group_criterion.user_list.user_list, ad_group_criterion.display_name, ad_group_criterion.user_interest.user_interest_category, ad_group.targeting_setting.target_restrictions FROM ad_group_criterion WHERE ad_group.id = ${adGroupId} AND ad_group_criterion.type IN ('USER_LIST','AUDIENCE','USER_INTEREST') LIMIT 200`;
        }
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query: gaql }, loginCustomerId) as any[];
        const rows = data[0]?.results ?? [];
        const audiences = rows.map((r: any) => {
          const c = r.campaignCriterion ?? r.adGroupCriterion ?? {};
          return {
            resourceName: c.resourceName,
            type: c.type,
            mode: c.negative ? "exclusion" : "positive",
            userList: c.userList?.userList,
            name: c.displayName,
            userInterest: c.userInterest?.userInterestCategory,
          };
        });
        const targetingMode = rows[0]?.adGroup?.targetingSetting?.targetRestrictions?.find((t: any) => t.targetingDimension === "AUDIENCE");
        return { content: [{ type: "text" as const, text: JSON.stringify({ count: audiences.length, audiences, ad_group_audience_mode: targetingMode ? (targetingMode.bidOnly ? "OBSERVATION" : "TARGETING") : undefined }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_account_info",
    "Get account-level information including currency, timezone, optimization score, and manager account hierarchy for the active Google Ads account.",
    { customerId: z.string().optional().describe("Google Ads customer ID (10 digits). Required: ask the user which account; there is no default.") },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.optimization_score, customer.status, customer.manager FROM customer LIMIT 1`
        }, loginCustomerId) as any;
        const c = data.results?.[0]?.customer ?? {};
        return { content: [{ type: "text" as const, text: JSON.stringify({ id: c.id, name: c.descriptiveName, currency: c.currencyCode, timezone: c.timeZone, optimization_score: c.optimizationScore, status: c.status, is_manager: c.manager }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_pause_ad_group",
    "Pause a specific ad group in Google Ads to stop its ads from serving without affecting the campaign.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID that contains the ad group"),
      adGroupId: z.string().describe("Ad group ID to pause"),
    },
    async ({ customerId, adGroupId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/adGroups/${adGroupId}`, status: "PAUSED" }, updateMask: "status" }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, ad_group_id: adGroupId, result: data.results?.[0] }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_enable_ad_group",
    "Enable (unpause) a paused ad group in Google Ads so its ads resume serving.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID that contains the ad group"),
      adGroupId: z.string().describe("Ad group ID to enable"),
    },
    async ({ customerId, adGroupId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/adGroups/${adGroupId}`, status: "ENABLED" }, updateMask: "status" }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, ad_group_id: adGroupId, result: data.results?.[0] }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_pause_ad",
    "Pause a specific ad in Google Ads. The ad group and campaign continue running — only this ad stops serving.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group containing the ad"),
      adId: z.string().describe("Ad ID to pause"),
    },
    async ({ customerId, adGroupId, adId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/adGroupAds/${adGroupId}~${adId}`, status: "PAUSED" }, updateMask: "status" }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, ad_id: adId, result: data.results?.[0] }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_enable_ad",
    "Enable (unpause) a paused ad in Google Ads so it resumes serving within its ad group.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group containing the ad"),
      adId: z.string().describe("Ad ID to enable"),
    },
    async ({ customerId, adGroupId, adId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{ update: { resourceName: `customers/${cleanId}/adGroupAds/${adGroupId}~${adId}`, status: "ENABLED" }, updateMask: "status" }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, ad_id: adId, result: data.results?.[0] }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_update_rsa",
    "Update headlines and descriptions on an existing Responsive Search Ad (RSA). Useful for refreshing ad copy without creating a new ad.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group containing the RSA"),
      adId: z.string().describe("Ad ID of the RSA to update"),
      headlines: z.array(z.string().max(30)).min(3).max(15).optional().describe("New set of headlines (3–15, max 30 chars each)"),
      descriptions: z.array(z.string().max(90)).min(2).max(4).optional().describe("New set of descriptions (2–4, max 90 chars each)"),
      finalUrls: z.array(z.string()).optional().describe("New final URLs"),
    },
    async ({ customerId, adGroupId, adId, headlines, descriptions, finalUrls }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const updateFields: any = { resourceName: `customers/${cleanId}/adGroupAds/${adGroupId}~${adId}` };
        const mask: string[] = [];
        if (headlines) { updateFields.ad = { ...updateFields.ad, responsiveSearchAd: { headlines: headlines.map(t => ({ text: t })) } }; mask.push("ad.responsive_search_ad.headlines"); }
        if (descriptions) { updateFields.ad = { ...updateFields.ad, responsiveSearchAd: { ...updateFields.ad?.responsiveSearchAd, descriptions: descriptions.map(t => ({ text: t })) } }; mask.push("ad.responsive_search_ad.descriptions"); }
        if (finalUrls) { updateFields.ad = { ...updateFields.ad, finalUrls }; mask.push("ad.final_urls"); }
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{ update: updateFields, updateMask: mask.join(",") }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, ad_id: adId, fields_updated: mask, result: data.results?.[0] }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_smart_display_campaign",
    "Create a Smart Display campaign in Google Ads. Smart Display uses automated bidding, automated targeting, and automated ad creation. You provide assets (headlines, descriptions, images, logos) and Google optimizes delivery.",
    {
      customerId: z.string().optional(),
      campaignName: z.string().describe("Name of the Smart Display campaign"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros (e.g. 10000000 = $10/day)"),
      targetCpaMicros: z.number().optional().describe("Target CPA in micros. Omit for Maximize Conversions"),
      targetRoas: z.number().optional().describe("Target ROAS (e.g. 400 = 400%). Alternative to targetCpaMicros"),
      geoTargets: z.array(z.string()).optional().describe("Location names to target (e.g. ['United States', 'Canada'])"),
      finalUrl: z.string().describe("Landing page URL for the ads"),
    },
    async ({ customerId, campaignName, dailyBudgetMicros, targetCpaMicros, targetRoas, geoTargets, finalUrl }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: `${campaignName} Budget`, amountMicros: dailyBudgetMicros, deliveryMethod: "STANDARD", explicitlyShared: false } }]
        }, loginCustomerId) as any;
        const budgetRN = budgetData.results?.[0]?.resourceName;
        const biddingStrategy: any = targetCpaMicros ? { targetCpa: { targetCpaMicros } } : targetRoas ? { targetRoas: { targetRoas: targetRoas / 100 } } : { maximizeConversions: {} };
        const campData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ create: { name: campaignName, status: "PAUSED", campaignBudget: budgetRN, advertisingChannelType: "DISPLAY", advertisingChannelSubType: "DISPLAY_SMART_CAMPAIGN", containsEuPoliticalAdvertising: 3, ...biddingStrategy } }]
        }, loginCustomerId) as any;
        const campRN = campData.results?.[0]?.resourceName;
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_resource_name: campRN, campaign_name: campaignName, type: "SMART_DISPLAY", status: "PAUSED", daily_budget_micros: dailyBudgetMicros, bidding: targetCpaMicros ? `Target CPA: $${(targetCpaMicros / 1000000).toFixed(2)}` : targetRoas ? `Target ROAS: ${targetRoas}%` : "Maximize Conversions", message: `Smart Display campaign "${campaignName}" created in PAUSED state. Add headlines, descriptions, images and logos as responsive display ads, then enable when ready.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_asset_groups",
    "List all Performance Max asset groups for a campaign. Asset groups contain the creative assets (headlines, descriptions, images, videos) that Google uses to assemble ads.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Performance Max campaign ID"),
    },
    async ({ customerId, campaignId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT asset_group.id, asset_group.resource_name, asset_group.name, asset_group.status, asset_group.ad_strength, campaign.id FROM asset_group WHERE campaign.id = ${campaignId}`
        }, loginCustomerId) as any;
        const groups = (data.results ?? []).map((r: any) => ({
          id: r.assetGroup?.id,
          resource_name: r.assetGroup?.resourceName,
          name: r.assetGroup?.name,
          status: r.assetGroup?.status,
          ad_strength: r.assetGroup?.adStrength,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, total_asset_groups: groups.length, asset_groups: groups }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_asset_group",
    "Create a new asset group in a Performance Max campaign with headlines, descriptions, and a final URL. Asset groups are the creative containers for PMax campaigns.",
    {
      customerId: z.string().optional(),
      campaignResourceName: z.string().describe("Full campaign resource name (e.g. customers/123/campaigns/456)"),
      assetGroupName: z.string().describe("Name for this asset group"),
      headlines: z.array(z.string().max(30)).min(3).max(5).describe("3–5 headlines (max 30 chars each)"),
      longHeadlines: z.array(z.string().max(90)).min(1).max(5).describe("1–5 long headlines (max 90 chars)"),
      descriptions: z.array(z.string().max(90)).min(2).max(5).describe("2–5 descriptions (max 90 chars each)"),
      businessName: z.string().max(25).describe("Business name shown in the ad"),
      finalUrl: z.string().describe("Landing page URL"),
    },
    async ({ customerId, campaignResourceName, assetGroupName, headlines, longHeadlines, descriptions, businessName, finalUrl }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const assetOps = [
          ...headlines.map((t: string) => ({ create: { textAsset: { text: t }, type: "HEADLINE" } })),
          ...longHeadlines.map((t: string) => ({ create: { textAsset: { text: t }, type: "LONG_HEADLINE" } })),
          ...descriptions.map((t: string) => ({ create: { textAsset: { text: t }, type: "DESCRIPTION" } })),
          { create: { textAsset: { text: businessName }, type: "BUSINESS_NAME" } },
        ];
        const assetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: assetOps }, loginCustomerId) as any;
        const assetRNs = (assetData.results ?? []).map((r: any) => r.resourceName);
        const agData = await callGoogleApi(account.accessToken, `customers/${cleanId}/assetGroups:mutate`, "POST", {
          operations: [{ create: { name: assetGroupName, campaign: campaignResourceName, finalUrls: [finalUrl], status: "ENABLED" } }]
        }, loginCustomerId) as any;
        const agRN = agData.results?.[0]?.resourceName;
        return { content: [{ type: "text" as const, text: JSON.stringify({ asset_group_resource_name: agRN, asset_group_name: assetGroupName, assets_created: assetRNs.length, message: `Asset group "${assetGroupName}" created with ${headlines.length} headlines, ${descriptions.length} descriptions. Add images/videos with google_upload_asset to improve Ad Strength.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_tracking_health",
    "Read-only conversion tracking health for an account: enabled conversion actions and conversions/cost in the last 30 days. Used before choosing conversion-based bidding or Performance Max.",
    { customerId: z.string().optional() },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const [actions, perf] = await Promise.all([
          callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
            query: `SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.category, conversion_action.include_in_conversions_metric FROM conversion_action WHERE conversion_action.status = 'ENABLED' LIMIT 200`,
          }, loginCustomerId) as Promise<any>,
          callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
            query: `SELECT metrics.conversions, metrics.cost_micros FROM customer WHERE segments.date DURING LAST_30_DAYS`,
          }, loginCustomerId) as Promise<any>,
        ]);
        const list = (actions.results ?? []).map((r: any) => ({
          id: r.conversionAction?.id, name: r.conversionAction?.name, category: r.conversionAction?.category,
          primary: r.conversionAction?.includeInConversionsMetric === true,
        }));
        const rows = perf.results ?? [];
        const conversions30d = rows.reduce((s: number, r: any) => s + Number(r.metrics?.conversions ?? 0), 0);
        const costMicros30d = rows.reduce((s: number, r: any) => s + Number(r.metrics?.costMicros ?? 0), 0);
        return { content: [{ type: "text" as const, text: JSON.stringify({
          customerId: cleanId, enabledActions: list.length, primaryActions: list.filter((a: any) => a.primary).length,
          conversions30d: Math.round(conversions30d * 100) / 100, cost30d: Math.round(costMicros30d / 1e4) / 100, actions: list.slice(0, 50),
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_image_assets",
    "Read-only list of image assets already in a Google Ads account (name, size, URL) so existing approved images and logos can be reused instead of re-uploading new ones.",
    { customerId: z.string().optional(), limit: z.number().int().min(1).max(500).optional() },
    async ({ customerId, limit }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT asset.id, asset.name, asset.image_asset.full_size.url, asset.image_asset.full_size.width_pixels, asset.image_asset.full_size.height_pixels FROM asset WHERE asset.type = 'IMAGE' ORDER BY asset.id DESC LIMIT ${limit ?? 200}`,
        }, loginCustomerId) as any;
        const images = (data.results ?? []).map((r: any) => ({
          id: r.asset?.id, name: r.asset?.name ?? "",
          url: r.asset?.imageAsset?.fullSize?.url, width: Number(r.asset?.imageAsset?.fullSize?.widthPixels ?? 0), height: Number(r.asset?.imageAsset?.fullSize?.heightPixels ?? 0),
        })).filter((i: any) => i.url);
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: images.length, images }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_conversions",
    "List all conversion actions in a Google Ads account — purchases, leads, phone calls, app installs, etc. Essential for verifying conversion tracking is set up correctly.",
    { customerId: z.string().optional() },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT conversion_action.id, conversion_action.name, conversion_action.type, conversion_action.status, conversion_action.category, conversion_action.value_settings.default_value, conversion_action.counting_type FROM conversion_action WHERE conversion_action.status != 'REMOVED' ORDER BY conversion_action.name LIMIT 50`
        }, loginCustomerId) as any;
        const conversions = (data.results ?? []).map((r: any) => ({
          id: r.conversionAction?.id,
          name: r.conversionAction?.name,
          type: r.conversionAction?.type,
          status: r.conversionAction?.status,
          category: r.conversionAction?.category,
          default_value: r.conversionAction?.valueSettings?.defaultValue,
          counting_type: r.conversionAction?.countingType,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: conversions.length, conversions }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_conversion_action",
    "Create a conversion action in Google Ads. teamLeadForm: true = the team's lead conversion (Submit lead form, event snippet, primary, value 1 in the account currency, count One, 90 / 3 / 1 day windows, data-driven), named after the project. Returns the event snippet for the thank-you page. Measures only; it spends nothing.",
    {
      customerId: z.string().optional(),
      name: z.string().min(1).max(100).describe("Conversion action name: for the team's lead conversion, the project's name (e.g. 'Bhumika Realty The Icon')"),
      teamLeadForm: z.boolean().optional().describe("Use the team's lead conversion settings (team doc 'conversion tag'); category and the rest are then ignored"),
      category: z.enum(["SUBMIT_LEAD_FORM", "CONTACT", "BOOK_APPOINTMENT", "REQUEST_QUOTE", "SIGNUP", "PURCHASE", "PAGE_VIEW", "DOWNLOAD", "PHONE_CALL_LEAD", "IMPORT", "LEAD"]).optional().describe("Conversion category (LEAD = Submit lead form)"),
      countingType: z.enum(["ONE_PER_CLICK", "MANY_PER_CLICK"]).default("ONE_PER_CLICK"),
      defaultValue: z.number().optional().describe("Default value per conversion, in the account currency"),
      viewThroughLookbackWindowDays: z.number().optional().default(1),
      clickThroughLookbackWindowDays: z.number().optional().default(30),
    },
    async ({ customerId, name, teamLeadForm, category, countingType, defaultValue, viewThroughLookbackWindowDays, clickThroughLookbackWindowDays }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        if (!teamLeadForm && !category) return { content: [{ type: "text" as const, text: "Say which conversion: teamLeadForm: true for the team's lead conversion, or a category." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const T = TEAM_LEAD_CONVERSION;
        const currency = (await accountCurrency(auth.userId, "google_ads", cleanId)) ?? undefined;
        const create = teamLeadForm ? {
          name, category: T.category, type: T.type, status: "ENABLED", primaryForGoal: T.primaryForGoal, countingType: T.countingType,
          valueSettings: { defaultValue: T.defaultValue, alwaysUseDefaultValue: T.alwaysUseDefaultValue, ...(currency ? { defaultCurrencyCode: currency } : {}) },
          clickThroughLookbackWindowDays: T.clickThroughLookbackWindowDays, viewThroughLookbackWindowDays: T.viewThroughLookbackWindowDays,
          attributionModelSettings: { attributionModel: T.attributionModel },
        } : {
          name, category: category === "LEAD" ? "SUBMIT_LEAD_FORM" : category, countingType, type: "WEBPAGE",
          valueSettings: defaultValue ? { defaultValue, alwaysUseDefaultValue: false, ...(currency ? { defaultCurrencyCode: currency } : {}) } : undefined,
          viewThroughLookbackWindowDays, clickThroughLookbackWindowDays,
        };
        const convData = await callGoogleApi(account.accessToken, `customers/${cleanId}/conversionActions:mutate`, "POST", { operations: [{ create }] }, loginCustomerId) as any;
        const rn: string | undefined = convData.results?.[0]?.resourceName;
        // The code for the thank-you page (event snippet) and the Google tag, as Google gives them.
        let snippets: any[] = [];
        if (rn) {
          const q = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
            query: `SELECT conversion_action.id, conversion_action.tag_snippets FROM conversion_action WHERE conversion_action.resource_name = '${rn}'`,
          }, loginCustomerId).catch(() => null) as any;
          snippets = q?.results?.[0]?.conversionAction?.tagSnippets ?? [];
        }
        const page = snippets.find((x) => x.type === "WEBPAGE" && x.pageFormat === "HTML") ?? snippets.find((x) => x.type === "WEBPAGE") ?? snippets[0];
        const sendTo = String(page?.eventSnippet ?? "").match(/send_to['"]?\s*:\s*['"](AW-[^'"]+)['"]/)?.[1];
        return { content: [{ type: "text" as const, text: JSON.stringify({
          resource_name: rn, conversion_id: rn?.split("/").pop(), name, team_settings: !!teamLeadForm, send_to: sendTo,
          event_snippet: page?.eventSnippet, google_tag: page?.globalSiteTag,
          message: `Conversion "${name}" created. Put the event snippet on the thank-you page (after the form is sent) and the Google tag on every page; then check again in Landing pages.`,
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_set_ad_schedule",
    "Set ad scheduling (dayparting) on a Google Ads campaign — control which hours and days your ads serve, and optionally apply bid multipliers for peak times.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID to set schedule on"),
      schedules: z.array(z.object({
        dayOfWeek: z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]),
        startHour: z.number().min(0).max(23).describe("Start hour (0–23, 24h format)"),
        endHour: z.number().min(1).max(24).describe("End hour (1–24, exclusive)"),
        bidModifier: z.number().min(0.1).max(10).optional().describe("Bid multiplier for this slot (e.g. 1.2 = +20%, 0.5 = -50%). Omit to keep base bid."),
      })).describe("Array of schedule slots"),
    },
    async ({ customerId, campaignId, schedules }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const operations = schedules.map((s) => ({
          create: {
            campaign: `customers/${cleanId}/campaigns/${campaignId}`,
            dayOfWeek: s.dayOfWeek,
            startHour: s.startHour, startMinute: "ZERO",
            endHour: s.endHour % 24, endMinute: "ZERO",
            ...(s.bidModifier ? { bidModifier: s.bidModifier } : {}),
          }
        }));
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, schedules_added: data.results?.length ?? 0, schedules, message: `Ad schedule set on campaign ${campaignId} with ${schedules.length} time slot(s).` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_geo_targets",
    "Search for Google Ads geo targets (countries, cities, regions, DMAs) by name, or exact PIN / postal codes (postalCodes + customerId: Google's own postal-code places, no radius). Use the returned criteria_id when setting location targeting.",
    {
      locationNames: z.array(z.string()).describe("Location names to search for (e.g. ['New York', 'California', 'United Kingdom'])"),
      locale: z.string().optional().default("en").describe("Locale for returned names (default: en)"),
      postalCodes: z.array(z.string().regex(/^\d{4,10}$/)).max(500).optional().describe("Exact PIN / postal codes: looked up as Google's own postal-code places (no radius). Needs customerId."),
      countryCode: z.string().length(2).optional().default("IN").describe("Country of the postal codes (default IN)"),
      customerId: z.string().optional().describe("Any Google Ads account the login can read (used only to look up postal codes)"),
    },
    async ({ locationNames, locale, postalCodes, countryCode, customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        if (postalCodes?.length) {
          // Exact postal-code places from Google's own list (geo_target_constant, type Postal Code), read only.
          const cleanId = (customerId ?? "").replace(/-/g, "");
          if (!cleanId) return { content: [{ type: "text" as const, text: "Postal codes need customerId (any account the login can read)." }], isError: true };
          const codes = [...new Set(postalCodes.map((c) => c.trim()))];
          const found = new Map<string, any>();
          for (let i = 0; i < codes.length; i += 100) {
            const batch = codes.slice(i, i + 100);
            const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
              query: `SELECT geo_target_constant.id, geo_target_constant.name, geo_target_constant.canonical_name, geo_target_constant.country_code, geo_target_constant.target_type FROM geo_target_constant WHERE geo_target_constant.target_type = 'Postal Code' AND geo_target_constant.status = 'ENABLED' AND geo_target_constant.country_code = '${countryCode.toUpperCase().replace(/[^A-Z]/g, "")}' AND geo_target_constant.name IN (${batch.map((c) => `'${c}'`).join(",")})`,
            }, resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId)) as any;
            for (const r of data.results ?? []) found.set(String(r.geoTargetConstant.name), r.geoTargetConstant);
          }
          const targets = codes.filter((c) => found.has(c)).map((c) => { const g = found.get(c); return { search_term: c, criteria_id: g.id, name: g.name, canonical_name: g.canonicalName, country_code: g.countryCode, target_type: g.targetType }; });
          return { content: [{ type: "text" as const, text: JSON.stringify({ searched: codes.length, found: targets.length, geo_targets: targets, not_in_google: codes.filter((c) => !found.has(c)) }) }] };
        }
        const data = await callGoogleApi(account.accessToken, `geoTargetConstants:suggest`, "POST", {
          locale, location_names: { names: locationNames }
        }, undefined) as any;
        const targets = (data.geoTargetConstantSuggestions ?? []).map((s: any) => ({
          search_term: s.searchTerm,
          criteria_id: s.geoTargetConstant?.id,
          name: s.geoTargetConstant?.name,
          canonical_name: s.geoTargetConstant?.canonicalName,
          country_code: s.geoTargetConstant?.countryCode,
          target_type: s.geoTargetConstant?.targetType,
          reach: s.geoTargetConstant?.reach,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ searched: locationNames.length, found: targets.length, geo_targets: targets }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_add_geo_exclusions",
    "Add negative location targeting (geo exclusions) to a Google Ads campaign to stop ads from showing in specific locations.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID"),
      criteriaIds: z.array(z.number()).describe("Geo criteria IDs to exclude — get these from google_list_geo_targets"),
    },
    async ({ customerId, campaignId, criteriaIds }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const operations = criteriaIds.map((id) => ({
          create: {
            campaign: `customers/${cleanId}/campaigns/${campaignId}`,
            negative: true,
            location: { geoTargetConstant: `geoTargetConstants/${id}` }
          }
        }));
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ excluded: data.results?.length ?? 0, criteria_ids: criteriaIds, message: `Added ${criteriaIds.length} geo exclusion(s) to campaign ${campaignId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_set_display_targeting",
    "Set the team's Display targeting on a Display campaign + ad group in one go: sites, YouTube channels and apps to show on, sites and app categories to exclude, language, no TV screens, minimum Android / iOS version, and people-in-the-place location. Each part is applied on its own and reported. Nothing is switched on.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Display campaign ID"),
      adGroupId: z.string().optional().describe("Display ad group ID (needed for sites / channels / apps to show on)"),
      placements: z.array(z.string()).optional().describe("Websites to show on, e.g. www.moneycontrol.com"),
      youtubeChannels: z.array(z.string()).optional().describe("YouTube channel IDs (UC...)"),
      mobileApps: z.array(z.string()).optional().describe("Apps: '1-<id>' Apple App Store, '2-<package>' Google Play"),
      excludedPlacements: z.array(z.string()).optional().describe("Websites never to show on"),
      excludedAppCategories: z.array(z.string()).optional().describe("App categories to exclude, e.g. 'Google Play > Games > Casino'"),
      languages: z.array(z.string()).optional().describe("Language codes, e.g. ['en']"),
      excludeTv: z.boolean().optional().describe("Exclude TV screens (-100%)"),
      presenceOnly: z.boolean().optional().describe("Only people in or regularly in the targeted places"),
      minAndroidVersion: z.number().optional().describe("e.g. 14 = Android 14 and newer"),
      minIosVersion: z.number().optional().describe("e.g. 17 = iOS 17 and newer"),
    },
    async (a) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const cleanId = (a.customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
      if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
      const login = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
      const camp = `customers/${cleanId}/campaigns/${a.campaignId}`;
      const done: string[] = [];
      const failed: string[] = [];
      const run = async (label: string, fn: () => Promise<unknown>) => {
        try { await fn(); done.push(label); } catch (e: any) { failed.push(`${label}: ${String(e?.message ?? e).slice(0, 200)}`); }
      };
      const mutate = (svc: string, operations: unknown[]) => operations.length
        ? callGoogleApi(account.accessToken, `customers/${cleanId}/${svc}:mutate`, "POST", { operations }, login) : Promise.resolve(null);
      const gaql = async (query: string) => ((await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, login)) as any[])
        .flatMap((b: any) => b.results ?? []);
      const url = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (a.adGroupId) {
        const ag = `customers/${cleanId}/adGroups/${a.adGroupId}`;
        if (a.placements?.length) await run(`${a.placements.length} sites to show on`, () => mutate("adGroupCriteria", a.placements!.map((u) => ({ create: { adGroup: ag, placement: { url: url(u) } } }))));
        if (a.youtubeChannels?.length) await run(`${a.youtubeChannels.length} YouTube channels`, () => mutate("adGroupCriteria", a.youtubeChannels!.map((c) => ({ create: { adGroup: ag, youtubeChannel: { channelId: c } } }))));
        if (a.mobileApps?.length) await run(`${a.mobileApps.length} apps`, () => mutate("adGroupCriteria", a.mobileApps!.map((id) => ({ create: { adGroup: ag, mobileApplication: { appId: id } } }))));
        // Placements are meant as "only these": switch off optimized targeting so Google does not widen them.
        if (a.placements?.length || a.youtubeChannels?.length || a.mobileApps?.length)
          await run("Optimized targeting off (show only on the listed places)", () => mutate("adGroups", [{ update: { resourceName: ag, optimizedTargetingEnabled: false }, updateMask: "optimized_targeting_enabled" }]));
      }
      if (a.excludedPlacements?.length) await run(`${a.excludedPlacements.length} sites excluded`, () => mutate("campaignCriteria", a.excludedPlacements!.map((u) => ({ create: { campaign: camp, negative: true, placement: { url: url(u) } } }))));
      if (a.excludedAppCategories?.length) await run("App categories excluded", async () => {
        const all = await gaql("SELECT mobile_app_category_constant.resource_name, mobile_app_category_constant.name FROM mobile_app_category_constant");
        const want = a.excludedAppCategories!.map((c) => c.split(">").pop()!.trim().toLowerCase());
        const hits = all.map((r: any) => r.mobileAppCategoryConstant).filter((c: any) => want.includes(String(c?.name ?? "").toLowerCase()));
        if (!hits.length) throw new Error("no matching app categories found");
        await mutate("campaignCriteria", hits.map((c: any) => ({ create: { campaign: camp, negative: true, mobileAppCategory: { mobileAppCategoryConstant: c.resourceName } } })));
      });
      if (a.languages?.length) {
        const LANG: Record<string, number> = { en: 1000, hi: 1023, mr: 1034, ta: 1130, te: 1131, kn: 1086, ml: 1098, gu: 1072, bn: 1056, pa: 1110, ar: 1019 };
        const ids = a.languages.map((l) => LANG[l.toLowerCase()]).filter(Boolean);
        await run(`Language: ${a.languages.join(", ")}`, () => mutate("campaignCriteria", ids.map((id) => ({ create: { campaign: camp, language: { languageConstant: `languageConstants/${id}` } } }))));
      }
      if (a.excludeTv) await run("TV screens excluded", () =>
        mutate("campaignCriteria", [{ update: { resourceName: `${camp.replace("/campaigns/", "/campaignCriteria/")}~30004`, bidModifier: 0 }, updateMask: "bid_modifier" }])
          .catch(() => mutate("campaignCriteria", [{ create: { campaign: camp, device: { type: "CONNECTED_TV" }, bidModifier: 0 } }])));
      if (a.presenceOnly) await run("Location: people in or regularly in the places", () => mutate("campaigns", [{ update: { resourceName: camp, geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE", negativeGeoTargetType: "PRESENCE" } }, updateMask: "geo_target_type_setting.positive_geo_target_type,geo_target_type_setting.negative_geo_target_type" }]));
      for (const [os, v] of [["Android", a.minAndroidVersion], ["iOS", a.minIosVersion]] as const) {
        if (!v) continue;
        await run(`${os} ${v} and newer`, async () => {
          const rows = await gaql(`SELECT operating_system_version_constant.resource_name, operating_system_version_constant.name, operating_system_version_constant.os_major_version, operating_system_version_constant.os_minor_version, operating_system_version_constant.operator_type FROM operating_system_version_constant WHERE operating_system_version_constant.os_major_version = ${Number(v)}`);
          const hit = rows.map((r: any) => r.operatingSystemVersionConstant)
            .find((c: any) => String(c?.name ?? "").toLowerCase().includes(os.toLowerCase()) && c.operatorType === "GREATER_THAN_EQUALS_TO" && Number(c.osMinorVersion ?? 0) === 0);
          if (!hit) throw new Error(`no "${os} ${v} and up" option found`);
          await mutate("campaignCriteria", [{ create: { campaign: camp, operatingSystemVersion: { operatingSystemVersionConstant: hit.resourceName } } }]);
        });
      }
      return { content: [{ type: "text" as const, text: JSON.stringify({ done, failed, message: failed.length ? `${done.length} part(s) set, ${failed.length} need a manual check in Google Ads.` : `Display targeting set (${done.length} parts).` }) }], isError: done.length === 0 && failed.length > 0 };
    }
  );

  server.tool(
    "google_set_demographics_devices",
    "Set the team's age, gender and device targeting on a Performance Max or Demand Gen (YouTube) campaign: age range (e.g. 35 to 54) and genders without Unknown, only some devices (e.g. Computers + Mobile phones), operating systems (e.g. Android 17.0+, iOS 26.0+, MacOS) and phone models. Sets what Google's API allows for that campaign type and lists the rest to set by hand in Google Ads (Performance Max: operating systems and phone models; Demand Gen: age and gender go in the audience). Spends nothing; the campaign stays as it is (paused).",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Performance Max or Demand Gen campaign ID"),
      ageMin: z.coerce.number().int().min(18).max(65).optional().describe("Youngest age to show to: 18, 25, 35, 45, 55 or 65"),
      ageMax: z.coerce.number().int().min(24).max(99).optional().describe("Oldest age: 24, 34, 44, 54, 64 or 99 (65 and over)"),
      includeUnknownAge: z.boolean().optional(),
      genders: z.array(z.string()).max(2).optional().describe("Genders to show to: Female, Male"),
      includeUnknownGender: z.boolean().optional(),
      devices: z.array(z.string()).max(4).optional().describe("Devices to show on: Computers, Mobile phones, Tablets, TV screens (the others are excluded)"),
      operatingSystems: z.array(z.string()).max(20).optional().describe("e.g. 'Android 17.0+', 'iOS 26.0+', 'MacOS'"),
      deviceModels: z.array(z.string()).max(300).optional().describe("Phone models as Google Ads shows them, e.g. 'PIXEL 9', 'Galaxy S24 (SM-S921B)', 'iPhone 17 Pro'"),
    },
    async (a) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      const cleanId = (a.customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
      if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
      const login = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
      const cid = a.campaignId.replace(/\D/g, "");
      const camp = `customers/${cleanId}/campaigns/${cid}`;
      const gaql = async (query: string) => ((await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:searchStream`, "POST", { query }, login)) as any[]).flatMap((b: any) => b.results ?? []);
      const mutate = (operations: unknown[]) => callGoogleApi(account.accessToken, `customers/${cleanId}/campaignCriteria:mutate`, "POST", { operations }, login);
      const done: string[] = [], byHand: string[] = [], failed: string[] = [];
      const dup = (e: any) => /DUPLICATE|already exists|ALREADY_EXISTS/i.test(String(e?.message ?? e));
      try {
        const [c] = await gaql(`SELECT campaign.advertising_channel_type, campaign.name FROM campaign WHERE campaign.id = ${cid}`);
        const type = String(c?.campaign?.advertisingChannelType ?? "");
        if (!type) return { content: [{ type: "text" as const, text: `Campaign ${cid} not found in account ${cleanId}.` }], isError: true };
        const pmax = type === "PERFORMANCE_MAX", dg = type === "DEMAND_GEN";

        // Age + gender. Demand Gen: Google takes them only inside the ad group's audience (the audience step sets them).
        const AGES: [string, number, number][] = [["AGE_RANGE_18_24", 18, 24], ["AGE_RANGE_25_34", 25, 34], ["AGE_RANGE_35_44", 35, 44], ["AGE_RANGE_45_54", 45, 54], ["AGE_RANGE_55_64", 55, 64], ["AGE_RANGE_65_UP", 65, 99]];
        const GENDER: Record<string, string> = { female: "FEMALE", male: "MALE" };
        const wantG = (a.genders ?? []).map((g) => GENDER[g.trim().toLowerCase()]).filter(Boolean);
        if (a.ageMin || a.ageMax || wantG.length) {
          const min = a.ageMin ?? 18, max = a.ageMax ?? 99;
          const label = `Age ${min} to ${max >= 65 ? "65+" : max}${a.includeUnknownAge ? " + Unknown" : " (Unknown off)"}; ${wantG.length ? wantG.map((g) => g[0] + g.slice(1).toLowerCase()).join(" + ") : "all genders"}${a.includeUnknownGender ? " + Unknown" : " (Unknown off)"}`;
          if (dg) done.push(`${label}: goes in the ad group's audience (Demand Gen takes age and gender only there; the audience step sets it)`);
          else {
            const ages = AGES.filter(([, lo, hi]) => hi < min || lo > max).map(([t]) => t);
            if (!a.includeUnknownAge) ages.push("AGE_RANGE_UNDETERMINED");
            const genders = wantG.length ? ["FEMALE", "MALE"].filter((g) => !wantG.includes(g)) : [];
            if (!a.includeUnknownGender) genders.push("UNDETERMINED");
            const ops = [...ages.map((t) => ({ create: { campaign: camp, negative: true, ageRange: { type: t } } })), ...genders.map((t) => ({ create: { campaign: camp, negative: true, gender: { type: t } } }))];
            let ok = 0; const errs: string[] = [];
            for (const op of ops) { try { await mutate([op]); ok++; } catch (e) { if (dup(e)) ok++; else errs.push(String((e as any)?.message ?? e).slice(0, 160)); } }
            if (errs.length) failed.push(`${label}: ${errs[0]}`); else done.push(`${label} (${ok} exclusion${ok === 1 ? "" : "s"})`);
          }
        }

        // Devices: the ones not listed get -100% (Google keeps one criterion per device; it cannot be removed, only changed).
        const DEV: Record<string, [string, number, string]> = {
          computers: ["DESKTOP", 30000, "Computers"], computer: ["DESKTOP", 30000, "Computers"], desktop: ["DESKTOP", 30000, "Computers"],
          "mobile phones": ["MOBILE", 30001, "Mobile phones"], mobile: ["MOBILE", 30001, "Mobile phones"], phones: ["MOBILE", 30001, "Mobile phones"],
          tablets: ["TABLET", 30002, "Tablets"], tablet: ["TABLET", 30002, "Tablets"], "tv screens": ["CONNECTED_TV", 30004, "TV screens"], tv: ["CONNECTED_TV", 30004, "TV screens"],
        };
        if (a.devices?.length) {
          const want = new Set(a.devices.map((d) => DEV[d.trim().toLowerCase()]?.[0]).filter(Boolean));
          const off = Object.values(DEV).filter(([t], i, arr) => !want.has(t) && arr.findIndex((x) => x[0] === t) === i);
          const errs: string[] = [];
          for (const [t, id, name] of off) {
            try { await mutate([{ update: { resourceName: `${camp.replace("/campaigns/", "/campaignCriteria/")}~${id}`, bidModifier: 0 }, updateMask: "bid_modifier" }]); }
            catch { try { await mutate([{ create: { campaign: camp, device: { type: t }, bidModifier: 0 } }]); } catch (e) { errs.push(`${name}: ${String((e as any)?.message ?? e).slice(0, 120)}`); } }
          }
          const names = [...want].map((t) => Object.values(DEV).find((d) => d[0] === t)![2]);
          if (errs.length) failed.push(`Devices: ${errs.join("; ")}`); else done.push(`Devices: only ${names.join(" + ")} (${off.map((d) => d[2]).join(", ")} off)`);
        }

        // Operating systems and phone models: Demand Gen takes them on the campaign; Performance Max only in Google Ads itself.
        if (a.operatingSystems?.length) {
          if (pmax) byHand.push(`Operating systems (Settings → Devices → Operating systems): ${a.operatingSystems.join(", ")}`);
          else {
            const rows = (await gaql("SELECT operating_system_version_constant.resource_name, operating_system_version_constant.name, operating_system_version_constant.os_major_version, operating_system_version_constant.os_minor_version, operating_system_version_constant.operator_type FROM operating_system_version_constant"))
              .map((r: any) => r.operatingSystemVersionConstant);
            const ops: unknown[] = []; const miss: string[] = [];
            for (const want of a.operatingSystems) {
              const w = want.trim().toLowerCase();
              const m = w.match(/^(android|ios|i os|apple ios)\s*(\d+)(?:\.(\d+))?/);
              const hit = /mac/.test(w) ? rows.find((r: any) => /^macintosh$/i.test(r.name) || /^mac ?os/i.test(r.name))
                : m ? rows.find((r: any) => (m[1] === "android" ? /^android$/i.test(r.name) : /ios/i.test(r.name)) && Number(r.osMajorVersion) === Number(m[2]) && Number(r.osMinorVersion ?? 0) === Number(m[3] ?? 0) && r.operatorType === (/\+|and (up|newer)|current/.test(w) || !/=/.test(w) ? "GREATER_THAN_EQUALS_TO" : "EQUALS_TO"))
                : null;
              if (hit) ops.push({ create: { campaign: camp, operatingSystemVersion: { operatingSystemVersionConstant: hit.resourceName } } }); else miss.push(want);
            }
            let ok = 0; for (const op of ops) { try { await mutate([op]); ok++; } catch (e) { if (dup(e)) ok++; else failed.push(`Operating system: ${String((e as any)?.message ?? e).slice(0, 140)}`); } }
            if (ok) done.push(`Operating systems: ${a.operatingSystems.filter((o) => !miss.includes(o)).join(", ")}`);
            if (miss.length) byHand.push(`Operating systems Google's API does not list: ${miss.join(", ")}`);
          }
        }
        if (a.deviceModels?.length) {
          if (pmax) byHand.push(`Device models (Settings → Devices → Device models), ${a.deviceModels.length}: ${a.deviceModels.join(", ")}`);
          else {
            const all = (await gaql("SELECT mobile_device_constant.resource_name, mobile_device_constant.name FROM mobile_device_constant")).map((r: any) => r.mobileDeviceConstant);
            const key = (x: string) => x.toLowerCase().replace(/[^a-z0-9+]/g, "");
            const byKey = new Map<string, string[]>();
            for (const d of all) { const k = key(String(d.name ?? "")); byKey.set(k, [...(byKey.get(k) ?? []), d.resourceName]); }
            // "Galaxy S24 (SM-S921B)": Google lists Samsung phones by the model code in brackets ("sm-s921b", sometimes "sm s921b").
            const ids = new Set<string>(); const miss: string[] = [];
            for (const want of a.deviceModels) {
              const code = want.match(/\(([^)]+)\)/)?.[1];
              const hits = byKey.get(key(want)) ?? (code ? byKey.get(key(code)) : undefined);
              if (hits?.length) hits.forEach((h) => ids.add(h)); else miss.push(want);
            }
            let ok = 0;
            for (let i = 0; i < [...ids].length; i += 50) {
              const part = [...ids].slice(i, i + 50).map((rn) => ({ create: { campaign: camp, mobileDevice: { mobileDeviceConstant: rn } } }));
              try { await mutate(part); ok += part.length; } catch (e) {
                for (const op of part) { try { await mutate([op]); ok++; } catch (e2) { if (dup(e2)) ok++; else { failed.push(`Device model: ${String((e2 as any)?.message ?? e2).slice(0, 140)}`); break; } } }
              }
            }
            if (ok) done.push(`Device models: ${a.deviceModels.length - miss.length} of ${a.deviceModels.length} set (${ok} Google entries)`);
            if (miss.length) byHand.push(`Device models Google's API lists only by code (pick them by name in Google Ads → Settings → Devices → Device models): ${miss.join(", ")}`);
          }
        }
        const message = `${done.length} part(s) set${byHand.length ? `; ${byHand.length} to set by hand in Google Ads before switching the campaign on` : ""}${failed.length ? `; ${failed.length} failed (check in Google Ads)` : ""}.`;
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_type: type, done, to_do_by_hand: byHand, failed, message }) }], ...(failed.length && !done.length ? { isError: true } : {}) };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_auction_insights",
    "Get Google Ads auction insights — competitive data showing your impression share vs. competitors. Shows top-of-page rate, overlap rate, and position above rate for selected campaigns.",
    {
      customerId: z.string().optional(),
      campaignIds: z.array(z.string()).describe("Campaign IDs to get auction insights for"),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_30_DAYS", "LAST_90_DAYS", "LAST_MONTH"]).default("LAST_30_DAYS"),
    },
    async ({ customerId, campaignIds, dateRange }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        // GAQL has no OR / parentheses: use IN.
        const campaignFilter = `campaign.id IN (${campaignIds.map((id) => id.replace(/\D/g, "")).join(", ")})`;
        // v26: competitor rows come from campaign + segments.auction_insight_domain; Google grants these metrics
        // only to allowlisted developer tokens. Without access, fall back to the campaigns' own impression share.
        try {
          const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
            query: `SELECT campaign.id, segments.auction_insight_domain, metrics.auction_insight_search_impression_share, metrics.auction_insight_search_top_impression_percentage, metrics.auction_insight_search_absolute_top_impression_percentage, metrics.auction_insight_search_overlap_rate, metrics.auction_insight_search_position_above_rate, metrics.auction_insight_search_outranking_share FROM campaign WHERE ${campaignFilter} AND segments.date DURING ${dateRange}`
          }, loginCustomerId) as any;
          const competitors = (data.results ?? []).map((r: any) => ({
            domain: r.segments?.auctionInsightDomain ?? "You",
            impression_share: r.metrics?.auctionInsightSearchImpressionShare,
            top_impression_rate: r.metrics?.auctionInsightSearchTopImpressionPercentage,
            absolute_top_impression_rate: r.metrics?.auctionInsightSearchAbsoluteTopImpressionPercentage,
            overlap_rate: r.metrics?.auctionInsightSearchOverlapRate,
            position_above_rate: r.metrics?.auctionInsightSearchPositionAboveRate,
            outranking_share: r.metrics?.auctionInsightSearchOutrankingShare,
          }));
          return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: dateRange, campaign_ids: campaignIds, competitors }) }] };
        } catch (e: any) {
          if (!/METRIC_ACCESS_DENIED|auction_insight/i.test(String(e?.message))) throw e;
          const own = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
            query: `SELECT campaign.id, campaign.name, metrics.search_impression_share, metrics.search_top_impression_share, metrics.search_absolute_top_impression_share, metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share FROM campaign WHERE ${campaignFilter} AND segments.date DURING ${dateRange}`
          }, loginCustomerId) as any;
          return { content: [{ type: "text" as const, text: JSON.stringify({
            date_range: dateRange, campaign_ids: campaignIds,
            note: "Competitor (auction insights) data is only available to Google-allowlisted API developers; this app's developer token does not have it. Showing your own impression share instead. Competitor domains are visible in Google Ads → Insights → Auction insights.",
            own_impression_share: (own.results ?? []).map((r: any) => ({
              campaign: r.campaign?.name, impression_share: r.metrics?.searchImpressionShare, top_impression_share: r.metrics?.searchTopImpressionShare,
              absolute_top_impression_share: r.metrics?.searchAbsoluteTopImpressionShare, lost_to_budget: r.metrics?.searchBudgetLostImpressionShare, lost_to_rank: r.metrics?.searchRankLostImpressionShare,
            })),
          }) }] };
        }
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_landing_page_performance",
    "Analyze landing page performance in Google Ads — shows which URLs drive the most conversions, have the best mobile speed scores, and are causing high bounce rates or low quality scores.",
    {
      customerId: z.string().optional(),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "LAST_90_DAYS"]).default("LAST_30_DAYS"),
      minClicks: z.number().optional().default(10).describe("Only show landing pages with at least this many clicks"),
    },
    async ({ customerId, dateRange, minClicks }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT landing_page_view.unexpanded_final_url, metrics.clicks, metrics.impressions, metrics.conversions, metrics.average_cost, metrics.mobile_friendly_clicks_percentage FROM landing_page_view WHERE segments.date DURING ${dateRange} ORDER BY metrics.clicks DESC LIMIT 50`
        }, loginCustomerId) as any;
        const pages = (data.results ?? []).filter((r: any) => (r.metrics?.clicks ?? 0) >= minClicks).map((r: any) => ({
          url: r.landingPageView?.unexpandedFinalUrl,
          clicks: r.metrics?.clicks,
          impressions: r.metrics?.impressions,
          conversions: r.metrics?.conversions,
          mobile_friendly_pct: r.metrics?.mobileFriendlyClicksPercentage,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: dateRange, total_pages: pages.length, landing_pages: pages }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_change_history",
    "Retrieve the change history log for a Google Ads account — shows who changed what and when. Useful for auditing unexpected performance changes.",
    {
      customerId: z.string().optional(),
      startDate: z.string().describe("Start date in YYYY-MM-DD format"),
      endDate: z.string().describe("End date in YYYY-MM-DD format"),
      resourceTypes: z.array(z.enum(["CAMPAIGN", "AD_GROUP", "AD", "KEYWORD", "BID", "BUDGET"])).optional().describe("Filter by resource type"),
    },
    async ({ customerId, startDate, endDate, resourceTypes }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const typeFilter = resourceTypes?.length ? ` AND change_event.change_resource_type IN (${resourceTypes.join(",")})` : "";
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT change_event.change_date_time, change_event.change_resource_name, change_event.change_resource_type, change_event.changed_fields, change_event.user_email FROM change_event WHERE change_event.change_date_time >= '${startDate}' AND change_event.change_date_time <= '${endDate}'${typeFilter} ORDER BY change_event.change_date_time DESC LIMIT 100`
        }, loginCustomerId) as any;
        const events = (data.results ?? []).map((r: any) => ({
          datetime: r.changeEvent?.changeDateTime,
          resource: r.changeEvent?.changeResourceName,
          resource_type: r.changeEvent?.changeResourceType,
          changed_fields: r.changeEvent?.changedFields,
          user: r.changeEvent?.userEmail,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: `${startDate} to ${endDate}`, total_changes: events.length, changes: events }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_labels",
    "List all labels in a Google Ads account. Labels help organize and filter campaigns, ad groups, ads, and keywords.",
    { customerId: z.string().optional() },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT label.id, label.resource_name, label.name, label.status FROM label WHERE label.status = 'ENABLED' ORDER BY label.name`
        }, loginCustomerId) as any;
        const labels = (data.results ?? []).map((r: any) => ({ id: r.label?.id, resource_name: r.label?.resourceName, name: r.label?.name }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: labels.length, labels }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_label",
    "Create a new label in Google Ads to tag and organize campaigns, ad groups, ads, and keywords for easier filtering and reporting.",
    {
      customerId: z.string().optional(),
      name: z.string().describe("Label name (e.g. 'High Priority', 'Brand', 'Seasonal', 'Q4 2025')"),
      description: z.string().optional().describe("Optional description for the label"),
    },
    async ({ customerId, name, description }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/labels:mutate`, "POST", {
          operations: [{ create: { name, status: "ENABLED", ...(description ? { description } : {}) } }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ resource_name: data.results?.[0]?.resourceName, name, message: `Label "${name}" created. Use google_apply_labels to attach it to campaigns, ad groups, or keywords.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_apply_labels",
    "Apply one or more labels to campaigns, ad groups, or keywords in Google Ads for organization and filtering.",
    {
      customerId: z.string().optional(),
      labelResourceNames: z.array(z.string()).describe("Label resource names (e.g. customers/123/labels/456)"),
      entityType: z.enum(["CAMPAIGN", "AD_GROUP", "KEYWORD"]).describe("Type of entity to label"),
      entityIds: z.array(z.string()).describe("IDs of campaigns, ad groups, or keyword criteria to label"),
    },
    async ({ customerId, labelResourceNames, entityType, entityIds }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const endpointMap: Record<string, string> = { CAMPAIGN: "campaignLabels", AD_GROUP: "adGroupLabels", KEYWORD: "adGroupCriterionLabels" };
        const entityKey = entityType === "CAMPAIGN" ? "campaign" : entityType === "AD_GROUP" ? "adGroup" : "adGroupCriterion";
        const operations: any[] = [];
        for (const entityId of entityIds) {
          for (const labelRN of labelResourceNames) {
            operations.push({ create: { [entityKey]: `customers/${cleanId}/${entityType === "CAMPAIGN" ? "campaigns" : entityType === "AD_GROUP" ? "adGroups" : "adGroupCriteria"}/${entityId}`, label: labelRN } });
          }
        }
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/${endpointMap[entityType]}:mutate`, "POST", { operations }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ applied: data.results?.length ?? 0, entity_type: entityType, entities: entityIds, labels: labelResourceNames }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_recommendations",
    "Get Google Ads optimization recommendations with estimated impact — keyword suggestions, bid adjustments, campaign budget recommendations, add responsive search ads, etc.",
    {
      customerId: z.string().optional(),
      types: z.array(z.enum(["KEYWORD", "BID", "BUDGET", "RESPONSIVE_SEARCH_AD", "SITELINK_EXTENSION", "CALLOUT_EXTENSION", "TARGET_CPA_OPT_IN", "MAXIMIZE_CONVERSIONS_OPT_IN"])).optional().describe("Filter by recommendation types"),
    },
    async ({ customerId, types }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const typeFilter = types?.length ? ` AND recommendation.type IN (${types.join(",")})` : "";
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT recommendation.resource_name, recommendation.type, recommendation.impact, recommendation.campaign, recommendation.ad_group FROM recommendation WHERE recommendation.dismissed = FALSE${typeFilter} LIMIT 50`
        }, loginCustomerId) as any;
        const recs = (data.results ?? []).map((r: any) => ({
          resource_name: r.recommendation?.resourceName,
          type: r.recommendation?.type,
          impact: r.recommendation?.impact,
          campaign: r.recommendation?.campaign,
          ad_group: r.recommendation?.adGroup,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: recs.length, recommendations: recs }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_apply_recommendation",
    "Apply a Google Ads optimization recommendation. Use google_get_recommendations first to get recommendation resource names, then apply the ones you approve.",
    {
      customerId: z.string().optional(),
      recommendationResourceNames: z.array(z.string()).describe("Recommendation resource names to apply (from google_get_recommendations)"),
    },
    async ({ customerId, recommendationResourceNames }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const operations = recommendationResourceNames.map((rn) => ({ resourceName: rn, applyParameters: {} }));
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/recommendations:apply`, "POST", { operations }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ applied: data.results?.length ?? 0, recommendations: recommendationResourceNames, message: `Applied ${data.results?.length ?? 0} recommendation(s).` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_audience_performance",
    "Get audience-level performance breakdown for a campaign — shows how different audience segments (remarketing lists, in-market, affinity) are performing with clicks, conversions, and ROAS.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID"),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "LAST_90_DAYS"]).default("LAST_30_DAYS"),
    },
    async ({ customerId, campaignId, dateRange }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT campaign.id, campaign_audience_view.resource_name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign_audience_view WHERE campaign.id = ${campaignId} AND segments.date DURING ${dateRange} ORDER BY metrics.cost_micros DESC LIMIT 50`
        }, loginCustomerId) as any;
        // Metrics can't be selected with user_list fields (v26), so look up criterion names separately.
        const names = new Map<string, { name?: string; type?: string }>();
        try {
          const crit = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
            query: `SELECT campaign.id, campaign_criterion.criterion_id, campaign_criterion.display_name, campaign_criterion.type FROM campaign_criterion WHERE campaign.id = ${campaignId} AND campaign_criterion.type IN ('USER_LIST','AUDIENCE','USER_INTEREST')`,
          }, loginCustomerId) as any;
          for (const c of crit.results ?? []) names.set(String(c.campaignCriterion?.criterionId), { name: c.campaignCriterion?.displayName, type: c.campaignCriterion?.type });
        } catch { /* names are optional */ }
        const critOf = (r: any) => names.get(String(r.campaignAudienceView?.resourceName ?? "").split("~").pop() ?? "");
        const audiences = (data.results ?? []).map((r: any) => ({
          name: critOf(r)?.name ?? r.campaignAudienceView?.resourceName,
          type: critOf(r)?.type,
          impressions: r.metrics?.impressions,
          clicks: r.metrics?.clicks,
          cost: r.metrics?.costMicros ? (r.metrics.costMicros / 1_000_000).toFixed(2) : "0",
          conversions: r.metrics?.conversions,
          roas: r.metrics?.conversionsValue && r.metrics?.costMicros > 0 ? (r.metrics.conversionsValue / (r.metrics.costMicros / 1_000_000)).toFixed(2) : null,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, date_range: dateRange, audiences }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_shopping_campaign",
    "Create a Google Shopping campaign for ecommerce product listings. Requires a linked Google Merchant Center account.",
    {
      customerId: z.string().optional(),
      campaignName: z.string().describe("Shopping campaign name"),
      merchantCenterId: z.string().describe("Google Merchant Center ID (get from your Merchant Center account)"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros (e.g. 20000000 = $20/day)"),
      countryOfSale: z.string().default("US").describe("Country code where products are sold (e.g. US, GB, DE)"),
      bidStrategy: z.enum(["TARGET_ROAS", "MAXIMIZE_CONVERSION_VALUE", "MANUAL_CPC"]).default("MAXIMIZE_CONVERSION_VALUE"),
      targetRoasMicros: z.number().optional().describe("Target ROAS in micros if using TARGET_ROAS strategy (e.g. 400% = 4000000)"),
      campaignPriority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM").describe("Shopping campaign priority (useful for multi-campaign setups)"),
    },
    async ({ customerId, campaignName, merchantCenterId, dailyBudgetMicros, countryOfSale, bidStrategy, targetRoasMicros, campaignPriority }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const budgetData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: `${campaignName} Budget`, amountMicros: dailyBudgetMicros, deliveryMethod: "STANDARD", explicitlyShared: false } }]
        }, loginCustomerId) as any;
        const budgetRN = budgetData.results?.[0]?.resourceName;
        const biddingConfig: any = bidStrategy === "TARGET_ROAS" ? { targetRoas: { targetRoas: (targetRoasMicros ?? 4000000) / 1_000_000 } } : bidStrategy === "MAXIMIZE_CONVERSION_VALUE" ? { maximizeConversionValue: {} } : { manualCpc: {} };
        const campData = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{
            create: {
              name: campaignName, status: "PAUSED", campaignBudget: budgetRN,
              advertisingChannelType: "SHOPPING",
              containsEuPoliticalAdvertising: 3,
              shoppingSetting: { merchantId: parseInt(merchantCenterId), salesCountry: countryOfSale, campaignPriority: { LOW: 0, MEDIUM: 1, HIGH: 2 }[campaignPriority] },
              ...biddingConfig,
            }
          }]
        }, loginCustomerId) as any;
        const campRN = campData.results?.[0]?.resourceName;
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_resource_name: campRN, campaign_name: campaignName, type: "SHOPPING", merchant_center_id: merchantCenterId, country: countryOfSale, bid_strategy: bidStrategy, status: "PAUSED", message: `Shopping campaign "${campaignName}" created. It is paused — create an ad group with a product group, then enable.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_shopping_performance",
    "Get product-level shopping performance — shows which products are getting the most impressions, clicks, and conversions, and which have low ROAS or high CPC.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().optional().describe("Filter to a specific Shopping campaign"),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "LAST_90_DAYS"]).default("LAST_30_DAYS"),
      minClicks: z.number().optional().default(5),
    },
    async ({ customerId, campaignId, dateRange, minClicks }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const campFilter = campaignId ? ` AND campaign.id = ${campaignId}` : "";
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", {
          query: `SELECT segments.product_item_id, segments.product_title, segments.product_brand, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM shopping_performance_view WHERE segments.date DURING ${dateRange}${campFilter} ORDER BY metrics.cost_micros DESC LIMIT 100`
        }, loginCustomerId) as any;
        const products = (data.results ?? []).filter((r: any) => (r.metrics?.clicks ?? 0) >= minClicks).map((r: any) => {
          const costUsd = (r.metrics?.costMicros ?? 0) / 1_000_000;
          const conv = r.metrics?.conversions ?? 0;
          const convValue = r.metrics?.conversionsValue ?? 0;
          return {
            product_id: r.segments?.productItemId,
            title: r.segments?.productTitle,
            brand: r.segments?.productBrand,
            impressions: r.metrics?.impressions,
            clicks: r.metrics?.clicks,
            cost: costUsd.toFixed(2),
            conversions: conv,
            conversion_value: convValue.toFixed(2),
            roas: costUsd > 0 ? (convValue / costUsd).toFixed(2) : null,
            cpc: r.metrics?.clicks > 0 ? (costUsd / r.metrics.clicks).toFixed(2) : null,
          };
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: dateRange, products_analyzed: products.length, products }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_customer_match_audience",
    "Create a Customer Match audience in Google Ads by uploading a hashed email list. Allows targeting or excluding your existing customers.",
    {
      customerId: z.string().optional(),
      listName: z.string().describe("Name for the customer match list (e.g. 'Past Purchasers', 'Newsletter Subscribers')"),
      membershipLifeSpanDays: z.number().min(1).max(540).default(90).describe("How many days members stay in the list (1–540, default 90)"),
      hashedEmails: z.array(z.string()).describe("SHA256-hashed lowercase email addresses to upload"),
    },
    async ({ customerId, listName, membershipLifeSpanDays, hashedEmails }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const listData = await callGoogleApi(account.accessToken, `customers/${cleanId}/userLists:mutate`, "POST", {
          operations: [{
            create: {
              name: listName, membershipLifeSpan: membershipLifeSpanDays, membershipStatus: "OPEN",
              crmBasedUserList: { uploadKeyType: "CONTACT_INFO", dataSourceType: "FIRST_PARTY" }
            }
          }]
        }, loginCustomerId) as any;
        const listRN = listData.results?.[0]?.resourceName;
        if (hashedEmails.length > 0) {
          const userOps = hashedEmails.map((email) => ({ create: { hashedEmail: email } }));
          await callGoogleApi(account.accessToken, `customers/${cleanId}/offlineUserDataJobs:create`, "POST", {
            job: { type: "CUSTOMER_MATCH_USER_LIST", customerMatchUserListMetadata: { userList: listRN } }
          }, loginCustomerId);
        }
        return { content: [{ type: "text" as const, text: JSON.stringify({ user_list_resource_name: listRN, list_name: listName, emails_uploaded: hashedEmails.length, membership_life_span_days: membershipLifeSpanDays, message: `Customer Match list "${listName}" created with ${hashedEmails.length} email(s). It may take up to 48 hours for the list to populate. Use the resource_name to target this audience in campaigns.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_update_ad_group",
    "Update an existing ad group: rename it, change its default CPC bid, or pause/enable it.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("The ad group resource name or numeric ID to update"),
      name: z.string().optional().describe("New ad group name"),
      status: z.enum(["ENABLED", "PAUSED"]).optional().describe("New status"),
      cpcBidMicros: z.number().optional().describe("New default CPC bid in micros (e.g. 1500000 = $1.50)"),
    },
    async ({ customerId, adGroupId, name, status, cpcBidMicros }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const id = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const update: Record<string, any> = { resourceName: id };
        const updateMask: string[] = [];
        if (name) { update.name = name; updateMask.push("name"); }
        if (status) { update.status = status; updateMask.push("status"); }
        if (cpcBidMicros != null) { update.cpcBidMicros = String(cpcBidMicros); updateMask.push("cpc_bid_micros"); }
        await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroups:mutate`, "POST", {
          operations: [{ update, updateMask: updateMask.join(",") }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, ad_group_id: adGroupId, changes: { name, status, cpcBidMicros } }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_responsive_display_ad",
    "Create a Responsive Display Ad (RDA) for a Google Display campaign. Provide headlines, descriptions, and image/logo asset URLs.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group resource name or numeric ID (must be in a Display campaign)"),
      headlines: z.array(z.string()).min(1).max(5).describe("Short headlines (up to 30 chars each)"),
      longHeadline: z.string().describe("Long headline (up to 90 chars)"),
      descriptions: z.array(z.string()).min(1).max(5).describe("Descriptions (up to 90 chars each)"),
      businessName: z.string().describe("Business or brand name"),
      finalUrl: z.string().describe("Landing page URL"),
      imageAssetIds: z.array(z.string()).describe("List of uploaded image asset resource names (marketing images)"),
      squareImageAssetIds: z.array(z.string()).optional().describe("Square (1:1) image asset resource names; required by Google alongside landscape images"),
      logoAssetIds: z.array(z.string()).optional().describe("List of uploaded logo asset resource names"),
    },
    async ({ customerId, adGroupId, headlines, longHeadline, descriptions, businessName, finalUrl, imageAssetIds, squareImageAssetIds, logoAssetIds }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agId = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const ad: Record<string, any> = {
          responsiveDisplayAd: {
            headlines: headlines.map(h => ({ text: h })),
            longHeadline: { text: longHeadline },
            descriptions: descriptions.map(d => ({ text: d })),
            businessName,
            marketingImages: imageAssetIds.map(id => ({ asset: id })),
            squareMarketingImages: (squareImageAssetIds?.length ? squareImageAssetIds : imageAssetIds).map(id => ({ asset: id })),
          },
          finalUrls: [finalUrl],
        };
        if (logoAssetIds?.length) {
          ad.responsiveDisplayAd.squareLogos = logoAssetIds.map(id => ({ asset: id }));
        }
        // Ad is ENABLED inside a PAUSED campaign: the campaign status is the single go-live switch.
        const result = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{ create: { adGroup: agId, status: "ENABLED", ad } }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, resource_name: result.results?.[0]?.resourceName, message: "Responsive Display Ad created inside the paused campaign." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_quality_scores",
    "Get keyword quality scores for an ad group: Quality Score (1–10), expected CTR, ad relevance, and landing page experience ratings.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group resource name or numeric ID"),
    },
    async ({ customerId, adGroupId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agId = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const query = `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.quality_info.quality_score, ad_group_criterion.quality_info.search_predicted_ctr, ad_group_criterion.quality_info.creative_quality_score, ad_group_criterion.quality_info.post_click_quality_score FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' AND ad_group.resource_name = '${agId}'`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const keywords = (data.results ?? []).map((r: any) => ({
          keyword: r.adGroupCriterion?.keyword?.text,
          match_type: r.adGroupCriterion?.keyword?.matchType,
          quality_score: r.adGroupCriterion?.qualityInfo?.qualityScore ?? "N/A",
          expected_ctr: r.adGroupCriterion?.qualityInfo?.searchPredictedCtr ?? "UNKNOWN",
          ad_relevance: r.adGroupCriterion?.qualityInfo?.creativeQualityScore ?? "UNKNOWN",
          landing_page_experience: r.adGroupCriterion?.qualityInfo?.postClickQualityScore ?? "UNKNOWN",
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ keywords_analyzed: keywords.length, keywords }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_call_ad",
    "Create a Call Ad (call-only ad) that shows a phone number and drives direct calls. Use in Search campaigns targeting mobile users.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group resource name or numeric ID (must be in a Search campaign)"),
      phoneNumber: z.string().describe("Phone number to display and call (e.g. '+1 800 555 1234')"),
      countryCode: z.string().default("US").describe("ISO 2-letter country code for the phone number (default: US)"),
      headline1: z.string().describe("First headline (max 30 chars)"),
      headline2: z.string().describe("Second headline (max 30 chars)"),
      description1: z.string().describe("First description line (max 90 chars)"),
      description2: z.string().describe("Second description line (max 90 chars)"),
      businessName: z.string().describe("Business name shown in the ad"),
      finalUrl: z.string().describe("Landing page URL (required by Google even for call ads)"),
    },
    async ({ customerId, adGroupId, phoneNumber, countryCode, headline1, headline2, description1, description2, businessName, finalUrl }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agId = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const result = await callGoogleApi(account.accessToken, `customers/${cleanId}/adGroupAds:mutate`, "POST", {
          operations: [{
            create: {
              adGroup: agId, status: "PAUSED",
              ad: {
                callAd: {
                  phoneNumber, countryCode, businessName,
                  headlines: [{ text: headline1 }, { text: headline2 }],
                  descriptions: [{ text: description1 }, { text: description2 }],
                  finalUrls: [finalUrl],
                }
              }
            }
          }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, resource_name: result.results?.[0]?.resourceName, phone_number: phoneNumber, message: "Call Ad created (PAUSED). Enable it to start driving calls." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_price_extension",
    "Add a price asset to a campaign: 3-8 items, each a header (e.g. '3 BHK Apartment'), a description (e.g. '2,150 sq.ft') and a price in the account currency (₹4 Cr = 40000000). Created as a Google price asset linked to the campaign.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID (or resource name) to attach the price asset to"),
      type: z.enum(["PRODUCT_TIERS", "PRODUCT_CATEGORIES", "SERVICES", "SERVICE_TIERS", "SERVICE_CATEGORIES", "BRANDS", "EVENTS", "LOCATIONS", "NEIGHBORHOODS"]).default("PRODUCT_TIERS"),
      priceQualifier: z.enum(["FROM", "UP_TO", "AVERAGE", "NONE"]).default("FROM").describe("How prices are qualified (real estate: FROM)"),
      language: z.string().default("en").describe("Language code (e.g. en)"),
      currency: z.string().optional().describe("Currency code; defaults to the ad account's own currency (e.g. INR)"),
      items: z.array(z.object({
        header: z.string().max(25).describe("Item name (max 25 chars)"),
        description: z.string().max(25).describe("Item description (max 25 chars)"),
        price: z.number().positive().optional().describe("Price in the account currency, e.g. 40000000 for ₹4 Cr"),
        priceAmountMicros: z.number().positive().optional().describe("Or the price in micros"),
        finalUrl: z.string().url().describe("Landing page URL for this item"),
        unitEnum: z.enum(["PER_HOUR", "PER_DAY", "PER_WEEK", "PER_MONTH", "PER_YEAR", "PER_NIGHT", "UNSPECIFIED"]).default("UNSPECIFIED"),
      })).min(3).max(8).describe("Price items (Google needs 3-8)"),
    },
    async ({ customerId, campaignId, type, priceQualifier, language, currency: currencyIn, items }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const currency = currencyIn ?? (await accountCurrency(auth.userId, "google_ads", cleanId)) ?? "INR";
        const login = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const campId = campaignId.startsWith("customers/") ? campaignId : `customers/${cleanId}/campaigns/${campaignId}`;
        const offerings = items.map((it) => {
          const micros = it.priceAmountMicros ?? (it.price !== undefined ? Math.round(it.price * 1_000_000) : undefined);
          if (!micros) throw new Error(`"${it.header}" has no price`);
          return { header: it.header, description: it.description, price: { amountMicros: String(micros), currencyCode: currency }, ...(it.unitEnum !== "UNSPECIFIED" ? { unit: it.unitEnum } : {}), finalUrl: it.finalUrl };
        });
        const created = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: [{ create: {
          name: `Price: ${items.map((i) => i.header).join(", ").slice(0, 80)} ${Date.now()}`,
          priceAsset: { type, ...(priceQualifier !== "NONE" ? { priceQualifier } : {}), languageCode: language.toLowerCase(), priceOfferings: offerings },
        } }] }, login) as any;
        const assetRn = created.results?.[0]?.resourceName;
        if (!assetRn) throw new Error("No asset resource name returned");
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", { operations: [{ create: { campaign: campId, asset: assetRn, fieldType: "PRICE" } }] }, login);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Price asset with ${items.length} items added to campaign ${campaignId}.`, asset_resource_name: assetRn }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_promotion_extension",
    "Add a promotion asset to a campaign. Google needs a real discount: a money amount off (e.g. ₹2 Lakh off) or a percent off. Optional promo code, minimum order, start/end dates. Offers without an amount (first come first serve, booking open) belong in callouts instead.",
    {
      customerId: z.string().optional(),
      campaignId: z.string().describe("Campaign ID (or resource name)"),
      promotionTarget: z.string().min(1).max(20).describe("What the offer is on, max 20 chars (e.g. 'Cocoa 3 BHK')"),
      finalUrl: z.string().url().describe("Page the promotion opens"),
      moneyOff: z.number().positive().optional().describe("Amount off in the account currency (₹2 Lakh = 200000)"),
      percentOff: z.number().positive().max(100).optional().describe("Percent off, e.g. 5 for 5%"),
      upTo: z.boolean().default(false).describe("Show as 'Up to' the amount"),
      promotionCode: z.string().max(15).optional(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      language: z.string().default("en"),
      currency: z.string().optional(),
    },
    async ({ customerId, campaignId, promotionTarget, finalUrl, moneyOff, percentOff, upTo, promotionCode, startDate, endDate, language, currency: currencyIn }) => {
      if (!moneyOff && !percentOff) return { content: [{ type: "text" as const, text: "Google needs a money amount off or a percent off for a promotion. Put offers without an amount in callouts." }], isError: true };
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const cleanId = (customerId ?? account.googleCustomerId ?? "").replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const currency = currencyIn ?? (await accountCurrency(auth.userId, "google_ads", cleanId)) ?? "INR";
        const login = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const campId = campaignId.startsWith("customers/") ? campaignId : `customers/${cleanId}/campaigns/${campaignId}`;
        const promotionAsset: Record<string, unknown> = {
          promotionTarget, languageCode: language.toLowerCase(),
          ...(moneyOff ? { moneyAmountOff: { amountMicros: String(Math.round(moneyOff * 1_000_000)), currencyCode: currency } } : { percentOff: String(Math.round(percentOff! * 10_000)) }),
          ...(upTo ? { discountModifier: "UP_TO" } : {}),
          ...(promotionCode ? { promotionCode } : {}),
          ...(startDate ? { startDate } : {}), ...(endDate ? { endDate } : {}),
        };
        const created = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", { operations: [{ create: { name: `Promotion: ${promotionTarget} ${Date.now()}`, finalUrls: [finalUrl], promotionAsset } }] }, login) as any;
        const assetRn = created.results?.[0]?.resourceName;
        if (!assetRn) throw new Error("No asset resource name returned");
        await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignAssets:mutate`, "POST", { operations: [{ create: { campaign: campId, asset: assetRn, fieldType: "PROMOTION" } }] }, login);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Promotion "${promotionTarget}" (${moneyOff ? `${currency} ${moneyOff} off` : `${percentOff}% off`}) added to campaign ${campaignId}.`, asset_resource_name: assetRn }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_bid_simulation",
    "Get bid simulation data for a keyword or ad group — shows estimated impressions, clicks, and cost at different CPC bid levels.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group resource name or numeric ID"),
    },
    async ({ customerId, adGroupId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agId = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const agNum = agId.split("/").pop();
        const query = `SELECT ad_group_simulation.ad_group_id, ad_group_simulation.type, ad_group_simulation.cpc_bid_point_list.points FROM ad_group_simulation WHERE ad_group_simulation.ad_group_id = ${agNum} AND ad_group_simulation.type = 'CPC_BID'`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const simulations = (data.results ?? []).flatMap((r: any) =>
          (r.adGroupSimulation?.cpcBidPointList?.points ?? []).map((p: any) => ({
            bid_micros: p.cpcBidMicros,
            bid_dollars: p.cpcBidMicros ? (Number(p.cpcBidMicros) / 1_000_000).toFixed(2) : null,
            biddable_conversions: p.biddableConversions,
            biddable_conversions_value: p.biddableConversionsValue,
            clicks: p.clicks,
            cost_micros: p.costMicros,
            impressions: p.impressions,
            top_slot_impressions: p.topSlotImpressions,
          }))
        );
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_group_id: adGroupId, simulation_points: simulations.length, simulations }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_image_asset",
    "Upload an image from a public URL and register it as a Google Ads image asset, ready to use in Display ads, Demand Gen, or Performance Max asset groups.",
    {
      customerId: z.string().optional(),
      imageUrl: z.string().describe("Public URL of the image to upload (HTTPS, JPEG/PNG, min 600×314 for landscape)"),
      assetName: z.string().describe("Internal name for this asset (e.g. 'Homepage Hero Banner')"),
      mimeType: z.enum(["IMAGE_JPEG", "IMAGE_PNG", "IMAGE_GIF"]).default("IMAGE_JPEG").describe("Image MIME type"),
    },
    async ({ customerId, imageUrl, assetName, mimeType }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const imageRes = await fetch(imageUrl);
        if (!imageRes.ok) return { content: [{ type: "text" as const, text: `Failed to fetch image from URL: HTTP ${imageRes.status}` }], isError: true };
        const buffer = await imageRes.arrayBuffer();
        const base64Data = Buffer.from(buffer).toString("base64");
        const result = await callGoogleApi(account.accessToken, `customers/${cleanId}/assets:mutate`, "POST", {
          operations: [{
            create: {
              name: assetName, type: "IMAGE",
              imageAsset: { data: base64Data, mimeType },
            }
          }]
        }, loginCustomerId) as any;
        const resourceName = result.results?.[0]?.resourceName;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, resource_name: resourceName, asset_name: assetName, message: `Image asset "${assetName}" uploaded. Use the resource_name in Display ads or PMax asset groups.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_ad_group_criteria",
    "List all targeting criteria (location, audience, device, age, gender, topic, placement, keyword) applied at the ad group level.",
    {
      customerId: z.string().optional(),
      adGroupId: z.string().describe("Ad group resource name or numeric ID"),
      criterionType: z.enum(["KEYWORD", "PLACEMENT", "AGE_RANGE", "GENDER", "USER_LIST", "USER_INTEREST", "LOCATION", "TOPIC", "ALL"]).default("ALL").describe("Filter by criterion type (default: ALL)"),
    },
    async ({ customerId, adGroupId, criterionType }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const agId = adGroupId.startsWith("customers/") ? adGroupId : `customers/${cleanId}/adGroups/${adGroupId}`;
        const typeFilter = criterionType !== "ALL" ? ` AND ad_group_criterion.type = '${criterionType}'` : "";
        const query = `SELECT ad_group_criterion.criterion_id, ad_group_criterion.type, ad_group_criterion.status, ad_group_criterion.bid_modifier, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.placement.url, ad_group_criterion.age_range.type, ad_group_criterion.gender.type, ad_group_criterion.user_list.user_list, ad_group_criterion.user_interest.user_interest_category FROM ad_group_criterion WHERE ad_group_criterion.status != 'REMOVED' AND ad_group.resource_name = '${agId}'${typeFilter} LIMIT 200`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const criteria = (data.results ?? []).map((r: any) => {
          const c = r.adGroupCriterion;
          const detail: Record<string, any> = { criterion_id: c?.criterionId, type: c?.type, status: c?.status, bid_modifier: c?.bidModifier };
          if (c?.keyword) detail.keyword = { text: c.keyword.text, match_type: c.keyword.matchType };
          if (c?.placement) detail.placement = { url: c.placement.url };
          if (c?.ageRange) detail.age_range = c.ageRange.type;
          if (c?.gender) detail.gender = c.gender.type;
          if (c?.userList) detail.user_list = c.userList.userList;
          if (c?.userInterest) detail.user_interest = c.userInterest.userInterestCategory;
          return detail;
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_group_id: adGroupId, criteria_count: criteria.length, criteria }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_impression_share",
    "Get Search and Display impression share metrics per campaign: IS%, lost IS (budget), lost IS (rank), absolute top IS. Essential for understanding competitive positioning.",
    {
      customerId: z.string().optional(),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "THIS_MONTH", "LAST_MONTH"]).default("LAST_30_DAYS"),
      campaignType: z.enum(["SEARCH", "DISPLAY", "ALL"]).default("ALL"),
    },
    async ({ customerId, dateRange, campaignType }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const typeFilter = campaignType !== "ALL" ? ` AND campaign.advertising_channel_type = '${campaignType}'` : "";
        const query = `SELECT campaign.id, campaign.name, campaign.advertising_channel_type, metrics.cost_micros, metrics.search_impression_share, metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share, metrics.search_absolute_top_impression_share, metrics.content_impression_share, metrics.content_budget_lost_impression_share, metrics.content_rank_lost_impression_share FROM campaign WHERE campaign.status = 'ENABLED' AND segments.date DURING ${dateRange}${typeFilter} ORDER BY metrics.cost_micros DESC LIMIT 50`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const campaigns = (data.results ?? []).map((r: any) => ({
          id: r.campaign?.id,
          name: r.campaign?.name,
          type: r.campaign?.advertisingChannelType,
          search_impression_share: r.metrics?.searchImpressionShare ? `${(r.metrics.searchImpressionShare * 100).toFixed(1)}%` : "N/A",
          search_lost_is_budget: r.metrics?.searchBudgetLostImpressionShare ? `${(r.metrics.searchBudgetLostImpressionShare * 100).toFixed(1)}%` : "N/A",
          search_lost_is_rank: r.metrics?.searchRankLostImpressionShare ? `${(r.metrics.searchRankLostImpressionShare * 100).toFixed(1)}%` : "N/A",
          search_abs_top_is: r.metrics?.searchAbsoluteTopImpressionShare ? `${(r.metrics.searchAbsoluteTopImpressionShare * 100).toFixed(1)}%` : "N/A",
          display_impression_share: r.metrics?.contentImpressionShare ? `${(r.metrics.contentImpressionShare * 100).toFixed(1)}%` : "N/A",
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: dateRange, campaigns_analyzed: campaigns.length, campaigns }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_shared_budget",
    "Create a shared budget pool that can be used by multiple campaigns. Shared budgets let Google automatically allocate spend across campaigns for maximum efficiency.",
    {
      customerId: z.string().optional(),
      budgetName: z.string().describe("Name for the shared budget (e.g. 'Brand Campaigns Pool')"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros (e.g. 50000000 = $50)"),
      deliveryMethod: z.enum(["STANDARD", "ACCELERATED"]).default("STANDARD").describe("STANDARD = even delivery; ACCELERATED = spend as fast as possible"),
    },
    async ({ customerId, budgetName, dailyBudgetMicros, deliveryMethod }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const result = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: budgetName, amountMicros: String(dailyBudgetMicros), deliveryMethod, explicitlyShared: true } }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, resource_name: result.results?.[0]?.resourceName, budget_name: budgetName, daily_budget_usd: (dailyBudgetMicros / 1_000_000).toFixed(2), message: `Shared budget "${budgetName}" created. Assign it to campaigns using google_update_campaign.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_list_shared_budgets",
    "List all shared budgets in the account, showing name, daily amount, how many campaigns use each budget, and current spending.",
    {
      customerId: z.string().optional(),
    },
    async ({ customerId }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT campaign_budget.id, campaign_budget.name, campaign_budget.amount_micros, campaign_budget.delivery_method, campaign_budget.reference_count, campaign_budget.status FROM campaign_budget WHERE campaign_budget.explicitly_shared = true AND campaign_budget.status != 'REMOVED'`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const budgets = (data.results ?? []).map((r: any) => ({
          id: r.campaignBudget?.id,
          name: r.campaignBudget?.name,
          daily_budget_usd: r.campaignBudget?.amountMicros ? (Number(r.campaignBudget.amountMicros) / 1_000_000).toFixed(2) : null,
          delivery_method: r.campaignBudget?.deliveryMethod,
          campaigns_using: r.campaignBudget?.referenceCount ?? 0,
          status: r.campaignBudget?.status,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ shared_budgets: budgets.length, budgets }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_create_app_campaign",
    "Create a Universal App Campaign (UAC) to drive app installs or in-app actions on Google Search, Display, YouTube, and Play Store.",
    {
      customerId: z.string().optional(),
      campaignName: z.string().describe("Campaign name"),
      appId: z.string().describe("App store ID (e.g. 'com.example.myapp' for Android or '123456789' for iOS)"),
      appStore: z.enum(["GOOGLE_APP_STORE", "APPLE_APP_STORE"]).describe("Which app store"),
      dailyBudgetMicros: z.number().describe("Daily budget in micros (e.g. 20000000 = $20)"),
      targetCpiMicros: z.number().optional().describe("Target cost per install in micros (e.g. 2000000 = $2.00)"),
      adTexts: z.array(z.string()).min(1).max(4).describe("Ad text lines (1–4, each max 25 chars)"),
      startDate: z.string().optional().describe("Start date YYYYMMDD (default: today)"),
    },
    async ({ customerId, campaignName, appId, appStore, dailyBudgetMicros, targetCpiMicros, adTexts, startDate }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const budgetResult = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaignBudgets:mutate`, "POST", {
          operations: [{ create: { name: `${campaignName} Budget`, amountMicros: String(dailyBudgetMicros), deliveryMethod: "STANDARD", explicitlyShared: false } }]
        }, loginCustomerId) as any;
        const budgetRN = budgetResult.results?.[0]?.resourceName;
        const campaign: Record<string, any> = {
          name: campaignName, status: "PAUSED",
          advertisingChannelType: "MULTI_CHANNEL",
          advertisingChannelSubType: "APP_CAMPAIGN",
          appCampaignSetting: { appId, appStore, biddingStrategyGoalType: "OPTIMIZE_INSTALLS_TARGET_INSTALL_COST" },
          campaignBudget: budgetRN,
          containsEuPoliticalAdvertising: 3,
          ...(startDate ? { startDateTime: `${startDate.replace(/^(\d{4})-?(\d{2})-?(\d{2})$/, "$1-$2-$3")} 00:00:00` } : {}),
        };
        if (targetCpiMicros) campaign.targetCpa = { targetCpaMicros: String(targetCpiMicros) };
        const campResult = await callGoogleApi(account.accessToken, `customers/${cleanId}/campaigns:mutate`, "POST", {
          operations: [{ create: campaign }]
        }, loginCustomerId) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, campaign_resource_name: campResult.results?.[0]?.resourceName, app_id: appId, app_store: appStore, daily_budget_usd: (dailyBudgetMicros / 1_000_000).toFixed(2), ad_texts: adTexts, message: `App Campaign "${campaignName}" created (PAUSED). Add creative assets in Google Ads UI before enabling.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "google_get_account_performance_summary",
    "Get a high-level account performance dashboard: total spend, clicks, impressions, conversions, ROAS, CTR, average CPC, and conversion rate across all active campaigns.",
    {
      customerId: z.string().optional(),
      dateRange: z.enum(["LAST_7_DAYS", "LAST_14_DAYS", "LAST_30_DAYS", "THIS_MONTH", "LAST_MONTH", "LAST_90_DAYS"]).default("LAST_30_DAYS"),
    },
    async ({ customerId, dateRange }) => {
      const account = await getGoogleAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const activeId = customerId ?? account.googleCustomerId ?? "";
        const cleanId = activeId.replace(/-/g, "");
        if (!cleanId) return { content: [{ type: "text" as const, text: "Which Google Ads account? Pass customerId (10 digits, e.g. 123-456-7890). There is no default account: ask the user which account to use (google_list_accounts lists them)." }], isError: true };
        const loginCustomerId = resolveLoginCustomerId((account.metadata as any) ?? {}, cleanId);
        const query = `SELECT metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.ctr, metrics.average_cpc, metrics.conversions_from_interactions_rate FROM customer WHERE segments.date DURING ${dateRange}`;
        const data = await callGoogleApi(account.accessToken, `customers/${cleanId}/googleAds:search`, "POST", { query }, loginCustomerId) as any;
        const agg = (data.results ?? []).reduce((acc: any, r: any) => {
          acc.impressions += Number(r.metrics?.impressions ?? 0);
          acc.clicks += Number(r.metrics?.clicks ?? 0);
          acc.cost_micros += Number(r.metrics?.costMicros ?? 0);
          acc.conversions += Number(r.metrics?.conversions ?? 0);
          acc.conversions_value += Number(r.metrics?.conversionsValue ?? 0);
          return acc;
        }, { impressions: 0, clicks: 0, cost_micros: 0, conversions: 0, conversions_value: 0 });
        const spend = agg.cost_micros / 1_000_000;
        return { content: [{ type: "text" as const, text: JSON.stringify({
          date_range: dateRange,
          currency_note: "All amounts are in the ad account's own currency.",
          total_spend: spend.toFixed(2),
          impressions: agg.impressions.toLocaleString(),
          clicks: agg.clicks.toLocaleString(),
          ctr: agg.impressions > 0 ? `${(agg.clicks / agg.impressions * 100).toFixed(2)}%` : "0%",
          avg_cpc: agg.clicks > 0 ? (spend / agg.clicks).toFixed(2) : "0",
          conversions: agg.conversions.toFixed(0),
          conversion_rate: agg.clicks > 0 ? `${(agg.conversions / agg.clicks * 100).toFixed(2)}%` : "0%",
          conversion_value: agg.conversions_value.toFixed(2),
          roas: spend > 0 ? (agg.conversions_value / spend).toFixed(2) : "0",
          cost_per_conversion: agg.conversions > 0 ? (spend / agg.conversions).toFixed(2) : "N/A",
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Google Ads", e) }], isError: true };
      }
    }
  );
}
