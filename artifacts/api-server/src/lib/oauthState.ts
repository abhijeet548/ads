import { randomBytes } from "crypto";
import type { Request } from "express";

type Platform =
  | "google_ads"
  | "meta_ads"
  | "linkedin_ads"
  | "tiktok_ads"
  | "amazon_ads"
  | "chatgpt_ads"
  | "microsoft_ads";

interface OAuthStateBag {
  [platform: string]: { state: string; createdAt: number } | undefined;
}

const TTL_MS = 10 * 60 * 1000;

function getBag(req: Request): OAuthStateBag {
  const sess = req.session as unknown as { oauthStates?: OAuthStateBag };
  if (!sess.oauthStates) sess.oauthStates = {};
  return sess.oauthStates;
}

export function issueOAuthState(req: Request, platform: Platform): string {
  const state = randomBytes(24).toString("base64url");
  getBag(req)[platform] = { state, createdAt: Date.now() };
  return state;
}

export function consumeOAuthState(req: Request, platform: Platform, received: string | undefined | null): boolean {
  if (!received) return false;
  const bag = getBag(req);
  const entry = bag[platform];
  if (!entry) return false;
  delete bag[platform];
  if (Date.now() - entry.createdAt > TTL_MS) return false;
  // Constant-time compare
  if (entry.state.length !== received.length) return false;
  let diff = 0;
  for (let i = 0; i < entry.state.length; i++) diff |= entry.state.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}
