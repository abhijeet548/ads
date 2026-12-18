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
    clientId: process.env.MICROSOFT_ADS_CLIENT_ID ?? "",
    clientSecret: process.env.MICROSOFT_ADS_CLIENT_SECRET ?? "",
    redirectUri: `${base}/api/oauth/microsoft/callback`,
  };
}

router.get("/connect", requireSession, (req, res) => {
  const { clientId, redirectUri } = getCreds();
  if (!clientId) {
    res.status(400).json({
      error: "Microsoft Advertising OAuth credentials not configured. Set MICROSOFT_ADS_CLIENT_ID in Admin or use Simulate Connection.",
      canSimulate: true,
    });
    return;
  }
  const state = issueOAuthState(req, "microsoft_ads");
  const url = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", "https://ads.microsoft.com/msads.manage offline_access");
  url.searchParams.set("state", state);
  res.json({ url: url.toString() });
});

router.get("/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error) { res.redirect("/connections?error=microsoft_oauth_denied"); return; }
  if (!consumeOAuthState(req, "microsoft_ads", state)) {
    res.redirect("/connections?error=microsoft_oauth_state");
    return;
  }

  const { clientId, clientSecret, redirectUri } = getCreds();
  try {
    const tokenRes = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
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
      platform: "microsoft_ads",
      accountId: "ms_live_account",
      accountName: "Microsoft Advertising Account",
      microsoftAccountId: "ms_act_01",
      accessToken: encAccess,
      refreshToken: encRefresh,
      tokenExpiresAt: expiresAt,
      scopes: "https://ads.microsoft.com/msads.manage",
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

    res.redirect("/connections?connected=microsoft_ads");
  } catch (e: any) {
    res.redirect("/connections?error=microsoft_oauth_failed");
  }
});

// Simulate / Test connect endpoint for localhost testing
router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_ms_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "microsoft_ads",
    accountId: "ms_bing_account",
    accountName: req.body?.accountName || "Microsoft Ads (Bing + Audience)",
    microsoftAccountId: "ms_acc_default",
    accessToken: encToken,
    scopes: "https://ads.microsoft.com/msads.manage",
    metadata: { simulated: true },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "Microsoft Ads (Bing + Audience)",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "microsoft_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "microsoft_ads")));
  res.json({ success: true });
});

export default router;

