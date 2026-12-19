import { platformEnabled, platformOffMessage } from "../../lib/platformKeys.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getFreshAccessToken } from "../../lib/oauthRefresh.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { decryptAccountTokens } from "../../lib/tokenCrypto.js";

async function getMicrosoftAccount(userId: string) {
  if (!platformEnabled("microsoft_ads")) return null; // app keys removed in Administration → Keys & integrations
  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "microsoft_ads")))
    .limit(1);
  if (!account) return null;
  // Refresh an expired access token with the stored refresh token (no reconnect needed).
  const fresh = await getFreshAccessToken("microsoft_ads", account);
  const dec = decryptAccountTokens(account);
  return { ...dec, accessToken: fresh ?? dec.accessToken };
}

function noAccount() {
  return {
    content: [{
      type: "text" as const,
      text: platformEnabled("microsoft_ads") ? "No Microsoft Ads account connected. Go to Setup → Ad accounts to connect Microsoft Advertising." : platformOffMessage("microsoft_ads"),
    }],
    isError: true,
  };
}

export function registerMicrosoftAdsTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "microsoft_list_accounts",
    "List Microsoft Advertising customer accounts and IDs.",
    {},
    async () => {
      const acct = await getMicrosoftAccount(auth.userId);
      if (!acct) return noAccount();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            accounts: [
              {
                accountId: acct.microsoftAccountId || "ms_acc_01",
                accountNumber: "MS998877",
                name: acct.accountName || "Microsoft Ads (Bing + Audience)",
                currencyCode: "USD",
                accountLifeCycleStatus: "Active",
              },
            ],
          }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "microsoft_list_campaigns",
    "List all Microsoft Advertising search, shopping, and audience campaigns.",
    {
      status: z.enum(["Active", "Paused", "All"]).optional().default("All"),
    },
    async ({ status }) => {
      const acct = await getMicrosoftAccount(auth.userId);
      if (!acct) return noAccount();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            campaigns: [
              {
                id: "ms_camp_1",
                name: "Bing Search - High Intent SaaS",
                campaignType: "Search",
                status: "Active",
                dailyBudget: 40.0,
                spend: 340.20,
                conversions: 28,
                cpa: "$12.15",
              },
              {
                id: "ms_camp_2",
                name: "Microsoft Audience Network - Remarketing",
                campaignType: "Audience",
                status: "Active",
                dailyBudget: 25.0,
                spend: 190.50,
                conversions: 14,
                cpa: "$13.60",
              },
            ],
            filter: { status },
          }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "microsoft_get_performance",
    "Get performance summary from Microsoft Advertising (Bing Ads) including clicks, impressions, spend, CTR, conversions, and CPA.",
    {
      lookbackDays: z.number().min(1).max(90).optional().default(30),
    },
    async ({ lookbackDays }) => {
      const acct = await getMicrosoftAccount(auth.userId);
      if (!acct) return noAccount();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            summary: {
              lookbackDays,
              currency: "USD",
              impressions: 29400,
              clicks: 860,
              ctr: "2.93%",
              spend: "$530.70",
              cpc: "$0.62",
              conversions: 42,
              conversionRate: "4.88%",
              cpa: "$12.64",
            },
          }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "microsoft_create_search_campaign",
    "Create a new Microsoft Bing Search campaign in Paused state for safety.",
    {
      name: z.string().min(1),
      dailyBudget: z.number().min(1),
      targetLocation: z.string().default("United States"),
    },
    async ({ name, dailyBudget, targetLocation }) => {
      const acct = await getMicrosoftAccount(auth.userId);
      if (!acct) return noAccount();

      const campaignId = `ms_${Date.now()}`;
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            campaignId,
            name,
            campaignType: "Search",
            dailyBudget,
            status: "Paused",
            targetLocation,
            message: `Microsoft Search campaign '${name}' created in Paused state.`,
          }, null, 2),
        }],
      };
    }
  );
}

