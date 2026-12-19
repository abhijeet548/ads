import { platformEnabled, platformOffMessage } from "../../lib/platformKeys.js";
import { withRetry, formatApiError, isRejectedBeforeWrite } from "../../utils/retry.js";
import { getFreshAccessToken } from "../../lib/oauthRefresh.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { decryptAccountTokens } from "../../lib/tokenCrypto.js";

async function getLinkedInAccount(userId: string) {
  if (!platformEnabled("linkedin_ads")) return null; // app keys removed in Administration → Keys & integrations
  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "linkedin_ads")))
    .limit(1);
  if (!account) return null;
  // Refresh an expired access token with the stored refresh token (no reconnect needed).
  const fresh = await getFreshAccessToken("linkedin_ads", account);
  const dec = decryptAccountTokens(account);
  return { ...dec, accessToken: fresh ?? dec.accessToken };
}

// Money on LinkedIn must be in the ad account's own currency. Amounts sent without a currencyCode get the
// account's currency filled in here (one place), instead of a hard-coded "USD".
const liCurrencyCache = new Map<string, string>();
async function liAccountCurrency(accessToken: string, accountId: string): Promise<string | null> {
  if (liCurrencyCache.has(accountId)) return liCurrencyCache.get(accountId)!;
  const r = await fetch(`https://api.linkedin.com/v2/adAccountsV2/${accountId}`, { headers: { Authorization: `Bearer ${accessToken}`, "X-Restli-Protocol-Version": "2.0.0" } }).catch(() => null);
  const j = r?.ok ? ((await r.json()) as { currency?: string }) : null;
  if (j?.currency) liCurrencyCache.set(accountId, j.currency);
  return j?.currency ?? null;
}
function moneyWithoutCurrency(v: unknown): Array<Record<string, unknown>> {
  if (!v || typeof v !== "object") return [];
  if (Array.isArray(v)) return v.flatMap(moneyWithoutCurrency);
  const o = v as Record<string, unknown>;
  const own = "amount" in o && !o.currencyCode ? [o] : [];
  return own.concat(Object.values(o).flatMap(moneyWithoutCurrency));
}
async function fillAccountCurrency(accessToken: string, path: string, body: object) {
  const missing = moneyWithoutCurrency(body);
  if (!missing.length) return;
  const urn = JSON.stringify(body).match(/sponsoredAccount:(\d+)/)?.[1] ?? path.match(/sponsoredAccount:(\d+)/)?.[1];
  let accountId = urn;
  if (!accountId) {
    const campaignId = path.match(/adCampaigns\/(\d+)/)?.[1];
    if (campaignId) {
      const r = await fetch(`https://api.linkedin.com/v2/adCampaigns/${campaignId}`, { headers: { Authorization: `Bearer ${accessToken}`, "X-Restli-Protocol-Version": "2.0.0" } }).catch(() => null);
      const j = r?.ok ? ((await r.json()) as { account?: string }) : null;
      accountId = j?.account?.match(/(\d+)$/)?.[1];
    }
  }
  const code = accountId ? await liAccountCurrency(accessToken, accountId) : null;
  if (!code) throw new Error("Could not find this LinkedIn ad account's currency; pass currencyCode with the amount.");
  for (const m of missing) m.currencyCode = code;
}

async function callLinkedInApi(accessToken: string, path: string, method = "GET", body?: object) {
  if (body && method !== "GET") await fillAccountCurrency(accessToken, path, body);
  return withRetry(async () => {
    const res = await fetch(`https://api.linkedin.com/v2/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`LinkedIn API error ${res.status}: ${await res.text()}`);
    return res.json() as Promise<any>;
  }, { maxAttempts: 3, initialDelayMs: 1000, ...(method === "GET" ? {} : { retryOn: isRejectedBeforeWrite }) });
}

function noAccount() {
  return { content: [{ type: "text" as const, text: platformEnabled("linkedin_ads") ? "No LinkedIn Ads account connected. Visit your Digital Rubix dashboard to connect LinkedIn Ads." : platformOffMessage("linkedin_ads") }], isError: true };
}

export function registerLinkedInAdsTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "linkedin_list_campaigns",
    "List all LinkedIn Ads campaigns for an account",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "COMPLETED", "CANCELED"]).optional(),
    },
    async ({ accountId, status }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        let url = `adCampaigns?q=search&search.account.values[0]=urn:li:sponsoredAccount:${accountId}&count=50`;
        if (status) url += `&search.status.values[0]=${status}`;
        const data = await callLinkedInApi(account.accessToken, url);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.elements ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_analytics",
    "Get performance analytics for LinkedIn Ads",
    {
      accountId: z.string().describe("LinkedIn Ads account ID"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
      granularity: z.enum(["DAILY", "MONTHLY", "ALL"]).default("ALL"),
    },
    async ({ accountId, startDate, endDate, granularity }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const [sy, sm, sd] = startDate.split("-").map(Number);
        const [ey, em, ed] = endDate.split("-").map(Number);
        const url = `adAnalytics?q=analytics&pivot=CAMPAIGN&dateRange.start.year=${sy}&dateRange.start.month=${sm}&dateRange.start.day=${sd}&dateRange.end.year=${ey}&dateRange.end.month=${em}&dateRange.end.day=${ed}&timeGranularity=${granularity}&accounts[0]=urn:li:sponsoredAccount:${accountId}&fields=impressions,clicks,costInLocalCurrency,conversions,totalEngagements`;
        const data = await callLinkedInApi(account.accessToken, url);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.elements ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_pause_campaign",
    "Pause a LinkedIn Ads campaign",
    { campaignId: z.string().describe("LinkedIn campaign ID") },
    async ({ campaignId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await callLinkedInApi(account.accessToken, `adCampaigns/${campaignId}`, "POST", {
          patch: { $set: { status: "PAUSED" } }
        });
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} paused.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_update_campaign",
    "Update a LinkedIn Ads campaign budget or name",
    {
      campaignId: z.string().describe("LinkedIn campaign ID"),
      name: z.string().optional(),
      dailyBudgetUsd: z.number().optional().describe("New daily budget in the AD ACCOUNT's currency (name kept for compatibility; not USD)"),
      totalBudgetUsd: z.number().optional().describe("New total budget in the AD ACCOUNT's currency (not USD)"),
    },
    async ({ campaignId, name, dailyBudgetUsd, totalBudgetUsd }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const updates: Record<string, any> = {};
        if (name) updates.name = name;
        // Amounts are in the ad account's currency (filled in by callLinkedInApi).
        if (dailyBudgetUsd) updates.dailyBudget = { amount: String(dailyBudgetUsd) };
        if (totalBudgetUsd) updates.totalBudget = { amount: String(totalBudgetUsd) };
        await callLinkedInApi(account.accessToken, `adCampaigns/${campaignId}`, "POST", { patch: { $set: updates } });
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} updated.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_campaign",
    "Creates a LinkedIn Sponsored Content campaign. Returns campaign_id to use in linkedin_create_creative.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID"),
      campaignGroupId: z.string().describe("Campaign group ID (campaign group must exist)"),
      name: z.string().describe("Campaign name"),
      objectiveType: z.enum(["LEAD_GENERATION", "WEBSITE_VISITS", "BRAND_AWARENESS", "WEBSITE_CONVERSIONS", "ENGAGEMENT"]),
      dailyBudgetAmount: z.number().describe("Daily budget amount"),
      currencyCode: z.string().optional().describe("Leave empty: the ad account's own currency is used"),
      bidType: z.enum(["CPM", "CPC", "ENHANCED_CPC", "TARGET_COST_PER_CLICK"]).default("CPC"),
      unitCostAmount: z.number().optional().describe("Bid amount for CPM/CPC"),
      startAt: z.number().optional().describe("Start timestamp in milliseconds — defaults to now"),
      endAt: z.number().optional().describe("End timestamp in milliseconds — optional"),
    },
    async ({ accountId, campaignGroupId, name, objectiveType, dailyBudgetAmount, currencyCode, bidType, unitCostAmount, startAt, endAt }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {
          account: `urn:li:sponsoredAccount:${accountId}`,
          campaignGroup: `urn:li:sponsoredCampaignGroup:${campaignGroupId}`,
          name,
          type: "SPONSORED_UPDATES",
          objectiveType,
          status: "PAUSED",
          format: "STANDARD_UPDATE",
          dailyBudget: { amount: String(dailyBudgetAmount), currencyCode },
          costType: bidType,
          startAt: startAt ?? Date.now(),
          locale: { country: "US", language: "en" },
          targetingCriteria: { include: { and: [] } },
        };
        if (unitCostAmount) body.unitCost = { amount: String(unitCostAmount), currencyCode };
        if (endAt) body.endAt = endAt;
        const data = await callLinkedInApi(account.accessToken, "adCampaigns", "POST", body);
        const campaignId = data.id ?? data.headers?.["x-linkedin-id"];
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, message: `LinkedIn campaign "${name}" created. Use linkedin_create_creative and linkedin_set_targeting next.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_creative",
    "Creates a Single Image Ad creative on LinkedIn for a campaign. Returns creative_id.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID"),
      campaignId: z.string().describe("LinkedIn campaign ID"),
      pageId: z.string().describe("LinkedIn Organization Page ID"),
      headline: z.string().max(200).describe("Ad headline"),
      introductoryText: z.string().max(600).describe("Introductory text (body copy)"),
      imageMediaAsset: z.string().describe("LinkedIn asset URN from linkedin_upload_asset"),
      destinationUrl: z.string().describe("Click destination URL"),
      callToAction: z.enum(["LEARN_MORE", "SIGN_UP", "CONTACT_US", "APPLY_NOW", "GET_QUOTE", "DOWNLOAD"]).default("LEARN_MORE"),
    },
    async ({ accountId, campaignId, pageId, headline, introductoryText, imageMediaAsset, destinationUrl, callToAction }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body = {
          campaign: `urn:li:sponsoredCampaign:${campaignId}`,
          status: "PAUSED",
          variables: {
            data: {
              "com.linkedin.ads.SponsoredUpdateCreativeVariables": {
                activity: `urn:li:activity:${Date.now()}`,
              }
            }
          },
          type: "SPONSORED_UPDATE_V2",
          content: {
            contentLandingPage: destinationUrl,
            headLine: headline,
            description: introductoryText,
            callToActionLabel: callToAction,
            images: [{ mediaUrn: imageMediaAsset }],
          },
          reference: `urn:li:organization:${pageId}`,
        };
        const data = await callLinkedInApi(account.accessToken, "adCreatives", "POST", body);
        const creativeId = data.id;
        return { content: [{ type: "text" as const, text: JSON.stringify({ creative_id: creativeId, message: `LinkedIn creative created for campaign ${campaignId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_upload_asset",
    "Upload an image to LinkedIn for use in ad creatives. Returns a media_asset_urn to use in linkedin_create_creative.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID"),
      imageUrl: z.string().describe("Public URL of the image to upload"),
    },
    async ({ accountId, imageUrl }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const registerRes = await callLinkedInApi(account.accessToken, "assets?action=registerUpload", "POST", {
          registerUploadRequest: {
            owner: `urn:li:organization:${accountId}`,
            recipes: ["urn:li:digitalmediaRecipe:ads-image"],
            serviceRelationships: [{ identifier: "urn:li:userGeneratedContent", relationshipType: "OWNER" }],
          }
        });
        const uploadUrl = registerRes.value?.uploadMechanism?.["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"]?.uploadUrl;
        const assetUrn = registerRes.value?.asset;
        if (!uploadUrl || !assetUrn) throw new Error("Failed to get LinkedIn upload URL");
        const imgRes = await fetch(imageUrl);
        if (!imgRes.ok) throw new Error(`Failed to download image: ${imgRes.status}`);
        const buffer = await imgRes.arrayBuffer();
        const uploadRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${account.accessToken}`,
            "Content-Type": imgRes.headers.get("content-type") ?? "image/jpeg",
          },
          body: buffer,
        });
        if (!uploadRes.ok) throw new Error(`LinkedIn upload failed: ${uploadRes.status}`);
        return { content: [{ type: "text" as const, text: JSON.stringify({ media_asset_urn: assetUrn, message: `Image uploaded to LinkedIn. Use this URN in linkedin_create_creative.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_lead_form",
    "Creates a LinkedIn Lead Gen Form. Use as destination for lead gen creatives instead of a URL.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID"),
      name: z.string().describe("Form name"),
      headline: z.string().describe("Form headline"),
      description: z.string().describe("Form description"),
      questions: z.array(z.object({
        questionType: z.enum(["FIRST_NAME", "LAST_NAME", "EMAIL_ADDRESS", "COMPANY", "JOB_TITLE", "PHONE"]),
      })).describe("Questions to include in the form"),
      privacyPolicyUrl: z.string().describe("Privacy policy URL"),
      thankYouMessage: z.string().describe("Message shown after form submission"),
    },
    async ({ accountId, name, headline, description, questions, privacyPolicyUrl, thankYouMessage }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body = {
          owner: `urn:li:sponsoredAccount:${accountId}`,
          name,
          locale: { country: "US", language: "en" },
          headline,
          description,
          privacyPolicyUrl,
          thankYouPage: { message: thankYouMessage },
          formElements: questions.map((q: any, i: number) => ({
            fieldType: q.questionType,
            inputType: "TEXT",
            name: `question_${i}`,
          })),
        };
        const data = await callLinkedInApi(account.accessToken, "leadGenerationForms", "POST", body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ form_id: data.id, message: `Lead gen form "${name}" created. Use form_id as destination in creatives.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_list_creatives",
    "List all ad creatives for a LinkedIn campaign.",
    {
      campaignId: z.string().describe("LinkedIn campaign ID"),
    },
    async ({ campaignId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `adCreatives?q=search&search.campaign.values[0]=urn:li:sponsoredCampaign:${campaignId}&count=50`);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.elements ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_set_targeting",
    "Update the audience targeting criteria for a LinkedIn Ads campaign. Use linkedin_search_targeting to find the correct URNs first.",
    {
      campaignId: z.string().describe("LinkedIn campaign ID"),
      locations: z.array(z.string()).optional().describe("Location URNs e.g. urn:li:geo:102713980 (India)"),
      titles: z.array(z.string()).optional().describe("Job title URNs"),
      seniorities: z.array(z.string()).optional().describe("Seniority URNs"),
      industries: z.array(z.string()).optional().describe("Industry URNs"),
      skills: z.array(z.string()).optional().describe("Skill URNs"),
    },
    async ({ campaignId, locations, titles, seniorities, industries, skills }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const includeAnd: any[] = [];
        if (locations?.length) includeAnd.push({ or: { "urn:li:adTargetingFacet:locations": locations } });
        if (titles?.length) includeAnd.push({ or: { "urn:li:adTargetingFacet:titles": titles } });
        if (seniorities?.length) includeAnd.push({ or: { "urn:li:adTargetingFacet:seniorities": seniorities } });
        if (industries?.length) includeAnd.push({ or: { "urn:li:adTargetingFacet:industries": industries } });
        if (skills?.length) includeAnd.push({ or: { "urn:li:adTargetingFacet:skills": skills } });
        await callLinkedInApi(account.accessToken, `adCampaigns/${campaignId}`, "POST", {
          patch: { $set: { targetingCriteria: { include: { and: includeAnd } } } }
        });
        return { content: [{ type: "text" as const, text: `Targeting updated for campaign ${campaignId}.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_search_targeting",
    "Search LinkedIn targeting facet options by keyword. Returns URNs to use in linkedin_set_targeting. Call this to translate human input like 'CFOs in India' into proper LinkedIn targeting URNs.",
    {
      facetType: z.enum(["LOCATIONS", "TITLES", "INDUSTRIES", "SKILLS", "SENIORITIES"]),
      query: z.string().describe("Search keyword e.g. 'India', 'CEO', 'Technology'"),
    },
    async ({ facetType, query }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const facetUrn = {
          LOCATIONS: "urn:li:adTargetingFacet:locations",
          TITLES: "urn:li:adTargetingFacet:titles",
          INDUSTRIES: "urn:li:adTargetingFacet:industries",
          SKILLS: "urn:li:adTargetingFacet:skills",
          SENIORITIES: "urn:li:adTargetingFacet:seniorities",
        }[facetType];
        const data = await callLinkedInApi(account.accessToken, `adTargetingEntities?q=typeahead&facet=${encodeURIComponent(facetUrn)}&query=${encodeURIComponent(query)}&count=20`);
        const results = (data.elements ?? []).map((e: any) => ({ urn: e.urn, name: e.name }));
        return { content: [{ type: "text" as const, text: JSON.stringify(results, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_list_campaign_groups",
    "List all campaign groups (the top-level container for LinkedIn campaigns) in an ad account.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
    },
    async ({ accountId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `adCampaignGroups?q=search&search.account.values[0]=urn:li:sponsoredAccount:${accountId}&count=50`);
        const groups = (data.elements ?? []).map((g: any) => ({
          id: g.id,
          name: g.name,
          status: g.status,
          totalBudget: g.totalBudget,
          runSchedule: g.runSchedule,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(groups, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_organizations",
    "Get the LinkedIn company pages (organizations) associated with the authenticated user. Returns organization IDs needed for sponsored content and targeting.",
    {},
    async () => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `organizationalEntityAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=50`);
        const orgs = (data.elements ?? []).map((e: any) => ({
          organizationUrn: e.organizationalTarget,
          role: e.role,
          state: e.state,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(orgs, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_clone_campaign",
    "Duplicate an existing LinkedIn campaign with a new name.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      sourceCampaignId: z.string().describe("Campaign ID to duplicate"),
      newName: z.string().describe("Name for the cloned campaign"),
    },
    async ({ accountId, sourceCampaignId, newName }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const source = await callLinkedInApi(account.accessToken, `adCampaigns/${sourceCampaignId}`);
        const clone = { ...source, name: newName, status: "PAUSED", id: undefined, changeAuditStamps: undefined, version: undefined };
        delete clone.id; delete clone.changeAuditStamps; delete clone.version;
        const res = await callLinkedInApi(account.accessToken, `adCampaigns?account=urn:li:sponsoredAccount:${accountId}`, "POST", clone);
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Campaign cloned as "${newName}"`, new_campaign: res }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_list_conversions",
    "List conversion tracking rules set up in a LinkedIn Ads account.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
    },
    async ({ accountId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `conversions?q=account&account=urn:li:sponsoredAccount:${accountId}&count=50`);
        const conversions = (data.elements ?? []).map((c: any) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          value: c.value,
          postClickAttributionWindowSize: c.postClickAttributionWindowSize,
          viewThroughAttributionWindowSize: c.viewThroughAttributionWindowSize,
          enabled: c.enabled,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(conversions, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_audience_insights",
    "Get demographic breakdown of the audience reached by a LinkedIn campaign (job title, industry, seniority, company size).",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      campaignId: z.string().describe("Campaign ID to analyse"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
    },
    async ({ accountId, campaignId, startDate, endDate }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const [y1, m1, d1] = startDate.split("-").map(Number);
        const [y2, m2, d2] = endDate.split("-").map(Number);
        const facets = ["MEMBER_COMPANY", "MEMBER_JOB_TITLE", "MEMBER_SENIORITY", "MEMBER_INDUSTRY"];
        const results: Record<string, any[]> = {};
        for (const facet of facets) {
          try {
            const data = await callLinkedInApi(account.accessToken, `adAnalytics?q=analytics&pivot=${facet}&dateRange.start.year=${y1}&dateRange.start.month=${m1}&dateRange.start.day=${d1}&dateRange.end.year=${y2}&dateRange.end.month=${m2}&dateRange.end.day=${d2}&campaigns[0]=urn:li:sponsoredCampaign:${campaignId}&fields=impressions,clicks,pivotValues&count=10`);
            results[facet] = (data.elements ?? []).map((e: any) => ({ segment: e.pivotValues, impressions: e.impressions, clicks: e.clicks }));
          } catch { results[facet] = []; }
        }
        return { content: [{ type: "text" as const, text: JSON.stringify(results, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_analyze_creative_performance",
    "Compare performance across all creatives in a LinkedIn campaign to find best and worst performing ads.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      campaignId: z.string().describe("Campaign ID to analyse"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
    },
    async ({ accountId: _accountId, campaignId, startDate, endDate }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const [y1, m1, d1] = startDate.split("-").map(Number);
        const [y2, m2, d2] = endDate.split("-").map(Number);
        const data = await callLinkedInApi(account.accessToken, `adAnalytics?q=analytics&pivot=CREATIVE&dateRange.start.year=${y1}&dateRange.start.month=${m1}&dateRange.start.day=${d1}&dateRange.end.year=${y2}&dateRange.end.month=${m2}&dateRange.end.day=${d2}&campaigns[0]=urn:li:sponsoredCampaign:${campaignId}&fields=impressions,clicks,costInLocalCurrency,externalWebsiteConversions,pivotValues`);
        const creatives = (data.elements ?? []).map((e: any) => {
          const impressions = e.impressions ?? 0;
          const clicks = e.clicks ?? 0;
          const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) + "%" : "0%";
          return { creativeUrn: e.pivotValues?.[0], impressions, clicks, ctr, spend: e.costInLocalCurrency, conversions: e.externalWebsiteConversions ?? 0 };
        }).sort((a: any, b: any) => (b.conversions - a.conversions) || (b.clicks - a.clicks));
        return { content: [{ type: "text" as const, text: JSON.stringify(creatives, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_enable_campaign",
    "Resume (enable) a paused LinkedIn Ads campaign.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      campaignId: z.string().describe("Campaign ID to enable"),
    },
    async ({ accountId, campaignId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await callLinkedInApi(account.accessToken, `adCampaigns/${campaignId}?account=urn:li:sponsoredAccount:${accountId}`, "PATCH", { patch: { $set: { status: "ACTIVE" } } });
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, status: "ACTIVE", message: `Campaign ${campaignId} enabled.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_analyze_wasted_spend",
    "Find LinkedIn Ads campaigns with high spend but low or zero conversions. Returns actionable recommendations to reduce wasted budget.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
      minSpendUsd: z.number().optional().describe("Minimum spend (in the account currency) to flag as wasted (default 20)"),
    },
    async ({ accountId, startDate, endDate, minSpendUsd = 20 }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const [sy, sm, sd] = startDate.split("-").map(Number);
        const [ey, em, ed] = endDate.split("-").map(Number);
        const campaignsData = await callLinkedInApi(account.accessToken, `adCampaigns?q=search&search.account.values[0]=urn:li:sponsoredAccount:${accountId}&search.status.values[0]=ACTIVE&fields=id,name,status,dailyBudget`);
        const campaigns = campaignsData.elements ?? [];
        const analyticsUrl = `adAnalytics?q=analytics&pivot=CAMPAIGN&dateRange.start.year=${sy}&dateRange.start.month=${sm}&dateRange.start.day=${sd}&dateRange.end.year=${ey}&dateRange.end.month=${em}&dateRange.end.day=${ed}&timeGranularity=ALL&accounts[0]=urn:li:sponsoredAccount:${accountId}&fields=impressions,clicks,costInLocalCurrency,externalWebsiteConversions,pivotValues&count=50`;
        const analyticsData = await callLinkedInApi(account.accessToken, analyticsUrl);
        const byId: Record<string, any> = {};
        for (const e of (analyticsData.elements ?? [])) {
          const id = e.pivotValues?.[0]?.replace("urn:li:sponsoredCampaign:", "");
          if (id) byId[id] = e;
        }
        const analysis = campaigns.map((c: any) => {
          const metrics = byId[c.id] ?? {};
          const spend = parseFloat(metrics.costInLocalCurrency ?? "0");
          const conversions = parseInt(metrics.externalWebsiteConversions ?? "0");
          const clicks = parseInt(metrics.clicks ?? "0");
          const impressions = parseInt(metrics.impressions ?? "0");
          const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) + "%" : "0%";
          const cpa = conversions > 0 ? (spend / conversions).toFixed(2) : null;
          let recommendation = "✅ Performing";
          if (spend >= minSpendUsd && conversions === 0) recommendation = "⛔ PAUSE — high spend, zero conversions";
          else if (spend >= minSpendUsd && conversions < 2) recommendation = "⚠️ Review — low conversions for spend";
          return { campaign_id: c.id, campaign_name: c.name, status: c.status, spend, impressions, clicks, ctr, conversions, cpa, recommendation };
        }).filter((c: any) => c.spend > 0).sort((a: any, b: any) => b.spend - a.spend);
        const wasted = analysis.filter((c: any) => c.recommendation.includes("⛔")).reduce((s: number, c: any) => s + c.spend, 0);
        const atRisk = analysis.filter((c: any) => c.recommendation.includes("⚠️")).reduce((s: number, c: any) => s + c.spend, 0);
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              analysis_period: `${startDate} to ${endDate}`,
              wasted_spend_usd: wasted.toFixed(2),
              at_risk_spend_usd: atRisk.toFixed(2),
              pause_immediately: analysis.filter((c: any) => c.recommendation.includes("⛔")),
              review_needed: analysis.filter((c: any) => c.recommendation.includes("⚠️")),
              performing_well: analysis.filter((c: any) => c.recommendation.includes("✅")),
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_detect_creative_fatigue",
    "Detect creative fatigue in LinkedIn Ads by comparing CTR trends across time periods. Identifies creatives with declining performance that need refreshing.",
    {
      accountId: z.string().describe("LinkedIn Ads account ID (numeric)"),
      campaignId: z.string().describe("Campaign ID to analyze"),
    },
    async ({ accountId, campaignId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const now = new Date();
        const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const p1End = new Date(now); const p1Start = new Date(now);
        p1Start.setDate(p1Start.getDate() - 14); p1End.setDate(p1End.getDate() - 1);
        const p2End = new Date(now); const p2Start = new Date(now);
        p2Start.setDate(p2Start.getDate() - 28); p2End.setDate(p2End.getDate() - 15);
        const [y1s, m1s, d1s] = fmt(p1Start).split("-").map(Number);
        const [y1e, m1e, d1e] = fmt(p1End).split("-").map(Number);
        const [y2s, m2s, d2s] = fmt(p2Start).split("-").map(Number);
        const [y2e, m2e, d2e] = fmt(p2End).split("-").map(Number);
        const fetchPeriod = async (ys: number, ms: number, ds: number, ye: number, me: number, de: number) => {
          const url = `adAnalytics?q=analytics&pivot=CREATIVE&dateRange.start.year=${ys}&dateRange.start.month=${ms}&dateRange.start.day=${ds}&dateRange.end.year=${ye}&dateRange.end.month=${me}&dateRange.end.day=${de}&timeGranularity=ALL&campaigns[0]=urn:li:sponsoredCampaign:${campaignId}&fields=impressions,clicks,costInLocalCurrency,pivotValues`;
          const data = await callLinkedInApi(account.accessToken, url);
          return data.elements ?? [];
        };
        const [recent, previous] = await Promise.all([
          fetchPeriod(y1s, m1s, d1s, y1e, m1e, d1e),
          fetchPeriod(y2s, m2s, d2s, y2e, m2e, d2e),
        ]);
        const prevMap: Record<string, any> = {};
        for (const e of previous) {
          const id = e.pivotValues?.[0];
          if (id) prevMap[id] = e;
        }
        const results = recent.map((e: any) => {
          const id = e.pivotValues?.[0];
          const prev = prevMap[id];
          const ctrNow = e.impressions > 0 ? (e.clicks / e.impressions) * 100 : 0;
          const ctrPrev = prev?.impressions > 0 ? (prev.clicks / prev.impressions) * 100 : 0;
          const ctrDrop = ctrPrev > 0 ? ((ctrPrev - ctrNow) / ctrPrev) * 100 : 0;
          const fatigueStatus = ctrDrop > 30 ? "🔴 High fatigue — refresh creative" : ctrDrop > 15 ? "🟡 Moderate — monitor" : "🟢 Healthy";
          return {
            creative_urn: id,
            recent_ctr: ctrNow.toFixed(3) + "%",
            previous_ctr: ctrPrev.toFixed(3) + "%",
            ctr_drop: ctrDrop.toFixed(1) + "%",
            recent_spend: e.costInLocalCurrency,
            fatigue_status: fatigueStatus,
          };
        });
        const fatigued = results.filter((r: any) => r.fatigue_status.includes("High"));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              campaign_id: campaignId,
              creatives_analyzed: results.length,
              high_fatigue: fatigued.length,
              recommendation: fatigued.length > 0 ? `${fatigued.length} creative(s) showing high fatigue — refresh ad copy and images` : "No significant creative fatigue detected",
              creatives: results,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_campaign_group",
    "Create a new campaign group (portfolio) in LinkedIn Ads to organize related campaigns under a shared budget or objective.",
    {
      accountId: z.string().describe("LinkedIn Ad Account ID (urn:li:sponsoredAccount:XXXXXXXX)"),
      name: z.string().describe("Campaign group name"),
      status: z.enum(["ACTIVE", "ARCHIVED"]).default("ACTIVE"),
      runSchedule: z.object({ start: z.number().describe("Start timestamp (ms since epoch)"), end: z.number().optional() }).optional(),
      totalBudget: z.object({ amount: z.string(), currencyCode: z.string().optional() }).optional().describe("Total lifetime budget"),
    },
    async ({ accountId, name, status, runSchedule, totalBudget }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: any = { account: accountId, name, status, ...(runSchedule ? { runSchedule } : {}), ...(totalBudget ? { totalBudget } : {}) };
        const data = await callLinkedInApi(account.accessToken, "adCampaignGroups", "POST", body) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ id: data.id, name, status, message: `Campaign group "${name}" created successfully.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_update_campaign_group",
    "Update a LinkedIn Ads campaign group — change name, status, budget, or schedule.",
    {
      campaignGroupId: z.string().describe("Campaign group ID (numeric or URN)"),
      name: z.string().optional(),
      status: z.enum(["ACTIVE", "ARCHIVED", "CANCELED"]).optional(),
      totalBudget: z.object({ amount: z.string(), currencyCode: z.string().optional() }).optional(),
    },
    async ({ campaignGroupId, name, status, totalBudget }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignGroupId.startsWith("urn:") ? campaignGroupId : `urn:li:sponsoredCampaignGroup:${campaignGroupId}`;
        const patch: any = {};
        if (name) patch.name = name;
        if (status) patch.status = status;
        if (totalBudget) patch.totalBudget = totalBudget;
        await callLinkedInApi(account.accessToken, `adCampaignGroups/${encodeURIComponent(id)}`, "POST", { patch: { $set: patch } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, campaign_group_id: campaignGroupId, changes: patch }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_pause_campaign_group",
    "Pause a LinkedIn Ads campaign group. All campaigns within the group will stop serving.",
    { campaignGroupId: z.string().describe("Campaign group ID to pause") },
    async ({ campaignGroupId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignGroupId.startsWith("urn:") ? campaignGroupId : `urn:li:sponsoredCampaignGroup:${campaignGroupId}`;
        await callLinkedInApi(account.accessToken, `adCampaignGroups/${encodeURIComponent(id)}`, "POST", { patch: { $set: { status: "CANCELED" } } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, campaign_group_id: campaignGroupId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_campaign",
    "Get detailed information about a single LinkedIn Ads campaign — targeting, bid, budget, creative format, and status.",
    { campaignId: z.string().describe("Campaign ID (numeric or URN)") },
    async ({ campaignId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const data = await callLinkedInApi(account.accessToken, `adCampaigns/${encodeURIComponent(id)}`, "GET") as any;
        return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_pause_creative",
    "Pause a specific LinkedIn Ads creative. The campaign continues running with other active creatives.",
    { creativeId: z.string().describe("Creative ID (numeric or URN)") },
    async ({ creativeId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = creativeId.startsWith("urn:") ? creativeId : `urn:li:sponsoredCreative:${creativeId}`;
        await callLinkedInApi(account.accessToken, `adCreatives/${encodeURIComponent(id)}`, "POST", { patch: { $set: { status: "PAUSED" } } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, creative_id: creativeId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_enable_creative",
    "Enable (unpause) a LinkedIn Ads creative so it resumes serving.",
    { creativeId: z.string().describe("Creative ID (numeric or URN)") },
    async ({ creativeId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = creativeId.startsWith("urn:") ? creativeId : `urn:li:sponsoredCreative:${creativeId}`;
        await callLinkedInApi(account.accessToken, `adCreatives/${encodeURIComponent(id)}`, "POST", { patch: { $set: { status: "ACTIVE" } } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, creative_id: creativeId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_update_budget",
    "Update the daily or total budget of a LinkedIn Ads campaign.",
    {
      campaignId: z.string().describe("Campaign ID (numeric or URN)"),
      dailyBudget: z.object({ amount: z.string(), currencyCode: z.string().optional() }).optional().describe("New daily budget"),
      totalBudget: z.object({ amount: z.string(), currencyCode: z.string().optional() }).optional().describe("New total lifetime budget"),
    },
    async ({ campaignId, dailyBudget, totalBudget }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const patch: any = {};
        if (dailyBudget) patch.dailyBudget = dailyBudget;
        if (totalBudget) patch.totalBudget = totalBudget;
        await callLinkedInApi(account.accessToken, `adCampaigns/${encodeURIComponent(id)}`, "POST", { patch: { $set: patch } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, campaign_id: campaignId, budget_changes: patch }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_lead_form_responses",
    "Get lead gen form submissions for a LinkedIn campaign. Returns form responses with contact info and timestamps.",
    {
      formId: z.string().describe("Lead gen form URN (urn:li:leadGenForm:XXXXXXXX)"),
      startDate: z.string().describe("Start date in YYYY-MM-DD format"),
      endDate: z.string().describe("End date in YYYY-MM-DD format"),
      maxResults: z.number().optional().default(100),
    },
    async ({ formId, startDate, endDate, maxResults }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const start = new Date(startDate).getTime();
        const end = new Date(endDate).getTime();
        const data = await callLinkedInApi(account.accessToken, `leadGenerationForms/${encodeURIComponent(formId)}/submissions?start=0&count=${maxResults}&submittedAfter=${start}&submittedBefore=${end}`, "GET") as any;
        const responses = (data.elements ?? []).map((e: any) => ({
          id: e.id,
          submitted_at: e.submittedAt ? new Date(e.submittedAt).toISOString() : null,
          campaign: e.campaign,
          fields: e.formFieldData ?? [],
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ form_id: formId, total_responses: responses.length, responses }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_conversion",
    "Create a LinkedIn Ads conversion tracking rule for a website event (page view, sign-up, purchase). Returns the insight tag pixel to add to your site.",
    {
      accountId: z.string().describe("LinkedIn Ad Account ID"),
      name: z.string().describe("Conversion name (e.g. 'Demo Request', 'Purchase', 'Sign Up')"),
      type: z.enum(["ADD_TO_CART", "DOWNLOAD", "INSTALL", "KEY_PAGE_VIEW", "LEAD", "PURCHASE", "SIGN_UP", "OTHER"]).describe("Conversion event type"),
      valueInLocalCurrency: z.string().optional().describe("Conversion value (e.g. '50.00')"),
      attributionWindowSize: z.number().optional().default(30).describe("Attribution window in days (default 30)"),
    },
    async ({ accountId, name, type, valueInLocalCurrency, attributionWindowSize }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: any = {
          account: accountId, name, type: `urn:li:adConversionRule:${type}`,
          attributionType: "LAST_TOUCH_BY_CAMPAIGN",
          postClickAttributionWindowSize: attributionWindowSize,
          viewThroughAttributionWindowSize: 7,
          ...(valueInLocalCurrency ? { valueInLocalCurrency } : {}),
        };
        const data = await callLinkedInApi(account.accessToken, "adConversions", "POST", body) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ id: data.id, name, type, message: `Conversion "${name}" created. Add the LinkedIn Insight Tag to your site to start tracking this event.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_demographic_report",
    "Get a detailed demographic breakdown report for LinkedIn Ads — by job title, seniority, company size, industry, job function, or country. Useful for understanding who your ads are reaching.",
    {
      accountId: z.string().describe("LinkedIn Ad Account ID"),
      campaignIds: z.array(z.string()).optional().describe("Filter to specific campaign IDs"),
      dimension: z.enum(["MEMBER_JOB_TITLE", "MEMBER_JOB_FUNCTION", "MEMBER_SENIORITY", "MEMBER_INDUSTRY", "MEMBER_COMPANY_SIZE", "MEMBER_COUNTRY_V2", "MEMBER_REGION_V2"]).default("MEMBER_JOB_TITLE"),
      dateRange: z.object({ start: z.string(), end: z.string() }).describe("Date range { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }"),
    },
    async ({ accountId, campaignIds, dimension, dateRange }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const [syear, smonth, sday] = dateRange.start.split("-").map(Number);
        const [eyear, emonth, eday] = dateRange.end.split("-").map(Number);
        const params: any = {
          q: "analytics", pivot: dimension, timeGranularity: "ALL",
          dateRange: { start: { year: syear, month: smonth, day: sday }, end: { year: eyear, month: emonth, day: eday } },
          fields: "clicks,impressions,costInLocalCurrency,conversions,pivotValues",
          accounts: accountId,
        };
        if (campaignIds?.length) params.campaigns = campaignIds.join(",");
        const qs = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
        const data = await callLinkedInApi(account.accessToken, `adAnalytics?${qs}`, "GET") as any;
        const rows = (data.elements ?? []).map((e: any) => ({
          [dimension.toLowerCase()]: e.pivotValues?.[0],
          impressions: e.impressions,
          clicks: e.clicks,
          spend: e.costInLocalCurrency,
          conversions: e.totalEventFires,
          ctr: e.impressions > 0 ? ((e.clicks / e.impressions) * 100).toFixed(2) + "%" : "0%",
        })).sort((a: any, b: any) => (b.impressions ?? 0) - (a.impressions ?? 0));
        return { content: [{ type: "text" as const, text: JSON.stringify({ account_id: accountId, dimension, date_range: dateRange, rows }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_forecast_reach",
    "Forecast the estimated audience size and weekly reach for a LinkedIn Ads targeting configuration before creating a campaign.",
    {
      accountId: z.string().describe("LinkedIn Ad Account ID"),
      targeting: z.object({
        jobTitles: z.array(z.string()).optional(),
        companySizes: z.array(z.string()).optional(),
        industries: z.array(z.string()).optional(),
        seniorities: z.array(z.string()).optional(),
        geos: z.array(z.string()).optional().describe("Country/region URNs"),
      }).describe("Targeting configuration to forecast"),
    },
    async ({ accountId, targeting }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const targetingCriteria: any = { include: { and: [] }, exclude: { or: [] } };
        if (targeting.geos?.length) targetingCriteria.include.and.push({ or: { "urn:li:adTargetingFacet:locations": targeting.geos } });
        if (targeting.jobTitles?.length) targetingCriteria.include.and.push({ or: { "urn:li:adTargetingFacet:titles": targeting.jobTitles } });
        if (targeting.seniorities?.length) targetingCriteria.include.and.push({ or: { "urn:li:adTargetingFacet:seniorities": targeting.seniorities } });
        if (targeting.companySizes?.length) targetingCriteria.include.and.push({ or: { "urn:li:adTargetingFacet:staffCountRanges": targeting.companySizes } });
        if (targeting.industries?.length) targetingCriteria.include.and.push({ or: { "urn:li:adTargetingFacet:industries": targeting.industries } });
        const data = await callLinkedInApi(account.accessToken, "adTargetingEntities?q=audienceCounts", "POST", { account: accountId, targetingCriteria }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ estimated_audience_size: data.totalAudienceSize, estimated_weekly_impressions: data.estimatedImpressionRange, targeting }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_list_ad_accounts",
    "List all LinkedIn Ads accounts accessible to the authenticated user — useful for agencies managing multiple client accounts.",
    { maxResults: z.number().optional().default(50) },
    async ({ maxResults }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `adAccounts?q=search&search.status.values[0]=ACTIVE&count=${maxResults}`, "GET") as any;
        const accounts = (data.elements ?? []).map((a: any) => ({
          id: a.id,
          name: a.name,
          currency: a.currency,
          status: a.status,
          type: a.type,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: accounts.length, accounts }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_list_matched_audiences",
    "List all matched audiences (contact lists, website retargeting, company lists) in a LinkedIn Ads account.",
    { accountId: z.string().describe("LinkedIn Ad Account ID") },
    async ({ accountId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `dmpSegments?q=account&account=${encodeURIComponent(accountId)}&count=50`, "GET") as any;
        const audiences = (data.elements ?? []).map((a: any) => ({
          id: a.id,
          name: a.name,
          type: a.type,
          status: a.status,
          audience_size: a.audienceSize,
          last_refreshed: a.lastModifiedTime,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: audiences.length, audiences }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_account_info",
    "Get LinkedIn Ads account details — currency, timezone, spend limits, and account status.",
    { accountId: z.string().describe("LinkedIn Ad Account ID (urn:li:sponsoredAccount:XXXXXXXX)") },
    async ({ accountId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = accountId.startsWith("urn:") ? accountId : `urn:li:sponsoredAccount:${accountId}`;
        const data = await callLinkedInApi(account.accessToken, `adAccounts/${encodeURIComponent(id)}`, "GET") as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ id: data.id, name: data.name, currency: data.currency, status: data.status, type: data.type, created_at: data.createdTime }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_archive_campaign",
    "Archive a LinkedIn Ads campaign that is no longer needed. Archived campaigns are hidden from the default view but data is preserved.",
    { campaignId: z.string().describe("Campaign ID to archive") },
    async ({ campaignId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        await callLinkedInApi(account.accessToken, `adCampaigns/${encodeURIComponent(id)}`, "POST", { patch: { $set: { status: "ARCHIVED" } } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ archived: true, campaign_id: campaignId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_campaign_group_analytics",
    "Get performance analytics for a LinkedIn Ads campaign group — shows total spend, impressions, clicks, and conversions rolled up across all campaigns in the group.",
    {
      accountId: z.string().describe("LinkedIn Ad Account ID"),
      campaignGroupId: z.string().describe("Campaign group ID"),
      dateRange: z.object({ start: z.string(), end: z.string() }).describe("Date range { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }"),
    },
    async ({ accountId, campaignGroupId, dateRange }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const groupUrn = campaignGroupId.startsWith("urn:") ? campaignGroupId : `urn:li:sponsoredCampaignGroup:${campaignGroupId}`;
        const [syear, smonth, sday] = dateRange.start.split("-").map(Number);
        const [eyear, emonth, eday] = dateRange.end.split("-").map(Number);
        const qs = `q=analytics&pivot=CAMPAIGN_GROUP&timeGranularity=ALL&dateRange.start.year=${syear}&dateRange.start.month=${smonth}&dateRange.start.day=${sday}&dateRange.end.year=${eyear}&dateRange.end.month=${emonth}&dateRange.end.day=${eday}&fields=clicks,impressions,costInLocalCurrency,conversions,pivotValues&campaignGroups=${encodeURIComponent(groupUrn)}`;
        const data = await callLinkedInApi(account.accessToken, `adAnalytics?${qs}`, "GET") as any;
        const totals = (data.elements ?? []).reduce((acc: any, e: any) => ({
          impressions: (acc.impressions ?? 0) + (e.impressions ?? 0),
          clicks: (acc.clicks ?? 0) + (e.clicks ?? 0),
          spend: (acc.spend ?? 0) + (e.costInLocalCurrency ?? 0),
          conversions: (acc.conversions ?? 0) + (e.totalEventFires ?? 0),
        }), {});
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_group_id: campaignGroupId, date_range: dateRange, totals, elements: data.elements?.length ?? 0 }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_list_images",
    "List all image assets uploaded to a LinkedIn Ads account. Shows dimensions, status, and URNs needed for creating creatives.",
    { accountId: z.string().describe("LinkedIn Ad Account ID") },
    async ({ accountId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callLinkedInApi(account.accessToken, `adImages?q=search&search.account.values[0]=${encodeURIComponent(accountId)}&count=50`, "GET") as any;
        const images = (data.elements ?? []).map((i: any) => ({
          urn: i.id,
          status: i.status,
          download_url: i.downloadUrl,
          created_at: i.created,
          updated_at: i.lastModified,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: images.length, images }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_delete_creative",
    "Delete (permanently remove) a LinkedIn Ads creative. This action cannot be undone. Use linkedin_pause_creative if you want to stop serving temporarily.",
    { creativeId: z.string().describe("Creative ID to delete") },
    async ({ creativeId }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = creativeId.startsWith("urn:") ? creativeId : `urn:li:sponsoredCreative:${creativeId}`;
        await callLinkedInApi(account.accessToken, `adCreatives/${encodeURIComponent(id)}`, "DELETE") as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ deleted: true, creative_id: creativeId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_duplicate_campaign",
    "Duplicate an existing LinkedIn Ads campaign — creates an exact copy with a new name. Useful for A/B testing or scaling a successful campaign to new audiences.",
    {
      campaignId: z.string().describe("Campaign ID to duplicate"),
      newName: z.string().describe("Name for the duplicated campaign"),
      status: z.enum(["ACTIVE", "PAUSED", "DRAFT"]).default("PAUSED").describe("Status of the new duplicate (default PAUSED)"),
    },
    async ({ campaignId, newName, status }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const original = await callLinkedInApi(account.accessToken, `adCampaigns/${encodeURIComponent(id)}`, "GET") as any;
        const { id: _id, changeAuditStamps: _cas, lastModifiedTime: _lmt, createdTime: _ct, version: _v, ...campaignData } = original;
        const body = { ...campaignData, name: newName, status };
        const data = await callLinkedInApi(account.accessToken, "adCampaigns", "POST", body) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ new_campaign_id: data.id, name: newName, status, original_campaign_id: campaignId, message: `Campaign "${newName}" created as a duplicate of ${campaignId}.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_set_bidding",
    "Update the bidding strategy and bid amount for a LinkedIn Ads campaign.",
    {
      campaignId: z.string().describe("Campaign ID"),
      bidType: z.enum(["CPM", "CPC", "ENHANCED_CPC", "TARGET_COST_PER_CLICK", "MAX_CONVERSION"]).describe("Bid strategy type"),
      bidAmount: z.object({ amount: z.string(), currencyCode: z.string().optional() }).optional().describe("Bid amount (required for CPM, CPC, TARGET_COST_PER_CLICK)"),
    },
    async ({ campaignId, bidType, bidAmount }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const id = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const patch: any = { costType: bidType };
        if (bidAmount) patch.unitCost = bidAmount;
        await callLinkedInApi(account.accessToken, `adCampaigns/${encodeURIComponent(id)}`, "POST", { patch: { $set: patch } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, campaign_id: campaignId, bid_type: bidType, bid_amount: bidAmount }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_update_creative",
    "Update a LinkedIn ad creative: change its status (ACTIVE/PAUSED), update the intro text (body copy), or update the call-to-action type.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN (e.g. urn:li:sponsoredAccount:12345)"),
      creativeId: z.string().describe("Creative URN (e.g. urn:li:sponsoredCreative:98765)"),
      status: z.enum(["ACTIVE", "PAUSED", "DRAFT", "ARCHIVED"]).optional().describe("New status for the creative"),
      introductoryText: z.string().optional().describe("New intro/body text (up to 600 chars)"),
      callToActionLabel: z.enum(["APPLY", "DOWNLOAD", "GET_QUOTE", "LEARN_MORE", "REGISTER", "SIGN_UP", "SUBSCRIBE", "VISIT_WEBSITE", "CONTACT_US", "REQUEST_DEMO"]).optional().describe("New CTA button label"),
    },
    async ({ accountId, creativeId, status, introductoryText, callToActionLabel }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const patch: Record<string, any> = {};
        if (status) patch.status = status;
        if (introductoryText) patch.content = { textAd: { text: introductoryText } };
        if (callToActionLabel) patch.variables = { data: { "com.linkedin.ads.SponsoredUpdateCreativeVariables": { callToAction: { actionType: callToActionLabel } } } };
        await callLinkedInApi(account.accessToken, `adCreatives/${encodeURIComponent(creativeId)}`, "POST", { patch: { $set: patch } }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, creative_id: creativeId, changes: { status, introductoryText, callToActionLabel } }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_message_ad",
    "Create a LinkedIn Message Ad (InMail) creative — a personalized message delivered directly to the LinkedIn inbox of targeted members.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN (e.g. urn:li:sponsoredAccount:12345)"),
      campaignId: z.string().describe("Campaign ID or URN to attach this creative to"),
      subject: z.string().describe("Message subject line (max 60 chars)"),
      body: z.string().describe("Message body text (max 1000 chars, supports {firstName} personalization)"),
      senderPersonUrn: z.string().describe("LinkedIn member URN of the sender (e.g. urn:li:person:abc123) — must be a Page Admin"),
      landingPageUrl: z.string().describe("URL users land on when they click the CTA"),
      ctaLabel: z.string().describe("Call-to-action button text (max 20 chars)"),
    },
    async ({ accountId, campaignId, subject, body, senderPersonUrn, landingPageUrl, ctaLabel }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const acctId = accountId ?? (account.metadata as any)?.accountId;
        const campUrn = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const result = await callLinkedInApi(account.accessToken, "adCreatives", "POST", {
          account: acctId,
          campaign: campUrn,
          status: "DRAFT",
          type: "SPONSORED_INMAILS",
          variables: {
            data: {
              "com.linkedin.ads.SponsoredInMailCreativeVariables": {
                sender: senderPersonUrn,
                subject,
                body,
                callToActionLabel: ctaLabel,
                landingPage: { landingPageUrl },
              }
            }
          }
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, creative_id: result.id ?? result.creativeId, message: `Message Ad creative created (DRAFT). Set status to ACTIVE to start delivery.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_conversion_insights",
    "Get conversion performance breakdown by campaign — shows conversion name, type, and conversion counts to understand which campaigns drive the most valuable actions.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN (e.g. urn:li:sponsoredAccount:12345)"),
      dateRange: z.object({ start: z.string().describe("Start date YYYY-MM-DD"), end: z.string().describe("End date YYYY-MM-DD") }).optional(),
    },
    async ({ accountId, dateRange }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const acctId = accountId ?? (account.metadata as any)?.accountId;
        const params = new URLSearchParams({
          q: "analytics", pivot: "CAMPAIGN", timeGranularity: "ALL_TIME",
          dateRange: JSON.stringify(dateRange ?? { start: { year: new Date().getFullYear(), month: 1, day: 1 }, end: { year: new Date().getFullYear(), month: 12, day: 31 } }),
          accounts: acctId,
          fields: "externalWebsiteConversions,dateRange,pivotValues",
        });
        const data = await callLinkedInApi(account.accessToken, `adAnalytics?${params}`, "GET") as any;
        const elements = (data.elements ?? []).map((e: any) => ({
          campaign_urn: e.pivotValues?.[0],
          conversions: e.externalWebsiteConversions,
          date_range: e.dateRange,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ account_id: acctId, campaigns_analyzed: elements.length, conversion_data: elements }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_conversation_ad",
    "Create a LinkedIn Conversation Ad creative — a choose-your-own-path message experience delivered to members' LinkedIn inbox with multiple CTA options.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN (e.g. urn:li:sponsoredAccount:12345)"),
      campaignId: z.string().describe("Campaign ID or URN to attach this creative to"),
      subject: z.string().describe("Opening message subject line (max 60 chars)"),
      introMessage: z.string().describe("Opening message body (max 500 chars)"),
      senderPersonUrn: z.string().describe("LinkedIn member URN of the sender (e.g. urn:li:person:abc123)"),
      ctaOptions: z.array(z.object({
        label: z.string().describe("CTA button text (max 25 chars)"),
        landingPageUrl: z.string().describe("Destination URL for this CTA"),
      })).min(1).max(5).describe("CTA options shown to recipients (1–5 buttons)"),
    },
    async ({ accountId, campaignId, subject, introMessage, senderPersonUrn, ctaOptions }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const acctId = accountId ?? (account.metadata as any)?.accountId;
        const campUrn = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const result = await callLinkedInApi(account.accessToken, "adCreatives", "POST", {
          account: acctId,
          campaign: campUrn,
          status: "DRAFT",
          type: "SPONSORED_MESSAGE",
          variables: {
            data: {
              "com.linkedin.ads.SponsoredMessageCreativeVariables": {
                sender: senderPersonUrn,
                subject,
                introductoryMessage: introMessage,
                callToActions: ctaOptions.map(cta => ({
                  actionType: "VISIT_WEBSITE",
                  callToActionLabel: cta.label,
                  landingPage: { landingPageUrl: cta.landingPageUrl },
                })),
              }
            }
          }
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, creative_id: result.id ?? result.creativeId, cta_count: ctaOptions.length, message: `Conversation Ad creative created (DRAFT) with ${ctaOptions.length} CTA option(s).` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_page_analytics",
    "Get LinkedIn Company Page analytics: follower growth, visitor demographics, post impressions, and engagement metrics.",
    {
      organizationUrn: z.string().describe("LinkedIn organization URN (e.g. urn:li:organization:12345) — get this from linkedin_get_organizations"),
      timeRange: z.enum(["PAST_7_DAYS", "PAST_30_DAYS", "PAST_90_DAYS", "PAST_180_DAYS", "PAST_365_DAYS"]).default("PAST_30_DAYS").describe("Time period for analytics"),
    },
    async ({ organizationUrn, timeRange }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const daysMap: Record<string, number> = { "PAST_7_DAYS": 7, "PAST_30_DAYS": 30, "PAST_90_DAYS": 90, "PAST_180_DAYS": 180, "PAST_365_DAYS": 365 };
        const days = daysMap[timeRange] ?? 30;
        const endMs = Date.now();
        const startMs = endMs - days * 24 * 60 * 60 * 1000;
        const followerParams = new URLSearchParams({ q: "organizationalEntity", organizationalEntity: organizationUrn });
        const visitorParams = new URLSearchParams({ q: "organizationalEntity", organizationalEntity: organizationUrn, timeIntervals: JSON.stringify({ timeGranularityType: "MONTH", startTime: startMs, endTime: endMs }) });
        const [followerData, visitorData] = await Promise.all([
          callLinkedInApi(account.accessToken, `organizationalEntityFollowerStatistics?${followerParams}`, "GET") as any,
          callLinkedInApi(account.accessToken, `organizationalEntityPageStatistics?${visitorParams}`, "GET") as any,
        ]);
        const followerStats = followerData.elements?.[0];
        const pageStats = (visitorData.elements ?? []).slice(0, 6).map((e: any) => ({
          time_period: e.timeRange,
          total_page_views: e.totalPageStatistics?.views?.allPageViews?.pageViews,
          unique_visitors: e.totalPageStatistics?.views?.allPageViews?.uniquePageViews,
          total_clicks: e.totalPageStatistics?.clicks?.mobileCustomButtonClickCounts,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({
          organization_urn: organizationUrn,
          time_range: timeRange,
          total_followers: followerStats?.followerCounts?.organicFollowerCount,
          paid_followers: followerStats?.followerCounts?.paidFollowerCount,
          page_statistics: pageStats,
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_carousel_ad",
    "Create a LinkedIn Carousel Ad creative — a sponsored post with 2–10 swipeable cards, each with its own image, headline, and landing URL. Great for storytelling and product showcases.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN"),
      campaignId: z.string().describe("Campaign ID or URN to attach this creative to"),
      introText: z.string().describe("Lead text shown above the carousel (max 255 chars)"),
      cards: z.array(z.object({
        imageUrn: z.string().describe("LinkedIn image asset URN (upload with linkedin_upload_asset first)"),
        headline: z.string().describe("Card headline (max 45 chars)"),
        landingPageUrl: z.string().describe("Landing page URL for this card"),
        description: z.string().optional().describe("Optional card description (max 70 chars)"),
      })).min(2).max(10).describe("Carousel cards (2–10 items)"),
    },
    async ({ accountId, campaignId, introText, cards }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const acctId = accountId ?? (account.metadata as any)?.accountId;
        const campUrn = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const result = await callLinkedInApi(account.accessToken, "adCreatives", "POST", {
          account: acctId, campaign: campUrn, status: "DRAFT", type: "SPONSORED_UPDATE_CAROUSEL",
          variables: {
            data: {
              "com.linkedin.ads.SponsoredUpdateCreativeVariables": {
                activity: {
                  "com.linkedin.ugc.ShareContent": {
                    shareCommentary: { text: introText },
                    shareMediaCategory: "CAROUSEL",
                    media: cards.map(c => ({
                      status: "READY",
                      media: c.imageUrn,
                      title: { text: c.headline },
                      description: c.description ? { text: c.description } : undefined,
                      landingPage: { landingPageUrl: c.landingPageUrl },
                    })),
                  }
                }
              }
            }
          }
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, creative_id: result.id ?? result.creativeId, cards_count: cards.length, message: `Carousel ad created (DRAFT) with ${cards.length} cards.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_ad_analytics",
    "Get ad (creative)-level analytics: impressions, clicks, CTR, spend, leads, conversions, and CPL broken down per creative for a campaign.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN"),
      campaignId: z.string().describe("Campaign URN or ID to get ad-level data for"),
      startDate: z.object({ year: z.number(), month: z.number(), day: z.number() }).describe("Start date"),
      endDate: z.object({ year: z.number(), month: z.number(), day: z.number() }).describe("End date"),
    },
    async ({ accountId, campaignId, startDate, endDate }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const campUrn = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const params = new URLSearchParams({
          q: "analytics", pivot: "CREATIVE", timeGranularity: "ALL_TIME",
          dateRange: JSON.stringify({ start: startDate, end: endDate }),
          campaigns: campUrn,
          fields: "impressions,clicks,costInLocalCurrency,leadGenerationMailContactInfoShares,externalWebsiteConversions,dateRange,pivotValues",
        });
        const data = await callLinkedInApi(account.accessToken, `adAnalytics?${params}`, "GET") as any;
        const creatives = (data.elements ?? []).map((e: any) => {
          const cost = parseFloat(e.costInLocalCurrency ?? "0");
          const clicks = e.clicks ?? 0;
          const impr = e.impressions ?? 0;
          const leads = e.leadGenerationMailContactInfoShares ?? 0;
          const convs = e.externalWebsiteConversions ?? 0;
          return {
            creative_urn: e.pivotValues?.[0],
            impressions: impr,
            clicks,
            ctr: impr > 0 ? `${((clicks / impr) * 100).toFixed(2)}%` : "0%",
            spend: cost.toFixed(2),
            cpc: clicks > 0 ? (cost / clicks).toFixed(2) : "N/A",
            leads,
            conversions: convs,
            cpl: leads > 0 ? (cost / leads).toFixed(2) : "N/A",
          };
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campaignId, creatives_analyzed: creatives.length, creatives }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_create_document_ad",
    "Create a LinkedIn Document Ad — a sponsored post featuring a downloadable PDF, whitepaper, or presentation. Documents drive high engagement and lead generation.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN"),
      campaignId: z.string().describe("Campaign ID or URN"),
      introText: z.string().describe("Lead text shown above the document (max 255 chars)"),
      documentUrn: z.string().describe("LinkedIn document asset URN (upload the PDF via LinkedIn Asset Upload API first)"),
      documentTitle: z.string().describe("Document display title (max 70 chars)"),
      callToActionLabel: z.enum(["DOWNLOAD", "LEARN_MORE", "GET_STARTED", "SIGN_UP", "REGISTER"]).default("DOWNLOAD"),
    },
    async ({ accountId, campaignId, introText, documentUrn, documentTitle, callToActionLabel }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const acctId = accountId ?? (account.metadata as any)?.accountId;
        const campUrn = campaignId.startsWith("urn:") ? campaignId : `urn:li:sponsoredCampaign:${campaignId}`;
        const result = await callLinkedInApi(account.accessToken, "adCreatives", "POST", {
          account: acctId, campaign: campUrn, status: "DRAFT",
          type: "SPONSORED_UPDATE",
          variables: {
            data: {
              "com.linkedin.ads.SponsoredUpdateCreativeVariables": {
                activity: {
                  "com.linkedin.ugc.ShareContent": {
                    shareCommentary: { text: introText },
                    shareMediaCategory: "DOCUMENT",
                    media: [{
                      status: "READY",
                      media: documentUrn,
                      title: { text: documentTitle },
                    }],
                  }
                },
                callToAction: { actionType: callToActionLabel },
              }
            }
          }
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, creative_id: result.id ?? result.creativeId, document_title: documentTitle, message: "Document Ad created (DRAFT). Set to ACTIVE to start delivery." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_get_account_spend_summary",
    "Get a LinkedIn ad account spend summary: total spend, impressions, clicks, leads, and conversions across all campaigns for a date range.",
    {
      accountId: z.string().optional().describe("LinkedIn ad account URN (e.g. urn:li:sponsoredAccount:12345)"),
      startDate: z.object({ year: z.number(), month: z.number(), day: z.number() }).describe("Start date"),
      endDate: z.object({ year: z.number(), month: z.number(), day: z.number() }).describe("End date"),
    },
    async ({ accountId, startDate, endDate }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const acctId = accountId ?? (account.metadata as any)?.accountId;
        const params = new URLSearchParams({
          q: "analytics", pivot: "ACCOUNT", timeGranularity: "ALL_TIME",
          dateRange: JSON.stringify({ start: startDate, end: endDate }),
          accounts: acctId,
          fields: "impressions,clicks,costInLocalCurrency,leadGenerationMailContactInfoShares,externalWebsiteConversions,oneClickLeads",
        });
        const data = await callLinkedInApi(account.accessToken, `adAnalytics?${params}`, "GET") as any;
        const el = data.elements?.[0] ?? {};
        const cost = parseFloat(el.costInLocalCurrency ?? "0");
        const clicks = el.clicks ?? 0;
        const impr = el.impressions ?? 0;
        const leads = (el.leadGenerationMailContactInfoShares ?? 0) + (el.oneClickLeads ?? 0);
        const convs = el.externalWebsiteConversions ?? 0;
        return { content: [{ type: "text" as const, text: JSON.stringify({
          account_id: acctId,
          date_range: { start: startDate, end: endDate },
          total_spend: cost.toFixed(2),
          impressions: impr,
          clicks,
          ctr: impr > 0 ? `${((clicks / impr) * 100).toFixed(2)}%` : "0%",
          avg_cpc: clicks > 0 ? (cost / clicks).toFixed(2) : "N/A",
          leads: leads,
          cpl: leads > 0 ? (cost / leads).toFixed(2) : "N/A",
          conversions: convs,
          cost_per_conversion: convs > 0 ? (cost / convs).toFixed(2) : "N/A",
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "linkedin_bulk_update_campaign_status",
    "Update the status of multiple LinkedIn campaigns at once — pause, enable, or archive a list of campaigns in a single operation. Ideal for bulk campaign management.",
    {
      campaignIds: z.array(z.string()).min(1).max(20).describe("List of campaign IDs or URNs to update (max 20)"),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "CANCELED"]).describe("New status to apply to all specified campaigns"),
    },
    async ({ campaignIds, status }) => {
      const account = await getLinkedInAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const results = await Promise.allSettled(campaignIds.map(id => {
          const urn = id.startsWith("urn:") ? id : `urn:li:sponsoredCampaign:${id}`;
          return callLinkedInApi(account.accessToken, `adCampaigns/${encodeURIComponent(urn)}`, "POST", { patch: { $set: { status } } });
        }));
        const succeeded = results.filter(r => r.status === "fulfilled").length;
        const failed = results.filter(r => r.status === "rejected").length;
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: campaignIds.length, succeeded, failed, new_status: status, campaign_ids: campaignIds }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("LinkedIn Ads", e) }], isError: true };
      }
    }
  );
}
