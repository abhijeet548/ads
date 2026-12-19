import { Router } from "express";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireSession } from "../../middlewares/sessionAuth.js";
import { encryptToken } from "../../lib/tokenCrypto.js";
import { issueOAuthState, consumeOAuthState } from "../../lib/oauthState.js";

const router = Router();

const SCOPES = "r_ads,rw_ads,r_ads_reporting,r_basicprofile,r_emailaddress";

function getCreds() {
  const base = (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
  return {
    clientId: process.env.LINKEDIN_CLIENT_ID ?? "",
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
    redirectUri: `${base}/api/oauth/linkedin/callback`,
  };
}

router.get("/connect", requireSession, (req, res) => {
  const { clientId, clientSecret, redirectUri } = getCreds();
  if (!clientId || !clientSecret) {
    res.status(400).json({ error: "LinkedIn Ads OAuth credentials are not configured. Add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in Administration → Keys & integrations." });
    return;
  }
  const state = issueOAuthState(req, "linkedin_ads");
  const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", SCOPES);
  res.json({ url: url.toString() });
});

router.get("/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error) { res.redirect("/connections?error=linkedin_oauth_denied"); return; }
  if (!consumeOAuthState(req, "linkedin_ads", state)) {
    res.redirect("/connections?error=linkedin_oauth_state");
    return;
  }

  const { clientId, clientSecret, redirectUri } = getCreds();
  try {
    const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret }),
    });
    const tokens = await tokenRes.json() as any;
    if (!tokens.access_token) throw new Error("No access token");

    const profileRes = await fetch("https://api.linkedin.com/v2/me?projection=(id,firstName,lastName)", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const profile = await profileRes.json() as any;

    const emailRes = await fetch("https://api.linkedin.com/v2/emailAddress?q=members&projection=(elements*(handle~))", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const emailData = await emailRes.json() as any;
    const email = emailData?.elements?.[0]?.["handle~"]?.emailAddress ?? "";

    const userId = req.session?.userId;
    if (!userId) { res.redirect("/connections?error=not_authenticated"); return; }

    const expiresAt = tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : null;
    const firstName = profile.firstName?.localized?.en_US ?? "";
    const lastName = profile.lastName?.localized?.en_US ?? "";
    const name = `${firstName} ${lastName}`.trim() || "LinkedIn Account";

    const encAccess = encryptToken(tokens.access_token)!;
    const encRefresh = encryptToken(tokens.refresh_token ?? null);
    await db.insert(connectedAccounts).values({
      userId, platform: "linkedin_ads", accountId: profile.id, accountName: name,
      accessToken: encAccess, refreshToken: encRefresh,
      tokenExpiresAt: expiresAt, scopes: SCOPES,
      metadata: { email, linkedInId: profile.id },
    }).onConflictDoUpdate({
      target: [connectedAccounts.userId, connectedAccounts.platform],
      set: { accessToken: encAccess, refreshToken: encRefresh, tokenExpiresAt: expiresAt, updatedAt: new Date() },
    });

    res.redirect("/connections?connected=linkedin_ads");
  } catch (e: any) {
    res.redirect("/connections?error=linkedin_oauth_failed");
  }
});

router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_linkedin_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "linkedin_ads",
    accountId: "urn:li:sponsoredAccount:509876543",
    accountName: req.body?.accountName || "LinkedIn B2B Advertising",
    linkedinAccountUrn: "urn:li:sponsoredAccount:509876543",
    accessToken: encToken,
    scopes: SCOPES,
    metadata: {
      simulated: true,
      adAccounts: [{ id: "509876543", name: "LinkedIn B2B Advertising", currency: "USD", status: "ACTIVE" }],
    },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "LinkedIn B2B Advertising",
      linkedinAccountUrn: "urn:li:sponsoredAccount:509876543",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "linkedin_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "linkedin_ads")));
  res.json({ success: true });
});

export default router;
