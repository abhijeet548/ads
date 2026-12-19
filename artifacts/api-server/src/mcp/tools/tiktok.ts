import { platformEnabled, platformOffMessage } from "../../lib/platformKeys.js";
import { withRetry, formatApiError, isRejectedBeforeWrite } from "../../utils/retry.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { decryptAccountTokens } from "../../lib/tokenCrypto.js";

async function getTikTokAccount(userId: string) {
  if (!platformEnabled("tiktok_ads")) return null; // app keys removed in Administration → Keys & integrations
  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "tiktok_ads")))
    .limit(1);
  return account ? decryptAccountTokens(account) : null;
}

async function callTikTokApi(accessToken: string, path: string, method = "GET", body?: object) {
  return withRetry(async () => {
    const res = await fetch(`https://business-api.tiktok.com/open_api/v1.3/${path}`, {
      method,
      headers: { "Access-Token": accessToken, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`TikTok API error ${res.status}: ${await res.text()}`);
    const data = await res.json() as any;
    if (data.code !== 0) throw new Error(`TikTok API: ${data.message}`);
    return data.data;
  }, { maxAttempts: 3, initialDelayMs: 1000, ...(method === "GET" ? {} : { retryOn: isRejectedBeforeWrite }) });
}

function noAccount() {
  return { content: [{ type: "text" as const, text: platformEnabled("tiktok_ads") ? "No TikTok Ads account connected. Visit your Digital Rubix dashboard to connect TikTok Ads." : platformOffMessage("tiktok_ads") }], isError: true };
}

export function registerTikTokAdsTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "tiktok_list_campaigns",
    "List all TikTok Ads campaigns for an advertiser account",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      status: z.enum(["CAMPAIGN_STATUS_ENABLE", "CAMPAIGN_STATUS_DISABLE"]).optional(),
    },
    async ({ advertiserId, status }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const filtering = status ? JSON.stringify({ primary_status: status }) : "{}";
        const qs = new URLSearchParams({ filtering, advertiser_id: advertiserId, page_size: "100" });
        const data = await callTikTokApi(account.accessToken, `campaign/get/?${qs.toString()}`);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.list ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_reports",
    "Get performance reports for TikTok Ads campaigns",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
    },
    async ({ advertiserId, startDate, endDate }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body = {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: ["campaign_id", "stat_time_day"],
          metrics: ["campaign_name", "spend", "impressions", "clicks", "ctr", "cpc", "cpm", "conversions", "cost_per_conversion"],
          data_level: "AUCTION_CAMPAIGN",
          start_date: startDate,
          end_date: endDate,
          page_size: 100,
        };
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.list ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_pause_campaign",
    "Pause a TikTok Ads campaign",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignId: z.string().describe("Campaign ID to pause"),
    },
    async ({ advertiserId, campaignId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await callTikTokApi(account.accessToken, "campaign/status/update/", "POST", {
          advertiser_id: advertiserId,
          campaign_ids: [campaignId],
          operation_status: "DISABLE",
        });
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} paused.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_enable_campaign",
    "Enable (unpause) a TikTok Ads campaign",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignId: z.string().describe("Campaign ID to enable"),
    },
    async ({ advertiserId, campaignId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        await callTikTokApi(account.accessToken, "campaign/status/update/", "POST", {
          advertiser_id: advertiserId,
          campaign_ids: [campaignId],
          operation_status: "ENABLE",
        });
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} enabled.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_update_campaign",
    "Update a TikTok Ads campaign name or budget",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignId: z.string().describe("Campaign ID"),
      name: z.string().optional(),
      budget: z.number().optional().describe("New budget in the advertiser account's currency"),
    },
    async ({ advertiserId, campaignId, name, budget }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = { advertiser_id: advertiserId, campaign_id: campaignId };
        if (name) body.campaign_name = name;
        if (budget) body.budget = budget;
        await callTikTokApi(account.accessToken, "campaign/update/", "POST", body);
        return { content: [{ type: "text" as const, text: `Campaign ${campaignId} updated.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_list_ad_groups",
    "List ad groups for a TikTok Ads campaign",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignId: z.string().optional().describe("Filter by campaign ID"),
    },
    async ({ advertiserId, campaignId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({ advertiser_id: advertiserId, page_size: "100" });
        if (campaignId) qs.set("filtering", JSON.stringify({ campaign_ids: [campaignId] }));
        const data = await callTikTokApi(account.accessToken, `adgroup/get/?${qs.toString()}`);
        return { content: [{ type: "text" as const, text: JSON.stringify(data.list ?? [], null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_campaign",
    "Creates a new TikTok Ads campaign. Returns campaign_id to use in tiktok_create_ad_group.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignName: z.string().describe("Campaign name"),
      objectiveType: z.enum(["TRAFFIC", "CONVERSIONS", "LEAD_GENERATION", "REACH", "VIDEO_VIEWS", "APP_INSTALL"]),
      budgetMode: z.enum(["BUDGET_MODE_DAY", "BUDGET_MODE_TOTAL"]).default("BUDGET_MODE_DAY"),
      budget: z.number().describe("Budget amount in the advertiser account's currency"),
      status: z.enum(["ENABLE", "DISABLE"]).default("DISABLE"),
    },
    async ({ advertiserId, campaignName, objectiveType, budgetMode, budget, status }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callTikTokApi(account.accessToken, "campaign/create/", "POST", {
          advertiser_id: advertiserId,
          campaign_name: campaignName,
          objective_type: objectiveType,
          budget_mode: budgetMode,
          budget,
          operation_status: status,
        });
        return { content: [{ type: "text" as const, text: JSON.stringify({ campaign_id: data.campaign_id, message: `TikTok campaign "${campaignName}" created. Use tiktok_create_ad_group next.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_ad_group",
    "Creates a TikTok ad group with targeting. Returns ad_group_id to use in tiktok_create_ad.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignId: z.string().describe("Campaign ID"),
      adGroupName: z.string().describe("Ad group name"),
      placementType: z.enum(["PLACEMENT_TYPE_AUTOMATIC", "PLACEMENT_TYPE_NORMAL"]).default("PLACEMENT_TYPE_AUTOMATIC"),
      locationIds: z.array(z.string()).optional().describe("Location IDs — use tiktok_search_location to find IDs"),
      age: z.array(z.enum(["AGE_13_17", "AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"])).optional(),
      gender: z.enum(["GENDER_UNLIMITED", "GENDER_MALE", "GENDER_FEMALE"]).default("GENDER_UNLIMITED"),
      budget: z.number().describe("Ad group budget in the advertiser account's currency"),
      budgetMode: z.enum(["BUDGET_MODE_DAY", "BUDGET_MODE_TOTAL"]).default("BUDGET_MODE_DAY"),
      bidType: z.enum(["BID_TYPE_NO_BID", "BID_TYPE_CUSTOM_BID"]).default("BID_TYPE_NO_BID"),
      bidPrice: z.number().optional().describe("Bid price if bidType = BID_TYPE_CUSTOM_BID"),
      optimizationGoal: z.enum(["CLICK", "REACH", "SHOW", "CONVERT"]).default("CLICK"),
    },
    async ({ advertiserId, campaignId, adGroupName, placementType, locationIds, age, gender, budget, budgetMode, bidType, bidPrice, optimizationGoal }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {
          advertiser_id: advertiserId,
          campaign_id: campaignId,
          adgroup_name: adGroupName,
          placement_type: placementType,
          budget,
          budget_mode: budgetMode,
          bid_type: bidType,
          optimization_goal: optimizationGoal,
          operation_status: "DISABLE",
          targeting: {
            gender,
            ...(age?.length ? { age } : {}),
            ...(locationIds?.length ? { location_ids: locationIds } : {}),
          }
        };
        if (bidPrice) body.bid = bidPrice;
        const data = await callTikTokApi(account.accessToken, "adgroup/create/", "POST", body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_group_id: data.adgroup_id, message: `Ad group "${adGroupName}" created. Use tiktok_create_ad next.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_ad",
    "Creates a TikTok video ad in an ad group. Returns ad_id. Requires a video uploaded via tiktok_upload_asset.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      adGroupId: z.string().describe("Ad group ID"),
      adName: z.string().describe("Ad name"),
      videoId: z.string().describe("Video ID from tiktok_upload_asset"),
      thumbnailId: z.string().optional().describe("Thumbnail/cover image ID"),
      adText: z.string().max(100).describe("Ad caption text (max 100 chars)"),
      callToAction: z.enum(["LEARN_MORE", "SIGN_UP", "CONTACT_US", "DOWNLOAD_NOW", "BOOK_NOW", "SHOP_NOW"]).default("LEARN_MORE"),
      landingPageUrl: z.string().describe("Click destination URL"),
      identityId: z.string().optional().describe("TikTok account identity ID for the ad"),
    },
    async ({ advertiserId, adGroupId, adName, videoId, thumbnailId, adText, callToAction, landingPageUrl, identityId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {
          advertiser_id: advertiserId,
          adgroup_id: adGroupId,
          ad_name: adName,
          ad_format: "SINGLE_VIDEO",
          video_id: videoId,
          ad_text: adText,
          call_to_action: callToAction,
          landing_page_url: landingPageUrl,
          operation_status: "DISABLE",
        };
        if (thumbnailId) body.image_ids = [thumbnailId];
        if (identityId) body.identity_id = identityId;
        const data = await callTikTokApi(account.accessToken, "ad/create/", "POST", body);
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_id: data.ad_id, message: `TikTok ad "${adName}" created. Enable the ad group and campaign when ready to go live.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_upload_asset",
    "Upload a video or image to TikTok Ads. Returns video_id and thumbnail_id. TikTok requires video to be 9:16 ratio, 5–60 seconds, under 500MB.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      assetUrl: z.string().describe("Public URL of the video (MP4) or image (JPG/PNG)"),
      type: z.enum(["VIDEO", "IMAGE"]),
      name: z.string().describe("Asset name"),
    },
    async ({ advertiserId, assetUrl, type, name }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        if (type === "VIDEO") {
          const data = await callTikTokApi(account.accessToken, "file/video/ad/upload/", "POST", {
            advertiser_id: advertiserId,
            video_url: assetUrl,
            video_name: name,
          });
          return { content: [{ type: "text" as const, text: JSON.stringify({ video_id: data.video_id, cover_url: data.video_cover_url, duration: data.duration, message: `Video "${name}" uploaded. Use video_id in tiktok_create_ad.` }) }] };
        } else {
          const data = await callTikTokApi(account.accessToken, "file/image/ad/upload/", "POST", {
            advertiser_id: advertiserId,
            image_url: assetUrl,
            image_name: name,
          });
          return { content: [{ type: "text" as const, text: JSON.stringify({ image_id: data.image_id, image_url: data.image_url, message: `Image "${name}" uploaded. Use image_id in tiktok_create_ad.` }) }] };
        }
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_search_location",
    "Search TikTok location targeting IDs by country or region name. Use this before creating ad groups to translate 'India' into the correct TikTok location_id.",
    {
      keyword: z.string().describe("Location name to search e.g. 'India', 'Mumbai', 'United States'"),
      advertiserId: z.string().describe("TikTok advertiser ID"),
    },
    async ({ keyword, advertiserId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({ advertiser_id: advertiserId, keyword });
        const data = await callTikTokApi(account.accessToken, `tool/region/?${qs.toString()}`);
        const results = (data.regions ?? data.list ?? []).filter((r: any) =>
          r.local_name?.toLowerCase().includes(keyword.toLowerCase()) ||
          r.name?.toLowerCase().includes(keyword.toLowerCase())
        ).slice(0, 20).map((r: any) => ({
          location_id: r.region_code ?? r.id,
          name: r.local_name ?? r.name,
          type: r.level ?? "COUNTRY",
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify(results, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_ad_performance",
    "Get ad-level performance for TikTok Ads — individual ad metrics (impressions, clicks, CTR, CPC, conversions, spend). Use this to find top and bottom performers within an ad group.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
      adGroupId: z.string().optional().describe("Filter by specific ad group ID"),
      raw_data: z.boolean().optional().describe("Return raw JSON only — for pipelines or dashboards"),
    },
    async ({ advertiserId, startDate, endDate, adGroupId, raw_data }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: ["ad_id"],
          metrics: ["ad_name", "spend", "impressions", "clicks", "ctr", "cpc", "cpm", "conversions", "cost_per_conversion", "video_play_actions", "video_watched_2s", "video_watched_6s"],
          data_level: "AUCTION_AD",
          start_date: startDate,
          end_date: endDate,
          page_size: 100,
        };
        if (adGroupId) body.filtering = JSON.stringify([{ field_name: "adgroup_id", filter_type: "IN", filter_value: JSON.stringify([adGroupId]) }]);
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        const ads = (data.list ?? []).map((item: any) => ({
          ad_id: item.dimensions?.ad_id,
          ad_name: item.metrics?.ad_name,
          spend: parseFloat(item.metrics?.spend ?? "0"),
          impressions: parseInt(item.metrics?.impressions ?? "0"),
          clicks: parseInt(item.metrics?.clicks ?? "0"),
          ctr: item.metrics?.ctr,
          cpc: item.metrics?.cpc,
          cpm: item.metrics?.cpm,
          conversions: parseInt(item.metrics?.conversions ?? "0"),
          cost_per_conversion: item.metrics?.cost_per_conversion,
          video_2s_views: item.metrics?.video_watched_2s,
          video_6s_views: item.metrics?.video_watched_6s,
        })).sort((a: any, b: any) => b.spend - a.spend);
        if (raw_data) return { content: [{ type: "text" as const, text: JSON.stringify(ads, null, 2) }] };
        const topPerformers = ads.filter((a: any) => a.conversions > 0).slice(0, 3);
        const noConversions = ads.filter((a: any) => a.conversions === 0 && a.spend > 0);
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              total_ads: ads.length,
              total_spend: ads.reduce((s: number, a: any) => s + a.spend, 0).toFixed(2),
              top_performers: topPerformers,
              no_conversion_ads: noConversions.length,
              ads,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_analyze_wasted_spend",
    "Find TikTok campaigns and ad groups burning budget with zero or very low conversions. Returns prioritized list of waste sources and recommended actions.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      lookbackDays: z.number().optional().describe("Days to analyze (default 30)"),
      minSpend: z.number().optional().describe("Minimum spend (account currency) to flag (default 10)"),
    },
    async ({ advertiserId, lookbackDays = 30, minSpend = 10 }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const end = new Date();
        const start = new Date(end);
        start.setDate(start.getDate() - lookbackDays);
        const fmt = (d: Date) => d.toISOString().split("T")[0];
        const body = {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: ["adgroup_id"],
          metrics: ["adgroup_name", "campaign_name", "spend", "impressions", "clicks", "conversions", "cost_per_conversion"],
          data_level: "AUCTION_ADGROUP",
          start_date: fmt(start),
          end_date: fmt(end),
          page_size: 100,
        };
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        const adGroups = (data.list ?? []).map((item: any) => {
          const spend = parseFloat(item.metrics?.spend ?? "0");
          const conversions = parseInt(item.metrics?.conversions ?? "0");
          const clicks = parseInt(item.metrics?.clicks ?? "0");
          const cpc = clicks > 0 ? (spend / clicks).toFixed(2) : "N/A";
          let recommendation = "✅ Performing";
          if (spend >= minSpend && conversions === 0) recommendation = "⛔ PAUSE — high spend, zero conversions";
          else if (spend >= minSpend && conversions < 2) recommendation = "⚠️ Review — very low conversions for spend";
          return {
            adgroup_id: item.dimensions?.adgroup_id,
            adgroup_name: item.metrics?.adgroup_name,
            campaign_name: item.metrics?.campaign_name,
            spend,
            impressions: parseInt(item.metrics?.impressions ?? "0"),
            clicks,
            cpc,
            conversions,
            recommendation,
          };
        }).filter((a: any) => a.spend > 0).sort((a: any, b: any) => b.spend - a.spend);
        const wastedTotal = adGroups.filter((a: any) => a.recommendation.includes("⛔")).reduce((s: number, a: any) => s + a.spend, 0);
        const atRisk = adGroups.filter((a: any) => a.recommendation.includes("⚠️")).reduce((s: number, a: any) => s + a.spend, 0);
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              analysis_period: `Last ${lookbackDays} days`,
              wasted_spend_usd: wastedTotal.toFixed(2),
              at_risk_spend_usd: atRisk.toFixed(2),
              pause_immediately: adGroups.filter((a: any) => a.recommendation.includes("⛔")),
              review_needed: adGroups.filter((a: any) => a.recommendation.includes("⚠️")),
              performing_well: adGroups.filter((a: any) => a.recommendation.includes("✅")),
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_detect_creative_fatigue",
    "Detect creative fatigue in TikTok Ads by comparing click-through rates across time. Identifies ads with declining engagement that need refreshing.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      lookbackDays: z.number().optional().describe("Days to analyze (default 14)"),
    },
    async ({ advertiserId, lookbackDays = 14 }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const end = new Date();
        const start = new Date(end);
        start.setDate(start.getDate() - lookbackDays);
        const fmt = (d: Date) => d.toISOString().split("T")[0];
        const body = {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: ["ad_id", "stat_time_day"],
          metrics: ["ad_name", "impressions", "clicks", "ctr", "spend", "video_play_actions"],
          data_level: "AUCTION_AD",
          start_date: fmt(start),
          end_date: fmt(end),
          page_size: 200,
        };
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        const byAd: Record<string, any[]> = {};
        for (const item of (data.list ?? [])) {
          const id = item.dimensions?.ad_id;
          if (!byAd[id]) byAd[id] = [];
          byAd[id].push({
            date: item.dimensions?.stat_time_day,
            impressions: parseInt(item.metrics?.impressions ?? "0"),
            clicks: parseInt(item.metrics?.clicks ?? "0"),
            ctr: parseFloat(item.metrics?.ctr ?? "0"),
            spend: parseFloat(item.metrics?.spend ?? "0"),
            ad_name: item.metrics?.ad_name,
          });
        }
        const results = Object.entries(byAd).map(([adId, days]) => {
          const sorted = days.sort((a, b) => a.date.localeCompare(b.date));
          const firstHalf = sorted.slice(0, Math.floor(sorted.length / 2));
          const secondHalf = sorted.slice(Math.floor(sorted.length / 2));
          const avgCtrFirst = firstHalf.reduce((s, d) => s + d.ctr, 0) / (firstHalf.length || 1);
          const avgCtrSecond = secondHalf.reduce((s, d) => s + d.ctr, 0) / (secondHalf.length || 1);
          const ctrDrop = avgCtrFirst > 0 ? ((avgCtrFirst - avgCtrSecond) / avgCtrFirst) * 100 : 0;
          const totalSpend = days.reduce((s, d) => s + d.spend, 0);
          const totalImpressions = days.reduce((s, d) => s + d.impressions, 0);
          let fatigueStatus = "🟢 Healthy";
          if (ctrDrop > 30) fatigueStatus = "🔴 High fatigue — refresh immediately";
          else if (ctrDrop > 15) fatigueStatus = "🟡 Moderate fatigue — monitor closely";
          return {
            ad_id: adId,
            ad_name: sorted[0]?.ad_name ?? adId,
            total_spend: totalSpend.toFixed(2),
            total_impressions: totalImpressions,
            ctr_first_half: avgCtrFirst.toFixed(3) + "%",
            ctr_second_half: avgCtrSecond.toFixed(3) + "%",
            ctr_drop_percent: ctrDrop.toFixed(1) + "%",
            fatigue_status: fatigueStatus,
          };
        }).sort((a, b) => parseFloat(b.total_spend) - parseFloat(a.total_spend));
        const fatigued = results.filter(r => r.fatigue_status.includes("High"));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              total_ads_analyzed: results.length,
              high_fatigue_ads: fatigued.length,
              recommendation: fatigued.length > 0 ? `${fatigued.length} ad(s) showing high creative fatigue — refresh video/copy immediately` : "No significant creative fatigue detected",
              ads: results,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_audience_insights",
    "Get TikTok Ads audience demographic breakdown — performance by age group, gender, and country for a specific date range.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
      dimension: z.enum(["AGE", "GENDER", "COUNTRY_CODE"]).optional().describe("Breakdown dimension (default: AGE)"),
    },
    async ({ advertiserId, startDate, endDate, dimension = "AGE" }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const dimMap: Record<string, string> = { AGE: "age", GENDER: "gender", COUNTRY_CODE: "country_code" };
        const body = {
          advertiser_id: advertiserId,
          report_type: "AUDIENCE",
          dimensions: [dimMap[dimension] ?? "age"],
          metrics: ["spend", "impressions", "clicks", "ctr", "conversions"],
          start_date: startDate,
          end_date: endDate,
          page_size: 50,
        };
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        const breakdown = (data.list ?? []).map((item: any) => ({
          segment: item.dimensions?.[dimMap[dimension]] ?? "Unknown",
          spend: parseFloat(item.metrics?.spend ?? "0"),
          impressions: parseInt(item.metrics?.impressions ?? "0"),
          clicks: parseInt(item.metrics?.clicks ?? "0"),
          ctr: item.metrics?.ctr,
          conversions: parseInt(item.metrics?.conversions ?? "0"),
        })).sort((a: any, b: any) => b.spend - a.spend);
        const totalSpend = breakdown.reduce((s: number, a: any) => s + a.spend, 0);
        const enriched = breakdown.map((b: any) => ({
          ...b,
          spend_share: totalSpend > 0 ? ((b.spend / totalSpend) * 100).toFixed(1) + "%" : "0%",
        }));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              dimension,
              total_spend: totalSpend.toFixed(2),
              breakdown: enriched,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_analyze_geo_performance",
    "Analyze TikTok Ads performance by country — shows which geographies drive the best ROI and CPA. Use this to optimize geographic targeting and budget allocation.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
    },
    async ({ advertiserId, startDate, endDate }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body = {
          advertiser_id: advertiserId,
          report_type: "AUDIENCE",
          dimensions: ["country_code"],
          metrics: ["spend", "impressions", "clicks", "ctr", "cpc", "conversions", "cost_per_conversion"],
          start_date: startDate,
          end_date: endDate,
          page_size: 50,
        };
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        const geos = (data.list ?? []).map((item: any) => {
          const spend = parseFloat(item.metrics?.spend ?? "0");
          const conversions = parseInt(item.metrics?.conversions ?? "0");
          const cpa = conversions > 0 ? (spend / conversions).toFixed(2) : null;
          return {
            country: item.dimensions?.country_code ?? "Unknown",
            spend,
            impressions: parseInt(item.metrics?.impressions ?? "0"),
            clicks: parseInt(item.metrics?.clicks ?? "0"),
            ctr: item.metrics?.ctr,
            cpc: item.metrics?.cpc,
            conversions,
            cpa,
            efficiency: !cpa ? "No conversions" : parseFloat(cpa) < 20 ? "🟢 Excellent CPA" : parseFloat(cpa) < 50 ? "🟡 Acceptable CPA" : "🔴 High CPA",
          };
        }).sort((a: any, b: any) => b.spend - a.spend);
        const totalSpend = geos.reduce((s: number, g: any) => s + g.spend, 0);
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              total_spend: totalSpend.toFixed(2),
              countries_analyzed: geos.length,
              top_performers: geos.filter((g: any) => g.efficiency.includes("Excellent")).slice(0, 5),
              poor_performers: geos.filter((g: any) => g.efficiency.includes("High CPA") || g.efficiency === "No conversions").slice(0, 5),
              all_geos: geos,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_explain_anomaly",
    "Detect and explain performance anomalies in TikTok Ads by comparing the last 7 days vs the previous 7 days. Flags unusual spikes or drops in key metrics.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      sensitivityPercent: z.number().optional().describe("Anomaly threshold as % change (default 25 — flag if metric changed by >25%)"),
    },
    async ({ advertiserId, sensitivityPercent = 25 }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const now = new Date();
        const fmt = (d: Date) => d.toISOString().split("T")[0];
        const p1End = new Date(now); p1End.setDate(p1End.getDate() - 1);
        const p1Start = new Date(now); p1Start.setDate(p1Start.getDate() - 7);
        const p2End = new Date(now); p2End.setDate(p2End.getDate() - 8);
        const p2Start = new Date(now); p2Start.setDate(p2Start.getDate() - 14);

        const fetchPeriod = async (start: Date, end: Date) => {
          const body = {
            advertiser_id: advertiserId,
            report_type: "BASIC",
            dimensions: ["campaign_id"],
            metrics: ["campaign_name", "spend", "impressions", "clicks", "ctr", "conversions", "cost_per_conversion"],
            data_level: "AUCTION_CAMPAIGN",
            start_date: fmt(start),
            end_date: fmt(end),
            page_size: 100,
          };
          const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
          return data.list ?? [];
        };

        const [recent, previous] = await Promise.all([
          fetchPeriod(p1Start, p1End),
          fetchPeriod(p2Start, p2End),
        ]);

        const prevMap: Record<string, any> = {};
        for (const item of previous) {
          prevMap[item.dimensions?.campaign_id] = item.metrics;
        }

        const anomalies = [];
        for (const item of recent) {
          const cid = item.dimensions?.campaign_id;
          const prev = prevMap[cid];
          if (!prev) continue;
          const metrics = ["spend", "ctr", "conversions", "cost_per_conversion"];
          const changes: Record<string, any> = {};
          let hasAnomaly = false;
          for (const m of metrics) {
            const curr = parseFloat(item.metrics?.[m] ?? "0");
            const old = parseFloat(prev?.[m] ?? "0");
            if (old === 0) continue;
            const pctChange = ((curr - old) / old) * 100;
            if (Math.abs(pctChange) >= sensitivityPercent) {
              hasAnomaly = true;
              changes[m] = {
                previous: old.toFixed(2),
                current: curr.toFixed(2),
                change_pct: pctChange.toFixed(1) + "%",
                direction: pctChange > 0 ? "📈 increase" : "📉 decrease",
                severity: Math.abs(pctChange) > 50 ? "🔴 Critical" : "🟡 Moderate",
              };
            }
          }
          if (hasAnomaly) {
            anomalies.push({
              campaign_id: cid,
              campaign_name: item.metrics?.campaign_name,
              period: `${fmt(p1Start)} to ${fmt(p1End)} vs ${fmt(p2Start)} to ${fmt(p2End)}`,
              anomalies: changes,
            });
          }
        }

        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              anomalies_detected: anomalies.length,
              sensitivity_threshold: sensitivityPercent + "%",
              period_compared: `Last 7 days vs previous 7 days`,
              anomalies: anomalies.length > 0 ? anomalies : [{ message: "No significant anomalies detected — performance is stable" }],
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_optimize_budget",
    "Analyze TikTok campaign efficiency and recommend budget reallocation — shift budget away from underperformers toward top performers to improve overall CPA.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      totalBudgetUsd: z.number().optional().describe("Total monthly budget to redistribute (optional — used to show suggested amounts in the account currency)"),
      lookbackDays: z.number().optional().describe("Days to base analysis on (default 30)"),
    },
    async ({ advertiserId, totalBudgetUsd, lookbackDays = 30 }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const end = new Date();
        const start = new Date(end);
        start.setDate(start.getDate() - lookbackDays);
        const fmt = (d: Date) => d.toISOString().split("T")[0];
        const body = {
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: ["campaign_id"],
          metrics: ["campaign_name", "spend", "impressions", "clicks", "conversions", "cost_per_conversion", "ctr"],
          data_level: "AUCTION_CAMPAIGN",
          start_date: fmt(start),
          end_date: fmt(end),
          page_size: 100,
        };
        const data = await callTikTokApi(account.accessToken, "report/integrated/get/", "POST", body);
        const campaigns = (data.list ?? []).map((item: any) => {
          const spend = parseFloat(item.metrics?.spend ?? "0");
          const conversions = parseInt(item.metrics?.conversions ?? "0");
          const cpa = conversions > 0 ? spend / conversions : null;
          const score = conversions > 0 ? (conversions / spend) * 100 : 0;
          return {
            campaign_id: item.dimensions?.campaign_id,
            campaign_name: item.metrics?.campaign_name,
            spend,
            conversions,
            cpa: cpa?.toFixed(2) ?? null,
            efficiency_score: score.toFixed(4),
            tier: score > 0.5 ? "🟢 Top performer" : score > 0.1 ? "🟡 Average" : "🔴 Underperformer",
          };
        }).filter((c: any) => c.spend > 0).sort((a: any, b: any) => parseFloat(b.efficiency_score) - parseFloat(a.efficiency_score));

        const totalSpend = campaigns.reduce((s: number, c: any) => s + c.spend, 0);
        const recommendations = campaigns.map((c: any) => {
          const currentShare = totalSpend > 0 ? (c.spend / totalSpend) * 100 : 0;
          const suggestedShare = c.tier.includes("Top") ? Math.min(currentShare * 1.3, 60) : c.tier.includes("Average") ? currentShare : Math.max(currentShare * 0.5, 5);
          const suggestedBudget = totalBudgetUsd ? (suggestedShare / 100) * totalBudgetUsd : null;
          return {
            ...c,
            current_share: currentShare.toFixed(1) + "%",
            suggested_share: suggestedShare.toFixed(1) + "%",
            ...(suggestedBudget !== null ? { suggested_monthly_budget_usd: suggestedBudget.toFixed(0) } : {}),
            action: c.tier.includes("Top") ? "Increase budget" : c.tier.includes("Average") ? "Maintain" : "Reduce or pause",
          };
        });

        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              analysis_period: `Last ${lookbackDays} days`,
              total_spend_analyzed: totalSpend.toFixed(2),
              campaigns_analyzed: campaigns.length,
              recommendations,
              summary: `${campaigns.filter((c: any) => c.tier.includes("Top")).length} top performers to scale, ${campaigns.filter((c: any) => c.tier.includes("Under")).length} underperformers to reduce.`,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_list_ads",
    "List all ads within a TikTok ad group. Shows ad name, creative type, status, and performance summary.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adGroupId: z.string().optional().describe("Filter to a specific ad group"),
      status: z.enum(["ENABLE", "DISABLE", "DELETE"]).optional().describe("Filter by ad status"),
      page: z.number().optional().default(1),
      pageSize: z.number().optional().default(20),
    },
    async ({ advertiserId, adGroupId, status, page, pageSize }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const filtering: any = {};
        if (adGroupId) filtering.adgroup_ids = [adGroupId];
        if (status) filtering.primary_status = status;
        const qs = new URLSearchParams({
          advertiser_id: advertiserId,
          filtering: JSON.stringify(filtering),
          page: String(page),
          page_size: String(pageSize),
          fields: JSON.stringify(["ad_id", "ad_name", "adgroup_id", "campaign_id", "status", "opt_status", "ad_type"]),
        });
        const data = await callTikTokApi(account.accessToken, `ad/get/?${qs.toString()}`) as any;
        const ads = (data?.list ?? []).map((a: any) => ({
          id: a.ad_id,
          name: a.ad_name,
          ad_group_id: a.adgroup_id,
          campaign_id: a.campaign_id,
          status: a.status,
          opt_status: a.opt_status,
          ad_type: a.ad_type,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: data?.page_info?.total_number ?? ads.length, ads }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_pause_ad",
    "Pause a specific TikTok ad. The ad group and campaign continue running — only this ad stops serving.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adId: z.string().describe("Ad ID to pause"),
    },
    async ({ advertiserId, adId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callTikTokApi(account.accessToken, "ad/status/update/", "POST", {
          advertiser_id: advertiserId,
          ad_ids: [adId],
          opt_status: "DISABLE",
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, ad_id: adId, result: data }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_enable_ad",
    "Enable (unpause) a paused TikTok ad so it resumes serving within its ad group.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adId: z.string().describe("Ad ID to enable"),
    },
    async ({ advertiserId, adId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callTikTokApi(account.accessToken, "ad/status/update/", "POST", {
          advertiser_id: advertiserId,
          ad_ids: [adId],
          opt_status: "ENABLE",
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, ad_id: adId, result: data }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_update_ad",
    "Update an existing TikTok ad — change the ad name, status, creative text, or call-to-action without recreating the ad.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adId: z.string().describe("Ad ID to update"),
      adName: z.string().optional().describe("New ad name"),
      adText: z.string().optional().describe("New ad copy/description text"),
      callToAction: z.enum(["LEARN_MORE", "SHOP_NOW", "SIGN_UP", "DOWNLOAD", "BOOK_NOW", "CONTACT_US", "APPLY_NOW", "GET_QUOTE", "ORDER_NOW", "SUBSCRIBE", "INSTALL_NOW"]).optional(),
    },
    async ({ advertiserId, adId, adName, adText, callToAction }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: any = { advertiser_id: advertiserId, ad_id: adId };
        if (adName) body.ad_name = adName;
        if (adText) body.ad_text = adText;
        if (callToAction) body.call_to_action = callToAction;
        const data = await callTikTokApi(account.accessToken, "ad/update/", "POST", body) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ updated: true, ad_id: adId, result: data }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_campaign",
    "Get details of a single TikTok campaign — objective, budget, status, bid strategy, and schedule.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      campaignId: z.string().describe("Campaign ID to retrieve"),
    },
    async ({ advertiserId, campaignId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({
          advertiser_id: advertiserId,
          filtering: JSON.stringify({ campaign_ids: [campaignId] }),
          fields: JSON.stringify(["campaign_id", "campaign_name", "status", "objective_type", "budget", "budget_mode", "create_time", "modify_time"]),
        });
        const data = await callTikTokApi(account.accessToken, `campaign/get/?${qs.toString()}`) as any;
        const campaign = data?.list?.[0] ?? null;
        return { content: [{ type: "text" as const, text: JSON.stringify(campaign ?? { error: "Campaign not found" }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_list_audiences",
    "List all custom audiences in a TikTok Ads account — customer file uploads, website retargeting, app activity, and lookalike audiences.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      audienceType: z.enum(["CUSTOM_AUDIENCE", "LOOKALIKE_AUDIENCE"]).optional(),
      page: z.number().optional().default(1),
      pageSize: z.number().optional().default(20),
    },
    async ({ advertiserId, audienceType, page, pageSize }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qp: Record<string, string> = { advertiser_id: advertiserId, page: String(page), page_size: String(pageSize) };
        if (audienceType) qp.custom_audience_type = audienceType;
        const qs = new URLSearchParams(qp);
        const data = await callTikTokApi(account.accessToken, `dmp/custom_audience/list/?${qs.toString()}`) as any;
        const audiences = (data?.list ?? []).map((a: any) => ({
          audience_id: a.audience_id,
          name: a.name,
          type: a.audience_type,
          status: a.status,
          size: a.size,
          size_factor: a.size_factor,
          create_time: a.create_time,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: data?.page_info?.total_number ?? audiences.length, audiences }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_audience",
    "Create a custom audience in TikTok Ads from a customer file (emails, phone numbers, device IDs). Useful for retargeting or exclusions.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      audienceName: z.string().describe("Audience name"),
      fileType: z.enum(["EMAIL", "PHONE", "IDFA", "GAID"]).default("EMAIL").describe("Type of identifiers being uploaded"),
      hashedIds: z.array(z.string()).describe("SHA256-hashed identifiers (emails, phones, or device IDs)"),
      retentionDays: z.number().optional().default(180).describe("How long to retain members (30–730 days)"),
    },
    async ({ advertiserId, audienceName, fileType, hashedIds, retentionDays }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const uploadData = await callTikTokApi(account.accessToken, "dmp/custom_audience/file/upload/", "POST", {
          advertiser_id: advertiserId,
          calculate_type: "ENCRYPTED",
          file_content: hashedIds.join("\n"),
          context_info: {},
        }) as any;
        const fileId = uploadData?.file_id;
        if (!fileId) return { content: [{ type: "text" as const, text: "File upload failed. Please check the hashed IDs format." }], isError: true };
        const audienceData = await callTikTokApi(account.accessToken, "dmp/custom_audience/create/", "POST", {
          advertiser_id: advertiserId,
          custom_audience_name: audienceName,
          audience_sub_type: "NORMAL",
          id_schema: fileType === "EMAIL" ? ["EMAIL_SHA256"] : fileType === "PHONE" ? ["PHONE_SHA256"] : [fileType],
          file_paths: [fileId],
          retention_days: retentionDays,
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ audience_id: audienceData?.audience_id, name: audienceName, file_type: fileType, uploaded_count: hashedIds.length, retention_days: retentionDays, message: `Custom audience "${audienceName}" created with ${hashedIds.length} identifiers. Population may take up to 24 hours.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_creative_performance",
    "Analyze creative-level performance in TikTok Ads — which video creatives are driving the best view rates, CTR, and conversions.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adGroupId: z.string().describe("Ad group ID to analyze creatives for"),
      startDate: z.string().describe("Start date in YYYY-MM-DD format"),
      endDate: z.string().describe("End date in YYYY-MM-DD format"),
    },
    async ({ advertiserId, adGroupId, startDate, endDate }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: JSON.stringify(["ad_id"]),
          data_level: "AUCTION_AD",
          metrics: JSON.stringify(["ad_name", "spend", "impressions", "clicks", "ctr", "video_play_actions", "video_watched_2s", "video_watched_6s", "video_view_rate", "conversions", "cost_per_conversion"]),
          start_date: startDate,
          end_date: endDate,
          filtering: JSON.stringify([{ field_name: "adgroup_id", filter_type: "IN", filter_value: JSON.stringify([adGroupId]) }]),
          page_size: "50",
        });
        const data = await callTikTokApi(account.accessToken, `report/integrated/get/?${qs.toString()}`) as any;
        const creatives = (data?.list ?? []).map((item: any) => {
          const m = item.metrics ?? {};
          return {
            ad_id: item.dimensions?.ad_id,
            ad_name: m.ad_name,
            spend: m.spend,
            impressions: m.impressions,
            clicks: m.clicks,
            ctr: m.ctr,
            video_view_rate: m.video_view_rate,
            six_second_views: m.video_watched_6s,
            conversions: m.conversions,
            cost_per_conversion: m.cost_per_conversion,
          };
        }).sort((a: any, b: any) => parseFloat(b.spend ?? "0") - parseFloat(a.spend ?? "0"));
        return { content: [{ type: "text" as const, text: JSON.stringify({ ad_group_id: adGroupId, date_range: `${startDate} to ${endDate}`, creatives }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_list_pixels",
    "List all TikTok Pixels (tracking tags) in an advertiser account — shows pixel ID, name, code type, and whether it's properly installed.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
    },
    async ({ advertiserId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({ advertiser_id: advertiserId, page: "1", page_size: "50" });
        const data = await callTikTokApi(account.accessToken, `pixel/list/?${qs.toString()}`) as any;
        const pixels = (data?.pixels ?? []).map((p: any) => ({
          pixel_id: p.pixel_id,
          name: p.name,
          code_type: p.code_type,
          pixel_type: p.pixel_type,
          status: p.status,
          create_time: p.create_time,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: pixels.length, pixels }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_account_info",
    "Get TikTok Ads account details — account name, currency, timezone, balance, industry, and account status.",
    { advertiserId: z.string().describe("TikTok Advertiser ID") },
    async ({ advertiserId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({
          advertiser_id: advertiserId,
          fields: JSON.stringify(["name", "currency", "timezone", "status", "balance", "industry", "country", "company", "email", "create_time"]),
        });
        const data = await callTikTokApi(account.accessToken, `advertiser/info/?${qs.toString()}`) as any;
        const info = data?.list?.[0] ?? {};
        return { content: [{ type: "text" as const, text: JSON.stringify({ advertiser_id: advertiserId, name: info.name, currency: info.currency, timezone: info.timezone, status: info.status, balance: info.balance, industry: info.industry, country: info.country, company: info.company, created_at: info.create_time }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_list_ad_accounts",
    "List all TikTok Ads advertiser accounts accessible to the authenticated user — for agencies managing multiple clients.",
    {
      page: z.number().optional().default(1),
      pageSize: z.number().optional().default(20),
    },
    async ({ page, pageSize }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const qs = new URLSearchParams({
          app_id: process.env.TIKTOK_APP_ID ?? "",
          secret: process.env.TIKTOK_APP_SECRET ?? "",
          access_token: account.accessToken,
          page: String(page),
          page_size: String(pageSize),
        });
        const data = await callTikTokApi(account.accessToken, `oauth2/advertiser/get/?${qs.toString()}`) as any;
        const accounts = (data?.list ?? []).map((a: any) => ({
          advertiser_id: a.advertiser_id,
          advertiser_name: a.advertiser_name,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ total: data?.page_info?.total_number ?? accounts.length, accounts }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_pause_ad_group",
    "Pause a specific TikTok ad group. All ads within it stop serving, but the campaign continues.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adGroupId: z.string().describe("Ad group ID to pause"),
    },
    async ({ advertiserId, adGroupId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callTikTokApi(account.accessToken, "adgroup/status/update/", "POST", {
          advertiser_id: advertiserId,
          adgroup_ids: [adGroupId],
          opt_status: "DISABLE",
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ paused: true, ad_group_id: adGroupId, result: data }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_enable_ad_group",
    "Enable (unpause) a paused TikTok ad group so its ads resume serving.",
    {
      advertiserId: z.string().describe("TikTok Advertiser ID"),
      adGroupId: z.string().describe("Ad group ID to enable"),
    },
    async ({ advertiserId, adGroupId }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const data = await callTikTokApi(account.accessToken, "adgroup/status/update/", "POST", {
          advertiser_id: advertiserId,
          adgroup_ids: [adGroupId],
          opt_status: "ENABLE",
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ enabled: true, ad_group_id: adGroupId, result: data }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_spark_ad",
    "Create a Spark Ad by boosting an existing organic TikTok post as a paid ad. Spark Ads have higher engagement than standard in-feed ads.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      adGroupId: z.string().describe("Ad group ID to attach this Spark Ad to"),
      adName: z.string().describe("Internal name for this ad"),
      tiktokItemId: z.string().describe("TikTok post item ID (from the organic TikTok video URL) — the 'item_id' field from TikTok's API"),
      callToAction: z.enum(["SHOP_NOW", "LEARN_MORE", "SIGN_UP", "DOWNLOAD", "CONTACT_US", "BOOK_NOW", "APPLY_NOW", "ORDER_NOW", "SUBSCRIBE"]).default("LEARN_MORE"),
      landingPageUrl: z.string().optional().describe("Override landing page URL (optional — defaults to link in organic post)"),
    },
    async ({ advertiserId, adGroupId, adName, tiktokItemId, callToAction, landingPageUrl }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const body: Record<string, any> = {
          advertiser_id: advertiserId,
          adgroup_id: adGroupId,
          ads: [{
            ad_name: adName,
            ad_format: "SINGLE_VIDEO",
            tiktok_item_id: tiktokItemId,
            call_to_action: callToAction,
            operation_status: "DISABLE",
          }]
        };
        if (landingPageUrl) body.ads[0].landing_page_url = landingPageUrl;
        const data = await callTikTokApi(account.accessToken, "ad/create/", "POST", body) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, ad_id: data.data?.ad_ids?.[0], ad_name: adName, spark_post: tiktokItemId, message: "Spark Ad created (DISABLED). Enable to begin serving." }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_carousel_ad",
    "Create a multi-image carousel (collection) ad on TikTok — show up to 10 product images in a swipeable format, each with its own headline and URL.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      adGroupId: z.string().describe("Ad group ID to attach this ad to"),
      adName: z.string().describe("Internal name for this ad"),
      cards: z.array(z.object({
        imageId: z.string().describe("Image asset ID (upload via tiktok image upload first)"),
        headline: z.string().describe("Card headline (max 40 chars)"),
        landingPageUrl: z.string().describe("Landing page URL for this card"),
      })).min(2).max(10).describe("Carousel cards (2–10 items)"),
      callToAction: z.enum(["SHOP_NOW", "LEARN_MORE", "SIGN_UP", "DOWNLOAD", "ORDER_NOW", "CONTACT_US", "APPLY_NOW"]).default("SHOP_NOW"),
      identity: z.object({ identityId: z.string(), identityType: z.enum(["TT_USER", "BC_AUTH_TT"]) }).optional().describe("TikTok identity to show as the ad author"),
    },
    async ({ advertiserId, adGroupId, adName, cards, callToAction, identity }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const adBody: Record<string, any> = {
          ad_name: adName,
          ad_format: "CAROUSEL_ADS",
          call_to_action: callToAction,
          operation_status: "DISABLE",
          carousel_image_index: 0,
          carousel_images: cards.map(c => ({ image_id: c.imageId, title: c.headline, website_url: c.landingPageUrl })),
        };
        if (identity) { adBody.identity_id = identity.identityId; adBody.identity_type = identity.identityType; }
        const data = await callTikTokApi(account.accessToken, "ad/create/", "POST", {
          advertiser_id: advertiserId, adgroup_id: adGroupId, ads: [adBody]
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, ad_id: data.data?.ad_ids?.[0], cards_count: cards.length, message: `Carousel ad "${adName}" created with ${cards.length} cards (DISABLED). Enable to serve.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_create_app_promotion_ad",
    "Create an App Promotion (App Install) campaign on TikTok to drive app downloads from the App Store or Google Play.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignName: z.string().describe("Campaign name"),
      appId: z.string().describe("TikTok app ID (from TikTok for Business > Apps)"),
      appPlatform: z.enum(["ANDROID", "IOS"]).describe("Target app platform"),
      dailyBudget: z.number().describe("Daily budget in account currency (e.g. 50 for $50)"),
      targetCpi: z.number().optional().describe("Target cost per install (optional)"),
      adGroupName: z.string().describe("Ad group name"),
      countryCodes: z.array(z.string()).describe("ISO 2-letter country codes to target"),
    },
    async ({ advertiserId, campaignName, appId, appPlatform, dailyBudget, targetCpi, adGroupName, countryCodes }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const campaign = await callTikTokApi(account.accessToken, "campaign/create/", "POST", {
          advertiser_id: advertiserId,
          campaign_name: campaignName,
          objective_type: "APP_PROMOTION",
          campaign_type: "REGULAR_CAMPAIGN",
          operation_status: "DISABLE",
          budget_mode: "BUDGET_MODE_DAY",
          budget: dailyBudget,
        }) as any;
        const campaignId = campaign.data?.campaign_id;
        const adGroup = await callTikTokApi(account.accessToken, "adgroup/create/", "POST", {
          advertiser_id: advertiserId,
          campaign_id: campaignId,
          adgroup_name: adGroupName,
          promotion_type: "APP_ANDROID",
          app_id: appId,
          location: countryCodes,
          operation_status: "DISABLE",
          budget_mode: "BUDGET_MODE_INFINITE",
          optimization_goal: "INSTALL",
          ...(targetCpi ? { bid_type: "BID_TYPE_MAX_CONVERSION", bid: targetCpi } : { bid_type: "BID_TYPE_NO_BID" }),
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({ created: true, campaign_id: campaignId, ad_group_id: adGroup.data?.adgroup_id, app_id: appId, platform: appPlatform, message: `App Promotion campaign created (DISABLED). Add video ads then enable.` }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_campaign_performance",
    "Get campaign-level performance metrics: impressions, clicks, CTR, spend, CPC, CPM, conversions, and ROAS for a specific date range.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignIds: z.array(z.string()).optional().describe("Specific campaign IDs to filter (omit for all campaigns)"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
    },
    async ({ advertiserId, campaignIds, startDate, endDate }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const params = new URLSearchParams({
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: JSON.stringify(["campaign_id"]),
          metrics: JSON.stringify(["campaign_name", "spend", "impressions", "clicks", "ctr", "cpc", "cpm", "conversions", "cost_per_conversion", "conversion_rate", "real_time_conversion"]),
          data_level: "AUCTION_CAMPAIGN",
          start_date: startDate,
          end_date: endDate,
          page_size: "50",
          ...(campaignIds?.length ? { filtering: JSON.stringify([{ field_name: "campaign_ids", filter_type: "IN", filter_value: JSON.stringify(campaignIds) }]) } : {}),
        });
        const data = await callTikTokApi(account.accessToken, `report/integrated/get/?${params}`) as any;
        const rows = (data.data?.list ?? []).map((r: any) => ({
          campaign_id: r.dimensions?.campaign_id,
          campaign_name: r.metrics?.campaign_name,
          spend: r.metrics?.spend,
          impressions: r.metrics?.impressions,
          clicks: r.metrics?.clicks,
          ctr: r.metrics?.ctr,
          cpc: r.metrics?.cpc,
          cpm: r.metrics?.cpm,
          conversions: r.metrics?.conversions,
          cost_per_conversion: r.metrics?.cost_per_conversion,
          conversion_rate: r.metrics?.conversion_rate,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: `${startDate} to ${endDate}`, campaigns: rows.length, data: rows }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_list_creative_assets",
    "List all video and image creative assets in the TikTok Ads asset library — shows asset ID, name, type, size, dimensions, and upload date.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      mediaType: z.enum(["IMAGE", "VIDEO", "ALL"]).default("ALL").describe("Filter by asset type"),
    },
    async ({ advertiserId, mediaType }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const results: any[] = [];
        if (mediaType === "ALL" || mediaType === "IMAGE") {
          const imgParams = new URLSearchParams({ advertiser_id: advertiserId, page_size: "50" });
          const imgData = await callTikTokApi(account.accessToken, `file/image/ad/search/?${imgParams}`) as any;
          (imgData.data?.list ?? []).forEach((a: any) => results.push({ id: a.image_id, name: a.file_name, type: "IMAGE", width: a.width, height: a.height, size: a.size, create_time: a.create_time }));
        }
        if (mediaType === "ALL" || mediaType === "VIDEO") {
          const vidParams = new URLSearchParams({ advertiser_id: advertiserId, page_size: "50" });
          const vidData = await callTikTokApi(account.accessToken, `file/video/ad/search/?${vidParams}`) as any;
          (vidData.data?.list ?? []).forEach((a: any) => results.push({ id: a.video_id, name: a.file_name, type: "VIDEO", duration: a.duration, width: a.width, height: a.height, size: a.size, create_time: a.create_time }));
        }
        return { content: [{ type: "text" as const, text: JSON.stringify({ assets_found: results.length, assets: results }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_audience_reach_estimate",
    "Estimate the potential audience reach for a given set of TikTok targeting parameters before launching a campaign.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      campaignType: z.enum(["AUCTION", "RESERVATION"]).default("AUCTION"),
      objectiveType: z.enum(["TRAFFIC", "CONVERSIONS", "APP_PROMOTION", "VIDEO_VIEWS", "REACH", "LEAD_GENERATION"]).default("TRAFFIC"),
      countryCodes: z.array(z.string()).describe("ISO 2-letter country codes"),
      ageGroups: z.array(z.enum(["AGE_13_17", "AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"])).optional(),
      genders: z.array(z.enum(["GENDER_MALE", "GENDER_FEMALE"])).optional(),
      languages: z.array(z.string()).optional().describe("Language codes (e.g. ['en', 'es'])"),
      interestCategoryIds: z.array(z.string()).optional().describe("Interest category IDs from TikTok Ads Manager"),
    },
    async ({ advertiserId, campaignType, objectiveType, countryCodes, ageGroups, genders, languages, interestCategoryIds }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const targeting: Record<string, any> = { location: countryCodes };
        if (ageGroups?.length) targeting.age = ageGroups;
        if (genders?.length) targeting.gender = genders;
        if (languages?.length) targeting.languages = languages;
        if (interestCategoryIds?.length) targeting.interest_category = interestCategoryIds;
        const data = await callTikTokApi(account.accessToken, "audience/reach/estimate/", "POST", {
          advertiser_id: advertiserId,
          campaign_type: campaignType,
          objective_type: objectiveType,
          targeting,
        }) as any;
        return { content: [{ type: "text" as const, text: JSON.stringify({
          estimated_audience_size: data.data?.estimated_audience_size,
          audience_size_lower: data.data?.audience_size_lower,
          audience_size_upper: data.data?.audience_size_upper,
          targeting_summary: { countries: countryCodes, age_groups: ageGroups, genders },
        }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );

  server.tool(
    "tiktok_get_video_ad_insights",
    "Get detailed video-level insights for TikTok ads: play rate, 2s/6s view rate, completion rate, average watch time, and engagement breakdown.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID"),
      adIds: z.array(z.string()).describe("List of ad IDs to analyze"),
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
    },
    async ({ advertiserId, adIds, startDate, endDate }) => {
      const account = await getTikTokAccount(auth.userId);
      if (!account) return noAccount();
      try {
        const params = new URLSearchParams({
          advertiser_id: advertiserId,
          report_type: "BASIC",
          dimensions: JSON.stringify(["ad_id"]),
          metrics: JSON.stringify(["ad_name", "spend", "impressions", "video_play_actions", "video_watched_2s", "video_watched_6s", "video_views_p25", "video_views_p50", "video_views_p75", "video_views_p100", "average_video_play", "average_video_play_per_user", "profile_visits", "likes", "comments", "shares"]),
          data_level: "AUCTION_AD",
          start_date: startDate,
          end_date: endDate,
          filtering: JSON.stringify([{ field_name: "ad_ids", filter_type: "IN", filter_value: JSON.stringify(adIds) }]),
        });
        const data = await callTikTokApi(account.accessToken, `report/integrated/get/?${params}`) as any;
        const insights = (data.data?.list ?? []).map((r: any) => ({
          ad_id: r.dimensions?.ad_id,
          ad_name: r.metrics?.ad_name,
          spend: r.metrics?.spend,
          impressions: r.metrics?.impressions,
          play_rate: r.metrics?.impressions > 0 ? `${((r.metrics.video_play_actions / r.metrics.impressions) * 100).toFixed(1)}%` : "N/A",
          view_2s_rate: r.metrics?.video_watched_2s,
          view_6s_rate: r.metrics?.video_watched_6s,
          completion_rate_25pct: r.metrics?.video_views_p25,
          completion_rate_50pct: r.metrics?.video_views_p50,
          completion_rate_75pct: r.metrics?.video_views_p75,
          completion_rate_100pct: r.metrics?.video_views_p100,
          avg_watch_time_secs: r.metrics?.average_video_play,
          likes: r.metrics?.likes,
          comments: r.metrics?.comments,
          shares: r.metrics?.shares,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ date_range: `${startDate} to ${endDate}`, ads_analyzed: insights.length, insights }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: formatApiError("TikTok Ads", e) }], isError: true };
      }
    }
  );
}
