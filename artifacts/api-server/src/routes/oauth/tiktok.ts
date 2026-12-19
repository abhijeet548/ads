import { Router } from "express";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireSession } from "../../middlewares/sessionAuth.js";
import { encryptToken } from "../../lib/tokenCrypto.js";
import { issueOAuthState, consumeOAuthState } from "../../lib/oauthState.js";

const router = Router();

function getCreds() {
  const base = (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
  return {
    appId: process.env.TIKTOK_APP_ID ?? "",
    appSecret: process.env.TIKTOK_APP_SECRET ?? "",
    redirectUri: `${base}/api/oauth/tiktok/callback`,
  };
}

router.get("/connect", requireSession, (req, res) => {
  const { appId, appSecret, redirectUri } = getCreds();
  if (!appId || !appSecret) {
    res.status(400).json({ error: "TikTok Ads OAuth credentials are not configured. Add TIKTOK_APP_ID and TIKTOK_APP_SECRET in Administration → Keys & integrations." });
    return;
  }
  const state = issueOAuthState(req, "tiktok_ads");
  const url = new URL("https://business-api.tiktok.com/portal/auth");
  url.searchParams.set("app_id", appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  res.json({ url: url.toString() });
});

router.get("/callback", async (req, res) => {
  const { auth_code, error, state } = req.query as Record<string, string>;
  if (error) { res.redirect("/connections?error=tiktok_oauth_denied"); return; }
  if (!consumeOAuthState(req, "tiktok_ads", state)) {
    res.redirect("/connections?error=tiktok_oauth_state");
    return;
  }

  const { appId, appSecret } = getCreds();
  try {
    const tokenRes = await fetch("https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: appId, auth_code, secret: appSecret, grant_type: "authorization_code" }),
    });
    const tokenData = await tokenRes.json() as any;
    if (tokenData.code !== 0) throw new Error(tokenData.message);

    const { access_token, advertiser_id, expires_in, scope } = tokenData.data;

    const userId = req.session?.userId;
    if (!userId) { res.redirect("/connections?error=not_authenticated"); return; }

    const expiresAt = expires_in ? new Date(Date.now() + expires_in * 1000) : null;

    const encAccess = encryptToken(access_token)!;
    await db.insert(connectedAccounts).values({
      userId, platform: "tiktok_ads",
      accountId: advertiser_id ?? "tiktok_user",
      accountName: `TikTok Advertiser ${advertiser_id}`,
      accessToken: encAccess, refreshToken: null,
      tokenExpiresAt: expiresAt, scopes: scope ?? "",
      metadata: { advertiserId: advertiser_id },
    }).onConflictDoUpdate({
      target: [connectedAccounts.userId, connectedAccounts.platform],
      set: { accessToken: encAccess, tokenExpiresAt: expiresAt, updatedAt: new Date() },
    });

    res.redirect("/connections?connected=tiktok_ads");
  } catch (e: any) {
    res.redirect("/connections?error=tiktok_oauth_failed");
  }
});

router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_tiktok_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "tiktok_ads",
    accountId: "tt_adv_987654321",
    accountName: req.body?.accountName || "TikTok For Business (Creator & Video)",
    tiktokAdvertiserId: "tt_adv_987654321",
    accessToken: encToken,
    scopes: "user.info.basic,video.list,ad.manage",
    metadata: {
      simulated: true,
      advertiserId: "tt_adv_987654321",
    },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "TikTok For Business (Creator & Video)",
      tiktokAdvertiserId: "tt_adv_987654321",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "tiktok_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "tiktok_ads")));
  res.json({ success: true });
});

export default router;
