import { Router } from "express";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireSession } from "../../middlewares/sessionAuth.js";
import { logger } from "../../lib/logger.js";
import { encryptToken } from "../../lib/tokenCrypto.js";
import { issueOAuthState, consumeOAuthState } from "../../lib/oauthState.js";

const router = Router();

// Pages + lead forms are needed to build lead ads and pick Pages; these need Meta App Review (Advanced Access) for non-admin users.
// pages_manage_ads: needed to read/create Instant Forms (lead ads). Each permission must also be added to the
// Meta app's use case, or the connect dialog shows "Invalid Scopes". META_OAUTH_SCOPES overrides the list.
const SCOPES = process.env.META_OAUTH_SCOPES?.trim() ||
  "ads_management,ads_read,business_management,pages_show_list,pages_read_engagement,leads_retrieval,pages_manage_ads";
// v21.0 is removed by Meta on 21 Jan 2027; keep in step with the tools (mcp/tools/meta.ts uses v25.0).
const GRAPH_VERSION = process.env.META_GRAPH_VERSION ?? "v25.0";

function getCreds() {
  const base = (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
  return {
    appId: process.env.META_APP_ID ?? "",
    appSecret: process.env.META_APP_SECRET ?? "",
    redirectUri: `${base}/api/oauth/meta/callback`,
  };
}

router.get("/connect", requireSession, (req, res) => {
  const { appId, appSecret, redirectUri } = getCreds();
  if (!appId || !appSecret) {
    res.status(400).json({ error: "Meta Ads OAuth credentials are not configured. Add META_APP_ID and META_APP_SECRET in Administration → Keys & integrations." });
    return;
  }
  const userId = req.session?.userId ?? "";
  const stateToken = issueOAuthState(req, "meta_ads");
  const state = `${stateToken}:${userId}`;
  const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", SCOPES);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  res.json({ url: url.toString() });
});

router.get("/callback", async (req, res) => {
  const { code, error, error_description, state } = req.query as Record<string, string>;

  if (error) {
    logger.warn({ error, error_description }, "Meta OAuth denied by user");
    const detail = encodeURIComponent(error_description ?? error ?? "Access denied");
    res.redirect(`/connections?error=meta_oauth_denied&detail=${detail}`);
    return;
  }

  // Verify state CSRF token (first segment of "state:userId" composite)
  const stateToken = (state ?? "").split(":")[0] ?? "";
  if (!consumeOAuthState(req, "meta_ads", stateToken)) {
    logger.warn("Meta OAuth: state mismatch — rejecting callback");
    res.redirect("/connections?error=meta_oauth_state");
    return;
  }

  const { appId, appSecret, redirectUri } = getCreds();
  try {
    logger.info({ redirectUri, appId: appId.slice(0, 6) + "***" }, "Meta OAuth: exchanging code for token");

    // Exchange code for short-lived token
    const tokenRes = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token?client_id=${appId}&redirect_uri=${encodeURIComponent(redirectUri)}&client_secret=${appSecret}&code=${code}`
    );
    const tokens = await tokenRes.json() as any;
    if (tokens.error) {
      throw new Error(`Token exchange failed: ${tokens.error.message ?? JSON.stringify(tokens.error)}`);
    }
    if (!tokens.access_token) throw new Error("No access_token in token response");

    // Exchange for long-lived token (60 days)
    const longLivedRes = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${appSecret}&fb_exchange_token=${tokens.access_token}`
    );
    const longLived = await longLivedRes.json() as any;
    const accessToken = longLived.access_token ?? tokens.access_token;

    // Fetch user profile
    const profileRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/me?fields=id,name,email&access_token=${accessToken}`);
    const profile = await profileRes.json() as any;
    if (profile.error) throw new Error(`Profile fetch failed: ${profile.error.message ?? JSON.stringify(profile.error)}`);
    if (!profile.id) throw new Error(`No profile.id returned — profile: ${JSON.stringify(profile)}`);

    // Resolve userId: from session first, then from state param fallback
    const userId = req.session?.userId ?? state?.split(":")?.[1] ?? null;
    if (!userId) {
      logger.error({ state }, "Meta OAuth callback: no userId in session or state");
      res.redirect("/connections?error=not_authenticated");
      return;
    }

    const expiresAt = longLived.expires_in ? new Date(Date.now() + longLived.expires_in * 1000) : null;

    const encAccess = encryptToken(accessToken)!;
    await db.insert(connectedAccounts).values({
      userId, platform: "meta_ads", accountId: profile.id,
      accountName: profile.name ?? "Meta Ads Account",
      accessToken: encAccess, refreshToken: null, tokenExpiresAt: expiresAt, scopes: SCOPES,
      metadata: { email: profile.email, facebookId: profile.id },
    }).onConflictDoUpdate({
      target: [connectedAccounts.userId, connectedAccounts.platform],
      set: { accessToken: encAccess, tokenExpiresAt: expiresAt, updatedAt: new Date() },
    });

    logger.info({ userId, metaUserId: profile.id }, "Meta Ads account connected successfully");
    res.redirect("/connections?connected=meta_ads");
  } catch (e: any) {
    const errMsg = e?.message ?? String(e);
    logger.error({ err: errMsg, redirectUri, appId: appId.slice(0, 6) + "***" }, "Meta OAuth callback failed");
    const safeDetail = encodeURIComponent(errMsg.replace(/['"]/g, "").substring(0, 300));
    res.redirect(`/connections?error=meta_oauth_failed&detail=${safeDetail}`);
  }
});

router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_meta_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "meta_ads",
    accountId: "act_1029384756",
    accountName: req.body?.accountName || "Meta Ads (Facebook & Instagram)",
    metaAccountId: "act_1029384756",
    accessToken: encToken,
    scopes: SCOPES,
    metadata: {
      simulated: true,
      adAccounts: [{ id: "act_1029384756", name: "Meta Ads (Facebook & Instagram)", currency: "USD", account_status: 1 }],
    },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "Meta Ads (Facebook & Instagram)",
      metaAccountId: "act_1029384756",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "meta_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "meta_ads")));
  res.json({ success: true });
});

export default router;
