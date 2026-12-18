import { db, connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { decryptToken, encryptToken } from "./tokenCrypto.js";
import { logger } from "./logger.js";

/**
 * Short-lived OAuth access tokens (Google, Amazon, Microsoft ~1 hour; LinkedIn ~60 days) are refreshed with the
 * stored refresh token before a call, so tools keep working without a reconnect. Rotated refresh tokens
 * (Microsoft, sometimes LinkedIn) are saved. TikTok advertiser tokens and Meta long-lived tokens don't use this:
 * TikTok's don't expire, Meta's are reconnected every ~60 days.
 * Concurrent callers for the same user + platform share one refresh.
 */
export type RefreshablePlatform = "google_ads" | "linkedin_ads" | "amazon_ads" | "microsoft_ads";

const PROVIDERS: Record<RefreshablePlatform, { url: string; clientId: () => string; clientSecret: () => string; extra?: Record<string, string> }> = {
  google_ads: { url: "https://oauth2.googleapis.com/token", clientId: () => process.env.GOOGLE_CLIENT_ID ?? "", clientSecret: () => process.env.GOOGLE_CLIENT_SECRET ?? "" },
  linkedin_ads: { url: "https://www.linkedin.com/oauth/v2/accessToken", clientId: () => process.env.LINKEDIN_CLIENT_ID ?? "", clientSecret: () => process.env.LINKEDIN_CLIENT_SECRET ?? "" },
  amazon_ads: { url: "https://api.amazon.com/auth/o2/token", clientId: () => process.env.AMAZON_ADS_CLIENT_ID ?? "", clientSecret: () => process.env.AMAZON_ADS_CLIENT_SECRET ?? "" },
  microsoft_ads: {
    url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientId: () => process.env.MICROSOFT_ADS_CLIENT_ID ?? "", clientSecret: () => process.env.MICROSOFT_ADS_CLIENT_SECRET ?? "",
    extra: { scope: "https://ads.microsoft.com/msads.manage offline_access" },
  },
};

const inflight = new Map<string, Promise<string | null>>();

async function refresh(platform: RefreshablePlatform, userId: string, refreshToken: string): Promise<string | null> {
  const p = PROVIDERS[platform];
  try {
    const res = await fetch(p.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: p.clientId(), client_secret: p.clientSecret(), ...(p.extra ?? {}) }),
    });
    const data = (await res.json()) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string };
    if (!data.access_token) {
      // invalid_grant = access revoked or the refresh token expired: the user has to reconnect.
      logger.warn({ userId, platform, error: data.error, detail: data.error_description }, "OAuth token refresh failed");
      return null;
    }
    const expiresAt = new Date(Date.now() + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000);
    await db.update(connectedAccounts)
      .set({
        accessToken: encryptToken(data.access_token)!, tokenExpiresAt: expiresAt, updatedAt: new Date(),
        ...(data.refresh_token && data.refresh_token !== refreshToken ? { refreshToken: encryptToken(data.refresh_token) } : {}),
      })
      .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, platform)));
    return data.access_token;
  } catch (err) {
    logger.warn({ userId, platform, err: (err as Error).message }, "OAuth token refresh error");
    return null;
  }
}

/** A usable access token for a connected_accounts row (encrypted or already decrypted). Falls back to the stored token. */
export async function getFreshAccessToken(platform: RefreshablePlatform, account: {
  userId: string; accessToken: string | null; refreshToken?: string | null; tokenExpiresAt?: Date | string | null;
}): Promise<string | null> {
  const current = decryptToken(account.accessToken) ?? null;
  const refreshToken = decryptToken(account.refreshToken ?? null);
  const expires = account.tokenExpiresAt ? new Date(account.tokenExpiresAt).getTime() : 0;
  // Unknown expiry is treated as expired when we can refresh: a stale token only costs one extra refresh.
  const expired = !expires || expires <= Date.now() + 60_000;
  if (!expired || !refreshToken) return current;
  const key = `${platform}:${account.userId}`;
  let p = inflight.get(key);
  if (!p) {
    p = refresh(platform, account.userId, refreshToken).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return (await p) ?? current;
}
