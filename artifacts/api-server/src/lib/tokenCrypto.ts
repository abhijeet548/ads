import { createCipheriv, createDecipheriv, randomBytes, createHash } from "crypto";
import { logger } from "./logger.js";

const ALGO = "aes-256-gcm";
const PREFIX = "enc:v1:";

let _warnedDerived = false;
function getKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (raw && raw.length >= 32) {
    return createHash("sha256").update(raw).digest();
  }
  // Fallback: derive a 32-byte key from SESSION_SECRET (must exist & be ≥16 chars,
  // which is already enforced at boot in production). Tokens remain encrypted at rest;
  // operators can rotate by setting a dedicated TOKEN_ENCRYPTION_KEY later.
  const sessionSecret = process.env.SESSION_SECRET;
  if (sessionSecret && sessionSecret.length >= 16) {
    if (!_warnedDerived) {
      logger.warn(
        { env: process.env.NODE_ENV },
        "TOKEN_ENCRYPTION_KEY not set — deriving AES-256 key from SESSION_SECRET. Tokens are still encrypted at rest. For best practice (independent rotation), set a dedicated TOKEN_ENCRYPTION_KEY (openssl rand -hex 32).",
      );
      _warnedDerived = true;
    }
    return createHash("sha256").update(`token-enc:${sessionSecret}`).digest();
  }
  // Dev-only last resort
  if (process.env.NODE_ENV !== "production") {
    if (!_warnedDerived) {
      logger.warn("TOKEN_ENCRYPTION_KEY and SESSION_SECRET both missing — using dev placeholder key.");
      _warnedDerived = true;
    }
    return createHash("sha256").update("dev-only-token-encryption-key").digest();
  }
  throw new Error(
    "Cannot derive token encryption key: neither TOKEN_ENCRYPTION_KEY nor SESSION_SECRET (>=16 chars) is set.",
  );
}

export function encryptToken(plain: string | null | undefined): string | null {
  if (plain == null || plain === "") return plain ?? null;
  if (typeof plain === "string" && plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, getKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${enc.toString("base64url")}`;
}

export function decryptToken(stored: string | null | undefined): string | null {
  if (stored == null || stored === "") return stored ?? null;
  if (!stored.startsWith(PREFIX)) return stored;
  try {
    const [, , ivB64, tagB64, dataB64] = stored.split(":");
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const data = Buffer.from(dataB64, "base64url");
    const decipher = createDecipheriv(ALGO, getKey(), iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(data), decipher.final()]);
    return dec.toString("utf8");
  } catch (err) {
    logger.error({ err }, "Failed to decrypt stored token — returning null");
    return null;
  }
}

export function decryptAccountTokens<T extends { accessToken?: string | null; refreshToken?: string | null }>(account: T): T {
  if (!account) return account;
  return {
    ...account,
    accessToken: decryptToken(account.accessToken ?? null) ?? "",
    refreshToken: decryptToken(account.refreshToken ?? null),
  };
}
