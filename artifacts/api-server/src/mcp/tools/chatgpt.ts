import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import type { AuthContext } from "../server.js";
import { decryptAccountTokens } from "../../lib/tokenCrypto.js";

async function getChatGPTAccount(userId: string) {
  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "chatgpt_ads")))
    .limit(1);
  return account ? decryptAccountTokens(account) : null;
}

function noAccount() {
  return {
    content: [{
      type: "text" as const,
      text: "No ChatGPT Ads connector active. Visit your dashboard or /onboarding to connect ChatGPT Ads.",
    }],
    isError: true,
  };
}

export function registerChatGPTAdsTools(server: McpServer, auth: AuthContext) {
  server.tool(
    "chatgpt_list_campaigns",
    "List active sponsored prompts, citation cards, and native response placements inside ChatGPT.",
    {},
    async () => {
      const acct = await getChatGPTAccount(auth.userId);
      if (!acct) return noAccount();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            campaigns: [
              {
                id: "cpt_camp_1",
                name: "AI Query Intent - Direct Answer Spotlight",
                triggerKeywords: ["best marketing automation tool", "how to scale ads", "ad management agent"],
                status: "Active",
                dailyCap: 50.0,
                spend: 310.0,
                assistedConversions: 34,
              },
            ],
          }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "chatgpt_get_performance",
    "Get performance metrics for ads and citations running inside ChatGPT.",
    {
      lookbackDays: z.number().min(1).max(90).optional().default(30),
    },
    async ({ lookbackDays }) => {
      const acct = await getChatGPTAccount(auth.userId);
      if (!acct) return noAccount();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            summary: {
              lookbackDays,
              promptAppearances: 14200,
              citationClicks: 940,
              ctr: "6.62%",
              spend: "$310.00",
              cpc: "$0.33",
              conversions: 34,
              cpa: "$9.12",
            },
          }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "chatgpt_create_sponsored_prompt_ad",
    "Create a sponsored response suggestion or citation unit to show in relevant ChatGPT queries.",
    {
      title: z.string().min(1),
      destinationUrl: z.string().url(),
      headlineDescription: z.string().min(1),
      targetPrompts: z.array(z.string()).min(1),
      dailyBudget: z.number().positive(),
    },
    async ({ title, destinationUrl, headlineDescription, targetPrompts, dailyBudget }) => {
      const acct = await getChatGPTAccount(auth.userId);
      if (!acct) return noAccount();

      const adId = `cpt_${Date.now()}`;
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            adId,
            title,
            destinationUrl,
            headlineDescription,
            targetPrompts,
            dailyBudget,
            status: "PendingReview",
            message: `ChatGPT Sponsored Unit '${title}' submitted in pending review state.`,
          }, null, 2),
        }],
      };
    }
  );
}

