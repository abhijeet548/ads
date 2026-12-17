import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts, users, toolCalls, userSkills } from "@workspace/db";
import { eq, desc, gte, and } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { getPlanLimits } from "../../lib/plans.js";

export function registerUtilityTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "get_connections_status",
    "Check which ad platforms are currently connected to your Digital Rubix account. Returns connection status for Google Ads, Meta Ads, LinkedIn Ads, and TikTok Ads.",
    {},
    async () => {
      try {
        const accounts = await db.select({
          platform: connectedAccounts.platform,
          accountName: connectedAccounts.accountName,
          updatedAt: connectedAccounts.updatedAt,
          tokenExpiresAt: connectedAccounts.tokenExpiresAt,
        }).from(connectedAccounts).where(eq(connectedAccounts.userId, auth.userId));

        const platforms = [
          "google_ads",
          "meta_ads",
          "linkedin_ads",
          "tiktok_ads",
          "amazon_ads",
          "microsoft_ads",
          "chatgpt_ads",
        ];
        const status = platforms.map(p => {
          const conn = accounts.find(a => a.platform === p);
          const expired = conn?.tokenExpiresAt ? new Date(conn.tokenExpiresAt) < new Date() : false;
          return {
            platform: p,
            connected: !!conn,
            accountName: conn?.accountName ?? null,
            tokenExpired: expired,
            lastUpdated: conn?.updatedAt ?? null,
            status: !conn ? "❌ Not connected" : expired ? "⚠️ Token expired — reconnect" : "✅ Connected",
          };
        });

        const connectedCount = status.filter(s => s.connected && !s.tokenExpired).length;
        return { content: [{ type: "text" as const, text: JSON.stringify({ connected_platforms: connectedCount, platforms: status }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error checking connections: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "get_usage_status",
    "Check your current tool call usage and remaining quota for the month. Shows plan, calls used, calls remaining, and reset date.",
    {},
    async () => {
      try {
        const [user] = await db.select({
          plan: users.plan,
          toolCallsUsed: users.toolCallsUsed,
          toolCallsResetAt: users.toolCallsResetAt,
        }).from(users).where(eq(users.id, auth.userId)).limit(1);

        if (!user) return { content: [{ type: "text" as const, text: "User not found." }], isError: true };

        const planLimits = await getPlanLimits();
        const limit = planLimits[user.plan] ?? 15;
        const used = user.toolCallsUsed ?? 0;
        const remaining = Math.max(0, limit - used);
        const pct = Math.round((used / limit) * 100);

        const recentCalls = await db.select({
          toolName: toolCalls.toolName,
          platform: toolCalls.platform,
          status: toolCalls.status,
          createdAt: toolCalls.createdAt,
        }).from(toolCalls)
          .where(eq(toolCalls.userId, auth.userId))
          .orderBy(desc(toolCalls.createdAt))
          .limit(5);

        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              plan: user.plan,
              limit,
              used,
              remaining,
              usage_percent: pct + "%",
              reset_date: user.toolCallsResetAt,
              status: remaining === 0 ? "🔴 Quota exhausted — upgrade your plan" : pct >= 80 ? "🟡 Running low — consider upgrading" : "🟢 Good",
              recent_calls: recentCalls,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error checking usage: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "get_business_profile",
    "Retrieve the saved business profile for this account — brand name, website, industry, target audience, and ad preferences used as defaults across campaigns.",
    {},
    async () => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const profile = (user?.metadata as any)?.businessProfile ?? null;
        if (!profile) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ message: "No business profile saved yet. Use save_business_profile to set one.", profile: null }) }] };
        }
        return { content: [{ type: "text" as const, text: JSON.stringify(profile, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error fetching profile: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "save_business_profile",
    "Save a business profile for this account. Once saved, Claude will use these defaults (industry, target audience, brand voice, currency preference) automatically when creating campaigns.",
    {
      businessName: z.string().describe("Business or brand name"),
      website: z.string().optional().describe("Website URL"),
      industry: z.string().describe("Industry e.g. 'Real Estate', 'E-commerce', 'SaaS'"),
      targetAudience: z.string().describe("Description of ideal customer"),
      defaultCurrency: z.string().optional().describe("Preferred currency e.g. INR, USD"),
      defaultLocation: z.string().optional().describe("Default geo targeting e.g. 'Mumbai, India'"),
      brandVoice: z.string().optional().describe("Brand tone e.g. 'Professional', 'Friendly', 'Urgent'"),
      monthlyAdBudget: z.number().optional().describe("Approximate monthly ad budget"),
      notes: z.string().optional().describe("Any other context Claude should know"),
    },
    async ({ businessName, website, industry, targetAudience, defaultCurrency, defaultLocation, brandVoice, monthlyAdBudget, notes }) => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const existingMeta = (user?.metadata as any) ?? {};
        const profile = { businessName, website, industry, targetAudience, defaultCurrency, defaultLocation, brandVoice, monthlyAdBudget, notes, savedAt: new Date().toISOString() };
        await db.update(users).set({ metadata: { ...existingMeta, businessProfile: profile } }).where(eq(users.id, auth.userId));
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Business profile saved for "${businessName}". I'll use these defaults in future campaign creation.`, profile }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error saving profile: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "generate_report_now",
    "Generate a summary performance report across all connected ad platforms for a given date range.",
    {
      startDate: z.string().describe("Start date YYYY-MM-DD"),
      endDate: z.string().describe("End date YYYY-MM-DD"),
      includeRecommendations: z.boolean().optional().describe("Include AI recommendations (default true)"),
    },
    async ({ startDate, endDate, includeRecommendations = true }) => {
      try {
        const accounts = await db.select({
          platform: connectedAccounts.platform,
          accountName: connectedAccounts.accountName,
        }).from(connectedAccounts).where(eq(connectedAccounts.userId, auth.userId));

        const connectedPlatforms = accounts.map(a => a.platform);
        const report = {
          report_period: { start: startDate, end: endDate },
          generated_at: new Date().toISOString(),
          connected_platforms: connectedPlatforms,
          instructions: connectedPlatforms.length === 0
            ? "No platforms connected. Visit digitalrubix.co/connections to connect Google Ads, Meta, LinkedIn, or TikTok."
            : `To get performance data for this period, call the platform-specific analytics tools:\n${connectedPlatforms.map(p => {
              if (p === "google_ads") return "• google_get_performance — get Google Ads metrics";
              if (p === "meta_ads") return "• meta_get_insights — get Meta Ads metrics";
              if (p === "linkedin_ads") return "• linkedin_get_analytics — get LinkedIn metrics";
              if (p === "tiktok_ads") return "• tiktok_get_reports — get TikTok metrics";
              return `• ${p}`;
            }).join("\n")}`,
          ...(includeRecommendations ? { recommendations: ["Compare CPA across platforms", "Identify highest ROI platform", "Check for creative fatigue with meta_detect_creative_fatigue or tiktok_detect_creative_fatigue", "Run google_analyze_wasted_spend to find budget leaks", "Run tiktok_analyze_wasted_spend for TikTok waste", "Run linkedin_analyze_wasted_spend for LinkedIn waste"] } : {}),
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(report, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error generating report: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "echo_test",
    "Simple connectivity test — returns the message you send. Use this to verify the Digital Rubix MCP server is connected and responding correctly.",
    {
      message: z.string().optional().describe("Test message to echo back (default: 'pong')"),
    },
    async ({ message = "pong" }) => {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            echo: message,
            server: "Digital Rubix MCP",
            status: "✅ Connected",
            timestamp: new Date().toISOString(),
            user_id: auth.userId,
          }, null, 2)
        }]
      };
    }
  );

  server.tool(
    "get_benchmark_context",
    "Get industry benchmark data for key advertising metrics — CTR, CPC, CPA, ROAS, and conversion rates. Use this to evaluate whether your campaigns are outperforming or underperforming for your industry.",
    {
      industry: z.string().optional().describe("Industry to get benchmarks for e.g. 'E-commerce', 'SaaS', 'Real Estate', 'Healthcare', 'Education', 'Finance', 'Travel', 'Retail'. Defaults to your saved business profile industry."),
      platform: z.enum(["google_ads", "meta_ads", "linkedin_ads", "tiktok_ads", "amazon_ads", "microsoft_ads", "chatgpt_ads", "all"]).optional().describe("Platform to get benchmarks for (default: all)"),
    },
    async ({ industry, platform = "all" }) => {
      try {
        let effectiveIndustry = industry;
        if (!effectiveIndustry) {
          const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
          effectiveIndustry = (user?.metadata as any)?.businessProfile?.industry ?? "General";
        }
        const benchmarks: Record<string, any> = {
          "E-commerce": { google_ads: { avg_ctr: "2.69%", avg_cpc: "$1.16", avg_conversion_rate: "2.81%", avg_cpa: "$45.27", avg_roas: "4.5x" }, meta_ads: { avg_ctr: "1.15%", avg_cpc: "$0.97", avg_conversion_rate: "2.34%", avg_cpa: "$38.50" }, tiktok_ads: { avg_ctr: "1.2%", avg_cpc: "$0.50", avg_conversion_rate: "1.8%" } },
          "SaaS": { google_ads: { avg_ctr: "3.48%", avg_cpc: "$3.80", avg_conversion_rate: "3.05%", avg_cpa: "$122.00", avg_roas: "3.2x" }, meta_ads: { avg_ctr: "0.90%", avg_cpc: "$1.50", avg_conversion_rate: "1.9%", avg_cpa: "$85.00" }, linkedin_ads: { avg_ctr: "0.56%", avg_cpc: "$8.50", avg_conversion_rate: "2.4%", avg_cpa: "$350.00" } },
          "Real Estate": { google_ads: { avg_ctr: "3.71%", avg_cpc: "$2.37", avg_conversion_rate: "2.47%", avg_cpa: "$116.61" }, meta_ads: { avg_ctr: "1.25%", avg_cpc: "$1.81", avg_conversion_rate: "2.1%", avg_cpa: "$75.00" } },
          "Healthcare": { google_ads: { avg_ctr: "3.27%", avg_cpc: "$2.62", avg_conversion_rate: "3.36%", avg_cpa: "$78.09" }, meta_ads: { avg_ctr: "0.83%", avg_cpc: "$1.32", avg_conversion_rate: "1.8%", avg_cpa: "$55.00" } },
          "Education": { google_ads: { avg_ctr: "3.78%", avg_cpc: "$2.40", avg_conversion_rate: "3.39%", avg_cpa: "$72.70" }, meta_ads: { avg_ctr: "0.95%", avg_cpc: "$1.00", avg_conversion_rate: "2.2%", avg_cpa: "$42.00" } },
          "Finance": { google_ads: { avg_ctr: "2.91%", avg_cpc: "$3.44", avg_conversion_rate: "5.10%", avg_cpa: "$81.93" }, meta_ads: { avg_ctr: "1.05%", avg_cpc: "$2.00", avg_conversion_rate: "2.8%", avg_cpa: "$68.00" }, linkedin_ads: { avg_ctr: "0.50%", avg_cpc: "$9.50", avg_conversion_rate: "2.0%", avg_cpa: "$420.00" } },
          "Travel": { google_ads: { avg_ctr: "4.68%", avg_cpc: "$1.53", avg_conversion_rate: "3.90%", avg_cpa: "$44.73" }, meta_ads: { avg_ctr: "1.35%", avg_cpc: "$0.75", avg_conversion_rate: "2.5%", avg_cpa: "$30.00" } },
          "Retail": { google_ads: { avg_ctr: "2.69%", avg_cpc: "$1.16", avg_conversion_rate: "3.58%", avg_cpa: "$38.87" }, meta_ads: { avg_ctr: "1.00%", avg_cpc: "$0.70", avg_conversion_rate: "2.1%", avg_cpa: "$28.00" } },
          "General": { google_ads: { avg_ctr: "3.17%", avg_cpc: "$2.69", avg_conversion_rate: "3.75%", avg_cpa: "$80.00", avg_roas: "3.5x" }, meta_ads: { avg_ctr: "1.11%", avg_cpc: "$1.35", avg_conversion_rate: "2.4%", avg_cpa: "$52.00" }, linkedin_ads: { avg_ctr: "0.45%", avg_cpc: "$7.50", avg_conversion_rate: "1.6%", avg_cpa: "$300.00" }, tiktok_ads: { avg_ctr: "1.0%", avg_cpc: "$0.80", avg_conversion_rate: "1.5%" } },
        };
        const match = Object.keys(benchmarks).find(k => effectiveIndustry?.toLowerCase().includes(k.toLowerCase())) ?? "General";
        const data = benchmarks[match];
        const filtered = platform === "all" ? data : { [platform]: data[platform] ?? "No benchmark data available for this industry+platform combination." };
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              industry: match,
              platform,
              benchmarks: filtered,
              note: "Benchmarks are industry averages (2024-2025 data). Your performance may vary based on targeting, bid strategy, creative quality, and competition.",
              source: "Compiled from WordStream, HubSpot, Sprout Social, and platform-reported industry averages.",
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error fetching benchmarks: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "audit_conversion_tracking",
    "Audit conversion tracking setup across all connected ad platforms. Identifies missing conversions, misconfigurations, and platforms not tracking any conversions.",
    {},
    async () => {
      try {
        const accounts = await db.select({
          platform: connectedAccounts.platform,
          accountName: connectedAccounts.accountName,
          metadata: connectedAccounts.metadata,
        }).from(connectedAccounts).where(eq(connectedAccounts.userId, auth.userId));

        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const profile = (user?.metadata as any)?.businessProfile;
        const connectedPlatforms = accounts.map(a => a.platform);

        const audit = {
          audit_date: new Date().toISOString(),
          connected_platforms: connectedPlatforms,
          business_goal: profile?.notes ?? "Not set — save_business_profile to add goals",
          platform_status: connectedPlatforms.map(p => ({
            platform: p,
            account: accounts.find(a => a.platform === p)?.accountName,
            conversion_setup_tools: ({
              google_ads: ["google_get_campaign_structure (check conversion actions)", "google_keyword_suggestions (conversion intent keywords)"],
              meta_ads: ["meta_list_campaigns (check optimization_goal)", "meta_create_custom_audience (pixel-based retargeting)"],
              linkedin_ads: ["linkedin_list_conversions (check active conversions)"],
              tiktok_ads: ["tiktok_get_reports (check conversions column)"],
              amazon_ads: ["amazon_get_performance (check orders & ACOS)", "amazon_search_terms_report (sales & conversion rate)"],
              microsoft_ads: ["microsoft_get_performance (check conversions & CPA)"],
              chatgpt_ads: ["chatgpt_get_performance (check assisted conversions)"],
            } as Record<string, string[]>)[p] ?? [],
            recommended_actions: ({
              google_ads: ["Call google_get_campaign_structure to verify conversion actions exist", "Ensure campaigns use CONVERSIONS as goal, not CLICKS", "Check that all ad groups have conversion-optimized keywords"],
              meta_ads: ["Verify Meta Pixel is installed on your website", "Check that ad sets have purchase/lead as optimization goal", "Create custom audiences from website visitors for retargeting"],
              linkedin_ads: ["Call linkedin_list_conversions to verify tracking", "Enable Insight Tag on your website", "Set campaign objective to LEAD_GENERATION or WEBSITE_CONVERSIONS"],
              tiktok_ads: ["Install TikTok Pixel on your website", "Set optimization goal to CONVERT in ad groups", "Check tiktok_get_reports — if conversions=0, pixel may not be firing"],
              amazon_ads: ["Monitor ACOS targets and optimize bids on converting keywords", "Add negative keywords to eliminate wasted spend on non-converting search queries"],
              microsoft_ads: ["Verify UET tag is firing across conversion pages", "Import top Google Search campaigns into Bing Ads for quick scale"],
              chatgpt_ads: ["Track citation clicks and assist rates in high-intent buyer research prompts"],
            } as Record<string, string[]>)[p] ?? ["Check conversion tracking in platform UI"],
          })),
          unconnected_platforms: (["google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"] as const).filter(p => !(connectedPlatforms as string[]).includes(p)).map(p => ({ platform: p, action: `Connect at digitalrubix.co/connections to enable ${p.replace("_", " ")} tracking` })),
          summary: connectedPlatforms.length === 0
            ? "⚠️ No platforms connected — visit digitalrubix.co/connections to connect your ad accounts"
            : `✅ ${connectedPlatforms.length} platform(s) connected. Review recommended actions above to verify conversion tracking is configured correctly.`,
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(audit, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error auditing conversion tracking: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "create_monitor",
    "Create a performance monitor that tracks a metric threshold for an ad platform. Monitors are evaluated when you call get_monitor_alerts. Example: alert when Google Ads CPA exceeds $100.",
    {
      name: z.string().describe("Monitor name e.g. 'Google CPA alert'"),
      platform: z.enum(["google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"]).describe("Ad platform to monitor"),
      metric: z.enum(["cpa", "roas", "ctr", "spend", "conversions", "cpc"]).describe("Metric to monitor"),
      condition: z.enum(["above", "below"]).describe("Trigger condition — 'above' or 'below' the threshold"),
      threshold: z.number().describe("Numeric threshold value (e.g. 100 for CPA > $100, or 2.0 for ROAS < 2.0)"),
      alertNote: z.string().optional().describe("Optional note to include in the alert (e.g. 'Check search term report')"),
    },
    async ({ name, platform, metric, condition, threshold, alertNote }) => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const existingMeta = (user?.metadata as any) ?? {};
        const monitors: any[] = existingMeta.monitors ?? [];
        const newMonitor = {
          id: `mon_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name,
          platform,
          metric,
          condition,
          threshold,
          alertNote: alertNote ?? null,
          createdAt: new Date().toISOString(),
          active: true,
        };
        monitors.push(newMonitor);
        await db.update(users).set({ metadata: { ...existingMeta, monitors } }).where(eq(users.id, auth.userId));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              monitor_id: newMonitor.id,
              message: `Monitor "${name}" created. It will alert when ${platform} ${metric} is ${condition} ${threshold}. Call list_monitors to see all monitors, or get_monitor_alerts to check current status.`,
              monitor: newMonitor,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error creating monitor: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "list_monitors",
    "List all performance monitors you have set up. Returns monitor details including name, platform, metric, threshold, and active status.",
    {},
    async () => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const monitors: any[] = (user?.metadata as any)?.monitors ?? [];
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              total_monitors: monitors.length,
              monitors: monitors.length > 0 ? monitors : [],
              tip: monitors.length === 0 ? "No monitors yet. Use create_monitor to set up performance alerts." : "Call get_monitor_alerts to check current status against your thresholds.",
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error listing monitors: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "delete_monitor",
    "Delete a performance monitor by its ID. Use list_monitors to get monitor IDs.",
    {
      monitorId: z.string().describe("Monitor ID from list_monitors (e.g. mon_1234567890_abc12)"),
    },
    async ({ monitorId }) => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const existingMeta = (user?.metadata as any) ?? {};
        const monitors: any[] = existingMeta.monitors ?? [];
        const filtered = monitors.filter(m => m.id !== monitorId);
        if (filtered.length === monitors.length) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `Monitor ${monitorId} not found.` }) }], isError: true };
        }
        await db.update(users).set({ metadata: { ...existingMeta, monitors: filtered } }).where(eq(users.id, auth.userId));
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Monitor ${monitorId} deleted.`, remaining_monitors: filtered.length }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error deleting monitor: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "get_monitor_alerts",
    "Evaluate your configured performance monitors and return alert status. Optionally pass fetched metrics per platform (e.g. { google_ads: { cpa: 120, roas: 1.8 } }) to evaluate thresholds directly; otherwise returns connection health and the analytics tools to fetch live metrics.",
    {
      platform: z.enum(["google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"]).optional().describe("Optional platform filter"),
      metrics: z.record(z.string(), z.record(z.string(), z.number())).optional().describe("Optional observed metrics map keyed by platform, e.g. { google_ads: { cpa: 125, roas: 1.5 } }"),
    },
    async ({ platform, metrics }) => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const allMonitors: any[] = ((user?.metadata as any)?.monitors ?? []).filter((m: any) => m.active !== false);
        const monitors = platform ? allMonitors.filter((m: any) => m.platform === platform) : allMonitors;

        if (monitors.length === 0) {
          return {
            content: [{
              type: "text" as const,
              text: JSON.stringify({
                total_monitors: 0,
                triggered_alerts: [],
                message: "No active monitors found. Use create_monitor to set performance thresholds.",
              }, null, 2),
            }],
          };
        }

        const accounts = await db.select({
          platform: connectedAccounts.platform,
          accountName: connectedAccounts.accountName,
          tokenExpiresAt: connectedAccounts.tokenExpiresAt,
        }).from(connectedAccounts).where(eq(connectedAccounts.userId, auth.userId));

        const analyticsToolByPlatform: Record<string, string> = {
          google_ads: "google_get_performance",
          meta_ads: "meta_get_insights",
          linkedin_ads: "linkedin_get_analytics",
          tiktok_ads: "tiktok_get_reports",
        };

        const now = new Date();
        const evaluations = monitors.map((m: any) => {
          const conn = accounts.find((a) => a.platform === m.platform);
          const tokenExpired = conn?.tokenExpiresAt ? new Date(conn.tokenExpiresAt) < now : false;
          if (!conn) {
            return { monitor_id: m.id, name: m.name, platform: m.platform, status: "disconnected", triggered: false, note: "Platform is not connected." };
          }
          if (tokenExpired) {
            return { monitor_id: m.id, name: m.name, platform: m.platform, status: "token_expired", triggered: false, note: "OAuth token expired — reconnect platform." };
          }

          const observed = metrics?.[m.platform]?.[m.metric];
          if (typeof observed !== "number") {
            return {
              monitor_id: m.id,
              name: m.name,
              platform: m.platform,
              metric: m.metric,
              condition: m.condition,
              threshold: m.threshold,
              status: "needs_metrics",
              triggered: false,
              next_step: `Call ${analyticsToolByPlatform[m.platform] ?? "platform analytics"} and pass { "${m.platform}": { "${m.metric}": <value> } } to get_monitor_alerts to evaluate.`,
            };
          }

          const triggered = m.condition === "above" ? observed > m.threshold : observed < m.threshold;
          return {
            monitor_id: m.id,
            name: m.name,
            platform: m.platform,
            metric: m.metric,
            condition: m.condition,
            threshold: m.threshold,
            observed,
            status: triggered ? "ALERT_TRIGGERED" : "ok",
            triggered,
            alert_note: triggered ? (m.alertNote ?? `${m.metric} (${observed}) is ${m.condition} ${m.threshold}`) : null,
          };
        });

        const triggeredAlerts = evaluations.filter((e) => e.triggered);
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              checked_at: now.toISOString(),
              total_monitors: evaluations.length,
              triggered_count: triggeredAlerts.length,
              triggered_alerts: triggeredAlerts,
              evaluations,
            }, null, 2),
          }],
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error checking monitor alerts: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "schedule_brief",
    "Schedule a recurring performance brief — a regular cross-platform summary report. Scheduled briefs are stored and can be listed with list_scheduled_tasks. To actually generate a report now, use generate_report_now.",
    {
      name: z.string().describe("Brief name e.g. 'Weekly performance summary'"),
      frequency: z.enum(["daily", "weekly", "biweekly", "monthly"]).describe("How often to run the brief"),
      platforms: z.array(z.enum(["google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"])).optional().describe("Platforms to include (default: all connected)"),
      reportType: z.enum(["performance", "wasted_spend", "anomaly_detection", "full"]).optional().describe("Type of report to run (default: full)"),
      notes: z.string().optional().describe("Notes about what to focus on in this brief"),
    },
    async ({ name, frequency, platforms, reportType = "full", notes }) => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const existingMeta = (user?.metadata as any) ?? {};
        const tasks: any[] = existingMeta.scheduledTasks ?? [];
        const now = new Date();
        const nextRunDays: Record<string, number> = { daily: 1, weekly: 7, biweekly: 14, monthly: 30 };
        const nextRun = new Date(now);
        nextRun.setDate(nextRun.getDate() + nextRunDays[frequency]);
        const newTask = {
          id: `sched_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name,
          type: "performance_brief",
          frequency,
          reportType,
          platforms: platforms ?? ["all"],
          notes: notes ?? null,
          createdAt: now.toISOString(),
          nextRun: nextRun.toISOString(),
          active: true,
          runCount: 0,
        };
        tasks.push(newTask);
        await db.update(users).set({ metadata: { ...existingMeta, scheduledTasks: tasks } }).where(eq(users.id, auth.userId));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              task_id: newTask.id,
              message: `Scheduled "${name}" to run ${frequency}. Next run: ${nextRun.toISOString().slice(0, 10)}. Use generate_report_now to run a report immediately, or list_scheduled_tasks to manage your schedule.`,
              task: newTask,
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error scheduling brief: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "list_scheduled_tasks",
    "List all scheduled performance briefs and reports. Shows frequency, next run date, and report type.",
    {},
    async () => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const tasks: any[] = (user?.metadata as any)?.scheduledTasks ?? [];
        const now = new Date();
        const enriched = tasks.map(t => ({
          ...t,
          overdue: new Date(t.nextRun) < now,
          days_until_next_run: Math.ceil((new Date(t.nextRun).getTime() - now.getTime()) / (1000 * 60 * 60 * 24)),
        }));
        return {
          content: [{
            type: "text" as const, text: JSON.stringify({
              total_tasks: tasks.length,
              overdue_tasks: enriched.filter(t => t.overdue).length,
              scheduled_tasks: enriched.length > 0 ? enriched : [],
              tip: tasks.length === 0 ? "No scheduled tasks. Use schedule_brief to set up recurring performance reports." : "Use manage_scheduled_task to pause, resume, or delete tasks.",
            }, null, 2)
          }]
        };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error listing scheduled tasks: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "manage_scheduled_task",
    "Pause, resume, or delete a scheduled task. Use list_scheduled_tasks to get task IDs.",
    {
      taskId: z.string().describe("Task ID from list_scheduled_tasks (e.g. sched_1234567890_abc12)"),
      action: z.enum(["pause", "resume", "delete"]).describe("Action to perform on the task"),
    },
    async ({ taskId, action }) => {
      try {
        const [user] = await db.select({ metadata: users.metadata }).from(users).where(eq(users.id, auth.userId)).limit(1);
        const existingMeta = (user?.metadata as any) ?? {};
        const tasks: any[] = existingMeta.scheduledTasks ?? [];
        const taskIdx = tasks.findIndex(t => t.id === taskId);
        if (taskIdx === -1) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: `Task ${taskId} not found.` }) }], isError: true };
        }
        let message = "";
        if (action === "delete") {
          tasks.splice(taskIdx, 1);
          message = `Task ${taskId} deleted.`;
        } else if (action === "pause") {
          tasks[taskIdx].active = false;
          message = `Task "${tasks[taskIdx].name}" paused.`;
        } else if (action === "resume") {
          tasks[taskIdx].active = true;
          message = `Task "${tasks[taskIdx].name}" resumed.`;
        }
        await db.update(users).set({ metadata: { ...existingMeta, scheduledTasks: tasks } }).where(eq(users.id, auth.userId));
        return { content: [{ type: "text" as const, text: JSON.stringify({ message, task_id: taskId, action, remaining_tasks: tasks.length }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error managing task: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "get_user_skills",
    "Load all custom skills and preferences the user has set for their campaigns. Call this at the start of any session to understand the user's specific rules, brand guidelines, budget defaults, naming conventions, and platform preferences. Custom skills override or supplement the default system behavior.",
    {},
    async () => {
      try {
        const skills = await db.select().from(userSkills).where(
          and(eq(userSkills.userId, auth.userId), eq(userSkills.isActive, true))
        );
        if (skills.length === 0) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ message: "No custom skills configured. Using system defaults.", custom_skills: [] }) }] };
        }
        const formatted = skills.map(s => ({
          id: s.id,
          name: s.name,
          description: s.description,
          category: s.category,
          instructions: s.content,
        }));
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `${skills.length} custom skill(s) loaded. Follow these instructions for this user's campaigns.`, custom_skills: formatted }, null, 2) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error loading skills: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "save_skill",
    "Save a new custom skill or preference for the user. Use this when the user says 'remember to always...', 'save this as a rule', or 'add this to my defaults'. Skills are stored and automatically loaded in future sessions.",
    {
      name: z.string().describe("Short name for this skill (e.g. 'Real Estate Budget Defaults')"),
      content: z.string().describe("The full instruction text to remember (e.g. 'Always set daily budget to ₹1500 for real estate clients and use MAXIMIZE_CLICKS bidding strategy')"),
      description: z.string().optional().describe("Optional one-line summary of what this skill does"),
      category: z.enum(["general", "google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"]).optional().default("general").describe("Which platform this skill applies to"),
    },
    async ({ name, content, description, category }) => {
      try {
        const [skill] = await db.insert(userSkills).values({
          userId: auth.userId,
          name: name.trim(),
          description: description?.trim() ?? null,
          content: content.trim(),
          category: category ?? "general",
          isActive: true,
        }).returning();
        return { content: [{ type: "text" as const, text: JSON.stringify({ message: `Skill "${skill.name}" saved. It will be loaded automatically in future sessions.`, skill_id: skill.id }) }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error saving skill: ${e?.message}` }], isError: true };
      }
    }
  );

  server.tool(
    "generate_looker_studio_link",
    "Generate a one-click Looker Studio dashboard link for a connected Google Ads or GA4 account. Returns a URL that opens Looker Studio with the data source pre-connected to the user's account, optionally using a Digital Rubix branded template. Use when the user asks for a 'Looker dashboard', 'Data Studio report', 'visualize my data', 'export to Looker', or 'open my Google Ads in Looker Studio'.",
    {
      platform: z.enum(["google_ads", "ga4"]).describe("Which Google data source to template the report on"),
      account_id: z.string().optional().describe("Google Ads customer ID (10 digits, dashes optional) or GA4 property ID. If omitted, uses the user's primary connected Google Ads account."),
      template: z.enum(["performance", "overview", "keywords", "acquisition", "ecommerce"]).optional().describe("Which Digital Rubix template to use. Defaults to 'performance'. Available for google_ads: performance, overview, keywords. Available for ga4: performance, acquisition, ecommerce."),
    },
    async ({ platform, account_id, template }) => {
      try {
        const [conn] = await db
          .select()
          .from(connectedAccounts)
          .where(and(eq(connectedAccounts.userId, auth.userId), eq(connectedAccounts.platform, "google_ads")))
          .limit(1);

        if (!conn) {
          return {
            content: [{ type: "text" as const, text: platform === "ga4"
              ? "No Google connection found. Connect Google Ads at https://digitalrubix.co/connections first — GA4 uses the same Google account for Looker Studio auth."
              : "No Google Ads connection found. Connect at https://digitalrubix.co/connections first." }],
            isError: true,
          };
        }

        const tpl = template ?? "performance";
        const validTemplates: Record<string, string[]> = {
          google_ads: ["performance", "overview", "keywords"],
          ga4: ["performance", "acquisition", "ecommerce"],
        };
        if (!validTemplates[platform].includes(tpl)) {
          return {
            content: [{ type: "text" as const, text: `Template '${tpl}' is not available for ${platform}. Valid: ${validTemplates[platform].join(", ")}.` }],
            isError: true,
          };
        }

        const { flattenCustomerAccounts } = await import("../../routes/looker.js");
        const ownedAccounts = flattenCustomerAccounts(
          (conn.metadata as { customerAccounts?: Array<{ id: string; name?: string; isManager?: boolean; children?: unknown[] }> } | null)?.customerAccounts as never
        );
        const primaryGoogleId = (conn as { googleCustomerId?: string | null }).googleCustomerId?.replace(/-/g, "") ?? "";

        let resolvedAccountId = account_id?.trim().replace(/-/g, "") || "";
        let resolvedName: string;

        if (platform === "google_ads") {
          if (!resolvedAccountId) resolvedAccountId = primaryGoogleId;
          if (!resolvedAccountId) {
            return {
              content: [{ type: "text" as const, text: "No account_id was provided and no primary Google Ads account is selected. Set a primary account at https://digitalrubix.co/connections or pass account_id explicitly." }],
              isError: true,
            };
          }
          if (!ownedAccounts.has(resolvedAccountId) && resolvedAccountId !== primaryGoogleId) {
            return {
              content: [{ type: "text" as const, text: `Account ${resolvedAccountId} is not in your connected Google Ads account list. Use get_connections_status or check https://digitalrubix.co/connections to see which accounts are available.` }],
              isError: true,
            };
          }
          resolvedName = ownedAccounts.get(resolvedAccountId) ?? conn.accountName ?? `Account ${resolvedAccountId}`;
        } else {
          const { flattenGA4Properties } = await import("../../routes/looker.js");
          const ga4Props = (conn.metadata as { ga4Properties?: Array<{ propertyId: string; displayName: string; accountName?: string }> } | null)?.ga4Properties ?? [];
          const ownedGA4 = flattenGA4Properties(ga4Props);

          if (!resolvedAccountId) {
            if (ownedGA4.size === 1) {
              const onlyId = Array.from(ownedGA4.keys())[0];
              if (onlyId) {
                resolvedAccountId = onlyId;
              }
            } else if (ownedGA4.size > 1) {
              const list = Array.from(ownedGA4.entries()).slice(0, 10).map(([id, name]) => `  - ${id} (${name})`).join("\n");
              return {
                content: [{ type: "text" as const, text: `Multiple GA4 properties available — please specify which one with account_id:\n${list}` }],
                isError: true,
              };
            } else {
              return {
                content: [{ type: "text" as const, text: "For GA4, account_id is required and must be the GA4 numeric property ID (e.g. 312345678). It is NOT the Google Ads customer ID. You can find it in GA4 under Admin → Property Settings, or refresh GA4 properties at https://digitalrubix.co/connections." }],
                isError: true,
              };
            }
          }

          if (ownedGA4.size > 0 && !ownedGA4.has(resolvedAccountId)) {
            const list = Array.from(ownedGA4.entries()).slice(0, 10).map(([id, name]) => `  - ${id} (${name})`).join("\n");
            return {
              content: [{ type: "text" as const, text: `GA4 property ${resolvedAccountId} is not in your connected GA4 properties. Available:\n${list}` }],
              isError: true,
            };
          }

          if (!/^\d{6,}$/.test(resolvedAccountId)) {
            return {
              content: [{ type: "text" as const, text: `'${resolvedAccountId}' does not look like a GA4 property ID. GA4 property IDs are numeric (e.g. 312345678). Ask the user for their GA4 property ID — it's NOT their Google Ads customer ID.` }],
              isError: true,
            };
          }
          resolvedName = ownedGA4.get(resolvedAccountId) ?? `GA4 Property ${resolvedAccountId}`;
        }

        const { buildLookerUrl } = await import("../../routes/looker.js");
        const built = await buildLookerUrl({ platform: platform as "google_ads" | "ga4", template: tpl, accountId: resolvedAccountId, accountName: resolvedName });

        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              url: built.url,
              platform,
              template: tpl,
              template_name: built.templateName,
              account_id: resolvedAccountId,
              account_name: resolvedName,
              template_configured: built.templateUsed,
              instructions: built.templateUsed
                ? `Opens the Digital Rubix '${tpl}' template with the account pre-wired. The user just clicks the link.`
                : `Opens a blank Looker Studio report with the account pre-connected as a data source. The user can drag in any chart and it'll work immediately.`,
            }, null, 2),
          }],
        };
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: "text" as const, text: `Error generating Looker Studio link: ${msg}` }], isError: true };
      }
    }
  );

  server.tool(
    "delete_skill",
    "Delete a custom skill by its ID. Use when the user says 'forget that rule', 'remove that skill', or 'delete skill #X'.",
    {
      skill_id: z.number().describe("ID of the skill to delete (from get_user_skills output)"),
    },
    async ({ skill_id }) => {
      try {
        const [deleted] = await db.delete(userSkills)
          .where(and(eq(userSkills.id, skill_id), eq(userSkills.userId, auth.userId)))
          .returning();
        if (!deleted) return { content: [{ type: "text" as const, text: `Skill #${skill_id} not found or does not belong to your account.` }], isError: true };
        return { content: [{ type: "text" as const, text: `Skill "${deleted.name}" deleted successfully.` }] };
      } catch (e: any) {
        return { content: [{ type: "text" as const, text: `Error deleting skill: ${e?.message}` }], isError: true };
      }
    }
  );
}
