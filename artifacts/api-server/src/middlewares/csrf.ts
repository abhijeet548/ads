import type { RequestHandler } from "express";
import { logger } from "../lib/logger.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const EXEMPT_PREFIXES = [
  "/payments/webhook",
  "/auth/social/",
  "/oauth/google/callback",
  "/oauth/meta/callback",
  "/oauth/linkedin/callback",
  "/oauth/tiktok/callback",
];

function getAllowedOrigins(): string[] {
  const fromEnv = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (fromEnv.length > 0) return fromEnv;
  return [
    "https://digitalrubix.co",
    "https://www.digitalrubix.co",
  ];
}

function parseOrigin(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  try {
    return new URL(headerValue).origin;
  } catch {
    return "__invalid__";
  }
}

export const csrfOriginCheck: RequestHandler = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }
  const normalizedPath = req.path.startsWith("/api/") ? req.path.slice(4) : req.path;
  if (EXEMPT_PREFIXES.some((p) => normalizedPath.startsWith(p))) {
    next();
    return;
  }

  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const source = origin ?? parseOrigin(referer);

  if (!source) {
    next();
    return;
  }

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    next();
    return;
  }

  const allowed = getAllowedOrigins();
  if (source === "__invalid__" || !allowed.includes(source)) {
    logger.warn({ origin, referer, path: req.path, method: req.method }, "CSRF: rejected request from unrecognised origin");
    res.status(403).json({ error: "Forbidden — origin not allowed" });
    return;
  }
  next();
};
