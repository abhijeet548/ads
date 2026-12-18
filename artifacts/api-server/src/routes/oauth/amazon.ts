import { Router } from "express";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireSession } from "../../middlewares/sessionAuth.js";
import { encryptToken } from "../../lib/tokenCrypto.js";
import { issueOAuthState, consumeOAuthState } from "../../lib/oauthState.js";

const router = Router();

function getCreds() {
  const base = (process.env.PUBLIC_URL ?? "http://localhost:23350").replace(/\/$/, "");
  return {
    clientId: process.env.AMAZON_ADS_CLIENT_ID ?? "",
    clientSecret: process.env.AMAZON_ADS_CLIENT_SECRET ?? "",
    redirectUri: `${base}/api/oauth/amazon/callback`,
  };
}

router.get("/connect", requireSession, (req, res) => {
  const { clientId, redirectUri } = getCreds();
  if (!clientId) {
    // If live credentials not configured, provide clean test fallback instructions or url
    res.status(400).json({
      error: "Amazon Ads OAuth credentials not configured. Set AMAZON_ADS_CLIENT_ID and AMAZON_ADS_CLIENT_SECRET in Admin or use Simulate Connection.",
      canSimulate: true,
    });
    return;
  }
  const state = issueOAuthState(req, "amazon_ads");
  const url = new URL("https://www.amazon.com/ap/oa");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", "advertising::campaign_management");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  res.json({ url: url.toString() });
});

router.get("/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error) { res.redirect("/connections?error=amazon_oauth_denied"); return; }
  if (!consumeOAuthState(req, "amazon_ads", state)) {
    res.redirect("/connections?error=amazon_oauth_state");
    return;
  }

  const { clientId, clientSecret, redirectUri } = getCreds();
  try {
    const tokenRes = await fetch("https://api.amazon.com/auth/o2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    const tokenData = await tokenRes.json() as any;
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || "Token exchange failed");
    }

    const userId = req.session?.userId;
    if (!userId) { res.redirect("/connections?error=not_authenticated"); return; }

    const expiresAt = tokenData.expires_in ? new Date(Date.now() + tokenData.expires_in * 1000) : null;
    const encAccess = encryptToken(tokenData.access_token)!;
    const encRefresh = tokenData.refresh_token ? encryptToken(tokenData.refresh_token) : null;

    await db.insert(connectedAccounts).values({
      userId,
      platform: "amazon_ads",
      accountId: "amzn_live_account",
      accountName: "Amazon Ads Brand Store",
      amazonProfileId: "amzn_prof_01",
      accessToken: encAccess,
      refreshToken: encRefresh,
      tokenExpiresAt: expiresAt,
      scopes: "advertising::campaign_management",
      metadata: { live: true },
    }).onConflictDoUpdate({
      target: [connectedAccounts.userId, connectedAccounts.platform],
      set: {
        accessToken: encAccess,
        refreshToken: encRefresh,
        tokenExpiresAt: expiresAt,
        updatedAt: new Date(),
      },
    });

    res.redirect("/connections?connected=amazon_ads");
  } catch (e: any) {
    res.redirect("/connections?error=amazon_oauth_failed");
  }
});

// Simulate / Test connect endpoint for localhost testing
router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_amzn_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "amazon_ads",
    accountId: "amzn_us_marketplace",
    accountName: req.body?.accountName || "Amazon Ads (Sponsored Products)",
    amazonProfileId: "amzn_profile_default",
    accessToken: encToken,
    scopes: "advertising::campaign_management",
    metadata: { simulated: true, marketplace: "US" },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "Amazon Ads (Sponsored Products)",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "amazon_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "amazon_ads")));
  res.json({ success: true });
});

export default router;

