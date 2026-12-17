import { db, connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { decryptToken, encryptToken } from "./tokenCrypto.js";
import { logger } from "./logger.js";

/**
 * Google access tokens live ~1 hour. Every Google Ads call must go through this so an expired token is refreshed
 * with the stored refresh token (otherwise all Google tools fail with 401 an hour after connecting).
 * Concurrent callers for the same user share one refresh.
 */

const inflight = new Map<string, Promise<string | null>>();

async function refresh(userId: string, refreshToken: string): Promise<string | null> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      }),
    });
    const data = (await res.json()) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!data.access_token) {
      // invalid_grant = the user revoked access or the refresh token expired: a reconnect is needed.
      logger.warn({ userId, error: data.error, detail: data.error_description }, "Google token refresh failed");
      return null;
    }
    const expiresAt = new Date(Date.now() + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000);
    await db.update(connectedAccounts)
      .set({ accessToken: encryptToken(data.access_token)!, tokenExpiresAt: expiresAt, updatedAt: new Date() })
      .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")));
    return data.access_token;
  } catch (err) {
    logger.warn({ userId, err: (err as Error).message }, "Google token refresh error");
    return null;
  }
}

/** Returns a usable access token for a google_ads connected_accounts row (encrypted or already decrypted). */
export async function getFreshGoogleAccessToken(account: {
  userId: string; accessToken: string | null; refreshToken?: string | null; tokenExpiresAt?: Date | string | null;
}): Promise<string | null> {
  const current = decryptToken(account.accessToken) ?? null;
  const refreshToken = decryptToken(account.refreshToken ?? null);
  const expires = account.tokenExpiresAt ? new Date(account.tokenExpiresAt).getTime() : 0;
  // Unknown expiry is treated as expired when we can refresh: a stale token only costs one extra refresh.
  const expired = !expires || expires <= Date.now() + 60_000;
  if (!expired || !refreshToken) return current;
  let p = inflight.get(account.userId);
  if (!p) {
    p = refresh(account.userId, refreshToken).finally(() => inflight.delete(account.userId));
    inflight.set(account.userId, p);
  }
  return (await p) ?? current;
}
