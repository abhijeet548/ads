import { platformEnabled, platformOffMessage } from "../../lib/platformKeys.js";
import { withRetry, formatApiError, isRejectedBeforeWrite } from "../../utils/retry.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { AuthContext } from "../server.js";

import { decryptAccountTokens } from "../../lib/tokenCrypto.js";

async function getMetaAccount(userId: string) {
  if (!platformEnabled("meta_ads")) return null; // app keys removed in Administration → Keys & integrations
  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "meta_ads")))
    .limit(1);
  return account ? decryptAccountTokens(account) : null;
}

async function callMetaApi(accessToken: string, path: string, params?: Record<string, string>) {
  return withRetry(async () => {
    const url = new URL(`https://graph.facebook.com/v25.0/${path}`);
    url.searchParams.set("access_token", accessToken);
    if (params) Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`Meta API error ${res.status}: ${await res.text()}`);
    return res.json() as Promise<any>;
  }, { maxAttempts: 3, initialDelayMs: 1000 });
}

async function postMetaApi(accessToken: string, path: string, body: Record<string, any>) {
  return withRetry(async () => {
    const res = await fetch(`https://graph.facebook.com/v25.0/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, access_token: accessToken }),
    });
    const data: any = await res.json();
    if (data.error) {
      // Meta's generic "(#100) Invalid parameter" hides the real reason in error_user_title / error_user_msg.
      const e = data.error;
      const detail = [e.error_subcode ? `subcode ${e.error_subcode}` : "", e.error_user_title, e.error_user_msg].filter(Boolean).join(" — ");
      throw new Error(`Meta API error (#${e.code}): ${e.message}${detail ? ` [${detail}]` : ""}`);
    }
    return data;
  }, { maxAttempts: 3, initialDelayMs: 1000, retryOn: isRejectedBeforeWrite });
}

/** Meta geo_locations from countries / city keys / region keys. Cities and regions replace their country (Meta rejects overlaps). */
export function metaGeoLocations(t: { countries?: string[]; cities?: { key: string; radiusKm?: number }[]; regions?: { key: string }[] }): Record<string, unknown> | null {
  const geo: Record<string, unknown> = {};
  if (t.cities?.length) geo.cities = t.cities.map((c) => ({ key: String(c.key), ...(c.radiusKm ? { radius: c.radiusKm, distance_unit: "kilometer" } : {}) }));
  if (t.regions?.length) geo.regions = t.regions.map((r) => ({ key: String(r.key) }));
  if (!geo.cities && !geo.regions && t.countries?.length) geo.countries = t.countries;
  return Object.keys(geo).length ? geo : null;
}

function noAccount() {
  return { content: [{ type: "text" as const, text: platformEnabled("meta_ads") ? "No Meta Ads account connected. Visit your Digital Rubix dashboard to connect Meta Ads." : platformOffMessage("meta_ads") }], isError: true };
}

export function registerMetaAdsTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "meta_list_campaigns",
    "List all Meta (Facebook/Instagram) Ads campaigns with performance data",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
      limit: z.number().int().min(1).max(500).optional().describe("How many campaigns (default 100, up to 500)"),
    },
    async ({ accountId, status, limit }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const fields = "id,name,status,objective,daily_budget,lifetime_budget,insights{impressions,clicks,spend,cpc,ctr}";
        const params: Record<string, string> = { fields, limit: String(limit ?? 100) };
        if (status) params.effective_status = JSON.stringify([status]);
        const data = await callMetaApi(account.accessToken, `${accountId}/campaigns`, params);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_get_insights",
    "Get performance insights for a Meta Ads account or campaign",
    {
      objectId: z.string().describe("Account ID (act_XXX) or campaign ID"),
      datePreset: z.enum(["today", "yesterday", "last_7d", "last_14d", "last_30d", "this_month", "last_month"]).optional(),
      startDate: z.string().optional().describe("Custom start date YYYY-MM-DD"),
      endDate: z.string().optional().describe("Custom end date YYYY-MM-DD"),
    },
    async ({ objectId, datePreset, startDate, endDate }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const params: Record<string, string> = {
          fields: "campaign_name,impressions,clicks,spend,cpc,ctr,cpm,reach,actions",
          level: "campaign",
        };
        if (datePreset) params.date_preset = datePreset;
        else if (startDate && endDate) params.time_range = JSON.stringify({ since: startDate, until: endDate });
        else params.date_preset = "last_30d";
        const data = await callMetaApi(account.accessToken, `${objectId}/insights`, params);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_pause_campaign",
    "Pause a Meta Ads campaign",
    { campaignId: z.string().describe("Meta campaign ID") },
    async ({ campaignId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await postMetaApi(account.accessToken, campaignId, { status: "PAUSED" });
        return { content: [{ type: "text" as const, text: data.success ? `Campaign ${campaignId} paused.` : JSON.stringify(data) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_enable_campaign",
    "Enable (unpause) a Meta Ads campaign",
    { campaignId: z.string().describe("Meta campaign ID") },
    async ({ campaignId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await postMetaApi(account.accessToken, campaignId, { status: "ACTIVE" });
        return { content: [{ type: "text" as const, text: data.success ? `Campaign ${campaignId} enabled.` : JSON.stringify(data) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_campaign",
    "Create a new Meta Ads campaign. This is step 1 of the Meta campaign creation flow. Follow with meta_create_ad_set, meta_upload_asset, meta_create_ad_creative, then meta_create_ad.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX)"),
      name: z.string().describe("Campaign name"),
      objective: z.enum(["OUTCOME_TRAFFIC", "OUTCOME_ENGAGEMENT", "OUTCOME_LEADS", "OUTCOME_SALES", "OUTCOME_APP_PROMOTION", "OUTCOME_AWARENESS"]),
      status: z.enum(["ACTIVE", "PAUSED"]).default("PAUSED"),
      dailyBudgetCents: z.number().optional().describe("Daily budget in the currency's smallest unit (paise/cents)"),
      specialAdCategories: z.array(z.enum(["HOUSING", "FINANCIAL_PRODUCTS_SERVICES", "EMPLOYMENT", "ISSUES_ELECTIONS_POLITICS"])).default([])
        .describe("Required for housing/credit/employment ads in regions Meta regulates (US, Canada, parts of Europe)"),
      specialAdCategoryCountry: z.array(z.string()).optional().describe("ISO country codes; required when a special ad category is set"),
    },
    async ({ accountId, name, objective, status, dailyBudgetCents, specialAdCategories, specialAdCategoryCountry }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = { name, objective, status, special_ad_categories: specialAdCategories };
        if (specialAdCategories.length) body.special_ad_category_country = specialAdCategoryCountry ?? [];
        if (dailyBudgetCents) body.daily_budget = dailyBudgetCents;
        // Required by Meta when the budget sits on the ad sets. false = each ad set spends exactly its approved budget.
        else body.is_adset_budget_sharing_enabled = false;
        const data = await postMetaApi(account.accessToken, `${accountId}/campaigns`, body);
        return { content: [{ type: "text" as const, text: data.id ? JSON.stringify({ campaign_id: data.id, message: `Campaign "${name}" created. Next: use meta_create_ad_set to define audience and budget.` }) : JSON.stringify(data) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_ad_sets",
    "List ad sets for a Meta Ads campaign or account",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX)"),
      campaignId: z.string().optional().describe("Filter by campaign ID"),
    },
    async ({ accountId, campaignId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const endpoint = campaignId ? `${campaignId}/adsets` : `${accountId}/adsets`;
        const data = await callMetaApi(account.accessToken, endpoint, {
          fields: "id,name,status,daily_budget,targeting,insights{impressions,clicks,spend}"
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_ad_set",
    "Creates a Meta (Facebook/Instagram) ad set with audience targeting inside an existing campaign. Use this AFTER meta_create_campaign. This is where you define who sees the ads (age, location, interests) and how much to spend per day.",
    {
      campaignId: z.string().describe("Meta campaign ID"),
      name: z.string().describe("Ad set name"),
      dailyBudget: z.number().describe("Daily budget in the currency smallest unit (paise for INR, cents for USD): 100000 = INR 1000"),
      optimizationGoal: z.enum(["LINK_CLICKS", "LEAD_GENERATION", "CONVERSIONS", "REACH", "VIDEO_VIEWS", "OFFSITE_CONVERSIONS"]),
      billingEvent: z.enum(["IMPRESSIONS", "LINK_CLICKS"]).default("IMPRESSIONS"),
      bidAmount: z.number().optional().describe("Manual bid in minor currency units"),
      startTime: z.string().optional().describe("ISO 8601 datetime — defaults to now"),
      endTime: z.string().optional().describe("ISO 8601 datetime — optional"),
      targeting: z.object({
        countries: z.array(z.string()).optional().describe("Country codes e.g. ['IN','US'] — leave out when targeting cities/regions inside them"),
        cities: z.array(z.object({ key: z.string(), name: z.string().optional(), radiusKm: z.number().optional() })).optional()
          .describe("Cities by Meta location key (from meta_search_targeting type=locations)"),
        regions: z.array(z.object({ key: z.string(), name: z.string().optional() })).optional()
          .describe("States/regions by Meta location key (from meta_search_targeting type=locations)"),
        ageMin: z.number().default(18),
        ageMax: z.number().default(65),
        genders: z.array(z.number()).optional().describe("1=male, 2=female, omit for all"),
        interests: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
      }).describe("Audience targeting"),
      pixelId: z.string().optional().describe("Meta Pixel ID — required for CONVERSIONS objective"),
      conversionEvent: z.string().optional().describe("e.g. LEAD, PURCHASE — required if objective = CONVERSIONS"),
    },
    async ({ campaignId, name, dailyBudget, optimizationGoal, billingEvent, bidAmount, startTime, endTime, targeting, pixelId, conversionEvent }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const geo = metaGeoLocations(targeting);
        if (!geo) return { content: [{ type: "text" as const, text: "Targeting needs countries, cities or regions." }], isError: true };
        const targetingSpec: Record<string, any> = {
          geo_locations: geo,
          age_min: targeting.ageMin,
          age_max: targeting.ageMax,
        };
        if (targeting.genders?.length) targetingSpec.genders = targeting.genders;
        if (targeting.interests?.length) targetingSpec.flexible_spec = [{ interests: targeting.interests }];
        const body: Record<string, any> = {
          name,
          campaign_id: campaignId,
          daily_budget: dailyBudget,
          optimization_goal: optimizationGoal,
          billing_event: billingEvent,
          targeting: targetingSpec,
          status: "PAUSED",
        };
        if (bidAmount) body.bid_amount = bidAmount;
        if (startTime) body.start_time = startTime;
        if (endTime) body.end_time = endTime;
        if (pixelId && conversionEvent) {
          body.promoted_object = { pixel_id: pixelId, custom_event_type: conversionEvent };
        }
        const campaignData = await callMetaApi(account.accessToken, campaignId, { fields: "account_id" });
        const accountId = campaignData.account_id ? `act_${campaignData.account_id}` : null;
        if (!accountId) throw new Error("Could not determine account ID from campaign");
        const data = await postMetaApi(account.accessToken, `${accountId}/adsets`, body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_set_id: data.id, message: `Ad set "${name}" created. Next: use meta_create_ad_creative to build the visual.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_ad_creative",
    "Builds the visual and copy for a Meta ad. Use this AFTER uploading assets with meta_upload_asset. This defines the image/video, headline, body text, and call-to-action button. Does NOT launch the ad — use meta_create_ad after this.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      name: z.string().describe("Creative name (internal)"),
      format: z.enum(["SINGLE_IMAGE", "SINGLE_VIDEO", "CAROUSEL"]),
      imageHash: z.string().optional().describe("Required for SINGLE_IMAGE — hash from meta_upload_asset"),
      videoId: z.string().optional().describe("Required for SINGLE_VIDEO — ID from meta_upload_asset"),
      headline: z.string().max(40).describe("Ad headline"),
      primaryText: z.string().max(600).describe("Main body text"),
      description: z.string().optional().describe("Link description below headline"),
      callToAction: z.enum(["LEARN_MORE", "SIGN_UP", "GET_QUOTE", "CONTACT_US", "DOWNLOAD"]),
      linkUrl: z.string().describe("Destination URL"),
      pageId: z.string().describe("Facebook Page ID to run the ad from"),
    },
    async ({ accountId, name, format, imageHash, videoId, headline, primaryText, description, callToAction, linkUrl, pageId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const objectStorySpec: Record<string, any> = {
          page_id: pageId,
        };
        if (format === "SINGLE_IMAGE" && imageHash) {
          objectStorySpec.link_data = {
            image_hash: imageHash,
            link: linkUrl,
            message: primaryText,
            name: headline,
            description: description ?? "",
            call_to_action: { type: callToAction },
          };
        } else if (format === "SINGLE_VIDEO" && videoId) {
          objectStorySpec.video_data = {
            video_id: videoId,
            message: primaryText,
            title: headline,
            call_to_action: { type: callToAction, value: { link: linkUrl } },
          };
        }
        const data = await postMetaApi(account.accessToken, `${accountId}/adcreatives`, { name, object_story_spec: objectStorySpec });
        return { content: [{ type: "text" as const, text: JSON.stringify({ creative_id: data.id, message: `Creative "${name}" created. Next: use meta_create_ad to pair this with an ad set.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_ad",
    "The final step in Meta campaign creation. Pairs an ad set (targeting + budget) with a creative (visuals + copy) to create a runnable ad. The ad enters Facebook review after creation.",
    {
      accountId: z.string().describe("Meta ad account ID"),
      adSetId: z.string().describe("Ad set ID"),
      creativeId: z.string().describe("Creative ID from meta_create_ad_creative"),
      name: z.string().describe("Ad name"),
      status: z.enum(["ACTIVE", "PAUSED"]).default("PAUSED"),
    },
    async ({ accountId, adSetId, creativeId, name, status }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await postMetaApi(account.accessToken, `${accountId}/ads`, {
          name,
          adset_id: adSetId,
          creative: { creative_id: creativeId },
          status,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_id: data.id, message: `Ad "${name}" created and is now in Facebook review. Campaign ID will go live after approval (usually within 24 hours).` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_upload_asset",
    "Upload an image or video to the Meta ad account asset library. Downloads the file from the provided URL and re-uploads to Meta. Returns image_hash for images or video_id for videos.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      assetUrl: z.string().describe("Public URL of image (JPG/PNG) or video (MP4)"),
      type: z.enum(["IMAGE", "VIDEO"]),
      name: z.string().describe("Internal name for the asset"),
    },
    async ({ accountId, assetUrl, type, name }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        if (type === "IMAGE") {
          const imgRes = await fetch(assetUrl);
          if (!imgRes.ok) throw new Error(`Failed to download image: ${imgRes.status}`);
          const buffer = await imgRes.arrayBuffer();
          const base64 = Buffer.from(buffer).toString("base64");
          const contentType = imgRes.headers.get("content-type") ?? "image/jpeg";
          const boundary = "----FormBoundary" + Math.random().toString(36).slice(2);
          const body = `--${boundary}\r\nContent-Disposition: form-data; name="access_token"\r\n\r\n${account.accessToken}\r\n--${boundary}\r\nContent-Disposition: form-data; name="bytes"; filename="${name}.jpg"\r\nContent-Type: ${contentType}\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64}\r\n--${boundary}--`;
          const res = await fetch(`https://graph.facebook.com/v25.0/${accountId}/adimages`, {
            method: "POST",
            headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
            body,
          });
          const data: any = await res.json();
          if (data.error) throw new Error(data.error.message);
          const images = data.images ?? {};
          const hash = Object.values(images)[0] as any;
          return { content: [{ type: "text" as const, text: JSON.stringify({ image_hash: hash?.hash, message: `Image "${name}" uploaded. Use this hash in meta_create_ad_creative.` }) }] };
        } else {
          const data = await postMetaApi(account.accessToken, `${accountId}/advideos`, {
            file_url: assetUrl,
            name,
          });
          return { content: [{ type: "text" as const, text: JSON.stringify({ video_id: data.id, message: `Video "${name}" upload initiated. Use this video_id in meta_create_ad_creative.` }) }] };
        }
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_audiences",
    "List saved, custom, and lookalike audiences for a Meta ad account. Claude can reference these IDs when building ad sets.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      type: z.enum(["ALL", "CUSTOM", "LOOKALIKE", "SAVED"]).default("ALL"),
    },
    async ({ accountId, type }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const params: Record<string, string> = {
          fields: "id,name,subtype,approximate_count,delivery_status",
        };
        if (type !== "ALL") params.subtype = type;
        const data = await callMetaApi(account.accessToken, `${accountId}/customaudiences`, params);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_custom_audience",
    "Create a website custom audience using a Meta Pixel. For a simple 'all website visitors in 30 days' audience, Claude should auto-generate the rule object.",
    {
      accountId: z.string().describe("Meta ad account ID"),
      name: z.string().describe("Audience name"),
      pixelId: z.string().describe("Meta Pixel ID"),
      retentionDays: z.number().min(1).max(180).default(30).describe("Lookback window in days (1–180)"),
      eventName: z.string().default("PageView").describe("Pixel event to include e.g. PageView, Lead, Purchase"),
    },
    async ({ accountId, name, pixelId, retentionDays, eventName }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const rule = {
          inclusions: {
            operator: "OR",
            rules: [{
              event_sources: [{ id: pixelId, type: "PIXEL" }],
              retention_seconds: retentionDays * 86400,
              filter: {
                operator: "AND",
                filters: [{ field: "event", operator: "I_CONTAINS", value: eventName }]
              }
            }]
          }
        };
        const data = await postMetaApi(account.accessToken, `${accountId}/customaudiences`, {
          name,
          subtype: "WEBSITE",
          retention_days: retentionDays,
          rule: JSON.stringify(rule),
          pixel_id: pixelId,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ audience_id: data.id, message: `Custom audience "${name}" created. It will start populating within 24 hours.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_update_ad_set",
    "Update an existing Meta ad set's budget, schedule, or targeting. Only fields provided are updated. Useful for scaling budgets, changing audiences, or toggling ad sets.",
    {
      adSetId: z.string().describe("Ad set ID"),
      dailyBudget: z.number().optional().describe("New daily budget in minor currency units"),
      status: z.enum(["ACTIVE", "PAUSED"]).optional(),
      startTime: z.string().optional().describe("New start time ISO 8601"),
      endTime: z.string().optional().describe("New end time ISO 8601"),
      bidAmount: z.number().optional().describe("New manual bid"),
    },
    async ({ adSetId, dailyBudget, status, startTime, endTime, bidAmount }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const updates: Record<string, any> = {};
        if (dailyBudget !== undefined) updates.daily_budget = dailyBudget;
        if (status) updates.status = status;
        if (startTime) updates.start_time = startTime;
        if (endTime) updates.end_time = endTime;
        if (bidAmount !== undefined) updates.bid_amount = bidAmount;
        if (Object.keys(updates).length === 0) return { content: [{ type: "text" as const, text: "No updates provided." }] };
        const data = await postMetaApi(account.accessToken, adSetId, updates);
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: data.success, message: `Ad set ${adSetId} updated.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_duplicate",
    "Duplicate a Meta campaign, ad set, or ad. Preserves all settings. For campaigns, also duplicates all child ad sets and ads.",
    {
      objectType: z.enum(["CAMPAIGN", "AD_SET", "AD"]),
      objectId: z.string().describe("ID of the object to duplicate"),
      newName: z.string().describe("Name for the duplicate"),
      status: z.enum(["ACTIVE", "PAUSED"]).default("PAUSED"),
    },
    async ({ objectType, objectId, newName, status }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const endpoint = objectType === "CAMPAIGN" ? `${objectId}/copies`
          : objectType === "AD_SET" ? `${objectId}/copies`
          : `${objectId}/copies`;
        const data = await postMetaApi(account.accessToken, endpoint, {
          status_option: status === "PAUSED" ? "PAUSED" : "ACTIVE",
          rename_options: { rename_suffix: ` - Copy` },
        });
        const newId = data.copied_campaign_id ?? data.copied_adset_id ?? data.copied_ad_id;
        return { content: [{ type: "text" as const, text: JSON.stringify({ new_object_id: newId, message: `${objectType} duplicated successfully. New ID: ${newId}` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_get_account_info",
    "Get Meta ad account details including timezone, currency, pixels, and Facebook Pages. Claude must call this first to know the currency (INR vs USD) before showing budget values to the user.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
    },
    async ({ accountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, accountId, {
          fields: "id,name,currency,timezone_name,account_status,funding_source_details"
        });
        const pixels = await callMetaApi(account.accessToken, `${accountId}/adspixels`, { fields: "id,name" });
        const pages = await callMetaApi(account.accessToken, "me/accounts", { fields: "id,name" });
        return { content: [{ type: "text" as const, text: JSON.stringify({ account_id: data.id, name: data.name, currency: data.currency, timezone: data.timezone_name, account_status: data.account_status, pixels: pixels.data ?? [], pages: pages.data ?? [], funding_source: data.funding_source_details }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_update_campaign",
    "Update an existing Meta campaign — change name, status, budget, or objective.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      campaignId: z.string().describe("Campaign ID to update"),
      name: z.string().optional().describe("New campaign name"),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional().describe("New status"),
      dailyBudget: z.number().optional().describe("New daily budget in account currency (smallest unit, e.g. paise for INR)"),
      lifetimeBudget: z.number().optional().describe("New lifetime budget in account currency"),
    },
    async ({ accountId: _accountId, campaignId, name, status, dailyBudget, lifetimeBudget }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {};
        if (name) body.name = name;
        if (status) body.status = status;
        if (dailyBudget) body.daily_budget = String(dailyBudget);
        if (lifetimeBudget) body.lifetime_budget = String(lifetimeBudget);
        const data = await postMetaApi(account.accessToken, campaignId, body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: data.success, campaign_id: campaignId, message: "Campaign updated successfully." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_update_ad",
    "Update an existing Meta ad — change its name, status, or creative.",
    {
      adId: z.string().describe("Ad ID to update"),
      name: z.string().optional().describe("New ad name"),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional().describe("New status"),
      creativeId: z.string().optional().describe("New creative ID to swap in"),
    },
    async ({ adId, name, status, creativeId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {};
        if (name) body.name = name;
        if (status) body.status = status;
        if (creativeId) body.creative = { creative_id: creativeId };
        const data = await postMetaApi(account.accessToken, adId, body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: data.success, ad_id: adId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_pixels",
    "List all Meta Pixels (tracking codes) connected to an ad account.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
    },
    async ({ accountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${accountId}/adspixels`, { fields: "id,name,creation_time,last_fired_time,is_unavailable" });
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_instagram_accounts",
    "List Instagram accounts connected to the Meta Business account.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
    },
    async ({ accountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${accountId}/instagram_accounts`, { fields: "id,username,profile_pic,followers_count,media_count" });
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_search_targeting",
    "Search Meta targeting options by keyword: interests/behaviours, or locations (cities, regions, countries) to get the location keys ad sets need.",
    {
      query: z.string().describe("Keyword to search e.g. 'real estate', 'cricket', or a place name like 'Noida' when type = locations"),
      type: z.enum(["interests", "behaviors", "demographics", "locations"]).default("interests").describe("Targeting type"),
      accountId: z.string().describe("Meta ad account ID for context (act_XXXXXXX)"),
    },
    async ({ query, type, accountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        if (type === "locations") {
          const geo = await callMetaApi(account.accessToken, `search`, {
            type: "adgeolocation", q: query, location_types: JSON.stringify(["city", "region", "country"]), limit: "10",
          }) as any;
          const results = (geo.data ?? []).map((g: any) => ({
            key: String(g.key), name: g.name, type: g.type, region: g.region, countryCode: g.country_code, countryName: g.country_name,
          }));
          return { content: [{ type: "text" as const, text: JSON.stringify({ query, type, results }, null, 2) }] };
        }
        const data = await callMetaApi(account.accessToken, `search`, {
          type: "adinterestsuggestion",
          interest_list: JSON.stringify([query]),
          account_id: accountId,
        }).catch(() => null) as any;
        const suggestData = await callMetaApi(account.accessToken, `search`, {
          type: "adinterest",
          q: query,
          account_id: accountId,
        });
        const results = (suggestData.data ?? []).map((item: any) => ({
          id: item.id,
          name: item.name,
          audienceSize: item.audience_size,
          type: item.type,
          path: item.path?.join(" > "),
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ query, type, results }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_detect_creative_fatigue",
    "Detect creative fatigue by comparing ad frequency vs CTR. High frequency + declining CTR = fatigued creative that needs refreshing.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      campaignId: z.string().optional().describe("Filter by specific campaign ID"),
      lookbackDays: z.number().optional().describe("Days to analyse (default 14)"),
    },
    async ({ accountId, campaignId, lookbackDays = 14 }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const since = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
        const until = new Date().toISOString().slice(0, 10);
        const filterParam = campaignId ? JSON.stringify([{ field: "campaign.id", operator: "EQUAL", value: campaignId }]) : "[]";
        const data = await callMetaApi(account.accessToken, `${accountId}/ads`, {
          fields: `id,name,creative{id,name},insights.time_range({"since":"${since}","until":"${until}"}){impressions,clicks,ctr,frequency,spend,reach}`,
          filtering: filterParam,
          limit: "50",
        });
        const ads = (data.data ?? []).map((ad: any) => {
          const ins = ad.insights?.data?.[0] ?? {};
          const freq = parseFloat(ins.frequency ?? "0");
          const ctr = parseFloat(ins.ctr ?? "0");
          const fatigue = freq > 3 && ctr < 1 ? "🔴 HIGH FATIGUE — refresh creative immediately" : freq > 2 ? "🟡 MODERATE — monitor closely" : "🟢 HEALTHY";
          return { adId: ad.id, adName: ad.name, frequency: freq.toFixed(2), ctr: ctr.toFixed(2) + "%", impressions: ins.impressions, spend: ins.spend, reach: ins.reach, fatigueStatus: fatigue };
        });
        const fatigued = ads.filter((a: any) => a.fatigueStatus.includes("HIGH"));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total_ads: ads.length, fatigued_count: fatigued.length, ads }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_analyze_wasted_spend",
    "Find Meta ad sets spending budget with poor performance (high cost, low CTR, zero purchases/leads). Returns ranked waste analysis with recommendations.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      lookbackDays: z.number().optional().describe("Days to analyse (default 30)"),
    },
    async ({ accountId, lookbackDays = 30 }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const since = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
        const until = new Date().toISOString().slice(0, 10);
        const data = await callMetaApi(account.accessToken, `${accountId}/adsets`, {
          fields: `id,name,status,insights.time_range({"since":"${since}","until":"${until}"}){impressions,clicks,ctr,spend,actions,cost_per_action_type}`,
          limit: "50",
        });
        const adSets = (data.data ?? []).map((as: any) => {
          const ins = as.insights?.data?.[0] ?? {};
          const spend = parseFloat(ins.spend ?? "0");
          const actions = (ins.actions ?? []);
          const purchases = actions.find((a: any) => a.action_type === "purchase")?.value ?? 0;
          const leads = actions.find((a: any) => a.action_type === "lead")?.value ?? 0;
          const clicks = parseInt(ins.clicks ?? "0");
          const ctr = parseFloat(ins.ctr ?? "0");
          const isWasted = spend > 500 && parseInt(purchases) === 0 && parseInt(leads) === 0;
          const recommendation = isWasted ? "⛔ Pause — spending with no conversions" : ctr < 0.5 ? "⚠️ Fix creative — very low CTR" : "✅ Performing";
          return { adSetId: as.id, name: as.name, status: as.status, spend, clicks, ctr: ctr.toFixed(2) + "%", purchases, leads, recommendation };
        }).sort((a: any, b: any) => b.spend - a.spend);
        const wastedTotal = adSets.filter((a: any) => a.recommendation.includes("⛔")).reduce((s: number, a: any) => s + a.spend, 0);
        return { content: [{ type: "text" as const, text: JSON.stringify({ wasted_spend: wastedTotal.toFixed(2), adsets: adSets }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_lead_forms",
    "List Meta Instant Experience lead gen forms connected to a Facebook Page.",
    {
      pageId: z.string().describe("Facebook Page ID (from meta_get_account_info pages list)"),
    },
    async ({ pageId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${pageId}/leadgen_forms`, { fields: "id,name,status,leads_count,created_time,questions" });
        return { content: [{ type: "text" as const, text: JSON.stringify(data.data ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_optimize_placements",
    "Analyse placement-level performance (Facebook Feed, Instagram, Reels, Stories, etc.) to identify best and worst performing placements.",
    {
      accountId: z.string().describe("Meta ad account ID (act_XXXXXXX)"),
      campaignId: z.string().optional().describe("Filter by specific campaign"),
      lookbackDays: z.number().optional().describe("Days to analyse (default 30)"),
    },
    async ({ accountId, campaignId, lookbackDays = 30 }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const since = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
        const until = new Date().toISOString().slice(0, 10);
        const level = campaignId ? "adset" : "account";
        const filterParam = campaignId ? JSON.stringify([{ field: "campaign.id", operator: "EQUAL", value: campaignId }]) : "[]";
        const data = await callMetaApi(account.accessToken, `${accountId}/insights`, {
          level,
          breakdowns: "publisher_platform,platform_position",
          fields: "impressions,clicks,ctr,spend,actions,cost_per_action_type",
          time_range: JSON.stringify({ since, until }),
          filtering: filterParam,
          limit: "50",
        });
        const placements = (data.data ?? []).map((p: any) => ({
          platform: p.publisher_platform,
          position: p.platform_position,
          impressions: p.impressions,
          clicks: p.clicks,
          ctr: parseFloat(p.ctr ?? "0").toFixed(2) + "%",
          spend: p.spend,
          conversions: (p.actions ?? []).find((a: any) => ["purchase", "lead", "complete_registration"].includes(a.action_type))?.value ?? 0,
        })).sort((a: any, b: any) => parseFloat(b.spend) - parseFloat(a.spend));
        return { content: [{ type: "text" as const, text: JSON.stringify(placements, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_get_audience_insights",
    "Get audience demographic breakdown for a Meta Ads account — performance split by age, gender, region, or country. Use this to understand which audiences are converting and where to focus targeting.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      campaignId: z.string().optional().describe("Filter to a specific campaign ID"),
      breakdown: z.enum(["age", "gender", "region", "country", "publisher_platform"]).optional().describe("Demographic dimension to break down by (default: age)"),
      lookbackDays: z.number().optional().describe("Days to analyze (default 30)"),
    },
    async ({ accountId, campaignId, breakdown = "age", lookbackDays = 30 }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const since = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
        const until = new Date().toISOString().slice(0, 10);
        const params: Record<string, string> = {
          fields: "impressions,clicks,spend,actions,cost_per_action_type",
          time_range: JSON.stringify({ since, until }),
          breakdowns: breakdown,
          level: campaignId ? "adset" : "account",
          limit: "50",
        };
        if (campaignId) params.filtering = JSON.stringify([{ field: "campaign.id", operator: "EQUAL", value: campaignId }]);
        const data = await callMetaApi(account.accessToken, `${accountId}/insights`, params);
        const segments = (data.data ?? []).map((item: any) => {
          const conversions = (item.actions ?? []).find((a: any) => ["purchase", "lead", "complete_registration", "offsite_conversion"].includes(a.action_type))?.value ?? 0;
          const spend = parseFloat(item.spend ?? "0");
          const cpa = conversions > 0 ? (spend / parseInt(conversions)).toFixed(2) : null;
          return {
            [breakdown]: item[breakdown],
            impressions: item.impressions,
            clicks: item.clicks,
            ctr: item.clicks && item.impressions ? ((parseInt(item.clicks) / parseInt(item.impressions)) * 100).toFixed(2) + "%" : "0%",
            spend,
            conversions: parseInt(conversions),
            cpa,
            efficiency: !cpa ? "No conversions" : parseFloat(cpa) < 30 ? "🟢 Excellent" : parseFloat(cpa) < 80 ? "🟡 Average" : "🔴 High CPA",
          };
        }).sort((a: any, b: any) => b.spend - a.spend);
        const totalSpend = segments.reduce((s: number, a: any) => s + a.spend, 0);
        const withShare = segments.map((s: any) => ({ ...s, spend_share: totalSpend > 0 ? ((s.spend / totalSpend) * 100).toFixed(1) + "%" : "0%" }));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              breakdown_dimension: breakdown,
              period: `Last ${lookbackDays} days`,
              total_spend: totalSpend.toFixed(2),
              segments: withShare,
              top_segment: withShare[0]?.[breakdown] ?? "N/A",
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_ads",
    "List all ads in a Meta Ads account, campaign, or ad set. Shows ad name, status, creative type, and performance metrics.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      campaignId: z.string().optional().describe("Filter to a specific campaign"),
      adSetId: z.string().optional().describe("Filter to a specific ad set"),
      status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
    },
    async ({ accountId, campaignId, adSetId, status }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const endpoint = adSetId ? `${adSetId}/ads` : campaignId ? `${campaignId}/ads` : `${accountId}/ads`;
        const params: Record<string, string> = { fields: "id,name,status,effective_status,creative{id,name,object_type,effective_object_story_id},insights{impressions,clicks,spend,ctr,cpc,actions}", limit: "50" };
        if (status) params.effective_status = JSON.stringify([status]);
        const data = await callMetaApi(account.accessToken, endpoint, params);
        const ads = (data.data ?? []).map((ad: any) => {
          const ins = ad.insights?.data?.[0] ?? {};
          const conversions = (ins.actions ?? []).find((a: any) => ["purchase", "lead", "complete_registration"].includes(a.action_type))?.value ?? 0;
          return {
            id: ad.id,
            name: ad.name,
            status: ad.status,
            creative_type: ad.creative?.object_type,
            impressions: ins.impressions ?? 0,
            clicks: ins.clicks ?? 0,
            ctr: ins.ctr ? parseFloat(ins.ctr).toFixed(2) + "%" : "0%",
            cpc: ins.cpc,
            spend: ins.spend ?? "0",
            conversions,
          };
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ total_ads: ads.length, ads }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_custom_conversions",
    "List all custom conversions defined in a Meta Ads account. Custom conversions are URL-rule-based events for tracking specific actions like thank-you pages or product pages.",
    { accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)") },
    async ({ accountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${accountId}/customconversions`, {
          fields: "id,name,description,pixel,event_source_url,rule,custom_event_type,retention_days,stats"
        });
        const conversions = (data.data ?? []).map((c: any) => ({
          id: c.id,
          name: c.name,
          event_type: c.custom_event_type,
          pixel_id: c.pixel?.id,
          url_rule: c.event_source_url,
          retention_days: c.retention_days,
          last_fired_time: c.stats?.last_fired_time,
          count_last_28d: c.stats?.count_28d,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: conversions.length, custom_conversions: conversions }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_custom_conversion",
    "Create a custom conversion in Meta Ads based on a URL rule or pixel event. Custom conversions let you track specific pages visited or events without modifying your pixel code.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      name: z.string().describe("Custom conversion name (e.g. 'Thank You Page', 'Product Purchase')"),
      pixelId: z.string().describe("Pixel ID to attach the conversion to"),
      rule: z.string().describe("JSON rule string (e.g. '{\"url\":{\"i_contains\":\"thank-you\"}}')"),
      customEventType: z.enum(["ADD_TO_CART", "COMPLETE_REGISTRATION", "CONTACT", "CUSTOMIZE_PRODUCT", "DONATE", "FIND_LOCATION", "INITIATED_CHECKOUT", "LEAD", "PURCHASE", "SCHEDULE", "SEARCH", "START_TRIAL", "SUBMIT_APPLICATION", "SUBSCRIBE", "VIEW_CONTENT", "OTHER"]).default("PURCHASE"),
      retentionDays: z.number().optional().default(30),
      defaultConversionValue: z.number().optional().describe("Default monetary value per conversion"),
    },
    async ({ accountId, name, pixelId, rule, customEventType, retentionDays, defaultConversionValue }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: any = { name, pixel: pixelId, rule, custom_event_type: customEventType, retention_days: retentionDays };
        if (defaultConversionValue) body.default_conversion_value = defaultConversionValue;
        const data = await postMetaApi(account.accessToken, `${accountId}/customconversions`, body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ id: data.id, name, event_type: customEventType, pixel_id: pixelId, message: `Custom conversion "${name}" created. It will fire when visitors match the URL rule.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_get_creative",
    "Get details of a specific Meta Ads creative — image/video URL, ad copy, call-to-action, and format. Useful for auditing or duplicating creatives.",
    {
      creativeId: z.string().describe("Creative ID to retrieve"),
    },
    async ({ creativeId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, creativeId, {
          fields: "id,name,object_type,status,thumbnail_url,image_url,body,title,call_to_action_type,object_story_spec,asset_feed_spec,effective_object_story_id"
        });
        return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_images",
    "List all images uploaded to a Meta Ads account library. Shows image hash, dimensions, URL, and upload status. Image hashes are needed for creating ad creatives.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      status: z.enum(["ACTIVE", "DELETED"]).optional().default("ACTIVE"),
      limit: z.number().optional().default(50),
    },
    async ({ accountId, status, limit }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${accountId}/adimages`, {
          fields: "hash,name,status,width,height,url,url_128,created_time",
          status_list: JSON.stringify([status]),
          limit: String(limit),
        });
        const images = (data.data ?? []).map((img: any) => ({
          hash: img.hash,
          name: img.name,
          status: img.status,
          dimensions: `${img.width}x${img.height}`,
          url: img.url,
          thumbnail: img.url_128,
          created_at: img.created_time,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: images.length, images }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_videos",
    "List all videos uploaded to a Meta Ads account library. Shows video ID, title, duration, thumbnails, and status. Video IDs are needed for video ad creatives.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      limit: z.number().optional().default(25),
    },
    async ({ accountId, limit }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${accountId}/advideos`, {
          fields: "id,title,description,length,thumbnails,status,created_time",
          limit: String(limit),
        });
        const videos = (data.data ?? []).map((v: any) => ({
          id: v.id,
          title: v.title,
          description: v.description,
          duration_seconds: v.length,
          status: v.status?.video_status,
          thumbnail: v.thumbnails?.data?.[0]?.uri,
          created_at: v.created_time,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: videos.length, videos }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_lead_ad_campaign",
    "Create a complete Meta lead generation campaign (OUTCOME_LEADS objective) end-to-end — campaign, ad set with lead form targeting, and a lead ad creative. Ideal for capturing prospects without sending them to a website.",
    {
      accountId: z.string().describe("Meta Ads account ID (act_XXXXXXXXX format)"),
      campaignName: z.string().describe("Campaign name"),
      adSetName: z.string().describe("Ad set name"),
      adName: z.string().describe("Ad name"),
      dailyBudgetCents: z.number().describe("Daily budget in cents (e.g. 5000 = $50/day)"),
      leadFormId: z.string().describe("Lead gen form ID — create one in Meta Business Manager or use meta_list_lead_forms"),
      pageId: z.string().describe("Facebook Page ID to run the ads from"),
      imageHash: z.string().describe("Image hash from your ad library — use meta_list_images to find it"),
      adTitle: z.string().max(40).describe("Ad headline (max 40 chars)"),
      adBody: z.string().max(125).describe("Ad primary text (max 125 chars)"),
      geoLocations: z.object({ countries: z.array(z.string()).optional(), cities: z.array(z.object({ key: z.string(), name: z.string().optional(), radiusKm: z.number().optional() })).optional(), regions: z.array(z.object({ key: z.string(), name: z.string().optional() })).optional() }).describe("Geo targeting: countries, or cities/regions by Meta location key"),
      ageMin: z.number().optional().default(18),
      ageMax: z.number().optional().default(65),
      specialAdCategories: z.array(z.enum(["HOUSING", "FINANCIAL_PRODUCTS_SERVICES", "EMPLOYMENT"])).default([]),
      specialAdCategoryCountry: z.array(z.string()).optional(),
    },
    async ({ accountId, campaignName, adSetName, adName, dailyBudgetCents, leadFormId, pageId, imageHash, adTitle, adBody, geoLocations, ageMin, ageMax, specialAdCategories, specialAdCategoryCountry }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      const leadGeo = metaGeoLocations(geoLocations);
      if (!leadGeo) return { content: [{ type: "text" as const, text: "Targeting needs countries, cities or regions." }], isError: true };
      try {
        const campData = await postMetaApi(account.accessToken, `${accountId}/campaigns`, {
          name: campaignName, objective: "OUTCOME_LEADS", status: "PAUSED",
          special_ad_categories: specialAdCategories,
          is_adset_budget_sharing_enabled: false, // required with ad-set budgets; keeps each ad set's budget exact
          ...(specialAdCategories.length ? { special_ad_category_country: specialAdCategoryCountry ?? [] } : {}),
        });
        const campId = campData.id;
        const adSetData = await postMetaApi(account.accessToken, `${accountId}/adsets`, {
          name: adSetName, campaign_id: campId, daily_budget: dailyBudgetCents,
          billing_event: "IMPRESSIONS", optimization_goal: "LEAD_GENERATION",
          targeting: { geo_locations: leadGeo, age_min: ageMin, age_max: ageMax },
          status: "PAUSED",
        });
        const adSetId = adSetData.id;
        const creativeData = await postMetaApi(account.accessToken, `${accountId}/adcreatives`, {
          name: `${adName} Creative`,
          object_story_spec: {
            page_id: pageId,
            link_data: {
              image_hash: imageHash, name: adTitle, message: adBody,
              call_to_action: { type: "SIGN_UP", value: { lead_gen_form_id: leadFormId } },
            },
          },
        });
        const creativeId = creativeData.id;
        const adData = await postMetaApi(account.accessToken, `${accountId}/ads`, {
          name: adName, adset_id: adSetId, creative: { creative_id: creativeId }, status: "PAUSED",
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: campId, ad_set_id: adSetId, creative_id: creativeId, ad_id: adData.id, objective: "OUTCOME_LEADS", status: "PAUSED", message: `Lead ad campaign "${campaignName}" created end-to-end. All entities are paused — review and enable when ready to launch.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_get_video_insights",
    "Get video-specific performance metrics for Meta Ads — 3-second views, 10-second views, 25/50/75/95/100% completion rates, thumbstop ratio, and average watch time.",
    {
      adId: z.string().describe("Ad ID containing the video"),
      dateRange: z.enum(["last_7d", "last_14d", "last_30d", "last_90d"]).default("last_30d"),
    },
    async ({ adId, dateRange }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const since = dateRange === "last_7d" ? 7 : dateRange === "last_14d" ? 14 : dateRange === "last_90d" ? 90 : 30;
        const sinceDate = new Date(Date.now() - since * 86400000).toISOString().split("T")[0];
        const data = await callMetaApi(account.accessToken, `${adId}/insights`, {
          fields: "impressions,spend,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p95_watched_actions,video_p100_watched_actions,video_avg_time_watched_actions,video_thruplay_watched_actions",
          time_range: JSON.stringify({ since: sinceDate, until: new Date().toISOString().split("T")[0] }),
        });
        const ins = data.data?.[0] ?? {};
        const getCount = (arr: any[]) => arr?.[0]?.value ?? 0;
        const impressions = parseInt(ins.impressions ?? "0");
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              ad_id: adId,
              impressions,
              spend: ins.spend ?? "0",
              video_metrics: {
                p25_views: getCount(ins.video_p25_watched_actions),
                p50_views: getCount(ins.video_p50_watched_actions),
                p75_views: getCount(ins.video_p75_watched_actions),
                p95_views: getCount(ins.video_p95_watched_actions),
                p100_views: getCount(ins.video_p100_watched_actions),
                thruplays: getCount(ins.video_thruplay_watched_actions),
                avg_watch_time_seconds: getCount(ins.video_avg_time_watched_actions),
              },
              completion_rate_pct: impressions > 0 ? ((getCount(ins.video_p100_watched_actions) / impressions) * 100).toFixed(2) + "%" : "0%",
              thumbstop_rate_pct: impressions > 0 ? ((getCount(ins.video_p25_watched_actions) / impressions) * 100).toFixed(2) + "%" : "0%",
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_ad_accounts",
    "List all Meta Ads accounts accessible to the authenticated user — for agencies or users managing multiple ad accounts across different businesses.",
    { limit: z.number().optional().default(50) },
    async ({ limit }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, "me/adaccounts", {
          fields: "id,name,account_id,account_status,currency,timezone_name,business,spend_cap,amount_spent",
          limit: String(limit),
        });
        const accounts = (data.data ?? []).map((a: any) => ({
          id: a.id,
          name: a.name,
          account_id: a.account_id,
          status: a.account_status === 1 ? "ACTIVE" : a.account_status === 2 ? "DISABLED" : "OTHER",
          currency: a.currency,
          timezone: a.timezone_name,
          business: a.business?.name,
          total_spent: a.amount_spent ? (parseInt(a.amount_spent) / 100).toFixed(2) : "0",
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: accounts.length, accounts }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_pause_ad",
    "Pause a specific Meta ad. The ad set and campaign continue running — only this ad stops serving.",
    {
      adId: z.string().describe("Ad ID to pause"),
    },
    async ({ adId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await postMetaApi(account.accessToken, adId, { status: "PAUSED" });
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, ad_id: adId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_enable_ad",
    "Enable (unpause) a paused Meta ad so it resumes serving within its ad set.",
    {
      adId: z.string().describe("Ad ID to enable"),
    },
    async ({ adId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await postMetaApi(account.accessToken, adId, { status: "ACTIVE" });
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, ad_id: adId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_pause_ad_set",
    "Pause a Meta ad set. All ads within it stop serving, but the campaign continues.",
    { adSetId: z.string().describe("Ad set ID to pause") },
    async ({ adSetId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await postMetaApi(account.accessToken, adSetId, { status: "PAUSED" });
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, ad_set_id: adSetId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_enable_ad_set",
    "Enable (unpause) a paused Meta ad set so its ads resume serving.",
    { adSetId: z.string().describe("Ad set ID to enable") },
    async ({ adSetId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await postMetaApi(account.accessToken, adSetId, { status: "ACTIVE" });
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, ad_set_id: adSetId }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_update_ad_set_targeting",
    "Update the targeting on an existing Meta ad set: age range, genders, geo locations, interests, custom audiences, or device platforms.",
    {
      adSetId: z.string().describe("Ad set ID to update"),
      ageMin: z.number().min(18).max(65).optional().describe("Minimum age (18–65)"),
      ageMax: z.number().min(18).max(65).optional().describe("Maximum age (18–65)"),
      genders: z.array(z.number()).optional().describe("Gender targeting: 1=male, 2=female, empty=all"),
      countries: z.array(z.string()).optional().describe("ISO 2-letter country codes (e.g. ['US', 'GB', 'CA'])"),
      cities: z.array(z.object({ key: z.string(), name: z.string() })).optional().describe("City targeting — each item has 'key' (from Meta Targeting Search) and 'name'"),
      interestIds: z.array(z.string()).optional().describe("Interest IDs from Meta targeting search"),
      customAudienceIds: z.array(z.string()).optional().describe("Custom audience IDs to include"),
      excludedAudienceIds: z.array(z.string()).optional().describe("Custom audience IDs to exclude"),
      devicePlatforms: z.array(z.enum(["mobile", "desktop"])).optional().describe("Limit to specific devices"),
    },
    async ({ adSetId, ageMin, ageMax, genders, countries, cities, interestIds, customAudienceIds, excludedAudienceIds, devicePlatforms }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const targeting: Record<string, any> = {};
        if (ageMin != null) targeting.age_min = ageMin;
        if (ageMax != null) targeting.age_max = ageMax;
        if (genders?.length) targeting.genders = genders;
        if (countries?.length || cities?.length) {
          targeting.geo_locations = {};
          if (countries?.length) targeting.geo_locations.countries = countries;
          if (cities?.length) targeting.geo_locations.cities = cities;
        }
        if (interestIds?.length) targeting.flexible_spec = [{ interests: interestIds.map(id => ({ id })) }];
        if (customAudienceIds?.length) targeting.custom_audiences = customAudienceIds.map(id => ({ id }));
        if (excludedAudienceIds?.length) targeting.excluded_custom_audiences = excludedAudienceIds.map(id => ({ id }));
        if (devicePlatforms?.length) targeting.device_platforms = devicePlatforms;
        await postMetaApi(account.accessToken, adSetId, { targeting: JSON.stringify(targeting) });
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, ad_set_id: adSetId, targeting_fields_updated: Object.keys(targeting) }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_pages",
    "List all Facebook Pages connected to this Meta Ads account. Required when creating Page Post ads or lead generation campaigns.",
    {
      adAccountId: z.string().describe("Meta ad account ID (e.g. act_123456789)"),
    },
    async ({ adAccountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${adAccountId}/promote_pages`, { fields: "id,name,category,fan_count,verification_status" }) as any;
        const pages = (data.data ?? []).map((p: any) => ({ id: p.id, name: p.name, category: p.category, followers: p.fan_count, verified: p.verification_status }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ pages_found: pages.length, pages }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_get_reach_estimate",
    "Estimate the audience size for a given set of targeting parameters before creating a campaign. Returns potential reach and daily estimates.",
    {
      adAccountId: z.string().describe("Meta ad account ID (e.g. act_123456789)"),
      ageMin: z.number().min(18).max(65).default(18),
      ageMax: z.number().min(18).max(65).default(65),
      genders: z.array(z.number()).optional().describe("1=male, 2=female, omit for all"),
      countries: z.array(z.string()).min(1).describe("ISO 2-letter country codes"),
      interestIds: z.array(z.string()).optional().describe("Interest IDs from Meta targeting search"),
      optimizationGoal: z.string().default("REACH").describe("Optimization goal (e.g. REACH, LINK_CLICKS, CONVERSIONS)"),
    },
    async ({ adAccountId, ageMin, ageMax, genders, countries, interestIds, optimizationGoal }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const targeting: Record<string, any> = { age_min: ageMin, age_max: ageMax, geo_locations: { countries } };
        if (genders?.length) targeting.genders = genders;
        if (interestIds?.length) targeting.flexible_spec = [{ interests: interestIds.map(id => ({ id })) }];
        const data = await callMetaApi(account.accessToken, `${adAccountId}/reachestimate`, {
          targeting_spec: JSON.stringify(targeting),
          optimization_goal: optimizationGoal,
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({
          estimated_mau_lower_bound: data.data?.estimate_mau_lower_bound ?? data.users_lower_bound,
          estimated_mau_upper_bound: data.data?.estimate_mau_upper_bound ?? data.users_upper_bound,
          estimate_ready: data.data?.estimate_ready ?? true,
          targeting_summary: { age_range: `${ageMin}–${ageMax}`, countries, interests: interestIds?.length ?? 0 },
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_list_product_catalogs",
    "List all Meta product catalogs (for Dynamic Product Ads / Advantage+ Shopping). Returns catalog ID, name, product count, and feed status.",
    {
      businessId: z.string().describe("Meta Business Manager ID — found in Business Settings > Business Info"),
    },
    async ({ businessId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callMetaApi(account.accessToken, `${businessId}/owned_product_catalogs`, { fields: "id,name,product_count,vertical,event_stats" }) as any;
        const catalogs = (data.data ?? []).map((c: any) => ({ id: c.id, name: c.name, product_count: c.product_count, vertical: c.vertical }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ catalogs_found: catalogs.length, catalogs }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_create_dynamic_product_ad",
    "Create a Dynamic Product Ad (DPA) that automatically shows relevant products from a catalog to people based on their interest or website activity.",
    {
      adSetId: z.string().describe("Ad set ID (must have PRODUCT_CATALOG_SALES objective)"),
      catalogId: z.string().describe("Product catalog ID from meta_list_product_catalogs"),
      pageId: z.string().describe("Facebook Page ID from meta_list_pages"),
      adName: z.string().describe("Internal name for this dynamic ad"),
      primaryText: z.string().optional().describe("Primary ad text (supports {{product.name}} dynamic insertion)"),
      ctaType: z.enum(["SHOP_NOW", "LEARN_MORE", "SIGN_UP", "SUBSCRIBE", "BOOK_NOW", "GET_QUOTE"]).default("SHOP_NOW"),
    },
    async ({ adSetId, catalogId, pageId, adName, primaryText, ctaType }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const adAccountRes = await callMetaApi(account.accessToken, adSetId, { fields: "account_id" }) as any;
        const accountId = `act_${adAccountRes.account_id}`;
        const creative = await postMetaApi(account.accessToken, `${accountId}/adcreatives`, {
          name: `${adName} Creative`,
          object_story_spec: JSON.stringify({
            page_id: pageId,
            template_data: {
              call_to_action: { type: ctaType, value: { link: "{{product.url}}" } },
              description: "{{product.description}}",
              link: "{{product.url}}",
              message: primaryText ?? "Check out {{product.name}}",
              name: "{{product.name}}",
            },
          }),
          product_set_id: catalogId,
        }) as any;
        const ad = await postMetaApi(account.accessToken, `${accountId}/ads`, {
          name: adName,
          adset_id: adSetId,
          creative: JSON.stringify({ creative_id: creative.id }),
          status: "PAUSED",
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, ad_id: ad.id, creative_id: creative.id, catalog_id: catalogId, message: `Dynamic Product Ad "${adName}" created (PAUSED). Enable to start showing personalized product ads.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "meta_duplicate_campaign",
    "Duplicate an existing Meta campaign (including all its ad sets and ads) with a new name. Created in PAUSED status.",
    {
      campaignId: z.string().describe("ID of the campaign to duplicate"),
      newName: z.string().describe("Name for the duplicated campaign"),
      adAccountId: z.string().describe("Ad account ID (e.g. act_123456789)"),
    },
    async ({ campaignId, newName, adAccountId }) => {
      const account = await getMetaAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const result = await postMetaApi(account.accessToken, `${campaignId}/copies`, {
          campaign_id: campaignId,
          deep_copy: "true",
          status_option: "PAUSED",
          rename_options: JSON.stringify({ rename_prefix: "", rename_suffix: ` - ${newName}` }),
          ad_account_id: adAccountId,
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ copied: true, new_campaign_id: result.copied_campaign_id ?? result.id, original_campaign_id: campaignId, new_name: newName, message: "Campaign duplicated (PAUSED). Update budget and targeting before enabling." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("Meta Ads", e) }], isError: true };
      }
    }
  );
}
