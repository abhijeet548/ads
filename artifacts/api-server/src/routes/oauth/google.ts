import { GOOGLE_ADS_API_VERSION } from "../../mcp/tools/google.js";
import { Router } from "express";
import { db } from "@workspace/db";
import { connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { requireSession } from "../../middlewares/sessionAuth.js";
import { logger } from "../../lib/logger.js";
import { encryptToken, decryptToken } from "../../lib/tokenCrypto.js";
import { issueOAuthState, consumeOAuthState } from "../../lib/oauthState.js";

const router = Router();

const SCOPES = [
  "https://www.googleapis.com/auth/adwords",
  "https://www.googleapis.com/auth/analytics.readonly",
  "openid",
  "email",
  "profile",
].join(" ");

interface GA4Property {
  propertyId: string;
  displayName: string;
  accountName: string;
  parent: string;
}

async function fetchGA4Properties(accessToken: string): Promise<GA4Property[]> {
  try {
    const res = await fetch("https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const errBody = await res.text();
      logger.warn({ status: res.status, body: errBody.slice(0, 200) }, "GA4 accountSummaries failed");
      return [];
    }
    const data = (await res.json()) as { accountSummaries?: Array<{ account: string; displayName?: string; propertySummaries?: Array<{ property: string; displayName?: string }> }> };
    const out: GA4Property[] = [];
    for (const acct of data.accountSummaries ?? []) {
      const accountName = acct.displayName ?? acct.account;
      for (const prop of acct.propertySummaries ?? []) {
        const propertyId = (prop.property ?? "").replace(/^properties\//, "");
        if (!propertyId) continue;
        out.push({
          propertyId,
          displayName: prop.displayName ?? `Property ${propertyId}`,
          accountName,
          parent: acct.account,
        });
      }
    }
    return out;
  } catch (e) {
    logger.warn({ err: e }, "fetchGA4Properties threw");
    return [];
  }
}

function getCreds() {
  const base = (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
  return {
    clientId: process.env.GOOGLE_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    developerToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "",
    redirectUri: `${base}/api/oauth/google/callback`,
  };
}

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  const { clientId, clientSecret } = getCreds();
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    const data = await res.json() as any;
    return data.access_token ?? null;
  } catch {
    return null;
  }
}

async function getValidToken(account: any): Promise<string | null> {
  const currentAccess = decryptToken(account.accessToken);
  const currentRefresh = decryptToken(account.refreshToken);
  const isExpired = account.tokenExpiresAt && new Date(account.tokenExpiresAt) <= new Date(Date.now() + 60_000);
  if (!isExpired) return currentAccess;
  if (!currentRefresh) return currentAccess;
  const newToken = await refreshAccessToken(currentRefresh);
  if (newToken) {
    const expiresAt = new Date(Date.now() + 3600 * 1000);
    await db.update(connectedAccounts)
      .set({ accessToken: encryptToken(newToken)!, tokenExpiresAt: expiresAt, updatedAt: new Date() })
      .where(and(eq(connectedAccounts.userId, account.userId), eq(connectedAccounts.platform, "google_ads")));
    return newToken;
  }
  return currentAccess;
}

async function gaqlSearch(customerId: string, accessToken: string, developerToken: string, query: string, loginId?: string): Promise<any[]> {
  const res = await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${customerId}/googleAds:searchStream`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(developerToken ? { "developer-token": developerToken } : {}),
      "Content-Type": "application/json",
      ...(loginId ? { "login-customer-id": loginId } : {}),
    },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) return [];
  const data = await res.json() as any;
  return data[0]?.results ?? [];
}

async function fetchAccessibleCustomers(accessToken: string, developerToken: string): Promise<any[]> {
  const res = await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers:listAccessibleCustomers`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(developerToken ? { "developer-token": developerToken } : {}),
    },
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`listAccessibleCustomers failed ${res.status}: ${err}`);
  }
  const data = await res.json() as any;
  const resourceNames: string[] = data.resourceNames ?? [];
  const topLevel = resourceNames.slice(0, 20).map(rn => rn.replace("customers/", ""));

  const results: any[] = [];

  await Promise.all(topLevel.map(async (id) => {
    // Get this account's own details via GAQL
    const selfRows = await gaqlSearch(id, accessToken, developerToken,
      "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.manager, customer.test_account FROM customer LIMIT 1",
      id
    );
    const self = selfRows[0]?.customer;
    const isManager = self?.manager === true;
    const name = self?.descriptiveName || null;
    const currency = self?.currencyCode ?? null;
    const isTest = self?.testAccount === true;

    if (isManager) {
      // Fetch sub-accounts (non-manager clients) from this MCC
      const clientRows = await gaqlSearch(id, accessToken, developerToken,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.test_account, customer_client.level FROM customer_client WHERE customer_client.level > 0 AND customer_client.hidden = false ORDER BY customer_client.level ASC, customer_client.descriptive_name ASC LIMIT 500",
        id
      );
      const children = clientRows.map((r: any) => ({
        id: String(r.customerClient.id),
        name: r.customerClient.descriptiveName || `Account ${r.customerClient.id}`,
        currency: r.customerClient.currencyCode ?? null,
        isManager: r.customerClient.manager === true,
        isTest: r.customerClient.testAccount === true,
        level: r.customerClient.level ?? 1,
        parentId: id,
        parentName: name || `MCC ${id}`,
      }));
      results.push({
        id,
        name: name || `MCC ${id}`,
        currency,
        isManager: true,
        isTest,
        level: 0,
        children,
      });
    } else {
      results.push({ id, name: name || `Account ${id}`, currency, isManager: false, isTest, level: 0, children: [] });
    }
  }));

  return results;
}

router.get("/connect", requireSession, (req, res) => {
  const { clientId, clientSecret } = getCreds();
  if (!clientId || !clientSecret) {
    res.status(400).json({ error: "Google Ads OAuth credentials are not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Admin → Integrations." });
    return;
  }
  const { redirectUri } = getCreds();
  const state = issueOAuthState(req, "google_ads");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  res.json({ url: url.toString() });
});

router.get("/callback", async (req, res) => {
  const { code, error, state } = req.query as Record<string, string>;
  if (error) { res.redirect("/connections?error=google_oauth_denied"); return; }
  if (!consumeOAuthState(req, "google_ads", state)) {
    logger.warn("Google OAuth: state mismatch — rejecting callback");
    res.redirect("/connections?error=google_oauth_state");
    return;
  }

  const { clientId, clientSecret, redirectUri, developerToken } = getCreds();
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: clientId, client_secret: clientSecret,
        redirect_uri: redirectUri, grant_type: "authorization_code",
      }),
    });
    const tokens = await tokenRes.json() as any;
    if (!tokens.access_token) throw new Error(`No access token: ${JSON.stringify(tokens)}`);

    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000);
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const profile = await profileRes.json() as any;

    const userId = req.session?.userId;
    if (!userId) { res.redirect("/sign-in?error=not_authenticated"); return; }

    let customerAccounts: any[] = [];
    let primaryCustomerId: string | null = null;
    {
      // Developer token is optional for Cloud-managed API access (Google, 2026).
      try {
        customerAccounts = await fetchAccessibleCustomers(tokens.access_token, developerToken);
        primaryCustomerId = customerAccounts.find(a => !a.isManager)?.id ?? customerAccounts[0]?.id ?? null;
      } catch (e: any) {
        logger.warn({ err: e }, "Could not fetch Google Ads customer accounts after OAuth");
      }
    }

    const ga4Properties = await fetchGA4Properties(tokens.access_token);

    const metadata: Record<string, any> = {
      email: profile.email,
      picture: profile.picture,
    };
    if (customerAccounts.length > 0) {
      metadata.customerAccounts = customerAccounts;
    }
    if (ga4Properties.length > 0) {
      metadata.ga4Properties = ga4Properties;
    }

    const encAccess = encryptToken(tokens.access_token)!;
    const encRefresh = encryptToken(tokens.refresh_token ?? null);
    await db.insert(connectedAccounts).values({
      userId, platform: "google_ads",
      accountId: profile.id ?? "google_user",
      accountName: profile.name ?? profile.email ?? "Google Ads Account",
      accessToken: encAccess,
      refreshToken: encRefresh,
      tokenExpiresAt: expiresAt,
      scopes: SCOPES,
      googleCustomerId: primaryCustomerId,
      metadata,
    }).onConflictDoUpdate({
      target: [connectedAccounts.userId, connectedAccounts.platform],
      set: {
        accessToken: encAccess,
        refreshToken: encRefresh,
        tokenExpiresAt: expiresAt,
        ...(primaryCustomerId ? { googleCustomerId: primaryCustomerId } : {}),
        metadata,
        updatedAt: new Date(),
      },
    });

    res.redirect("/connections?connected=google_ads");
  } catch (e: any) {
    logger.error({ err: e, msg: e?.message }, "Google OAuth callback failed");
    res.redirect("/connections?error=google_oauth_failed");
  }
});

router.get("/customer-accounts", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { developerToken } = getCreds(); // optional: Cloud-managed API access needs no developer token

  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Google Ads not connected" });
    return;
  }

  try {
    const accessToken = await getValidToken(account);
    if (!accessToken) { res.status(401).json({ error: "Could not refresh access token" }); return; }

    const customers = await fetchAccessibleCustomers(accessToken, developerToken);

    const meta = (account.metadata as any) ?? {};
    meta.customerAccounts = customers;
    await db.update(connectedAccounts)
      .set({ metadata: meta, updatedAt: new Date() })
      .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")));

    res.json({
      accounts: customers,
      primaryCustomerId: account.googleCustomerId,
    });
  } catch (e: any) {
    logger.error({ err: e }, "Failed to fetch Google Ads customer accounts");
    res.status(500).json({ error: e.message ?? "Failed to fetch accounts" });
  }
});

router.post("/customer-accounts/select", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { customerId } = req.body as { customerId: string };
  if (!customerId) { res.status(400).json({ error: "customerId required" }); return; }

  await db.update(connectedAccounts)
    .set({ googleCustomerId: customerId.replace(/-/g, ""), updatedAt: new Date() })
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")));

  res.json({ success: true, customerId });
});

router.get("/ga4-properties", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const [account] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")))
    .limit(1);
  if (!account) { res.status(404).json({ error: "Connect Google first" }); return; }

  const cached = ((account.metadata as { ga4Properties?: GA4Property[] } | null)?.ga4Properties) ?? [];
  if (req.query.refresh !== "true") {
    res.json({ properties: cached, source: "cached" });
    return;
  }

  try {
    const accessToken = await getValidToken(account);
    if (!accessToken) { res.status(401).json({ error: "Could not refresh access token" }); return; }
    const properties = await fetchGA4Properties(accessToken);
    const meta = ((account.metadata as Record<string, unknown>) ?? {});
    meta.ga4Properties = properties;
    await db.update(connectedAccounts)
      .set({ metadata: meta, updatedAt: new Date() })
      .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")));
    res.json({ properties, source: "fresh" });
  } catch (e: any) {
    logger.error({ err: e }, "Failed to refresh GA4 properties");
    res.status(500).json({ error: e.message ?? "Failed to fetch GA4 properties" });
  }
});

router.post("/simulate-connect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

  const encToken = encryptToken("mock_google_token_" + Date.now())!;
  await db.insert(connectedAccounts).values({
    userId,
    platform: "google_ads",
    accountId: "123-456-7890",
    accountName: req.body?.accountName || "Google Ads Primary (Search & PMax)",
    googleCustomerId: "1234567890",
    accessToken: encToken,
    scopes: SCOPES,
    metadata: {
      simulated: true,
      allCustomerIds: ["1234567890"],
      accountMap: { "1234567890": { id: "1234567890", name: "Google Ads Primary (Search & PMax)", currency: "USD", isManager: false } },
    },
  }).onConflictDoUpdate({
    target: [connectedAccounts.userId, connectedAccounts.platform],
    set: {
      accountName: req.body?.accountName || "Google Ads Primary (Search & PMax)",
      googleCustomerId: "1234567890",
      accessToken: encToken,
      updatedAt: new Date(),
    },
  });

  res.json({ success: true, platform: "google_ads" });
});

router.delete("/disconnect", requireSession, async (req, res) => {
  const userId = req.session?.userId;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(connectedAccounts).where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")));
  res.json({ success: true });
});

export default router;
