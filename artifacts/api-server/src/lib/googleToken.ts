import { getFreshAccessToken } from "./oauthRefresh.js";

/** Google access tokens live ~1 hour: every Google Ads call goes through this (see oauthRefresh.ts). */
export function getFreshGoogleAccessToken(account: {
  userId: string; accessToken: string | null; refreshToken?: string | null; tokenExpiresAt?: Date | string | null;
}): Promise<string | null> {
  return getFreshAccessToken("google_ads", account);
}
